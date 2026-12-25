/**
 * Recherche dans le catalogue. Une seule écriture pour la page de recherche,
 * l'entrée du parcours et l'API.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { RATTACHEMENTS_PROUVES, normaliserDomaine } from "./boutiques";
import { versJour } from "./dates";
import { masquer, restrictions } from "./faits/retraits";
import { cleNom } from "./publication/commun";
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
export function clausesRecherche(saisie: string): Prisma.EntrepriseWhereInput[] {
  const q = saisie.trim();
  const chiffres = q.replace(/[\s.]/g, "");
  if (/^\d{9}$/.test(chiffres)) return [{ siren: chiffres }];
  if (/^\d{14}$/.test(chiffres)) return [{ siren: chiffres.slice(0, 9) }];
  if (q.length < LONGUEUR_MIN) return [];
  const domaine = q.includes(".") ? normaliserDomaine(q) : null;
  return [
    { denomination: { contains: q, mode: "insensitive" } },
    { enseigne: { contains: q, mode: "insensitive" } },
    ...(domaine ? [{ boutiques: { some: { domaine } } }] : []),
  ];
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
const ou = (saisie: string, anciens: Map<string, AncienNom>, filtre: Filtre): Prisma.EntrepriseWhereInput => ({
  OR: [...clausesRecherche(saisie), ...(anciens.size ? [{ siren: { in: [...anciens.keys()] } }] : [])],
  ...(filtre.secteur ? { secteur: filtre.secteur } : {}), ...(filtre.departement ? { departement: filtre.departement } : {}),
});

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
    const parEnseigneSeule = m.enseigne !== l.enseigne && !l.ancienNom && l.enseigne!.toLocaleLowerCase("fr").includes(cherche) && !l.denomination.toLocaleLowerCase("fr").includes(cherche);
    return parEnseigneSeule ? [] : [m];
  });
}

/**
 * Sans tri en base, et c'est voulu : avec « ORDER BY denomination LIMIT 25 »,
 * PostgreSQL remonte l'index alphabétique entier au lieu d'interroger les
 * trigrammes — 41 secondes mesurées en production sur « boulangerie ». Quelques
 * lignes se rangent en mémoire.
 */
export async function chercherEntreprises(
  saisie: string,
  { limite = 25, ...filtre }: { limite?: number } & Filtre = {},
): Promise<ResultatRecherche[]> {
  if (clausesRecherche(saisie).length === 0) return [];
  const anciens = await anciensTitulaires(saisie);
  // Sans ordre en base, un nom courant remplirait la page avant l'ancien nom exact.
  const [lignes, retrouvees] = await Promise.all([
    prisma.entreprise.findMany({ where: ou(saisie, new Map(), filtre), select: CHAMPS_RESULTAT, take: limite }),
    anciens.size ? prisma.entreprise.findMany({ where: { AND: [{ siren: { in: [...anciens.keys()] } }, filtre] }, select: CHAMPS_RESULTAT }) : [],
  ]);
  const connues = new Set(lignes.map((l) => l.siren));
  const toutes = [...lignes, ...retrouvees.filter((l) => !connues.has(l.siren))].map((l) => ({ ...l, ancienNom: anciens.get(l.siren) ?? null }));
  const cherche = saisie.trim().toLocaleLowerCase("fr");
  const rang = (e: ResultatRecherche) => {
    const nom = e.denomination.toLocaleLowerCase("fr");
    return nom === cherche ? 0 : e.ancienNom ? 1 : nom.startsWith(cherche) ? 2 : 3;
  };
  return (await sansRetraits(toutes, cherche)).sort((a, b) => rang(a) - rang(b) || a.denomination.localeCompare(b.denomination, "fr") || a.siren.localeCompare(b.siren)).slice(0, limite);
}

/** Plafonné : compter exactement les 12 892 « boulangerie » relit autant de pages que la recherche elle-même. */
export const PLAFOND_COMPTE = 1000;
export async function compterResultats(saisie: string, filtre: Filtre = {}): Promise<number> {
  if (clausesRecherche(saisie).length === 0) return 0;
  const lignes = await prisma.entreprise.findMany({
    where: ou(saisie, await anciensTitulaires(saisie), filtre),
    select: { id: true },
    take: PLAFOND_COMPTE + 1,
  });
  return lignes.length;
}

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
