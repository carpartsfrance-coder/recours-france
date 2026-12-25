/**
 * Les rappels de produits, et les points de vente que la fiche officielle cite.
 *
 * Une fiche de rappel nomme un produit, une marque, des lots et des
 * distributeurs. Elle ne donne presque jamais de SIREN. On ne la rattache donc
 * que sur une preuve écrite :
 *   — la fiche cite l'adresse d'un site que nous connaissons : le rappel paraît
 *     sur la page de ce site, et sur celle de la société si elle le tenait
 *     certainement à cette date ;
 *   — la fiche cite une enseigne dont une personne a établi la société.
 * Une marque commune, un nom qui ressemble : rien.
 *
 * Contrat : jeu « rappelconso-v2-gtin-espaces », une ligne par fiche. Une même
 * fiche peut revenir sous plusieurs versions : la dernière vaut.
 */
import type { PrismaClient } from "@prisma/client";
import { normaliserDomaine, RATTACHEMENTS_PROUVES } from "../boutiques";
import type { Brut } from "../collecte/fichiers";
import { fusionner, marquerVues, toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Connecteur, ContexteLot } from "../collecte/import";
import { jourValide, versJour, type Jour } from "../dates";
import { ouvrirVerification } from "../faits/verifications";
import { cleNom } from "../publication/commun";

export type LigneRappel = {
  reference: string; versionFiche: number; libelle: string; marque: string | null; modeles: string | null; categorie: string | null; gtins: string[]; lots: string[];
  distributeurs: string | null; cites: string[]; motif: string | null; risques: string | null; consigne: string | null; publieLe: Jour; finLe: Jour | null; url: string | null;
};

const texte = (v: string, max: number): string | null => {
  const s = v.replace(/<[^>]{0,200}>/g, " ").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? (s.length > max ? `${s.slice(0, s.lastIndexOf(" ", max - 1) || max)}…` : s) : null;
};
/** « A|B|C » : la source range plusieurs consignes dans une même case. */
const liste = (v: string, joint: string, max: number): string | null => {
  const parties = v.split(/[|$]/).map((x) => texte(x, max)?.replace(/[.;,]+$/, "")).filter((x): x is string => Boolean(x));
  return parties.length ? texte([...new Set(parties)].join(joint) + (joint === ". " ? "." : ""), max) : null;
};
const lien = (v: string): string | null => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) && /(^|\.)gouv\.fr$/.test(u.hostname) ? u.toString().replace(/^http:/, "https:") : null; } catch { return null; } };

/** Clé de contrôle d'un code-barres : elle le distingue d'un numéro de lot de même longueur. */
export function gtinValide(g: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(g)) return false;
  const somme = [...g.slice(0, -1)].reverse().reduce((s, c, i) => s + Number(c) * (i % 2 ? 1 : 3), 0);
  return (10 - (somme % 10)) % 10 === Number(g.at(-1));
}

/** Codes-barres, lots et dates arrivent mêlés dans une même liste. */
export function identifiants(...sources: string[]): { gtins: string[]; lots: string[] } {
  const morceaux = sources.join("$").replace(/[[\]"]/g, "$").split(/[$|;,\n\t]+/).map((x) => x.trim()).filter(Boolean);
  const gtins = new Set<string>();
  const lots = new Set<string>();
  for (const m of morceaux) {
    const mots = m.split(/\s+/);
    const codes = mots.filter(gtinValide);
    codes.forEach((c) => gtins.add(c));
    if (codes.length === mots.length || /^\d{4}-\d{2}-\d{2}|^\d{2}\/\d{2}\/\d{4}/.test(m) || !/\d/.test(m) || m.length > 40) continue;
    lots.add(m.replace(/^(n°|no|lot\s*:?)\s*/i, ""));
  }
  return { gtins: [...gtins].slice(0, 200), lots: [...lots].slice(0, 100) };
}

// ── Qui la fiche cite-t-elle ? ───────────────────────────────────────────────

/** Des mots qui ne désignent personne. Ils passent par la même clé que les noms lus. */
const VAGUES = new Set([
  "GMS", "divers", "divers magasins", "autre", "autres", "autres enseignes", "internet", "en ligne", "vente en ligne", "site internet", "sites internet", "grande distribution", "grandes et moyennes surfaces", "grande surface", "grandes surfaces",
  "pharmacie", "pharmacies", "parapharmacies", "grossiste", "grossistes", "marché", "marchés", "marketplace", "marketplaces", "boucherie", "boucheries", "boulangeries", "épicerie", "épiceries", "revendeurs", "revendeurs divers", "distributeur", "distributeurs",
  "restaurants", "restauration", "hors domicile", "restauration hors domicile", "magasin", "magasins", "tous les magasins", "tous magasins", "ensemble des magasins", "toute la France", "France entière", "France", "inconnu", "non concerné", "non communiqué", "professionnels", "particuliers", "vente directe",
].map(cleNom));
/**
 * Un site est cité par une adresse complète, ou par un nom qui finit comme un
 * site marchand français. « E.Leclerc » est une enseigne, même si « .leclerc »
 * est aussi une extension d'internet : sans « www », on ne conclut pas.
 */
const ADRESSE_SITE = /(?<![@\w.-])(?:(?:https?:\/\/|www\.)(?:[a-z0-9-]+\.)+[a-z]{2,}|(?:[a-z0-9-]+\.)+(?:fr|com|net|org|eu|be|ch|lu|de|es|it|uk|shop|store|boutique|bio|paris))(?![\w@-])(?:\/[^\s,;)]*)?/gi;
/** Domaines cités, sans les adresses de courriel ni les sites de l'État. */
export function domainesCites(t: string | null): string[] {
  const trouves = (t ?? "").toLowerCase().match(ADRESSE_SITE) ?? [];
  return [...new Set(trouves.map((x) => normaliserDomaine(x)).filter((d): d is string => d !== null && !/(^|\.)gouv\.fr$/.test(d)))].slice(0, 30);
}
/** Enseignes citées, sous une clé sans accent ni forme juridique. « Magasins E.Leclerc » et « E. Leclerc » se rejoignent. */
export function enseignesCitees(t: string | null): { cle: string; nom: string }[] {
  const morceaux = (t ?? "").replace(/\([^)]{0,200}\)/g, " ").replace(/\S+@\S+/g, ",").replace(ADRESSE_SITE, ",").split(/[,;/|\n•·+]|\s+(?:et|ou|ainsi que)\s+|\s[-–]\s/i);
  const noms = morceaux.map((m) => m.replace(/^\s*(les|des|aux|dans les|chez)?\s*(magasins?|enseignes?|hypermarchés?|supermarchés?|points? de vente)\s*(de l['’]enseigne|des?|:)?\s*/i, "").replace(/\s+/g, " ").trim());
  const retenus = noms.filter((n) => n.length >= 2 && n.length <= 40 && n.split(" ").length <= 4 && !/\d{2}/.test(n)).map((nom) => ({ cle: cleNom(nom), nom })).filter((x) => x.cle.length >= 3 && !VAGUES.has(x.cle));
  return [...new Map(retenus.map((x) => [x.cle, x])).values()].slice(0, 40);
}
const PREFIXE = "enseigne:";
const citesDe = (distributeurs: string | null, complement: string | null): string[] => [...domainesCites(`${distributeurs ?? ""} ${complement ?? ""}`), ...enseignesCitees(distributeurs).map((x) => PREFIXE + x.cle)];
/** « fr.boutique.com » est cité, « boutique.com » est connu : c'est le même site. */
const avecParents = (d: string): string[] => { const p = d.split("."); return p.slice(0, -1).map((_, i) => p.slice(i).join(".")); };

const ROLES_VENTE = ["VENDEUR", "EXPLOITANT", "FRANCHISE", "EDITEUR"] as const;
type Rappel = { reference: string; publieLe: Jour; cites: string[] };
type Lien = { rappelRef: string; sujetType: "ENTREPRISE" | "DOMAINE"; sujetCle: string; role: string; preuve: string };

/**
 * Pose les liens prouvés de ces rappels, et ôte ceux que la règle avait posés et
 * qui ne tiennent plus. Rend les pages à refaire.
 */
export async function relierRappels(tx: Tx, rappels: Rappel[]): Promise<{ sites: string[]; societes: string[] }> {
  if (rappels.length === 0) return { sites: [], societes: [] };
  const domaines = [...new Set(rappels.flatMap((r) => r.cites.filter((c) => !c.startsWith(PREFIXE)).flatMap(avecParents)))];
  const enseignes = [...new Set(rappels.flatMap((r) => r.cites.filter((c) => c.startsWith(PREFIXE)).map((c) => c.slice(PREFIXE.length))))];
  const [boutiques, relations] = await Promise.all([
    domaines.length ? tx.boutique.findMany({ where: { domaine: { in: domaines } }, select: { domaine: true, rattachementSource: true, rattachementLe: true, entreprise: { select: { siren: true } } } }) : [],
    tx.relationActeur.findMany({
      where: { versType: "ENTREPRISE", etat: "CONFIRMEE", OR: [{ deType: "DOMAINE", deCle: { in: domaines }, role: { in: [...ROLES_VENTE] } }, { deType: "ENSEIGNE", deCle: { in: enseignes }, role: "ENSEIGNE" }] },
      select: { deType: true, deCle: true, versCle: true, du: true, au: true, collecteLe: true },
    }),
  ]);
  const connus = new Map(boutiques.map((b) => [b.domaine, b]));
  const liens: Lien[] = [];
  for (const r of rappels) {
    const poser = (sujetType: Lien["sujetType"], sujetCle: string, preuve: string) => liens.push({ rappelRef: r.reference, sujetType, sujetCle, role: "DISTRIBUTEUR", preuve });
    for (const c of r.cites) {
      if (c.startsWith(PREFIXE)) {
        for (const x of relations) if (x.deType === "ENSEIGNE" && x.deCle === c.slice(PREFIXE.length) && couvre(x, r.publieLe, true)) poser("ENTREPRISE", x.versCle, "La fiche cite cette enseigne parmi les distributeurs");
        continue;
      }
      const domaine = avecParents(c).find((x) => connus.has(x));
      if (!domaine) continue;
      poser("DOMAINE", domaine, `La fiche cite ${c}`);
      // La société, seulement si elle tenait certainement le site ce jour-là.
      const tenants = relations.filter((x) => x.deType === "DOMAINE" && x.deCle === domaine && couvre(x, r.publieLe, false)).map((x) => x.versCle);
      const b = connus.get(domaine)!;
      if (b.entreprise && RATTACHEMENTS_PROUVES.has(b.rattachementSource ?? "") && b.rattachementLe && versJour(b.rattachementLe)! <= r.publieLe) tenants.push(b.entreprise.siren);
      for (const siren of new Set(tenants)) poser("ENTREPRISE", siren, `La fiche cite ${c}, site de cette société`);
    }
  }
  const voulus = [...new Map(liens.map((l) => [`${l.rappelRef}|${l.sujetType}|${l.sujetCle}|${l.role}`, l])).values()];
  const refs = rappels.map((r) => r.reference);
  // Une décision humaine sur un lien passe devant la règle, dans les deux sens.
  const poses = voulus.length ? await tx.$queryRawUnsafe<{ type: string; cle: string }[]>(
    `INSERT INTO "RappelLien" ("rappelRef", "sujetType", "sujetCle", role, etat, controle, preuve, "creeLe")
     SELECT s."rappelRef", s."sujetType"::"TypeSujet", s."sujetCle", s.role, 'CONFIRMEE', 'AUTOMATIQUE', s.preuve, now() FROM jsonb_to_recordset($1::jsonb) AS s("rappelRef" text, "sujetType" text, "sujetCle" text, role text, preuve text)
     WHERE NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" x WHERE x."sujetType"::text = CASE s."sujetType" WHEN 'DOMAINE' THEN 'BOUTIQUE' ELSE s."sujetType" END AND x."sujetCle" = s."sujetCle" AND x.portee = 'FICHE' AND x."leveLe" IS NULL)
     ON CONFLICT ("rappelRef", "sujetType", "sujetCle", role) DO UPDATE SET etat = 'CONFIRMEE', preuve = EXCLUDED.preuve
       WHERE "RappelLien".controle = 'AUTOMATIQUE' AND ("RappelLien".etat, "RappelLien".preuve) IS DISTINCT FROM ('CONFIRMEE'::"EtatRelation", EXCLUDED.preuve)
     RETURNING "sujetType"::text AS type, "sujetCle" AS cle`, JSON.stringify(voulus)) : [];
  const otes = await tx.$queryRawUnsafe<{ type: string; cle: string }[]>(
    `DELETE FROM "RappelLien" l WHERE l."rappelRef" = ANY($1::text[]) AND l.controle = 'AUTOMATIQUE'
       AND NOT (l."rappelRef" || '|' || l."sujetType"::text || '|' || l."sujetCle" || '|' || l.role = ANY($2::text[])) RETURNING l."sujetType"::text AS type, l."sujetCle" AS cle`,
    refs, voulus.map((l) => `${l.rappelRef}|${l.sujetType}|${l.sujetCle}|${l.role}`));
  const bouges = [...poses, ...otes];
  return { sites: [...new Set(bouges.filter((x) => x.type === "DOMAINE").map((x) => x.cle))], societes: [...new Set(bouges.filter((x) => x.type === "ENTREPRISE").map((x) => x.cle))] };
}

/** Sans date de début, on ne sait que ce qu'on a constaté : la période commence au premier relevé. Une enseigne vérifiée à la main vaut sans date. */
function couvre(x: { du: Date | null; au: Date | null; collecteLe: Date }, le: Jour, humaine: boolean): boolean {
  const debut = versJour(x.du) ?? (humaine ? null : versJour(x.collecteLe));
  return (debut === null || debut <= le) && (x.au === null || versJour(x.au)! >= le);
}

const toucherSujets = async (tx: Tx, s: { sites: string[]; societes: string[] }, lotId: string | null) => {
  await toucherPlusieurs(tx, "BOUTIQUE", s.sites, "rappel de produit", lotId, 15);
  await toucherPlusieurs(tx, "ENTREPRISE", s.societes, "rappel de produit", lotId, 15);
};
const sujetsDe = async (tx: Tx, references: string[]): Promise<{ sites: string[]; societes: string[] }> => {
  const l = references.length ? await tx.rappelLien.findMany({ where: { rappelRef: { in: references }, etat: "CONFIRMEE" }, select: { sujetType: true, sujetCle: true } }) : [];
  return { sites: l.filter((x) => x.sujetType === "DOMAINE").map((x) => x.sujetCle), societes: l.filter((x) => x.sujetType === "ENTREPRISE").map((x) => x.sujetCle) };
};

/** Une enseigne vient d'être rattachée ou détachée par une personne : ses rappels suivent aussitôt. */
export async function relierEnseigne(tx: Tx, cle: string): Promise<number> {
  const rappels = await tx.rappelProduit.findMany({ where: { cites: { has: PREFIXE + cle }, etat: "CONNU" }, select: { reference: true, publieLe: true, cites: true } });
  await toucherSujets(tx, await relierRappels(tx, rappels.map((r) => ({ ...r, publieLe: versJour(r.publieLe)! }))), null);
  return rappels.length;
}

export const rappelconso: Connecteur<LigneRappel> = {
  nom: "rappelconso",
  titre: "Rappels de produits (RappelConso)",
  complet: true,
  tailleLot: 500,
  obligatoires: ["numero_fiche", "libelle", "date_publication", "motif_rappel", "distributeurs"],
  seuils: { doublons: 0.05 },
  lire(b: Brut) {
    const reference = b.v("numero_fiche").replace(/\s/g, "");
    if (!/^[\w-]{4,40}$/.test(reference)) return { rejet: "fiche sans numéro" };
    const publieLe = jourValide(b.v("date_publication"));
    if (!publieLe) return { rejet: "fiche sans date de publication" };
    const marque = texte(b.v("marque_produit"), 120);
    const libelle = texte(b.v("libelle"), 200) ?? texte(b.v("modeles_ou_references"), 200) ?? marque;
    if (!libelle) return { rejet: "produit sans nom" };
    const distributeurs = texte(b.v("distributeurs"), 2_000);
    return {
      reference, publieLe, versionFiche: Number(b.v("numero_version")) || 1, libelle, marque: marque && cleNom(marque) !== cleNom(libelle) && !/^(sans marque|autres?|non renseign[ée]e?)$/i.test(marque) ? marque : null,
      modeles: liste(b.v("modeles_ou_references"), ", ", 300), categorie: texte(b.v("sous_categorie_produit"), 120) ?? texte(b.v("categorie_produit"), 120), ...identifiants(b.v("gtin"), b.v("identification_produits")),
      distributeurs, cites: citesDe(distributeurs, texte(b.v("informations_complementaires_publiques"), 2_000)), motif: liste(b.v("motif_rappel"), ", ", 300), risques: liste(b.v("risques_encourus"), ", ", 200),
      consigne: liste(b.v("conduites_a_tenir_par_le_consommateur"), ". ", 400), finLe: jourValide(b.v("date_de_fin_de_la_procedure_de_rappel")), url: lien(b.v("lien_vers_la_fiche_rappel")),
    };
  },
  cle: (l) => `${l.reference}|${l.versionFiche}`,
  couverture: (l) => ({ annee: l.publieLe.slice(0, 4) }),

  async appliquer(tx: Tx, lignes, ctx) {
    const recues = [...lignes].sort((a, b) => a.versionFiche - b.versionFiche).map((l) => ({ ...l, etat: "CONNU", lotId: ctx.lotId }));
    const { crees, modifies } = await fusionner(tx, {
      table: "RappelProduit", cle: ["reference"],
      colonnes: {
        reference: "text", versionFiche: "int", libelle: "text", marque: "text", modeles: "text", categorie: "text", gtins: "text[]", lots: "text[]", distributeurs: "text", cites: "text[]",
        motif: "text", risques: "text", consigne: "text", publieLe: "date", finLe: "date", url: "text", etat: '"EtatFait"', lotId: "text",
      },
      suivi: ["lotId"], aChaqueFois: { verifieLe: "now()" }, condition: `EXCLUDED."versionFiche" >= "RappelProduit"."versionFiche"`, retour: "reference",
    }, recues);
    await marquerVues(tx, "RappelProduit", { reference: "text" }, recues, ctx.lotId);
    // Les liens se rejugent pour tout le paquet : le site ou son vendeur ont pu
    // être découverts depuis le dernier passage, sans que la fiche ait changé.
    const actuels = await tx.rappelProduit.findMany({ where: { reference: { in: [...new Set(lignes.map((l) => l.reference))] } }, select: { reference: true, publieLe: true, cites: true } });
    const bouges = await relierRappels(tx, actuels.map((r) => ({ ...r, publieLe: versJour(r.publieLe)! })));
    const concernes = await sujetsDe(tx, modifies);
    await toucherSujets(tx, { sites: [...bouges.sites, ...concernes.sites], societes: [...bouges.societes, ...concernes.societes] }, ctx.lotId);
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length, rapproches: bouges.sites.length + bouges.societes.length };
  },

  async finir(client: PrismaClient, ctx: ContexteLot) {
    await client.$transaction(async (tx) => {
      const partis = await tx.$queryRawUnsafe<{ reference: string }[]>(`UPDATE "RappelProduit" SET etat = 'ANCIEN' WHERE "lotId" IS DISTINCT FROM $1 AND etat = 'CONNU' RETURNING reference`, ctx.lotId);
      await toucherSujets(tx, await sujetsDe(tx, partis.map((x) => x.reference)), ctx.lotId);
    }, { timeout: 60_000 });
    await proposerEnseignes(client);
  },
};

const ENSEIGNE_FREQUENTE = 5;
const ENSEIGNES_PAR_PASSAGE = 40;

/**
 * Une enseigne souvent citée mérite qu'une personne dise quelle société en
 * répond. La machine propose celles qui portent exactement ce nom ; elle n'en
 * retient aucune.
 */
export async function proposerEnseignes(client: PrismaClient): Promise<number> {
  const frequentes = await client.$queryRawUnsafe<{ cle: string; n: number }[]>(
    `SELECT substr(c, ${PREFIXE.length + 1}) AS cle, count(*)::int AS n FROM "RappelProduit" r, unnest(r.cites) AS c
     WHERE c LIKE '${PREFIXE}%' AND r.etat = 'CONNU' AND r."publieLe" > now() - interval '24 months'
       AND NOT EXISTS (SELECT 1 FROM "RelationActeur" x WHERE x."deType" = 'ENSEIGNE' AND x."deCle" = substr(c, ${PREFIXE.length + 1}))
       AND NOT EXISTS (SELECT 1 FROM "Verification" v WHERE v.type = 'ENSEIGNE_SANS_SOCIETE' AND v."sujetCle" = substr(c, ${PREFIXE.length + 1}))
     GROUP BY 1 HAVING count(*) >= ${ENSEIGNE_FREQUENTE} ORDER BY 2 DESC, 1 LIMIT ${ENSEIGNES_PAR_PASSAGE}`);
  for (const e of frequentes) {
    const exemples = await client.rappelProduit.findMany({ where: { cites: { has: PREFIXE + e.cle }, etat: "CONNU" }, orderBy: { publieLe: "desc" }, take: 5 });
    const nom = exemples.flatMap((r) => enseignesCitees(r.distributeurs)).find((x) => x.cle === e.cle)?.nom ?? e.cle;
    const candidates = (await client.entreprise.findMany({
      where: { etatAdministratif: "ACTIVE", OR: [{ denomination: { startsWith: nom, mode: "insensitive" } }, { enseigne: { equals: nom, mode: "insensitive" } }] },
      select: { siren: true, denomination: true, enseigne: true, commune: true, nombreEtablissementsOuverts: true }, orderBy: { nombreEtablissementsOuverts: "desc" }, take: 60,
    })).filter((x) => cleNom(x.denomination) === e.cle || cleNom(x.enseigne ?? "") === e.cle).slice(0, 5);
    await ouvrirVerification(client, {
      type: "ENSEIGNE_SANS_SOCIETE", sujetType: "ENSEIGNE", sujetCle: e.cle, champ: "societe", cible: "RelationActeur", priorite: 60,
      cause: `« ${nom} » est citée par ${e.n} fiches de rappel en deux ans. Quelle société répond de cette enseigne ?`,
      sources: exemples.map((r) => ({ source: `RappelConso ${r.reference}`, valeur: r.distributeurs?.slice(0, 200) ?? "", url: r.url, date: versJour(r.publieLe), preuve: r.libelle })),
      proposee: { nom, candidates: candidates.map((c) => ({ siren: c.siren, nom: c.denomination, commune: c.commune, etablissements: c.nombreEtablissementsOuverts })) },
    });
  }
  return frequentes.length;
}
