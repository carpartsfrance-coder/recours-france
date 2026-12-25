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
import { citantes } from "../publication/anneau";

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

/** Applique un retrait et rend les adresses à purger du cache. */
export async function retirer(client: Client, d: DemandeRetrait): Promise<string[]> {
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
    await toucher(client, d.type === "BOUTIQUE" ? "BOUTIQUE" : "ENTREPRISE", d.type === "ETABLISSEMENT" ? d.cle.slice(0, 9) : d.cle, "retrait", 0);
    return chemins;
  }
  // Les fiches voisines qui la proposaient en lien, tant que sa place est connue.
  if (d.type !== "ETABLISSEMENT") chemins.push(...(await citantes(client, d.type, d.cle)));
  if (d.type === "ENTREPRISE") {
    await effacerPublication(client, "ENTREPRISE", d.cle);
    // Les fiches qui la nomment se recomposent aussitôt : ses boutiques, et les
    // sociétés qui lui ont vendu ou acheté une activité.
    const [boutiques, relations] = await Promise.all([
      client.boutique.findMany({ where: { entreprise: { siren: d.cle } }, select: { domaine: true } }),
      client.relationActeur.findMany({ where: { OR: [{ versType: "ENTREPRISE", versCle: d.cle }, { deType: "ENTREPRISE", deCle: d.cle }] }, select: { deType: true, deCle: true, versCle: true } }),
    ]);
    const domaines = new Set([...boutiques.map((b) => b.domaine), ...relations.flatMap((r) => (r.deType === "DOMAINE" ? [r.deCle] : []))]);
    const liees = await client.boutique.findMany({ where: { domaine: { in: [...domaines] } }, select: { domaine: true, slug: true } });
    for (const b of liees) await toucher(client, "BOUTIQUE", b.domaine, "retrait de la société", 0);
    const sirens = new Set(relations.flatMap((r) => (r.deType === "ENTREPRISE" ? [r.deCle, r.versCle] : [])));
    sirens.delete(d.cle);
    const societes = await client.entreprise.findMany({ where: { siren: { in: [...sirens] } }, select: { siren: true, slug: true } });
    for (const s of societes) await toucher(client, "ENTREPRISE", s.siren, "retrait d’une société citée", 0);
    chemins.push(...liees.map((b) => `/boutiques/${b.slug}`), ...societes.map((s) => `/entreprises/${s.slug}`));
    // Droit d'opposition : la ligne elle-même disparaît. Les dossiers des
    // consommateurs survivent, leur lien vers la fiche est simplement coupé.
    if (d.origine === "SIRENE" || d.origine === "OPPOSITION") await client.entreprise.deleteMany({ where: { siren: d.cle } });
  } else if (d.type === "BOUTIQUE") {
    await effacerPublication(client, "BOUTIQUE", d.cle);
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

/** Lève un retrait. L'origine doit être celle qui l'a posé : on ne lève pas une opposition parce que Sirene a changé d'avis. */
export async function lever(client: Client, d: Pick<DemandeRetrait, "type" | "cle" | "origine" | "portee" | "champ">, motif: string): Promise<boolean> {
  const { count } = await client.retraitDiffusion.updateMany({
    where: { sujetType: d.type, sujetCle: d.cle, origine: d.origine, portee: d.portee ?? "FICHE", champ: d.champ ?? "", leveLe: null },
    data: { leveLe: new Date(), leveMotif: motif },
  });
  if (count && d.type !== "ETABLISSEMENT") await toucher(client, d.type, d.cle, "retrait levé", 10);
  return count > 0;
}

export type Restrictions = { fiche: boolean; adresse: boolean; champs: Set<string>; origines: Set<OrigineRetrait> };
export const LIBRE: Restrictions = { fiche: false, adresse: false, champs: new Set(), origines: new Set() };

/** Retraits actifs d'un ensemble de sujets, en une requête. */
export async function restrictions(client: Client, type: TypeSujet, cles: string[]): Promise<Map<string, Restrictions>> {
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
