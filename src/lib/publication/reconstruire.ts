/**
 * Recomposer les fiches touchées, et elles seules.
 *
 * Les imports, le robot, la modération et les échéances inscrivent dans une file
 * les fiches concernées. Ce travail les recompose par paquets, compare avec ce
 * qui est en ligne, et prépare une publication. Une fiche dont rien d'utile n'a
 * changé garde sa version et sa date : seules ses dates de contrôle avancent.
 *
 * Une société sans service n'est pas enregistrée : sa page se compose à la
 * lecture. La base ne garde que ce qui est, ou a été, proposé aux moteurs.
 */
import type { PrismaClient } from "@prisma/client";
import { avecVerrou } from "../collecte/verrou";
import { ANCIEN_NOM_UTILE_ANS } from "../connecteurs/sirene-historique";
import type { Client } from "../faits/retraits";
import { reglage } from "../options";
import { chargerBoutiques, chargerEntreprises, sourcesLe, type DonneesBoutique, type DonneesEntreprise } from "./charger";
import { composerBoutique } from "./composer-boutique";
import { composerEntreprise } from "./composer-entreprise";
import { deciderPublication, ouvertureActive, politiqueActive, type Contexte, type Decision, type Politique, type Precedente } from "./decider";
import { toucherDesaccords, variantesDe, type Variante } from "./essai";
import { versJson } from "./ligne";
import { activer, ecrirePubliques, noterPurge } from "./versions";
import type { FicheComposee } from "./types";

export type TypeSuivi = "ENTREPRISE" | "BOUTIQUE";
export type CleFiche = { type: TypeSuivi; cle: string };

const PAQUET = 200;
const PAR_PUBLICATION = reglage("FICHES_PAR_PUBLICATION", 5_000, { min: 1 });
/** Une journée ne doit pas retirer plus de cinq pour cent des fiches proposées sans qu'une personne l'ait vu. */
const SORTIES_MAX_POURCENT = 5;
const SORTIES_TOUJOURS_ADMISES = 50;

// ── Sources en panne ─────────────────────────────────────────────────────────

/** Au-delà de ces durées sans lot appliqué, une source est considérée en panne. */
const FRAICHEUR_JOURS: Record<string, { lots: string[]; jours: number }> = {
  BODACC: { lots: ["bodacc"], jours: 10 },
  INPI: { lots: ["comptes-inpi"], jours: 200 },
  RGE: { lots: ["rge"], jours: 45 },
  RAPPELCONSO: { lots: ["rappelconso"], jours: 45 },
};

export async function sourcesEnPanne(client: Client, maintenant: Date): Promise<Set<string>> {
  // La dernière visite se lit au bout de son index. La chercher parmi tous les
  // sites connus relisait 185 000 lignes à chaque fiche ouverte.
  const [dernier, visite] = await Promise.all([sourcesLe(client), client.domaineWeb.findFirst({ where: { dernierPassageLe: { not: null } }, orderBy: { dernierPassageLe: "desc" }, select: { dernierPassageLe: true } })]);
  const vieux = (d: Date | null | undefined, jours: number) => Boolean(d) && maintenant.getTime() - d!.getTime() > jours * 86_400_000;
  const pannes = new Set<string>();
  // Une source qui n'a jamais servi n'est pas en panne : elle n'est pas branchée.
  for (const [nom, { lots: noms, jours }] of Object.entries(FRAICHEUR_JOURS)) {
    const dates = noms.map((n) => dernier.get(n)).filter((d): d is Date => Boolean(d));
    if (dates.length && vieux(new Date(Math.max(...dates.map((d) => d.getTime()))), jours)) pannes.add(nom);
  }
  if (vieux(visite?.dernierPassageLe, 21)) pannes.add("SITE");
  return pannes;
}

export async function contexteCourant(client: Client, maintenant = new Date(), politique: Politique = politiqueActive()): Promise<Contexte> {
  return { politique, maintenant, ouverture: ouvertureActive(), sourcesEnPanne: await sourcesEnPanne(client, maintenant), heriter: true };
}

// ── Composer ─────────────────────────────────────────────────────────────────

/** `variante` impose un groupe à toutes : le tirage d'un essai regarde ce que chaque fiche deviendrait dans le groupe témoin. */
export async function composer(client: Client, type: TypeSuivi, cles: string[], maintenant: Date, variante?: Variante): Promise<Map<string, FicheComposee>> {
  const [donnees, variantes] = await Promise.all([type === "ENTREPRISE" ? chargerEntreprises(client, cles) : chargerBoutiques(client, cles), variante ? new Map<string, Variante>() : variantesDe(client, type, cles)]);
  const fiches = new Map<string, FicheComposee>();
  for (const [cle, d] of donnees as Map<string, DonneesEntreprise | DonneesBoutique>) {
    const v = variante ?? variantes.get(cle);
    const faire = (enrichie?: boolean) => ("e" in d ? composerEntreprise(d, maintenant, enrichie) : composerBoutique(d, maintenant, enrichie));
    const f = faire(v?.enrichie);
    if (v?.enrichie === false) f.empreinteComplete = faire().empreinte;
    fiches.set(cle, v?.liee === false ? { ...f, liee: false } : f);
  }
  return fiches;
}

export type EnLigne = Precedente & { motifs: string[]; versionId: string | null; chemin: string; liee: boolean };
export async function precedentes(client: Client, type: TypeSuivi, cles: string[]): Promise<Map<string, EnLigne>> {
  const lignes = await client.fichePublique.findMany({ where: { type, cle: { in: cles } }, select: { cle: true, chemin: true, etat: true, numero: true, empreinte: true, empreinteComplete: true, modifieeLe: true, politique: true, sursisJusquau: true, sourcesDecisives: true, motifs: true, versionId: true, liee: true } });
  return new Map(lignes.map((l) => [l.cle, l]));
}

// ── La file ──────────────────────────────────────────────────────────────────

export type Bilan = {
  lues: number; nouvelles: number; modifiees: number; revues: number; sansService: number; absentes: number; entrees: number; sorties: number;
  motifs: Record<string, number>; publications: { id: string; etat: string; fiches: number; entrees: number; sorties: number }[]; dureeMs: number;
};
type Brouillon = { id: string | null; fiches: number; modifiees: number; entrees: number; sorties: number; retraits: number; motifs: Record<string, number>; exemples: Record<string, string[]> };
const brouillon = (): Brouillon => ({ id: null, fiches: 0, modifiees: 0, entrees: 0, sorties: 0, retraits: 0, motifs: {}, exemples: {} });

/**
 * Fiches dont une date arrive à terme : un contact à revérifier, un sursis fini.
 * Et, par sécurité, celles dont un dossier a changé sans que la fiche ait suivi,
 * ou dont l'état ne correspond plus à leur groupe d'essai.
 */
export async function toucherEcheances(client: Client, maintenant: Date): Promise<number> {
  await toucherDesaccords(client);
  await client.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe")
     SELECT DISTINCT x.type::"TypeFiche", x.cle, 'dossier modifié', 5, now() FROM "Signalement" s
       LEFT JOIN "Boutique" b ON b.id = s."boutiqueId" LEFT JOIN "Entreprise" e ON e.id = coalesce(s."entrepriseId", b."entrepriseId")
       CROSS JOIN LATERAL (VALUES ('ENTREPRISE', e.siren), ('BOUTIQUE', b.domaine)) AS x(type, cle)
       LEFT JOIN "FichePublique" f ON f.type = x.type::"TypeFiche" AND f.cle = x.cle
     WHERE x.cle IS NOT NULL AND s."majLe" > now() - interval '3 days' AND s."majLe" > coalesce(f."decideeLe", '-infinity') ON CONFLICT (type, cle) DO NOTHING`,
  );
  return client.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe") SELECT type, cle, 'échéance', 60, now() FROM "FichePublique" WHERE type <> 'ANNUAIRE' AND ("revoirLe" <= $1 OR "sursisJusquau" <= $1) ON CONFLICT (type, cle) DO NOTHING`, maintenant,
  );
}

/** Une exécution coupée au milieu laisse des versions sans page : elles repartent dans la file. */
async function reprendreAbandonnees(client: PrismaClient): Promise<void> {
  const abandonnees = await client.publication.findMany({ where: { etat: "PREPAREE" }, select: { id: true } });
  for (const { id } of abandonnees) {
    await client.$transaction([
      client.$executeRawUnsafe(`INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe") SELECT type, cle, 'reprise', 40, now() FROM "VersionFiche" WHERE "publicationId" = $1 ON CONFLICT (type, cle) DO NOTHING`, id),
      client.versionFiche.deleteMany({ where: { publicationId: id } }),
      client.publication.update({ where: { id }, data: { etat: "ANNULEE", annuleeLe: new Date(), motifs: { interrompue: true } } }),
    ]);
  }
  await client.ficheTouchee.updateMany({ where: { prisLe: { not: null } }, data: { prisLe: null } });
}

export type OptionsReconstruction = { limite?: number; maintenant?: Date; politique?: Politique; surPaquet?: (b: Bilan) => void };

export async function reconstruire(client: PrismaClient, o: OptionsReconstruction = {}): Promise<Bilan> {
  return avecVerrou(client, "publication:reconstruire", async (verrou) => {
    const debut = Date.now();
    const maintenant = o.maintenant ?? new Date();
    await reprendreAbandonnees(client);
    await toucherEcheances(client, maintenant);
    const contexte = await contexteCourant(client, maintenant, o.politique);
    const bilan: Bilan = { lues: 0, nouvelles: 0, modifiees: 0, revues: 0, sansService: 0, absentes: 0, entrees: 0, sorties: 0, motifs: {}, publications: [], dureeMs: 0 };
    let lot = brouillon();
    const publier = async () => {
      if (lot.id) bilan.publications.push(await conclure(client, lot));
      lot = brouillon();
    };
    for (let tour = 0; bilan.lues < (o.limite ?? Infinity); tour++) {
      await verrou.prolonger();
      const prisLe = new Date();
      const pris = await client.$queryRawUnsafe<CleFiche[]>(
        // Un tour sur cinq prend les plus anciennes demandes : sans cela, les
        // fiches peu urgentes attendraient tant qu'il en arrive d'urgentes.
        `WITH pris AS (SELECT type, cle FROM "FicheTouchee" WHERE "prisLe" IS NULL ORDER BY ${tour % 5 === 4 ? "" : "priorite, "}"creeLe" LIMIT $1 FOR UPDATE SKIP LOCKED)
         UPDATE "FicheTouchee" f SET "prisLe" = $2 FROM pris WHERE f.type = pris.type AND f.cle = pris.cle RETURNING f.type::text AS type, f.cle`,
        Math.min(PAQUET, (o.limite ?? Infinity) - bilan.lues), prisLe,
      );
      if (pris.length === 0) break;
      for (const type of ["ENTREPRISE", "BOUTIQUE"] as const) {
        const cles = pris.filter((p) => p.type === type).map((p) => p.cle);
        if (cles.length) await traiter(client, type, cles, contexte, lot, bilan, prisLe);
      }
      bilan.lues += pris.length;
      bilan.dureeMs = Date.now() - debut;
      o.surPaquet?.(bilan);
      if (lot.fiches >= PAR_PUBLICATION) await publier();
    }
    await publier();
    bilan.dureeMs = Date.now() - debut;
    return bilan;
  }, 1_800);
}

type Travail = { cle: string; fiche: FicheComposee; decision: Decision; avant: EnLigne | null; dejaVersion: number };

async function traiter(client: PrismaClient, type: TypeSuivi, cles: string[], contexte: Contexte, lot: Brouillon, bilan: Bilan, prisLe: Date) {
  const [fiches, enLigne, versions] = await Promise.all([
    composer(client, type, cles, contexte.maintenant), precedentes(client, type, cles),
    client.versionFiche.groupBy({ by: ["cle"], where: { type, cle: { in: cles } }, _max: { numero: true } }),
  ]);
  const dernier = new Map(versions.map((v) => [v.cle, v._max.numero ?? 0]));
  const changees: Travail[] = [];
  const revues: Travail[] = [];
  const effacees: string[] = [];
  for (const cle of cles) {
    const fiche = fiches.get(cle) ?? null;
    const avant = enLigne.get(cle) ?? null;
    const decision = deciderPublication(fiche, { ...contexte, precedente: avant });
    for (const m of decision.motifs) bilan.motifs[m] = (bilan.motifs[m] ?? 0) + 1;
    if (!fiche || decision.etat === "RETIREE") {
      bilan.absentes++;
      if (avant || dernier.has(cle)) effacees.push(cle);
      continue;
    }
    if (decision.etat === "CONSULTABLE" && !avant) { bilan.sansService++; continue; }
    const t = { cle, fiche, decision, avant, dejaVersion: dernier.get(cle) ?? 0 };
    if (avant && decision.version === avant.numero && avant.versionId) revues.push(t);
    else changees.push(t);
  }

  const entrees = changees.filter((t) => t.decision.etat === "INDEXABLE" && t.avant?.etat !== "INDEXABLE");
  const sorties = changees.filter((t) => t.decision.etat !== "INDEXABLE" && t.avant?.etat === "INDEXABLE");
  await client.$transaction(async (tx) => {
    if (changees.length) {
      if (!lot.id) lot.id = (await tx.publication.create({ data: { raison: "file", politique: contexte.politique }, select: { id: true } })).id;
      // En un seul paramètre : deux cents fiches passées champ par champ
      // prenaient plus de temps que leur composition.
      const versions = changees.map((t) => {
        const numero = Math.max(t.decision.version, t.dejaVersion + 1);
        return { cle: t.cle, numero, empreinte: t.fiche.empreinte, ...versJson(t.fiche, { ...t.decision, version: numero }) };
      });
      await tx.$executeRawUnsafe(
        `INSERT INTO "VersionFiche" (id, type, cle, numero, contenu, empreinte, decision, "publicationId", "creeLe")
         SELECT gen_random_uuid()::text, $1::"TypeFiche", s.cle, s.numero, s.contenu, s.empreinte, s.decision, $2, now() FROM jsonb_to_recordset($3::jsonb) AS s(cle text, numero int, contenu jsonb, empreinte text, decision jsonb)`,
        type, lot.id, JSON.stringify(versions),
      );
    }
    if (revues.length) await mettreAJour(tx, revues);
    if (effacees.length) {
      const parties = await tx.fichePublique.findMany({ where: { type, cle: { in: effacees } }, select: { chemin: true } });
      await tx.fichePublique.deleteMany({ where: { type, cle: { in: effacees } } });
      await tx.versionFiche.deleteMany({ where: { type, cle: { in: effacees } } });
      await noterPurge(tx, parties.map((x) => x.chemin));
      lot.retraits += parties.length;
    }
    // Une demande arrivée pendant la composition a effacé `prisLe` : elle reste.
    await tx.ficheTouchee.deleteMany({ where: { type, cle: { in: cles }, prisLe } });
  }, { timeout: 60_000, maxWait: 20_000 });

  bilan.nouvelles += changees.filter((t) => !t.avant).length;
  bilan.modifiees += changees.filter((t) => t.avant).length;
  bilan.revues += revues.length;
  bilan.entrees += entrees.length;
  bilan.sorties += sorties.length;
  lot.fiches += changees.length;
  lot.modifiees += changees.filter((t) => t.avant).length;
  lot.entrees += entrees.length;
  lot.sorties += sorties.length;
  for (const [sens, liste] of [["entree", entrees], ["sortie", sorties]] as const) {
    for (const t of liste) for (const m of t.decision.motifs) {
      const cle = `${sens}:${m}`;
      lot.motifs[cle] = (lot.motifs[cle] ?? 0) + 1;
      if ((lot.exemples[cle] ??= []).length < 10) lot.exemples[cle].push(t.fiche.contenu.chemin);
    }
  }
}

/** Même contenu utile : la version reste, ses dates de contrôle avancent. */
async function mettreAJour(tx: Client, liste: Travail[]) {
  const lignes = liste.map((t) => ({ id: t.avant!.versionId, ...versJson(t.fiche, t.decision) }));
  await tx.$executeRawUnsafe(`UPDATE "VersionFiche" v SET contenu = s.contenu, decision = s.decision FROM jsonb_to_recordset($1::jsonb) AS s(id text, contenu jsonb, decision jsonb) WHERE v.id = s.id`, JSON.stringify(lignes));
  await ecrirePubliques(tx, `v.id = ANY($1::text[])`, lignes.map((l) => l.id));
  // Les liens vers d'autres fiches ne sont pas dans le contenu : la fiche « n'a pas changé », sa page si.
  await noterPurge(tx, liste.filter((t) => t.avant!.liee !== (t.fiche.liee !== false)).map((t) => t.fiche.contenu.chemin));
}

/** Contrôle la variation, puis met en ligne ou bloque. */
async function conclure(client: PrismaClient, lot: Brouillon): Promise<Bilan["publications"][number]> {
  const id = lot.id!;
  const [proposees, veille] = await Promise.all([
    client.fichePublique.count({ where: { indexable: true } }),
    client.publication.aggregate({ where: { etat: "ACTIVE", activeeLe: { gt: new Date(Date.now() - 86_400_000) } }, _sum: { sorties: true } }),
  ]);
  const cumul = lot.sorties + (veille._sum.sorties ?? 0);
  const seuil = Math.max(SORTIES_TOUJOURS_ADMISES, Math.floor((proposees * SORTIES_MAX_POURCENT) / 100));
  const bloquee = lot.sorties > 0 && cumul > seuil;
  const alerte = bloquee ? `${cumul} sorties en un jour, pour un seuil de ${seuil}` : lot.entrees > Math.max(1_000, proposees * 0.2) && proposees > 0 ? `${lot.entrees} entrées d’un coup` : null;
  await client.publication.update({ where: { id }, data: { etat: bloquee ? "BLOQUEE" : "PREPAREE", fiches: lot.fiches, modifiees: lot.modifiees, entrees: lot.entrees, sorties: lot.sorties, retraits: lot.retraits, motifs: { compte: lot.motifs, exemples: lot.exemples, alerte } } });
  if (!bloquee) await activer(client, id);
  if (alerte) console.warn(`Publication ${id} : ${alerte}.${bloquee ? " Rien n’a été mis en ligne : relisez-la avec « npm run publication -- voir " + id + " »." : ""}`);
  return { id, etat: bloquee ? "BLOQUEE" : "ACTIVE", fiches: lot.fiches, entrees: lot.entrees, sorties: lot.sorties };
}

/**
 * Une seule fiche, tout de suite : un dossier vient d'être publié, une demande
 * acceptée, une correction validée. Rend les adresses à effacer du cache.
 */
export async function rafraichirFiche(client: PrismaClient, type: TypeSuivi, cle: string, maintenant = new Date()): Promise<string[]> {
  const contexte = await contexteCourant(client, maintenant);
  const [fiche, avant] = await Promise.all([composer(client, type, [cle], maintenant).then((m) => m.get(cle) ?? null), precedentes(client, type, [cle]).then((m) => m.get(cle) ?? null)]);
  const decision = deciderPublication(fiche, { ...contexte, precedente: avant });
  return client.$transaction(async (tx) => {
    if (!fiche || decision.etat === "RETIREE") {
      await tx.fichePublique.deleteMany({ where: { type, cle } });
      await tx.versionFiche.deleteMany({ where: { type, cle } });
      return [avant?.chemin, fiche?.contenu.chemin].filter((c): c is string => Boolean(c));
    }
    if (decision.etat === "CONSULTABLE" && !avant) return [fiche.contenu.chemin];
    if (avant?.versionId && decision.version === avant.numero) {
      await mettreAJour(tx, [{ cle, fiche, decision, avant, dejaVersion: avant.numero }]);
      return [fiche.contenu.chemin];
    }
    const dernier = await tx.versionFiche.aggregate({ where: { type, cle }, _max: { numero: true } });
    const numero = Math.max(decision.version, (dernier._max.numero ?? 0) + 1);
    const v = await tx.versionFiche.create({ data: { type, cle, numero, empreinte: fiche.empreinte, ...versJson(fiche, { ...decision, version: numero }) }, select: { id: true } });
    const ecrites = await ecrirePubliques(tx, `v.id = $1`, v.id);
    return ecrites.flatMap((e) => [e.chemin, e.ancien]).filter((c): c is string => Boolean(c));
  }, { timeout: 30_000, maxWait: 10_000 });
}

// ── Première construction ────────────────────────────────────────────────────

/** Toutes les sociétés dont on sait autre chose que l'identité. */
export const SOCIETES_AVEC_FAITS = `
  SELECT p.siren FROM "PartieAnnonce" p UNION SELECT siren FROM "ExerciceComptable" UNION SELECT siren FROM "ProcedureCollective" UNION SELECT siren FROM "Qualification"
  UNION SELECT siren FROM "CanalContact" WHERE siren IS NOT NULL UNION SELECT "sujetCle" FROM "RappelLien" WHERE "sujetType" = 'ENTREPRISE' UNION SELECT siren FROM "DecisionAdministrative" WHERE siren IS NOT NULL
  UNION SELECT "versCle" FROM "RelationActeur" WHERE "versType" = 'ENTREPRISE' UNION SELECT "deCle" FROM "RelationActeur" WHERE "deType" = 'ENTREPRISE'
  UNION SELECT "sujetCle" FROM "Fait" WHERE champ = 'ancien_nom' AND "sujetType" = 'ENTREPRISE' AND "remplaceLe" IS NULL AND "effetAu" > now() - interval '${ANCIEN_NOM_UTILE_ANS} years'
  UNION SELECT e.siren FROM "Entreprise" e WHERE e.id IN (
    SELECT "entrepriseId" FROM "Signalement" WHERE "entrepriseId" IS NOT NULL UNION SELECT "entrepriseId" FROM "DecisionJustice" UNION SELECT "entrepriseId" FROM "CompteAnnuel" UNION SELECT "entrepriseId" FROM "Evenement"
    UNION SELECT "entrepriseId" FROM "Boutique" WHERE "entrepriseId" IS NOT NULL)`;

/** Inscrit tout ce qui mérite d'être composé. À lancer une fois, puis après un changement de règle. */
export async function toucherTout(client: Client, raison: string, priorite = 80): Promise<{ entreprises: number; boutiques: number }> {
  const inscrire = (type: TypeSuivi, source: string) => client.$executeRawUnsafe(`INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe") SELECT '${type}'::"TypeFiche", s.cle, $1, $2, now() FROM (${source}) AS s(cle) WHERE s.cle <> '' ON CONFLICT (type, cle) DO NOTHING`, raison, priorite);
  return {
    entreprises: await inscrire("ENTREPRISE", `SELECT f.siren FROM (${SOCIETES_AVEC_FAITS}) f WHERE EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = f.siren)`),
    boutiques: await inscrire("BOUTIQUE", `SELECT domaine FROM "Boutique"`),
  };
}
