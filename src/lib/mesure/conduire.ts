/**
 * Préparer, lancer et arrêter un essai (docs/seo/PROTOCOLE.md).
 *
 * La liste et la graine sont figées avant le départ. Rien ne permet de refaire
 * un tirage sous le même nom, ni d'y ajouter une fiche après coup : un groupe
 * qu'on retouche en regardant les résultats ne prouve plus rien.
 */
import type { PrismaClient } from "@prisma/client";
import type { Client } from "../faits/retraits";
import { versJour } from "../dates";
import { PARTITIONS } from "../publication/commun";
import { deciderPublication, politiqueActive, servicesRendus } from "../publication/decider";
import { VARIANTES } from "../publication/essai";
import { composer } from "../publication/reconstruire";
import { identifiantDe } from "./adresses";
import { DUREES } from "./comptages";
import { connuesDeGoogle } from "./connues";
import type { Technique } from "./decisions";
import { tirer, tirerPanel, type Affectee, type Candidate, type Equilibre } from "./tirage";

const PAQUET = 200;
const JOUR_MS = 86_400_000;

// ── Les fiches qui peuvent participer ────────────────────────────────────────

export type Vivier = {
  candidates: Candidate[];
  /** Déjà dans l'index au dernier relevé : le panel qui surveille les pertes en vient. */
  indexees: Candidate[];
  /** Proposées, mais absentes de tous nos relevés de Google. */
  nouvelles: Candidate[];
  /** Laissées dehors : sans les ajouts, leur page ne rendrait plus aucun service. */
  sansServiceSeules: number;
};
export type OptionsVivier = { maintenant?: Date; sansHistorique?: boolean; clics?: Map<string, number>; surPaquet?: (faites: number, total: number) => void };

export async function chargerVivier(client: Client, o: OptionsVivier = {}): Promise<Vivier> {
  const maintenant = o.maintenant ?? new Date();
  const comptes = `EXISTS (SELECT 1 FROM "ExerciceComptable" x WHERE x.siren = e.siren) AS comptes`;
  const annee = `coalesce(extract(year FROM e."dateImmatriculation"), 0)::int AS annee`;
  const lignes = await client.$queryRawUnsafe<Omit<Candidate, "impressions" | "clics">[]>(
    `SELECT f.type::text AS type, f.cle, f.chemin, f.secteur, f.departement, f.anneau, ${annee}, ${comptes} FROM "FichePublique" f JOIN "Entreprise" e ON e.siren = f.cle WHERE f.type = 'ENTREPRISE' AND f.indexable
     UNION ALL SELECT f.type::text, f.cle, f.chemin, f.secteur, f.departement, f.anneau, ${annee}, ${comptes} FROM "FichePublique" f JOIN "Boutique" b ON b.domaine = f.cle LEFT JOIN "Entreprise" e ON e.id = b."entrepriseId" WHERE f.type = 'BOUTIQUE' AND f.indexable`,
  );
  const connues = o.sansHistorique ? null : await connuesDeGoogle(client);
  const [anciennes, indexees, nouvelles]: Candidate[][] = [[], [], []];
  for (const l of lignes) {
    const c = connues?.get(identifiantDe(l.chemin));
    const candidate: Candidate = { ...l, impressions: c?.impressions ?? 0, clics: o.clics?.get(l.chemin) ?? null };
    if (connues && (!c || c.jamaisVue)) { nouvelles.push(candidate); continue; }
    anciennes.push(candidate);
    if (c?.indexee) indexees.push(candidate);
  }
  // Le groupe témoin garde la page d'avant les ajouts. Si elle n'avait plus rien
  // à dire, on comparerait une bonne page à une page vide : elle ne participe pas.
  const candidates: Candidate[] = [];
  const contexte = { politique: politiqueActive(), maintenant, ouverture: PARTITIONS };
  for (const type of ["ENTREPRISE", "BOUTIQUE"] as const) {
    const siennes = anciennes.filter((c) => c.type === type);
    for (let i = 0; i < siennes.length; i += PAQUET) {
      const lot = siennes.slice(i, i + PAQUET);
      const nues = await composer(client, type, lot.map((c) => c.cle), maintenant, VARIANTES.A);
      for (const c of lot) {
        const f = nues.get(c.cle);
        if (f && deciderPublication(f, contexte).etat === "INDEXABLE" && servicesRendus(f.contenu, versJour(maintenant)!).length) candidates.push(c);
      }
      o.surPaquet?.(i + lot.length, siennes.length);
    }
  }
  return { candidates, indexees, nouvelles, sansServiceSeules: anciennes.length - candidates.length };
}

// ── Préparer ─────────────────────────────────────────────────────────────────

/** Liens d'une fiche à une autre, d'un groupe (ligne) vers un groupe (colonne). « hors » : fiche qui ne participe pas. */
export type MatriceLiens = Record<string, Record<string, number>>;
export type Reglages = {
  taille: number; panel: number; politique: string; sansHistorique: boolean;
  vivier: { candidates: number; indexees: number; nouvelles: number; sansServiceSeules: number };
  grappes: number; laissees: number; equilibre: Equilibre; liens: MatriceLiens | null;
  /** Le départ s'est fait sans relevé d'indexation préalable. */
  sansReleve?: boolean;
};
export type OptionsPreparation = OptionsVivier & { graine: string; taille?: number; panel?: number; grappe?: number; liens?: (affectees: Affectee[]) => MatriceLiens };

export const NOM_VALIDE = /^[a-z0-9][a-z0-9-]{2,39}$/;

async function ecrireAffectations(client: Client, essai: string, affectees: Affectee[]): Promise<void> {
  for (let i = 0; i < affectees.length; i += 5_000) {
    await client.$executeRawUnsafe(
      `INSERT INTO "AffectationEssai" (essai, type, cle, groupe, grappe, strate, panel) SELECT $1, x.type::"TypeFiche", x.cle, x.groupe, x.grappe, x.strate, x.panel FROM jsonb_to_recordset($2::jsonb) AS x(type text, cle text, groupe text, grappe text, strate text, panel boolean)`,
      essai, JSON.stringify(affectees.slice(i, i + 5_000).map(({ chemin: _, ...a }) => a)),
    );
  }
}

export async function preparerEssai(client: PrismaClient, nom: string, o: OptionsPreparation): Promise<{ reglages: Reglages; affectees: Affectee[] }> {
  if (!NOM_VALIDE.test(nom)) throw new Error("Le nom d’un essai s’écrit en minuscules, chiffres et tirets : « janvier-2027 ».");
  if (await client.essai.findUnique({ where: { nom }, select: { nom: true } })) throw new Error(`L’essai « ${nom} » est déjà tiré, et un tirage ne se refait pas. Choisissez un autre nom.`);
  // Une commande lancée sans les réglages du site jugerait les fiches selon une autre règle que lui.
  const autres = await client.fichePublique.count({ where: { type: { not: "ANNUAIRE" }, indexable: true, politique: { not: politiqueActive() } } });
  if (autres > (await client.fichePublique.count({ where: { type: { not: "ANNUAIRE" }, indexable: true } })) / 2) throw new Error(`Les fiches en base ont été décidées avec une autre règle que « ${politiqueActive()} ». Donnez à cette commande le même REGLE_INDEXATION que le site.`);
  const vivier = await chargerVivier(client, o);
  if (!vivier.candidates.length) throw new Error(vivier.nouvelles.length ? "Aucune fiche proposée n’est connue de Google dans nos relevés. Importez un export de la Search Console, ou relancez avec --sans-historique." : "Aucune fiche ne peut participer.");
  // Le panel des pertes d'abord : il doit rester en dehors de l'essai.
  const surveillees = tirerPanel(vivier.indexees, "P", o.panel ?? 400, o.graine);
  const dehors = new Set(surveillees.map((a) => a.type + a.cle));
  const { affectees, equilibre, grappes, laissees } = tirer(vivier.candidates.filter((c) => !dehors.has(c.type + c.cle)), o);
  const toutes = [...affectees, ...surveillees, ...tirerPanel(vivier.nouvelles, "N", o.panel ?? 400, o.graine)];
  const reglages: Reglages = {
    taille: affectees.length, panel: o.panel ?? 400, politique: politiqueActive(), sansHistorique: Boolean(o.sansHistorique),
    vivier: { candidates: vivier.candidates.length, indexees: vivier.indexees.length, nouvelles: vivier.nouvelles.length, sansServiceSeules: vivier.sansServiceSeules },
    grappes, laissees, equilibre, liens: o.liens?.(toutes) ?? null,
  };
  await client.$transaction(async (tx) => {
    await tx.essai.create({ data: { nom, graine: o.graine, reglages } });
    await ecrireAffectations(tx, nom, toutes);
  }, { timeout: 120_000, maxWait: 10_000 });
  return { reglages, affectees: toutes };
}

/** Le panel des fiches nouvelles, quand elles n'arrivent qu'après le départ. Une seule fois : ensuite, il est figé comme les autres. */
export async function completerNouvelles(client: PrismaClient, nom: string): Promise<number> {
  const essai = await client.essai.findUniqueOrThrow({ where: { nom } });
  if (!essai.departLe) throw new Error("L’essai n’est pas parti : les fiches nouvelles se tirent avec lui.");
  if (await client.affectationEssai.count({ where: { essai: nom, groupe: "N" } })) throw new Error("Le panel des fiches nouvelles est déjà tiré.");
  const lignes = await client.$queryRawUnsafe<Omit<Candidate, "impressions" | "clics" | "annee" | "comptes">[]>(
    `SELECT f.type::text AS type, f.cle, f.chemin, f.secteur, f.departement, f.anneau FROM "FichePublique" f WHERE f.type IN ('ENTREPRISE', 'BOUTIQUE') AND f.indexable AND f."premiereEligibiliteLe" > $1
     AND NOT EXISTS (SELECT 1 FROM "AffectationEssai" a WHERE a.essai = $2 AND a.type = f.type AND a.cle = f.cle)`, essai.departLe, nom,
  );
  const connues = await connuesDeGoogle(client);
  const nouvelles = tirerPanel(lignes.filter((l) => { const c = connues.get(identifiantDe(l.chemin)); return !c || c.jamaisVue; }).map((l) => ({ ...l, impressions: 0, annee: 0, comptes: false, clics: null })), "N", (essai.reglages as Reglages).panel, essai.graine);
  await ecrireAffectations(client, nom, nouvelles);
  return nouvelles.length;
}

// ── Lancer, arrêter ──────────────────────────────────────────────────────────

/**
 * Tous les groupes se refont ensemble, même ceux dont la page ne change pas. Si
 * le site a été mis à jour depuis leur dernière composition, tous en portent la
 * trace le même jour, et pas seulement deux d'entre eux.
 */
async function toucherGroupes(tx: Client, nom: string, raison: string): Promise<number> {
  return tx.$executeRawUnsafe(`INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe") SELECT a.type, a.cle, $2, 15, now() FROM "AffectationEssai" a WHERE a.essai = $1 ON CONFLICT (type, cle) DO UPDATE SET raison = EXCLUDED.raison, priorite = least("FicheTouchee".priorite, 15), "prisLe" = NULL`, nom, raison);
}

/** Jours avant le départ pendant lesquels un relevé compte comme l'état initial. */
export const RELEVE_INITIAL_JOURS = 45;

export async function demarrerEssai(client: PrismaClient, nom: string, o: { maintenant?: Date; sansReleve?: boolean } = {}): Promise<{ touchees: number; departLe: Date }> {
  const maintenant = o.maintenant ?? new Date();
  const essai = await client.essai.findUnique({ where: { nom } });
  if (!essai) throw new Error(`L’essai « ${nom} » n’existe pas : préparez-le d’abord.`);
  if (essai.departLe) throw new Error(essai.arreteLe ? `L’essai « ${nom} » est terminé.` : `L’essai « ${nom} » est déjà parti le ${versJour(essai.departLe)}.`);
  const autre = await client.essai.findFirst({ where: { departLe: { not: null }, arreteLe: null }, select: { nom: true } });
  if (autre) throw new Error(`L’essai « ${autre.nom} » est en cours. Un seul à la fois : arrêtez-le d’abord.`);
  const [{ n }] = await client.$queryRawUnsafe<{ n: number }[]>(
    `SELECT count(DISTINCT m.chemin)::int AS n FROM "AffectationEssai" a JOIN "FichePublique" f ON f.type = a.type AND f.cle = a.cle JOIN "MesureIndexation" m ON m.chemin = f.chemin WHERE a.essai = $1 AND a.panel AND m."mesureeLe" BETWEEN $2 AND $3`,
    nom, new Date(maintenant.getTime() - RELEVE_INITIAL_JOURS * JOUR_MS), maintenant,
  );
  if (!n && !o.sansReleve) throw new Error("Aucun relevé d’indexation avant le départ : on ne saura pas dire ce qui a été gagné ou perdu. Faites d’abord « npm run mesure:google -- inspecter », ou relancez avec --sans-releve.");
  const [technique, fiches] = await Promise.all([etatTechnique(client, new Date(maintenant.getTime() - 14 * JOUR_MS), maintenant), decompteFiches(client)]);
  const touchees = await client.$transaction(async (tx) => {
    // La condition garde la porte : deux commandes lancées ensemble ne partent pas deux fois.
    const partis = await tx.essai.updateMany({ where: { nom, departLe: null }, data: { departLe: maintenant, initial: { technique, fiches }, reglages: { ...(essai.reglages as Reglages), sansReleve: !n } } });
    if (!partis.count) throw new Error("L’essai vient d’être lancé par une autre commande.");
    return toucherGroupes(tx, nom, "départ d’un essai");
  }, { timeout: 60_000 });
  return { touchees, departLe: maintenant };
}

/** Toutes les fiches retrouvent la page complète à la prochaine reconstruction. */
export async function arreterEssai(client: PrismaClient, nom: string, motif: string, maintenant = new Date()): Promise<{ touchees: number }> {
  if (!motif.trim()) throw new Error("Dites pourquoi l’essai s’arrête : cette phrase reste avec ses résultats.");
  return client.$transaction(async (tx) => {
    const { count } = await tx.essai.updateMany({ where: { nom, departLe: { not: null }, arreteLe: null }, data: { arreteLe: maintenant, motifArret: motif.trim().slice(0, 300) } });
    if (!count) throw new Error(`L’essai « ${nom} » n’est pas en cours.`);
    return { touchees: await toucherGroupes(tx, nom, "fin d’un essai") };
  }, { timeout: 60_000 });
}

// ── L'état du site ───────────────────────────────────────────────────────────

/** Pages servies, erreurs et durée, sur une période. */
export async function etatTechnique(client: Client, du: Date, au: Date): Promise<Technique> {
  const lignes = await client.$queryRawUnsafe<{ nom: string; detail: string; n: number }[]>(
    `SELECT nom, detail, sum(nombre)::float8 AS n FROM "EvenementAgrege" WHERE nom IN ('page', 'duree') AND jour BETWEEN $1::date AND $2::date GROUP BY nom, detail`, du, au,
  );
  const [{ jours }] = await client.$queryRawUnsafe<{ jours: number }[]>(`SELECT count(DISTINCT jour)::int AS jours FROM "EvenementAgrege" WHERE nom = 'page' AND jour BETWEEN $1::date AND $2::date`, du, au);
  const pages = lignes.filter((l) => l.nom === "page");
  const durees = new Map(lignes.filter((l) => l.nom === "duree").map((l) => [l.detail, l.n]));
  const total = [...durees.values()].reduce((a, b) => a + b, 0);
  let [cumul, p95]: [number, number | null] = [0, null];
  if (total) for (const d of [...DUREES.map(String), "plus"]) {
    cumul += durees.get(d) ?? 0;
    if (cumul >= 0.95 * total) { p95 = d === "plus" ? 2 * DUREES.at(-1)! : Number(d); break; }
  }
  return { pages: pages.reduce((a, l) => a + l.n, 0), erreurs: pages.filter((l) => l.detail === "5xx").reduce((a, l) => a + l.n, 0), p95, jours };
}

export type Decompte = { proposees: number; avecService: number; enSursis: number };
/** Ce qui est proposé à Google aujourd'hui, compté dans la base et non estimé. */
export async function decompteFiches(client: Client): Promise<Decompte> {
  const [l] = await client.$queryRawUnsafe<Decompte[]>(
    `SELECT count(*) FILTER (WHERE indexable)::int AS proposees, count(*) FILTER (WHERE indexable AND cardinality(services) > 0)::int AS "avecService", count(*) FILTER (WHERE indexable AND "sursisJusquau" IS NOT NULL)::int AS "enSursis" FROM "FichePublique" WHERE type <> 'ANNUAIRE'`,
  );
  return l;
}

/**
 * Une photo par jour : combien de pages sont proposées, par genre et par groupe.
 * Les listes de l'annuaire ont leur propre genre : ce ne sont pas des fiches.
 *
 * Sans elle, on saurait où on en est mais jamais d'où l'on vient. Refaite le même
 * jour, elle remplace la précédente.
 */
export async function photographier(client: Client, maintenant = new Date()): Promise<void> {
  await client.$executeRawUnsafe(
    `INSERT INTO "EvenementAgrege" (jour, nom, famille, detail, groupe, nombre)
     SELECT $1::date, 'photo', lower(f.type::text), x.detail, x.groupe, count(*) FROM "FichePublique" f
       LEFT JOIN "Essai" e ON e."departLe" IS NOT NULL AND e."arreteLe" IS NULL
       LEFT JOIN "AffectationEssai" a ON a.essai = e.nom AND a.type = f.type AND a.cle = f.cle
       CROSS JOIN LATERAL (VALUES ('proposees', '', f.indexable), ('avec-service', '', f.indexable AND cardinality(f.services) > 0), ('proposees', a.groupe, f.indexable AND a.groupe IS NOT NULL)) AS x(detail, groupe, garder)
     WHERE x.garder GROUP BY 2, 3, 4, 5
     ON CONFLICT (jour, nom, famille, detail, groupe) DO UPDATE SET nombre = EXCLUDED.nombre`, maintenant,
  );
}
