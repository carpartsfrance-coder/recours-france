/**
 * Lire en base tout ce qu'il faut pour composer un paquet de fiches.
 *
 * Une page faisait trente-six requêtes. Ici, chaque table est lue une seule
 * fois pour deux cents fiches : c'est ce qui permet d'en recomposer des
 * centaines de milliers dans la nuit. Aucun appel extérieur, aucune écriture.
 */
import type { AnnonceLegale, CanalContact, CompteAnnuel, DecisionAdministrative, DecisionJustice, Evenement, ExerciceComptable, Fait, Prisma, ProcedureCollective, Qualification, RappelProduit, RelationActeur, Verification, VersionCgv } from "@prisma/client";
import { designationsDe, type Designation } from "../contacts";
import { groupeDe, type GroupeCalcule, type Voisines } from "../analyse/comparaison";
import type { Exercice, Poste } from "../analyse/finances";
import { RATTACHEMENTS_PROUVES } from "../boutiques";
import { versJour } from "../dates";
import { LIBRE, masqueDuContact, restrictions, type Client, type Restrictions } from "../faits/retraits";
import type { Origine } from "./types";

/** Établissements montrés sur une fiche ; les autres sont comptés. */
const ETABLISSEMENTS_MONTRES = 12;
/** Une grande enseigne a des milliers d'annonces : les plus récentes suffisent à la page. */
const ANNONCES_LUES = 80;

/** Une question ouverte dans l'administration : la fiche ne tranche pas. */
export type EnControle = Pick<Verification, "sujetType" | "sujetCle" | "champ" | "type">;
const questionsOuvertes = (client: Client, ou: Prisma.VerificationWhereInput[]) =>
  ou.length === 0 ? Promise.resolve([] as EnControle[]) : client.verification.findMany({ where: { etat: "OUVERTE", OR: ou }, select: { sujetType: true, sujetCle: true, champ: true, type: true } });

export type EntrepriseBrute = Prisma.EntrepriseGetPayload<{ include: { mediateur: true; boutiques: { select: { domaine: true; slug: true; nom: true; rattachementSource: true; rattachementLe: true; derniereActivite: true } } } }>;
export type SocieteCitee = { siren: string; denomination: string; enseigne: string | null; slug: string; commune: string | null; active: boolean; cesseeLe: Date | null; categorieJuridique: string | null; vueLe: Date | null; retiree: boolean };
export type EtablissementBrut = { entrepriseId: string; siret: string; estSiege: boolean; enseigne: string | null; enseignes: string[]; adresse: string | null; codePostal: string | null; commune: string | null; actif: boolean; dateCreation: Date | null; dateFermeture: Date | null; statutDiffusion: string | null; ouverts: number; fermes: number };
export type AnnonceBrute = Omit<AnnonceLegale, "lotId" | "empreinte" | "collecteLe" | "parution"> & { siren: string; role: string };

const CHAMPS_DOSSIER = {
  reference: true, categorie: true, demande: true, etatProfessionnel: true, relances: true, dateFaits: true, creeLe: true, closLe: true, niveauVerification: true, statut: true, contactPrealable: true,
  reponseDeclaree: true, reponseDeclareeLe: true, resolutionConfirmee: true, resolutionConfirmeeLe: true, montant: true, montantPublic: true, email: true,
} satisfies Prisma.SignalementSelect;
export type DossierBrut = Prisma.SignalementGetPayload<{ select: typeof CHAMPS_DOSSIER }>;

export type DonneesEntreprise = {
  e: EntrepriseBrute;
  restrictions: Restrictions;
  origine: Origine;
  etablissements: EtablissementBrut[];
  siretsMasques: Set<string>;
  exercices: ExerciceComptable[];
  anciensComptes: CompteAnnuel[];
  annonces: AnnonceBrute[];
  anciensEvenements: Evenement[];
  procedures: ProcedureCollective[];
  relations: RelationActeur[];
  canaux: CanalContact[];
  designations: Designation[];
  faitsDesSites: Fait[];
  /** Ce que disent les registres officiels : déclarations au RNE, anciens noms Sirene. */
  faitsDuRegistre: Fait[];
  corrections: Fait[];
  enControle: EnControle[];
  qualifications: Qualification[];
  rappels: RappelProduit[];
  decisions: DecisionJustice[];
  sanctions: DecisionAdministrative[];
  dossiers: DossierBrut[];
  groupes: GroupeCalcule[];
  homonymes: { siren: string; denomination: string; commune: string | null; slug: string; active: boolean }[];
  /** Boutiques ouvertes pour les sites de cette société, par domaine. */
  boutiques: Map<string, { slug: string; domaine: string }>;
  societes: Map<string, SocieteCitee>;
  sourcesLe: SourcesLe;
};

export type BoutiqueBrute = Prisma.BoutiqueGetPayload<{ include: { entreprise: { include: { mediateur: true } } } }>;
export type DonneesBoutique = {
  b: BoutiqueBrute;
  restrictions: Restrictions;
  origine: Origine;
  relations: RelationActeur[];
  canaux: CanalContact[];
  designations: Designation[];
  conditions: VersionCgv[];
  faits: Fait[];
  enControle: EnControle[];
  rappels: RappelProduit[];
  /** Ventes d'activité publiées entre deux sociétés passées par ce site. */
  cessions: { de: string; a: string; le: Date | null; annonce: string; url: string | null; publieeLe: Date | null }[];
  procedures: ProcedureCollective[];
  dossiers: DossierBrut[];
  societes: Map<string, SocieteCitee>;
  sourcesLe: SourcesLe;
};

/** Date du dernier lot appliqué, par source : c'est ce que « à jour au » veut dire. */
export type SourcesLe = Map<string, Date>;

/** Adresses d'essai : la RFC 2606 réserve ces domaines, et l'équipe peut ajouter les siennes. */
const ESSAIS = new Set((process.env.COURRIELS_ESSAI ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
export const estEssai = (email: string): boolean => /@(example\.(com|net|org)|[^@]*\.(test|example))$/i.test(email) || ESSAIS.has(email.toLowerCase());

const regrouper = <T>(lignes: T[], cle: (l: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const l of lignes) {
    const k = cle(l);
    const deja = m.get(k);
    if (deja) deja.push(l); else m.set(k, [l]);
  }
  return m;
};

const enLecture = new WeakMap<object, Promise<SourcesLe>>();
/** Deux demandes au même instant n'en font qu'une : une page la posait deux fois. Rien n'est gardé ensuite. */
export function sourcesLe(client: Client): Promise<SourcesLe> {
  const deja = enLecture.get(client);
  if (deja) return deja;
  const lecture = client.lot.groupBy({ by: ["source"], where: { etat: "APPLIQUE" }, _max: { finLe: true } })
    .then((lignes) => new Map(lignes.flatMap((l) => (l._max.finLe ? [[l.source, l._max.finLe] as const] : []))))
    .finally(() => enLecture.delete(client));
  enLecture.set(client, lecture);
  return lecture;
}

/**
 * Quelles tables parlent de cette fiche ? Une seule question, au lieu de vingt.
 *
 * Neuf sociétés sur dix ne sont connues que par leur identité : leur page posait
 * vingt questions à la base pour vingt réponses vides. C'est ce qui occupait le
 * plus le serveur quand un robot en ouvre des milliers.
 *
 * On compte, sans s'arrêter à la première ligne : PostgreSQL passe ainsi toujours
 * par l'index, même dans une table qu'il n'a pas encore mesurée. Et seulement
 * pour une fiche seule : un paquet de deux cents a presque toujours un peu de tout.
 */
const PARLENT_D_UNE_SOCIETE = {
  retraits: `"RetraitDiffusion" WHERE "sujetType" = 'ENTREPRISE' AND "sujetCle" = $1`,
  etablissements: `"Etablissement" WHERE "entrepriseId" = $2`,
  exercices: `"ExerciceComptable" WHERE siren = $1`,
  comptes: `"CompteAnnuel" WHERE "entrepriseId" = $2`,
  annonces: `"PartieAnnonce" WHERE siren = $1`,
  evenements: `"Evenement" WHERE "entrepriseId" = $2`,
  procedures: `"ProcedureCollective" WHERE siren = $1`,
  relations: `"RelationActeur" WHERE ("versType" = 'ENTREPRISE' AND "versCle" = $1) OR ("deType" = 'ENTREPRISE' AND "deCle" = $1)`,
  faits: `"Fait" WHERE "sujetType" = 'ENTREPRISE' AND "sujetCle" = $1`,
  qualifications: `"Qualification" WHERE siren = $1`,
  rappels: `"RappelLien" WHERE "sujetType" = 'ENTREPRISE' AND "sujetCle" = $1`,
  decisions: `"DecisionJustice" WHERE "entrepriseId" = $2`,
  sanctions: `"DecisionAdministrative" WHERE siren = $1`,
  dossiers: `"Signalement" WHERE "entrepriseId" = $2`,
  canaux: `"CanalContact" WHERE siren = $1`,
  designations: `"DesignationMediateur" WHERE siren = $1`,
  questions: `"Verification" WHERE "sujetType" = 'ENTREPRISE' AND "sujetCle" = $1`,
};
const PARLENT_D_UN_SITE = {
  retraits: `"RetraitDiffusion" WHERE "sujetType" = 'BOUTIQUE' AND "sujetCle" = $1`,
  questions: `"Verification" WHERE "sujetType" IN ('DOMAINE', 'BOUTIQUE') AND "sujetCle" = $1`,
  relations: `"RelationActeur" WHERE "deType" = 'DOMAINE' AND "deCle" = $1`,
  canaux: `"CanalContact" WHERE domaine = $1`,
  designations: `"DesignationMediateur" WHERE domaine = $1`,
  conditions: `"VersionCgv" WHERE domaine = $1`,
  faits: `"Fait" WHERE "sujetType" IN ('DOMAINE', 'BOUTIQUE') AND "sujetCle" = $1`,
  dossiers: `"Signalement" WHERE "boutiqueId" = $2`,
  rappels: `"RappelLien" WHERE "sujetType" = 'DOMAINE' AND "sujetCle" = $1`,
};

async function quiParle<T extends string>(client: Client, tables: Record<T, string>, lignes: { cle: string; id: string }[]): Promise<(table: T) => boolean> {
  if (lignes.length !== 1) return () => true;
  const questions = Object.entries<string>(tables).map(([nom, ou]) => `(SELECT count(*) FROM ${ou}) > 0 AS "${nom}"`);
  const [r] = await client.$queryRawUnsafe<Record<T, boolean>[]>(`SELECT ${questions.join(", ")}`, lignes[0].cle, lignes[0].id);
  return (table) => r[table];
}

async function societesCitees(client: Client, sirens: Iterable<string>): Promise<Map<string, SocieteCitee>> {
  const liste = [...new Set(sirens)].filter((s) => /^\d{9}$/.test(s));
  if (liste.length === 0) return new Map();
  const [lignes, retraits, corrections] = await Promise.all([
    client.entreprise.findMany({ where: { siren: { in: liste } }, select: { siren: true, denomination: true, enseigne: true, slug: true, commune: true, etatAdministratif: true, dateCessation: true, categorieJuridique: true, sireneTraiteLe: true, syncSirene: true } }),
    restrictions(client, "ENTREPRISE", liste),
    // Une erreur corrigée sur la fiche d'une société l'est aussi partout où on la cite.
    client.fait.findMany({ where: { sujetType: "ENTREPRISE", sujetCle: { in: liste }, champ: { in: ["denomination", "enseigne", "etatAdministratif", "dateCessation"] }, source: "RECOURS_FRANCE", sourceRef: "correction", controle: "VALIDE", etat: { not: "RETIRE" }, remplaceLe: null } }),
  ]);
  const correctionsPar = regrouper(corrections, (c) => c.sujetCle);
  const corrigees = lignes.map((l) => ({ ...l, ...Object.fromEntries((correctionsPar.get(l.siren) ?? []).map((c) => [c.champ, c.champ === "dateCessation" ? new Date(String(c.valeur)) : c.valeur])) }));
  const connues = new Map<string, SocieteCitee>(corrigees.map((l) => [l.siren, { siren: l.siren, denomination: l.denomination, enseigne: retraits.get(l.siren)?.champs.has("enseigne") ? null : l.enseigne, slug: l.slug, commune: l.commune, active: l.etatAdministratif === "ACTIVE", cesseeLe: l.dateCessation, categorieJuridique: l.categorieJuridique, vueLe: l.sireneTraiteLe ?? l.syncSirene, retiree: retraits.get(l.siren)?.fiche ?? false }]));
  // Une opposition efface aussi la ligne : sans cette entrée, la société
  // passerait pour inconnue et son numéro resterait affiché chez les autres.
  for (const [siren, r] of retraits) if (r.fiche && !connues.has(siren)) connues.set(siren, { siren, denomination: "", enseigne: null, slug: "", commune: null, active: false, cesseeLe: null, categorieJuridique: null, vueLe: null, retiree: true });
  return connues;
}

const POSTES: Poste[] = ["chiffreAffaires", "margeBrute", "ebe", "resultatExploitation", "resultatNet", "totalBilan", "capitauxPropres", "tresorerie", "stocks", "creancesClients", "dettesFinancieres", "dettesFournisseurs", "bfr", "caf"];

export function versExercice(x: ExerciceComptable): Exercice {
  return {
    cloture: versJour(x.dateCloture)!, perimetre: x.perimetre, typeBilan: x.typeBilan, dureeMois: x.dureeMois, devise: x.devise, confidentialite: x.confidentialite,
    depotLe: versJour(x.depotLe), publicationLe: x.depotAnnule ? null : versJour(x.publicationLe), depotReference: x.depotAnnule ? null : x.depotReference, depotUrl: x.depotAnnule ? null : x.depotUrl,
    sourceMontants: x.sourceMontants, montantsLe: versJour(x.montantsLe),
    valeurs: Object.fromEntries(POSTES.flatMap((p) => (x[p as keyof ExerciceComptable] === null ? [] : [[p, Number(x[p as keyof ExerciceComptable])]]))),
    ...(x.ratios ? { ratios: x.ratios as Record<string, number> } : {}),
  };
}

/** Les groupes de comparaison utiles à des exercices : une seule lecture pour tout le paquet. */
async function groupesDe(client: Client, demandes: { naf: string | null; exercices: ExerciceComptable[] }[]): Promise<Map<string, GroupeCalcule[]>> {
  const cles = new Set<string>();
  for (const d of demandes) for (const x of d.exercices) { const g = groupeDe(d.naf, versExercice(x)); if (g) cles.add(g); }
  if (cles.size === 0) return new Map();
  const lignes = await client.comparaisonSecteur.findMany({ where: { groupe: { in: [...cles] } }, select: { groupe: true, indicateur: true, effectif: true, voisines: true, libelle: true } });
  return regrouper(lignes.map((l) => ({ ...l, voisines: l.voisines as unknown as Voisines })), (l) => l.groupe);
}

/** Les rappels dont la fiche officielle cite ce site ou cette société, et qui y figurent toujours. */
async function rappelsDe(client: Client, sujetType: "ENTREPRISE" | "DOMAINE", cles: string[]): Promise<Map<string, RappelProduit[]>> {
  const liens = await client.rappelLien.findMany({ where: { sujetType, sujetCle: { in: cles }, etat: "CONFIRMEE", rappel: { etat: "CONNU" } }, include: { rappel: true }, orderBy: [{ rappel: { publieLe: "desc" } }, { rappelRef: "asc" }] });
  return new Map([...regrouper(liens, (l) => l.sujetCle)].map(([cle, l]) => [cle, l.map((x) => x.rappel)]));
}

export async function chargerEntreprises(client: Client, sirens: string[]): Promise<Map<string, DonneesEntreprise>> {
  const lignes = await client.entreprise.findMany({
    where: { siren: { in: [...new Set(sirens)] } },
    include: { mediateur: true, boutiques: { select: { domaine: true, slug: true, nom: true, rattachementSource: true, rattachementLe: true, derniereActivite: true }, orderBy: { domaine: "asc" }, take: 30 } },
  });
  if (lignes.length === 0) return new Map();
  const cles = lignes.map((l) => l.siren);
  const ids = lignes.map((l) => l.id);
  // Une personne physique porte son propre nom : on ne dresse pas la liste de ses homonymes.
  const societes = lignes.filter((l) => l.categorieJuridique !== "1000");
  const parle = await quiParle(client, PARLENT_D_UNE_SOCIETE, lignes.map((l) => ({ cle: l.siren, id: l.id })));

  const [
    limites, etablissements, exercices, anciensComptes, annonces, anciensEvenements, procedures, toutesRelations, corrections, qualifications, rappels, decisions, sanctions, dossiers, homonymes, dates,
  ] = await Promise.all([
    parle("retraits") ? restrictions(client, "ENTREPRISE", cles) : new Map<string, Restrictions>(),
    !parle("etablissements") ? [] : client.$queryRawUnsafe<EtablissementBrut[]>(
      `SELECT * FROM (
         SELECT x."entrepriseId", x.siret, x."estSiege", x.enseigne, x.enseignes, x.adresse, x."codePostal", x.commune, x.actif, x."dateCreation", x."dateFermeture", x."statutDiffusion",
           row_number() OVER (PARTITION BY x."entrepriseId" ORDER BY x."estSiege" DESC, x.actif DESC, x."dateFermeture" DESC NULLS LAST, x.commune, x.siret) AS rang,
           (count(*) FILTER (WHERE x.actif) OVER (PARTITION BY x."entrepriseId"))::int AS ouverts, (count(*) FILTER (WHERE NOT x.actif) OVER (PARTITION BY x."entrepriseId"))::int AS fermes
         FROM "Etablissement" x WHERE x."entrepriseId" = ANY($1::text[])
       ) t WHERE rang <= ${ETABLISSEMENTS_MONTRES} ORDER BY t."entrepriseId", rang`,
      ids,
    ),
    !parle("exercices") ? [] : client.exerciceComptable.findMany({ where: { siren: { in: cles } }, orderBy: { dateCloture: "desc" } }),
    !parle("comptes") ? [] : client.compteAnnuel.findMany({ where: { entrepriseId: { in: ids } }, orderBy: { exercice: "desc" } }),
    !parle("annonces") ? [] : client.$queryRawUnsafe<AnnonceBrute[]>(
      `SELECT s.siren, t.* FROM unnest($1::text[]) AS s(siren) CROSS JOIN LATERAL (
         SELECT a.id, a.bulletin, a.numero, a."datePublication", a."typeAvis", a.famille, a.nature, a."dateEffet", a.tribunal, a."viseId", a.contenu, a.etat, a.url, p.role
         FROM "PartieAnnonce" p JOIN "AnnonceLegale" a ON a.id = p."annonceId" WHERE p.siren = s.siren ORDER BY a."datePublication" DESC, a.id DESC LIMIT ${ANNONCES_LUES}
       ) t`,
      cles,
    ),
    !parle("evenements") ? [] : client.evenement.findMany({ where: { entrepriseId: { in: ids } }, orderBy: { date: "desc" }, take: 60 * ids.length }),
    !parle("procedures") ? [] : client.procedureCollective.findMany({ where: { siren: { in: cles } }, orderBy: { derniereEtapeLe: "desc" } }),
    !parle("relations") ? [] : client.relationActeur.findMany({ where: { OR: [{ versType: "ENTREPRISE", versCle: { in: cles } }, { deType: "ENTREPRISE", deCle: { in: cles } }] } }),
    !parle("faits") ? [] : client.fait.findMany({ where: { sujetType: "ENTREPRISE", sujetCle: { in: cles }, remplaceLe: null, OR: [{ source: "RECOURS_FRANCE", sourceRef: "correction", controle: "VALIDE" }, { source: { in: ["RNE", "SIRENE"] }, etat: "CONNU", controle: { notIn: ["REFUSE", "EXPIRE"] } }] } }),
    !parle("qualifications") ? [] : client.qualification.findMany({ where: { siren: { in: cles }, etat: "CONNU" }, orderBy: [{ au: "desc" }, { nom: "asc" }] }),
    parle("rappels") ? rappelsDe(client, "ENTREPRISE", cles) : new Map<string, RappelProduit[]>(),
    !parle("decisions") ? [] : client.decisionJustice.findMany({ where: { entrepriseId: { in: ids } }, orderBy: { date: "desc" }, take: 25 * ids.length }),
    !parle("sanctions") ? [] : client.decisionAdministrative.findMany({ where: { siren: { in: cles }, rapprochement: "CONFIRMEE", controle: "VALIDE" }, orderBy: { publieeLe: "desc" } }),
    !parle("dossiers") ? [] : client.signalement.findMany({ where: { entrepriseId: { in: ids }, moderation: "PUBLIE" }, select: { ...CHAMPS_DOSSIER, entrepriseId: true }, orderBy: { creeLe: "desc" } }),
    societes.length === 0 ? [] : client.$queryRawUnsafe<{ pour: string; siren: string; denomination: string; commune: string | null; slug: string; active: boolean }[]>(
      `SELECT s.siren AS pour, h.* FROM unnest($1::text[], $2::text[]) AS s(siren, nom) CROSS JOIN LATERAL (
         SELECT * FROM (SELECT siren, denomination, commune, slug, "etatAdministratif" = 'ACTIVE' AS active FROM "Entreprise" WHERE denomination = s.nom AND siren <> s.siren LIMIT 200) t
         ORDER BY active DESC, siren LIMIT 4) h`,
      societes.map((l) => l.siren), societes.map((l) => l.denomination),
    ),
    sourcesLe(client),
  ]);

  // ── Les sites de ces sociétés ──────────────────────────────────────────────
  // Un site retiré n'est plus cité nulle part, pas même par la société qui le tient.
  const limitesDesSites = await restrictions(client, "BOUTIQUE", [...lignes.flatMap((l) => l.boutiques.map((b) => b.domaine)), ...toutesRelations.flatMap((r) => (r.deType === "DOMAINE" ? [r.deCle] : []))]);
  const montrable = (domaine: string) => !limitesDesSites.get(domaine)?.fiche;
  const relations = toutesRelations.filter((r) => r.deType !== "DOMAINE" || montrable(r.deCle));
  for (const l of lignes) l.boutiques = l.boutiques.filter((b) => montrable(b.domaine));
  const domainesDe = new Map<string, Set<string>>();
  // Un site ne donne ses contacts à une société que si elle le tient aujourd'hui,
  // et que c'est établi. Quitté, il reste dans son histoire ; supposé, il ne
  // servirait qu'à envoyer un client chez quelqu'un d'autre.
  const domainesTenus = new Map<string, Set<string>>();
  const deDomaine = relations.filter((r) => r.deType === "DOMAINE" && r.versType === "ENTREPRISE");
  const cite = new Set(deDomaine.map((r) => `${r.versCle}|${r.deCle}`));
  const tenu = new Set(deDomaine.filter((r) => !r.au && r.etat === "CONFIRMEE").map((r) => `${r.versCle}|${r.deCle}`));
  const quitte = new Set(deDomaine.filter((r) => r.au && !tenu.has(`${r.versCle}|${r.deCle}`)).map((r) => `${r.versCle}|${r.deCle}`));
  for (const l of lignes) {
    const siens = new Set(l.boutiques.map((b) => b.domaine));
    for (const r of deDomaine) if (r.versCle === l.siren) siens.add(r.deCle);
    domainesDe.set(l.siren, siens);
    const etablis = new Set(l.boutiques.filter((b) => RATTACHEMENTS_PROUVES.has(b.rattachementSource ?? "")).map((b) => b.domaine));
    domainesTenus.set(l.siren, new Set([...siens].filter((x) => tenu.has(`${l.siren}|${x}`) || (etablis.has(x) && !cite.has(`${l.siren}|${x}`)))));
  }
  const domaines = [...new Set([...domainesDe.values()].flatMap((s) => [...s]))];
  const quittes = [...new Set([...quitte].map((x) => x.split("|")[1]))];
  if (quittes.length) relations.push(...(await client.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: { in: quittes }, versType: "ENTREPRISE", versCle: { notIn: cles }, au: null, etat: "CONFIRMEE" } })));
  const cites = [...relations.flatMap((r) => [r.deType === "ENTREPRISE" ? r.deCle : "", r.versType === "ENTREPRISE" ? r.versCle : ""]), ...homonymes.map((h) => h.siren), ...corrections.flatMap((x) => (x.champ === "numero_double" ? [String(x.valeur)] : []))];
  const [canaux, toutesDesignations, faitsDesSites, boutiques, citees, groupes, sirets, enControle] = await Promise.all([
    !parle("canaux") && !domaines.length ? [] : client.canalContact.findMany({ where: { OR: [{ siren: { in: cles } }, ...(domaines.length ? [{ domaine: { in: domaines } }] : [])], remplaceLe: null }, orderBy: [{ domaine: "asc" }, { service: "asc" }, { type: "asc" }, { valeur: "asc" }] }),
    !parle("designations") && !domaines.length ? [] : designationsDe(client as Parameters<typeof designationsDe>[0], [{ siren: { in: cles } }, ...(domaines.length ? [{ domaine: { in: domaines } }] : [])]),
    domaines.length ? client.fait.findMany({ where: { sujetType: "DOMAINE", sujetCle: { in: domaines }, remplaceLe: null, etat: "CONNU", controle: { notIn: ["REFUSE", "EXPIRE"] } } }) : [],
    domaines.length ? client.boutique.findMany({ where: { domaine: { in: domaines } }, select: { domaine: true, slug: true } }) : [],
    societesCitees(client, cites),
    groupesDe(client, lignes.map((l) => ({ naf: l.naf, exercices: exercices.filter((x) => x.siren === l.siren) }))),
    restrictions(client, "ETABLISSEMENT", etablissements.map((x) => x.siret)),
    !parle("questions") && !domaines.length ? [] : questionsOuvertes(client, [{ sujetType: "ENTREPRISE", sujetCle: { in: cles } }, ...(domaines.length ? [{ sujetType: "DOMAINE" as const, sujetCle: { in: domaines } }] : [])]),
  ]);
  // Un contact masqué sur la page du site l'est aussi sur celle de la société.
  const contacts = canaux.filter((c) => montrable(c.domaine) && !limitesDesSites.get(c.domaine)?.champs.has(masqueDuContact(c.type)));
  const designations = toutesDesignations.filter((d) => montrable(d.domaine));

  const parEntreprise = <T extends { entrepriseId: string | null }>(l: T[]) => regrouper(l, (x) => x.entrepriseId ?? "");
  const parSiren = <T extends { siren: string | null }>(l: T[]) => regrouper(l, (x) => x.siren ?? "");
  const etablissementsPar = regrouper(etablissements, (x) => x.entrepriseId);
  const exercicesPar = parSiren(exercices);
  const comptesPar = parEntreprise(anciensComptes);
  const annoncesPar = parSiren(annonces);
  const evenementsPar = parEntreprise(anciensEvenements);
  const proceduresPar = parSiren(procedures);
  const relationsPar = new Map<string, RelationActeur[]>(cles.map((s) => [s, []]));
  const anciensDe = new Map<string, string[]>();
  for (const x of quitte) { const [s, dom] = x.split("|"); anciensDe.set(dom, [...(anciensDe.get(dom) ?? []), s]); }
  for (const r of relations) {
    const pour = new Set([r.versType === "ENTREPRISE" ? r.versCle : "", r.deType === "ENTREPRISE" ? r.deCle : "", ...(r.deType === "DOMAINE" && !r.au ? (anciensDe.get(r.deCle) ?? []) : [])]);
    for (const s of pour) relationsPar.get(s)?.push(r);
  }
  const correctionsPar = regrouper(corrections.filter((x) => x.source === "RECOURS_FRANCE"), (x) => x.sujetCle);
  const registrePar = regrouper(corrections.filter((x) => x.source !== "RECOURS_FRANCE"), (x) => x.sujetCle);
  const qualificationsPar = parSiren(qualifications);
  const decisionsPar = parEntreprise(decisions);
  const sanctionsPar = parSiren(sanctions);
  const dossiersPar = parEntreprise(dossiers);
  const homonymesPar = regrouper(homonymes, (x) => x.pour);
  const boutiquePar = new Map(boutiques.map((b) => [b.domaine, b]));

  return new Map(lignes.map((e) => {
    const siens = domainesDe.get(e.siren)!;
    const tenus = domainesTenus.get(e.siren)!;
    const sesExercices = exercicesPar.get(e.siren) ?? [];
    const sesGroupes = new Set(sesExercices.map((x) => groupeDe(e.naf, versExercice(x))));
    return [e.siren, {
      e,
      restrictions: limites.get(e.siren) ?? LIBRE,
      origine: { signalements: dossiersPar.get(e.id)?.length ?? 0, decisions: decisionsPar.get(e.id)?.length ?? 0, comptes: comptesPar.get(e.id)?.length ?? 0, evenements: evenementsPar.get(e.id)?.length ?? 0, rattachee: true },
      etablissements: etablissementsPar.get(e.id) ?? [],
      siretsMasques: new Set([...sirets].filter(([, r]) => r.fiche || r.adresse).map(([s]) => s)),
      exercices: sesExercices,
      anciensComptes: comptesPar.get(e.id) ?? [],
      annonces: annoncesPar.get(e.siren) ?? [],
      anciensEvenements: evenementsPar.get(e.id) ?? [],
      procedures: proceduresPar.get(e.siren) ?? [],
      relations: relationsPar.get(e.siren) ?? [],
      canaux: contacts.filter((c) => (c.siren === e.siren && !quitte.has(`${e.siren}|${c.domaine}`)) || (c.siren === null && tenus.has(c.domaine))),
      designations: designations.filter((d) => (d.siren === e.siren && !quitte.has(`${e.siren}|${d.domaine}`)) || (d.siren === "" && tenus.has(d.domaine))),
      faitsDesSites: faitsDesSites.filter((f) => tenus.has(f.sujetCle)),
      corrections: correctionsPar.get(e.siren) ?? [],
      faitsDuRegistre: registrePar.get(e.siren) ?? [],
      enControle: enControle.filter((v) => (v.sujetType === "ENTREPRISE" ? v.sujetCle === e.siren : siens.has(v.sujetCle))),
      qualifications: qualificationsPar.get(e.siren) ?? [],
      rappels: rappels.get(e.siren) ?? [],
      decisions: decisionsPar.get(e.id) ?? [],
      sanctions: sanctionsPar.get(e.siren) ?? [],
      dossiers: (dossiersPar.get(e.id) ?? []).filter((d) => !estEssai(d.email)),
      groupes: [...sesGroupes].flatMap((g) => (g ? (groupes.get(g) ?? []) : [])),
      homonymes: homonymesPar.get(e.siren) ?? [],
      boutiques: new Map([...siens].flatMap((d) => (boutiquePar.has(d) ? [[d, boutiquePar.get(d)!] as const] : []))),
      societes: citees,
      sourcesLe: dates,
    }];
  }));
}

/** La vente publiée au BODACC qui explique qu'un site ait changé de mains. */
async function cessionsEntre(client: Client, sirens: string[]): Promise<DonneesBoutique["cessions"]> {
  const ventes = await client.relationActeur.findMany({ where: { deType: "ENTREPRISE", deCle: { in: sirens }, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: { in: sirens }, etat: "CONFIRMEE", source: "BODACC" } });
  if (ventes.length === 0) return [];
  const annonces = new Map((await client.annonceLegale.findMany({ where: { id: { in: ventes.map((v) => v.sourceRef) } }, select: { id: true, datePublication: true } })).map((a) => [a.id, a.datePublication]));
  return ventes.map((v) => ({ de: v.versCle, a: v.deCle, le: v.du, annonce: v.sourceRef, url: v.urlSource, publieeLe: annonces.get(v.sourceRef) ?? null }));
}

export async function chargerBoutiques(client: Client, domaines: string[]): Promise<Map<string, DonneesBoutique>> {
  const lignes = await client.boutique.findMany({ where: { domaine: { in: [...new Set(domaines)] } }, include: { entreprise: { include: { mediateur: true } } } });
  if (lignes.length === 0) return new Map();
  const cles = lignes.map((l) => l.domaine);
  const parle = await quiParle(client, PARLENT_D_UN_SITE, lignes.map((l) => ({ cle: l.domaine, id: l.id })));
  const [limites, enControle, relations, canaux, designations, conditions, faits, dossiers] = await Promise.all([
    parle("retraits") ? restrictions(client, "BOUTIQUE", cles) : new Map<string, Restrictions>(),
    !parle("questions") ? [] : questionsOuvertes(client, [{ sujetType: { in: ["DOMAINE", "BOUTIQUE"] }, sujetCle: { in: cles } }]),
    !parle("relations") ? [] : client.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: { in: cles }, versType: "ENTREPRISE" } }),
    !parle("canaux") ? [] : client.canalContact.findMany({ where: { domaine: { in: cles }, remplaceLe: null }, orderBy: [{ service: "asc" }, { type: "asc" }, { valeur: "asc" }] }),
    !parle("designations") ? [] : designationsDe(client as Parameters<typeof designationsDe>[0], [{ domaine: { in: cles } }]),
    !parle("conditions") ? [] : client.versionCgv.findMany({ where: { domaine: { in: cles }, remplaceLe: null } }),
    !parle("faits") ? [] : client.fait.findMany({ where: { sujetType: { in: ["DOMAINE", "BOUTIQUE"] }, sujetCle: { in: cles }, remplaceLe: null, etat: "CONNU", controle: { notIn: ["REFUSE", "EXPIRE"] } } }),
    !parle("dossiers") ? [] : client.signalement.findMany({ where: { boutiqueId: { in: lignes.map((l) => l.id) }, moderation: "PUBLIE" }, select: { ...CHAMPS_DOSSIER, boutiqueId: true }, orderBy: { creeLe: "desc" } }),
  ]);
  const sirens = [...new Set([...relations.map((r) => r.versCle), ...lignes.flatMap((l) => (l.entreprise ? [l.entreprise.siren] : []))])];
  const [societes, limitesDesSocietes, cessions, procedures, rappels, dates] = await Promise.all([
    societesCitees(client, sirens),
    restrictions(client, "ENTREPRISE", sirens),
    relations.some((r) => r.au) ? cessionsEntre(client, sirens) : [],
    sirens.length ? client.procedureCollective.findMany({ where: { siren: { in: sirens } }, orderBy: { derniereEtapeLe: "desc" } }) : [],
    parle("rappels") ? rappelsDe(client, "DOMAINE", cles) : new Map<string, RappelProduit[]>(),
    sourcesLe(client),
  ]);
  const relationsPar = regrouper(relations, (r) => r.deCle);
  const canauxPar = regrouper(canaux, (c) => c.domaine);
  const designationsPar = regrouper(designations, (d) => d.domaine);
  const conditionsPar = regrouper(conditions, (c) => c.domaine);
  const faitsPar = regrouper(faits, (f) => f.sujetCle);
  const dossiersPar = regrouper(dossiers, (d) => d.boutiqueId ?? "");

  return new Map(lignes.map((b) => {
    const siens = new Set([...(relationsPar.get(b.domaine) ?? []).map((r) => r.versCle), ...(b.entreprise ? [b.entreprise.siren] : [])]);
    // Ce que la société qui tient le site a fait masquer ne reparaît pas ici.
    const tenants = [...(relationsPar.get(b.domaine) ?? []).filter((r) => r.etat === "CONFIRMEE" && !r.au && !["HEBERGEUR", "PAIEMENT", "PRESTATAIRE"].includes(r.role)).map((r) => r.versCle), ...(b.entreprise ? [b.entreprise.siren] : [])];
    const sesFaits = faitsPar.get(b.domaine) ?? [];
    return [b.domaine, {
      b,
      restrictions: limites.get(b.domaine) ?? LIBRE,
      origine: { signalements: dossiersPar.get(b.id)?.length ?? 0, decisions: 0, comptes: 0, evenements: 0, rattachee: b.entrepriseId !== null },
      relations: relationsPar.get(b.domaine) ?? [],
      canaux: (canauxPar.get(b.domaine) ?? []).filter((c) => !tenants.some((s) => limitesDesSocietes.get(s)?.champs.has(masqueDuContact(c.type)))),
      designations: designationsPar.get(b.domaine) ?? [],
      conditions: conditionsPar.get(b.domaine) ?? [],
      faits: sesFaits.filter((f) => f.sujetType === "DOMAINE" && f.source === "SITE"),
      enControle: enControle.filter((v) => v.sujetCle === b.domaine),
      cessions: cessions.filter((c) => siens.has(c.de) && siens.has(c.a)),
      procedures: procedures.filter((p) => siens.has(p.siren)),
      rappels: rappels.get(b.domaine) ?? [],
      dossiers: (dossiersPar.get(b.id) ?? []).filter((d) => !estEssai(d.email)),
      societes,
      sourcesLe: dates,
    }];
  }));
}
