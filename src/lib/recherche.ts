/**
 * Recherche dans le catalogue. Une seule écriture pour la page de recherche,
 * l'entrée du parcours et l'API.
 */
import { Prisma, type Entreprise } from "@prisma/client";
import { prisma } from "./db";
import { RATTACHEMENTS_PROUVES, normaliserDomaine } from "./boutiques";
import { versJour } from "./dates";
import { masquer, restrictions } from "./faits/retraits";
import { estTropLong } from "./indisponibilite";
import { cleNom, ecritures } from "./publication/commun";
import { estCommerce, familleActeur } from "./referentiels/familles";

/** Un index trigramme ne sait rien faire d'un motif de moins de trois caractères. */
export const LONGUEUR_MIN = 3;

/**
 * Ce que la saisie désigne.
 *
 * Neuf chiffres sont un SIREN, quatorze un SIRET, et ils se cherchent par
 * égalité. En deçà, la saisie est un nom qui contient des chiffres : « 7night »
 * cherché comme « 7 » renvoyait la moitié du catalogue.
 */
export type Saisie = { siren: string } | { nom: string; domaine: string | null };
export function lireSaisie(saisie: string): Saisie | null {
  const nom = saisie.trim().slice(0, 120);
  const chiffres = nom.replace(/[\s.]/g, "");
  if (/^\d{9}$/.test(chiffres)) return { siren: chiffres };
  if (/^\d{14}$/.test(chiffres)) return { siren: chiffres.slice(0, 9) };
  // Sans lettre ni chiffre, l'index ne filtre rien et la base lirait tout.
  if (nom.length < LONGUEUR_MIN || !/[\p{L}\p{N}]/u.test(nom)) return null;
  return { nom, domaine: nom.includes(".") ? normaliserDomaine(nom) : null };
}

export const CHAMPS_RESULTAT = {
  id: true, slug: true, siren: true, denomination: true, enseigne: true, commune: true, departement: true,
  codePostal: true, adresseSiege: true, secteur: true, naf: true, nafNomenclature: true, naf25: true, categorieJuridique: true,
  dateImmatriculation: true, etatAdministratif: true,
} satisfies Prisma.EntrepriseSelect;

export type AncienNom = { nom: string; jusquAu: string | null };
export type ResultatRecherche = Prisma.EntrepriseGetPayload<{ select: typeof CHAMPS_RESULTAT }> & {
  /** La saisie est un nom que la société ne porte plus. */
  ancienNom: AncienNom | null;
};

/**
 * Les sociétés qui portaient ce nom.
 *
 * Une facture de l'an dernier garde le nom de l'an dernier. On compare le nom
 * entier, à l'accent et à la forme juridique près : « contient » rendrait des
 * centaines de sociétés pour un mot courant.
 */
async function anciensTitulaires(saisie: string): Promise<Map<string, AncienNom>> {
  const ref = saisie.trim().length < LONGUEUR_MIN || /^[\d\s.]+$/.test(saisie) ? "" : cleNom(saisie);
  if (ref.length < 2) return new Map();
  const faits = await prisma.fait.findMany({
    where: { champ: "ancien_nom", sourceRef: ref, sujetType: "ENTREPRISE", etat: "CONNU", remplaceLe: null, controle: { notIn: ["REFUSE", "EXPIRE"] } },
    select: { sujetCle: true, valeur: true, effetAu: true }, orderBy: { effetAu: "desc" }, take: 25,
  });
  if (faits.length === 0) return new Map();
  // Un nom masqué à la demande de la société ne se retrouve pas par son passé.
  const limites = await restrictions(prisma, "ENTREPRISE", faits.map((f) => f.sujetCle));
  return new Map(faits.filter((f) => !limites.get(f.sujetCle)?.fiche && !limites.get(f.sujetCle)?.champs.has("denomination")).map((f) => [f.sujetCle, { nom: String(f.valeur), jusquAu: versJour(f.effetAu) }]));
}

type Filtre = { secteur?: string; departement?: string };

/**
 * Les retraits et les masques s'appliquent après lecture : ils sont rares, et la
 * requête reste servie par l'index. Un nom qu'on ne montre plus ne sert pas non
 * plus à retrouver la société.
 */
async function sansRetraits(lignes: ResultatRecherche[], cherche: string): Promise<ResultatRecherche[]> {
  const limites = await restrictions(prisma, "ENTREPRISE", lignes.map((l) => l.siren));
  return lignes.flatMap((l) => {
    const m = masquer(l, limites.get(l.siren));
    if (!m) return [];
    const parEnseigneSeule = m.enseigne !== l.enseigne && !l.ancienNom && plat(l.enseigne!).includes(cherche) && !plat(l.denomination).includes(cherche);
    return parEnseigneSeule ? [] : [m];
  });
}

/** Compter exactement les 12 892 « boulangerie » relit autant de pages que la recherche elle-même. */
export const PLAFOND_COMPTE = 1000;

type Candidate = { siren: string; denomination: string; enseigne: string | null; active: boolean };
function plat(s: string): string { return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }

async function parNomExact(nom: string, filtre: Filtre, limite: number): Promise<Candidate[]> {
  const l = await prisma.entreprise.findMany({ where: { denomination: { in: ecritures(nom) }, ...filtre }, select: { siren: true, denomination: true, enseigne: true, etatAdministratif: true }, take: limite });
  return l.map(({ etatAdministratif, ...e }) => ({ ...e, active: etatAdministratif === "ACTIVE" }));
}

/** Le vendeur d'un site, s'il est établi. Une piste non confirmée se lit sur la fiche du site, qui dit que c'en est une. */
const parSite = async (domaine: string, filtre: Filtre): Promise<Candidate[]> =>
  (await prisma.boutique.findMany({ where: { domaine, rattachementSource: { in: [...RATTACHEMENTS_PROUVES] }, entreprise: { is: filtre } }, select: { entreprise: { select: { siren: true, denomination: true, enseigne: true, etatAdministratif: true } } } }))
    .flatMap(({ entreprise: e }) => (e ? [{ siren: e.siren, denomination: e.denomination, enseigne: e.enseigne, active: e.etatAdministratif === "ACTIVE" }] : []));

/** Au-delà, on se contente du nom exact : la recherche ne prend pas la place des fiches. */
const DELAI_LARGE_MS = 6_000;

/**
 * Les noms et les enseignes qui contiennent la saisie, jusqu'à mille un.
 *
 * « MATERIALIZED » n'est pas un détail. Avec une simple limite, PostgreSQL parie
 * qu'il croisera vite assez de réponses et lit la table depuis le début ; pour un
 * nom rare il la lit en entier : sept secondes sur dix millions de sociétés, vingt
 * à plusieurs. Ici il prépare la recherche complète, donc par l'index, et s'arrête
 * quand même à la limite : moins d'un dixième de seconde.
 *
 * Sans tri en base, et c'est voulu : avec « ORDER BY denomination », il remonterait
 * l'index alphabétique entier — 41 secondes mesurées en production.
 */
async function parMorceau(nom: string, filtre: Filtre): Promise<Candidate[] | null> {
  const motifs = [...new Set([nom, plat(nom)])].map((m) => `%${m.replace(/[\\%_]/g, "\\$&")}%`);
  const contient = Prisma.join(motifs.flatMap((m) => [Prisma.sql`denomination ILIKE ${m}`, Prisma.sql`enseigne ILIKE ${m}`]), " OR ");
  const secteur = filtre.secteur ? Prisma.sql`AND secteur = ${filtre.secteur}` : Prisma.empty;
  const departement = filtre.departement ? Prisma.sql`AND departement = ${filtre.departement}` : Prisma.empty;
  try {
    const [, lignes] = await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL statement_timeout = ${DELAI_LARGE_MS}`),
      prisma.$queryRaw<Candidate[]>`WITH t AS MATERIALIZED (SELECT siren, denomination, enseigne, "etatAdministratif" = 'ACTIVE' AS active FROM "Entreprise" WHERE (${contient}) ${secteur} ${departement}) SELECT * FROM t LIMIT ${PLAFOND_COMPTE + 1}`,
    ]);
    return lignes;
  } catch (e) {
    if (estTropLong(e)) return null;
    throw e;
  }
}

/**
 * Pas plus de trois recherches larges à la fois.
 *
 * Un mot très courant occupe la base une demi-seconde. Vingt en même temps ne
 * doivent pas prendre toutes les connexions : une fiche demandée au même moment,
 * par un lecteur ou par un robot, passe d'abord.
 */
const A_LA_FOIS = 3;
const PATIENCE_MS = 6_000;
const guichet = ((globalThis as unknown as { __rechercheGuichet?: { occupees: number; file: (() => void)[] } }).__rechercheGuichet ??= { occupees: 0, file: [] });
export async function aSonTour<T>(travail: () => Promise<T>, patienceMs = PATIENCE_MS): Promise<T | null> {
  if (guichet.occupees < A_LA_FOIS) guichet.occupees++;
  else {
    // La place est transmise de la main à la main : le compte ne bouge pas.
    const servi = await new Promise<boolean>((suite) => {
      const tour = () => { clearTimeout(limite); suite(true); };
      const limite = setTimeout(() => { guichet.file.splice(guichet.file.indexOf(tour), 1); suite(false); }, patienceMs);
      guichet.file.push(tour);
    });
    if (!servi) return null;
  }
  try { return await travail(); } finally { const suivant = guichet.file.shift(); if (suivant) suivant(); else guichet.occupees--; }
}

/** Les numéros qui répondent à un nom, le plus probable d'abord. Les retraits ne sont pas encore appliqués. */
async function classer(s: Extract<Saisie, { nom: string }>, filtre: Filtre, limite: number): Promise<{ sirens: string[]; anciens: Map<string, AncienNom>; total: number | null }> {
  const anciens = await anciensTitulaires(s.nom);
  const [exactes, larges, duSite, dAvant] = await Promise.all([
    parNomExact(s.nom, filtre, limite),
    aSonTour(() => parMorceau(s.nom, filtre)),
    s.domaine ? parSite(s.domaine, filtre) : [],
    anciens.size ? prisma.entreprise.findMany({ where: { siren: { in: [...anciens.keys()] }, ...filtre }, select: { siren: true, denomination: true, enseigne: true, etatAdministratif: true } }) : [],
  ]);
  const vues = new Map<string, Candidate>();
  for (const c of [...exactes, ...duSite, ...dAvant.map(({ etatAdministratif, ...e }) => ({ ...e, active: etatAdministratif === "ACTIVE" })), ...(larges ?? [])]) vues.set(c.siren, c);

  const cherche = plat(s.nom);
  const site = new Set(duSite.map((c) => c.siren));
  const rang = (c: Candidate): number => {
    const noms = [plat(c.denomination), plat(c.enseigne ?? "")];
    if (noms.includes(cherche) || site.has(c.siren)) return 0;
    if (anciens.has(c.siren)) return 1;
    if (noms.some((n) => n.startsWith(cherche))) return 2;
    return noms.some((n) => n.includes(` ${cherche}`)) ? 3 : 4;
  };
  const sirens = [...vues.values()].map((c) => ({ c, r: rang(c) }))
    .sort((a, b) => a.r - b.r || Number(b.c.active) - Number(a.c.active) || a.c.denomination.localeCompare(b.c.denomination, "fr") || a.c.siren.localeCompare(b.c.siren))
    .slice(0, limite).map(({ c }) => c.siren);
  return { sirens, anciens, total: larges ? vues.size : null };
}

export type Recherche = {
  resultats: ResultatRecherche[];
  /** Plafonné à mille un. `null` : trop large pour être faite à temps, seuls les noms exacts sont là. */
  total: number | null;
  /** La saisie est l'adresse d'un site marchand que nous connaissons. */
  sites: BoutiqueTrouvee[];
};

/** Les sociétés qui répondent à la saisie, la plus probable d'abord. */
export async function rechercher(saisie: string, { limite = 25, ...filtre }: { limite?: number } & Filtre = {}): Promise<Recherche> {
  const s = lireSaisie(saisie);
  if (!s) return { resultats: [], total: 0, sites: [] };
  if ("siren" in s) {
    const l = await prisma.entreprise.findMany({ where: { siren: s.siren, ...filtre }, select: CHAMPS_RESULTAT });
    const resultats = await sansRetraits(l.map((e) => ({ ...e, ancienNom: null })), "");
    return { resultats, total: resultats.length, sites: [] };
  }
  const [{ sirens, anciens, total }, sites] = await Promise.all([
    // Quelques-unes de plus : une société retirée ne laisse pas de trou.
    classer(s, filtre, limite + 5),
    s.domaine ? chercherBoutiques(s.domaine, 3) : [],
  ]);
  const place = new Map(sirens.map((siren, i) => [siren, i]));
  const lignes = (await prisma.entreprise.findMany({ where: { siren: { in: sirens } }, select: CHAMPS_RESULTAT }))
    .map((l) => ({ ...l, ancienNom: anciens.get(l.siren) ?? null })).sort((a, b) => place.get(a.siren)! - place.get(b.siren)!);
  const visibles = await sansRetraits(lignes, plat(s.nom));
  return { resultats: visibles.slice(0, limite), total: total === null ? null : total - (lignes.length - visibles.length), sites };
}

/**
 * Les sociétés de la page d'administration, retirées comprises : sans quoi on ne
 * pourrait plus les remettre.
 *
 * Sans saisie, celles des derniers dossiers reçus. Trier les treize millions de
 * fiches par date les lit toutes, et la page tombait au bout de dix secondes.
 */
export async function societesPourAdministration(saisie: string, limite = 50): Promise<Entreprise[]> {
  if (!saisie.trim()) {
    const l = await prisma.signalement.groupBy({ by: ["entrepriseId"], where: { entrepriseId: { not: null } }, _max: { creeLe: true }, orderBy: { _max: { creeLe: "desc" } }, take: limite });
    const place = new Map(l.map((x, i) => [x.entrepriseId!, i]));
    return (await prisma.entreprise.findMany({ where: { id: { in: [...place.keys()] } } })).sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  }
  const s = lireSaisie(saisie);
  if (!s) return [];
  const sirens = "siren" in s ? [s.siren] : (await classer(s, {}, limite)).sirens;
  return (await prisma.entreprise.findMany({ where: { siren: { in: sirens } } })).sort((a, b) => sirens.indexOf(a.siren) - sirens.indexOf(b.siren));
}

export const chercherEntreprises = async (saisie: string, o: Parameters<typeof rechercher>[1] = {}): Promise<ResultatRecherche[]> => (await rechercher(saisie, o)).resultats;

// ── Boutiques ────────────────────────────────────────────────────────────────

export type BoutiqueTrouvee = { domaine: string; slug: string; resume: string | null; demarche: boolean; vendeur: string | null; /** Faux pour le site d'une commune ou d'un lycée : il n'y a pas de vendeur. */ commerce: boolean };

/**
 * Les sites dont l'adresse ou le nom contient la saisie : l'adresse exacte
 * d'abord, puis celles qui commencent ainsi.
 *
 * Le vendeur n'est cité que s'il est établi. Une piste non confirmée n'a pas sa
 * place dans un résultat de recherche, où rien ne dit qu'elle en est une.
 */
export async function chercherBoutiques(saisie: string, limite = 40): Promise<BoutiqueTrouvee[]> {
  const q = saisie.trim().toLowerCase();
  const domaine = normaliserDomaine(q);
  const cherche = domaine ?? q;
  if (cherche.length < 2) return [];
  const motif = (v: string) => `%${v.replace(/[\\%_]/g, "\\$&")}%`;
  const lignes = await prisma.$queryRaw<(Omit<BoutiqueTrouvee, "commerce"> & Parameters<typeof familleActeur>[0] & { source: string | null })[]>`
    SELECT b.domaine, b.slug, f.resume, coalesce(f.demarche, false) AS demarche, e.denomination AS vendeur, e.naf, e."nafNomenclature" AS nomenclature, e.naf25, e."categorieJuridique", b."rattachementSource" AS source
    FROM (SELECT * FROM "Boutique" WHERE domaine ILIKE ${motif(cherche)} OR nom ILIKE ${motif(q)} LIMIT 400) b
    LEFT JOIN "Entreprise" e ON e.id = b."entrepriseId" AND NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e.siren AND r.portee = 'FICHE' AND r."leveLe" IS NULL)
    LEFT JOIN "FichePublique" f ON f.type = 'BOUTIQUE' AND f.cle = b.domaine
    WHERE NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = 'BOUTIQUE' AND r."sujetCle" = b.domaine AND r.portee = 'FICHE' AND r."leveLe" IS NULL)`;
  const rang = (d: string) => (d === cherche ? 0 : d.startsWith(cherche) ? 1 : 2);
  return lignes
    .map(({ source, domaine, slug, resume, demarche, vendeur, ...acteur }) => {
      const prouve = Boolean(source && RATTACHEMENTS_PROUVES.has(source) && vendeur);
      return { domaine, slug, resume, demarche, vendeur: prouve ? vendeur : null, commerce: !prouve || estCommerce(familleActeur(acteur)) };
    })
    .sort((a, b) => rang(a.domaine) - rang(b.domaine) || Number(b.demarche) - Number(a.demarche) || a.domaine.length - b.domaine.length || a.domaine.localeCompare(b.domaine))
    .slice(0, limite);
}
