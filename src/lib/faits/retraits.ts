/**
 * Retirer, et que cela tienne.
 *
 * Supprimer une fiche ne suffisait pas : l'import suivant la recréait, et rien
 * ne disait pourquoi elle avait disparu. Un retrait est désormais une décision
 * enregistrée, que tout le reste consulte : l'import refuse de recréer, la page
 * répond 404, un retour à une version antérieure la réapplique.
 *
 * Il ne garde que le numéro concerné et le motif : ni nom, ni adresse.
 */
import type { OrigineRetrait, PorteeRetrait, Prisma, PrismaClient, TypeSujet } from "@prisma/client";
import { adressePostale } from "../format";
import { citantes } from "../publication/anneau";
import { noterPurge } from "../publication/versions";
import { fichesNommant } from "./nommantes";

export type Client = PrismaClient | Prisma.TransactionClient;

export type DemandeRetrait = {
  type: Extract<TypeSujet, "ENTREPRISE" | "BOUTIQUE" | "ETABLISSEMENT">;
  /** SIREN, SIRET ou domaine. */
  cle: string;
  portee?: PorteeRetrait;
  champ?: string;
  origine: OrigineRetrait;
  motif: string;
  auteur?: string | null;
  /** Date de la décision à la source : une donnée plus ancienne ne pourra pas l'annuler. */
  effetLe?: Date;
};

/** Un retrait venu de Sirene ne se pose ni ne se lève à la main. */
export const ORIGINES_A_LA_MAIN = ["OPPOSITION", "RECTIFICATION", "MODERATION"] as const satisfies OrigineRetrait[];
/** Ce qui peut disparaître seul d'une fiche, le reste restant en ligne. */
export const CHAMPS_MASQUABLES = [
  { champ: "email", libelle: "Les adresses e-mail" }, { champ: "telephone", libelle: "Les numéros de téléphone" }, { champ: "contact", libelle: "Les autres contacts" },
  { champ: "enseigne", libelle: "Les noms commerciaux" }, { champ: "denomination", libelle: "Les anciens noms" }, { champ: "activite", libelle: "L’activité déclarée" }, { champ: "effectif", libelle: "L’effectif" }, { champ: "capital", libelle: "Le capital" },
  { champ: "comptes", libelle: "Les comptes" }, { champ: "conditions", libelle: "Les conditions de vente" },
] as const;

/**
 * Applique un retrait, note les pages à effacer du cache et rend leurs adresses.
 *
 * La plupart des retraits viennent d'un import de nuit, que personne ne regarde :
 * la demande d'effacement part donc d'ici, pas de celui qui appelle.
 */
export async function retirer(client: Client, d: DemandeRetrait): Promise<string[]> {
  const chemins = await appliquerRetrait(client, d);
  await noterPurge(client, chemins, { urgent: true });
  return chemins;
}

async function appliquerRetrait(client: Client, d: DemandeRetrait): Promise<string[]> {
  const portee = d.portee ?? "FICHE";
  const champ = d.champ ?? "";
  const cles = { sujetType: d.type, sujetCle: d.cle, portee, champ, origine: d.origine };
  const effetLe = d.effetLe ?? new Date();
  await client.retraitDiffusion.upsert({
    where: { sujetType_sujetCle_portee_champ_origine: cles },
    create: { ...cles, motif: d.motif, auteur: d.auteur ?? null, effetLe },
    update: { motif: d.motif, auteur: d.auteur ?? null, effetLe, poseLe: new Date(), leveLe: null, leveMotif: null },
  });
  const chemins = await cheminsDe(client, d.type, d.cle);
  if (portee !== "FICHE") {
    for (const f of d.type === "ETABLISSEMENT" ? [{ type: "ENTREPRISE" as const, cle: d.cle.slice(0, 9) }] : await fichesLiees(client, d.type, d.cle)) await toucher(client, f.type, f.cle, "retrait", 0);
    return chemins;
  }
  // Les fiches voisines qui la proposaient en lien, tant que sa place est connue.
  if (d.type !== "ETABLISSEMENT") chemins.push(...(await citantes(client, d.type, d.cle)));
  if (d.type === "ENTREPRISE") {
    await effacerPublication(client, "ENTREPRISE", d.cle);
    chemins.push(...(await toucherCitantes(client, d.cle, "retrait d’une société citée")));
    // Droit d'opposition : la ligne elle-même disparaît. Les dossiers des
    // consommateurs survivent, leur lien vers la fiche est simplement coupé.
    if (d.origine === "SIRENE" || d.origine === "OPPOSITION") await client.entreprise.deleteMany({ where: { siren: d.cle } });
  } else if (d.type === "BOUTIQUE") {
    await effacerPublication(client, "BOUTIQUE", d.cle);
    chemins.push(...(await toucherTenants(client, d.cle, "retrait d’un site cité")));
  } else {
    await toucher(client, "ENTREPRISE", d.cle.slice(0, 9), "retrait d’un établissement", 0);
  }
  // Une sélection de l'accueil ou d'un secteur ne la montre plus non plus.
  if (chemins.length) await client.selectionFiches.deleteMany({ where: { chemin: { in: cheminsPropres(d, chemins) } } });
  return [...new Set(chemins)];
}

/** Le chemin du sujet lui-même : les autres pages citées restent en place. */
function cheminsPropres(d: DemandeRetrait, chemins: string[]): string[] {
  return d.type === "ENTREPRISE" ? chemins.filter((c) => c.endsWith(`-${d.cle}`)) : d.type === "BOUTIQUE" ? chemins.slice(0, 1) : [];
}

async function effacerPublication(client: Client, type: "ENTREPRISE" | "BOUTIQUE", cle: string) {
  await client.fichePublique.deleteMany({ where: { type, cle } });
  await client.versionFiche.deleteMany({ where: { type, cle } });
}

async function cheminsDe(client: Client, type: DemandeRetrait["type"], cle: string): Promise<string[]> {
  if (type === "BOUTIQUE") {
    const b = await client.boutique.findUnique({ where: { domaine: cle }, select: { slug: true, entreprise: { select: { slug: true } } } });
    return b ? [`/boutiques/${b.slug}`, ...(b.entreprise ? [`/entreprises/${b.entreprise.slug}`] : [])] : [];
  }
  const e = await client.entreprise.findUnique({ where: { siren: cle.slice(0, 9) }, select: { slug: true, boutiques: { select: { slug: true } } } });
  return e ? [`/entreprises/${e.slug}`, ...e.boutiques.map((b) => `/boutiques/${b.slug}`)] : [];
}

/** La société et ses sites : ils montrent les mêmes contacts, un masque posé sur l'un vaut pour les autres. */
export async function fichesLiees(client: Client, type: "ENTREPRISE" | "BOUTIQUE", cle: string): Promise<{ type: "ENTREPRISE" | "BOUTIQUE"; cle: string }[]> {
  const [relations, boutiques] = await Promise.all([
    client.relationActeur.findMany({ where: { deType: "DOMAINE", versType: "ENTREPRISE", etat: "CONFIRMEE", au: null, role: { notIn: ["HEBERGEUR", "PAIEMENT", "PRESTATAIRE"] }, ...(type === "BOUTIQUE" ? { deCle: cle } : { versCle: cle }) }, select: { deCle: true, versCle: true } }),
    client.boutique.findMany({ where: type === "BOUTIQUE" ? { domaine: cle } : { entreprise: { siren: cle } }, select: { domaine: true, entreprise: { select: { siren: true } } } }),
  ]);
  const autres = type === "BOUTIQUE" ? [...relations.map((r) => r.versCle), ...boutiques.flatMap((b) => (b.entreprise ? [b.entreprise.siren] : []))] : [...relations.map((r) => r.deCle), ...boutiques.map((b) => b.domaine)];
  const autre = type === "BOUTIQUE" ? ("ENTREPRISE" as const) : ("BOUTIQUE" as const);
  return [{ type, cle }, ...[...new Set(autres)].map((c) => ({ type: autre, cle: c }))];
}

/** Les sociétés dont la fiche nomme un site : celle qui le tient, celles qui l'ont tenu. Rend leurs adresses. */
async function toucherTenants(client: Client, domaine: string, raison: string): Promise<string[]> {
  const relations = await client.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: domaine, versType: "ENTREPRISE" }, select: { versCle: true } });
  const societes = await client.entreprise.findMany({ where: { OR: [{ boutiques: { some: { domaine } } }, { siren: { in: relations.map((r) => r.versCle) } }] }, select: { siren: true, slug: true } });
  await refaireAussitot(client, societes.map((s) => ({ type: "ENTREPRISE" as const, cle: s.siren })), raison);
  return societes.map((s) => `/entreprises/${s.slug}`);
}

/**
 * En tête de file, et sans leur résumé d'ici là : dans les listes, il peut dire
 * « Vendeur : … » ou « Vend sur … ». La page, elle, est déjà recomposée à la lecture.
 */
async function refaireAussitot(client: Client, fiches: { type: "ENTREPRISE" | "BOUTIQUE"; cle: string }[], raison: string): Promise<void> {
  for (const f of fiches) await toucher(client, f.type, f.cle, raison, 0);
  for (const type of ["ENTREPRISE", "BOUTIQUE"] as const) await client.fichePublique.updateMany({ where: { type, cle: { in: fiches.filter((f) => f.type === type).map((f) => f.cle) } }, data: { resume: null } });
}

/** Le masque qui cache un contact de ce type. */
export const masqueDuContact = (type: string): string => (type === "EMAIL" ? "email" : type === "TELEPHONE" ? "telephone" : "contact");

/**
 * Les fiches qui nomment une société : ses boutiques, celles qui lui ont vendu
 * ou acheté une activité ou un site, ses homonymes, son second numéro. Elles
 * passent en tête de file ; rend leurs adresses.
 */
async function toucherCitantes(client: Client, siren: string, raison: string): Promise<string[]> {
  const [nommantes, relations, homonymes, doubles] = await Promise.all([
    fichesNommant(client, [siren]),
    // Sans regarder le rôle ni l'état : pour un retrait, mieux vaut une page refaite de trop.
    client.relationActeur.findMany({ where: { OR: [{ versType: "ENTREPRISE", versCle: siren }, { deType: "ENTREPRISE", deCle: siren }] }, select: { deType: true, deCle: true, versCle: true } }),
    client.$queryRawUnsafe<{ siren: string }[]>(
      `SELECT h.siren FROM "Entreprise" e JOIN "Entreprise" h ON h.denomination = e.denomination AND h.siren <> e.siren LEFT JOIN "FichePublique" f ON f.type = 'ENTREPRISE' AND f.cle = h.siren WHERE e.siren = $1 ORDER BY f.cle IS NULL, h.siren LIMIT 200`, siren),
    client.fait.findMany({ where: { champ: "numero_double", sourceRef: siren, remplaceLe: null }, select: { sujetCle: true } }),
  ]);
  const cles = (type: string) => nommantes.filter((n) => n.type === type).map((n) => n.cle);
  const domaines = new Set([...cles("BOUTIQUE"), ...relations.flatMap((r) => (r.deType === "DOMAINE" ? [r.deCle] : []))]);
  const sirens = new Set([...cles("ENTREPRISE"), ...relations.flatMap((r) => (r.deType === "ENTREPRISE" ? [r.deCle, r.versCle] : [])), ...homonymes.map((h) => h.siren), ...doubles.map((x) => x.sujetCle)]);
  sirens.delete(siren);
  const [liees, societes] = await Promise.all([
    client.boutique.findMany({ where: { domaine: { in: [...domaines] } }, select: { domaine: true, slug: true } }),
    client.entreprise.findMany({ where: { siren: { in: [...sirens] } }, select: { siren: true, slug: true } }),
  ]);
  await refaireAussitot(client, [...liees.map((b) => ({ type: "BOUTIQUE" as const, cle: b.domaine })), ...societes.map((s) => ({ type: "ENTREPRISE" as const, cle: s.siren }))], raison);
  return [...liees.map((b) => `/boutiques/${b.slug}`), ...societes.map((s) => `/entreprises/${s.slug}`)];
}

/** Lève un retrait. L'origine doit être celle qui l'a posé : on ne lève pas une opposition parce que Sirene a changé d'avis. */
export async function lever(client: Client, d: Pick<DemandeRetrait, "type" | "cle" | "origine" | "portee" | "champ">, motif: string): Promise<boolean> {
  const { count } = await client.retraitDiffusion.updateMany({
    where: { sujetType: d.type, sujetCle: d.cle, origine: d.origine, portee: d.portee ?? "FICHE", champ: d.champ ?? "", leveLe: null },
    data: { leveLe: new Date(), leveMotif: motif },
  });
  if (count === 0) return false;
  const chemins = await cheminsDe(client, d.type, d.cle);
  if (d.type !== "ETABLISSEMENT") for (const f of await fichesLiees(client, d.type, d.cle)) await toucher(client, f.type, f.cle, "retrait levé", 10);
  // Les pages qui avaient cessé de la nommer peuvent la nommer de nouveau, et la sienne répondait « introuvable ».
  if (d.type === "ENTREPRISE" && (d.portee ?? "FICHE") === "FICHE") chemins.push(...(await toucherCitantes(client, d.cle, "retrait levé")));
  if (d.type === "BOUTIQUE" && (d.portee ?? "FICHE") === "FICHE") chemins.push(...(await toucherTenants(client, d.cle, "retrait levé")));
  await noterPurge(client, chemins, { urgent: true });
  return true;
}

export type Restrictions = { fiche: boolean; adresse: boolean; champs: Set<string>; origines: Set<OrigineRetrait> };
export const LIBRE: Restrictions = { fiche: false, adresse: false, champs: new Set(), origines: new Set() };

/** Retraits actifs d'un ensemble de sujets, en une requête. */
export async function restrictions(client: Pick<PrismaClient, "retraitDiffusion">, type: TypeSujet, cles: string[]): Promise<Map<string, Restrictions>> {
  const carte = new Map<string, Restrictions>();
  if (cles.length === 0) return carte;
  const lignes = await client.retraitDiffusion.findMany({
    where: { sujetType: type, sujetCle: { in: [...new Set(cles)] }, leveLe: null },
    select: { sujetCle: true, portee: true, champ: true, origine: true },
  });
  for (const l of lignes) {
    const r = carte.get(l.sujetCle) ?? { fiche: false, adresse: false, champs: new Set<string>(), origines: new Set<OrigineRetrait>() };
    if (l.portee === "FICHE") r.fiche = true;
    if (l.portee === "ADRESSE") r.adresse = true;
    if (l.portee === "CHAMP") r.champs.add(l.champ);
    r.origines.add(l.origine);
    carte.set(l.sujetCle, r);
  }
  return carte;
}

/**
 * Une ligne de la base, telle qu'on a le droit de la montrer hors de sa fiche :
 * dans la recherche, les suggestions, un courrier. Rien si elle s'est retirée.
 */
export function masquer<T extends { enseigne?: string | null; adresseSiege?: string | null; codePostal?: string | null }>(ligne: T, r: Restrictions | undefined): T | null {
  if (!r) return ligne;
  if (r.fiche) return null;
  return { ...ligne, ...(r.champs.has("enseigne") ? { enseigne: null } : {}), ...(r.adresse ? { adresseSiege: null, codePostal: null } : {}) };
}

/** L'adresse à écrire sur un courrier, sauf si la société a obtenu qu'on ne la montre plus. */
export async function adresseMontrable(client: Client, e: { siren: string; adresseSiege: string | null; codePostal: string | null; commune: string | null } | null): Promise<string | null> {
  if (!e) return null;
  return (await restrictions(client, "ENTREPRISE", [e.siren])).get(e.siren)?.adresse ? null : adressePostale(e);
}

/** Une fiche retirée ne reparaît pas, même si un import a recréé la ligne. */
export async function estRetiree(client: Client, type: TypeSujet, cle: string): Promise<boolean> {
  return (await restrictions(client, type, [cle])).get(cle)?.fiche ?? false;
}

/**
 * Inscrit une fiche dans la file de reconstruction.
 *
 * Une fiche déjà en attente n'y est pas inscrite deux fois ; elle prend la
 * priorité la plus forte des deux demandes. `prisLe` est effacé : si la fiche
 * change pendant qu'on la reconstruit, elle repassera.
 */
export async function toucher(client: Client, type: "ENTREPRISE" | "BOUTIQUE", cle: string, raison: string, priorite = 50, lotId: string | null = null) {
  await client.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "lotId", "creeLe") VALUES ($1::"TypeFiche", $2, $3, $4, $5, now())
     ON CONFLICT (type, cle) DO UPDATE SET raison = CASE WHEN EXCLUDED.priorite <= "FicheTouchee".priorite THEN EXCLUDED.raison ELSE "FicheTouchee".raison END,
       priorite = least("FicheTouchee".priorite, EXCLUDED.priorite), "lotId" = coalesce(EXCLUDED."lotId", "FicheTouchee"."lotId"), "prisLe" = NULL`,
    type, cle, raison, priorite, lotId,
  );
}
