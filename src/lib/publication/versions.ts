/**
 * Mettre en ligne un ensemble de fiches, ou revenir en arrière.
 *
 * Les pages publiques ne lisent que `FichePublique`. Une publication y écrit
 * toutes ses fiches en une transaction : un visiteur voit l'ancien état ou le
 * nouveau, jamais un mélange. Les versions précédentes restent en base ; un
 * retour en arrière est la même écriture, dans l'autre sens. Un retrait passe
 * devant les deux.
 */
import type { PrismaClient } from "@prisma/client";
import type { Client } from "../faits/retraits";

export const VERSIONS_GARDEES = 2;
export { PLUS_RECENTE };

const COLONNES = [
  "chemin", "etat", "indexable", "dansAnnuaire", "dansPlan", "motifs", "services", "sourcesDecisives", "sursisJusquau", "libelle", "libelleTri", "commune", "secteur", "departement", "communeSlug", "famille", "resume", "anneau", "partition", "liee", "demarche", "demarcheVerifieeLe",
  "versionId", "numero", "empreinte", "empreinteComplete", "modifieeLe", "decideeLe", "revoirLe", "politique",
];

const NON_RETIREE = `NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = v.type::text::"TypeSujet" AND r."sujetCle" = v.cle AND r.portee = 'FICHE' AND r."leveLe" IS NULL)`;

/** Une version d'avant un retrait peut nommer, dans son résumé, celui qui s'est retiré depuis. La page se recompose ; la ligne des listes le tait. */
const SANS_RETIRE = `CASE WHEN EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" IN ('ENTREPRISE', 'BOUTIQUE') AND r."sujetCle" IN (SELECT jsonb_array_elements_text(v.contenu->'cites')) AND r.portee = 'FICHE' AND r."leveLe" IS NULL) THEN '{"resume": null}'::jsonb ELSE '{}'::jsonb END`;

const PLUS_RECENTE = `(deja.numero IS NULL OR deja.numero <= v.numero)`;

type Ecrite = { type: string; cle: string; chemin: string };

/** Reporte des versions sur les pages publiques. `ou` désigne les versions `v` concernées. */
export async function ecrirePubliques(tx: Client, ou: string, ...valeurs: unknown[]): Promise<{ chemin: string; ancien: string | null }[]> {
  const avant = await tx.$queryRawUnsafe<Ecrite[]>(
    `SELECT deja.type::text AS type, deja.cle, deja.chemin FROM "VersionFiche" v JOIN "FichePublique" deja ON deja.type = v.type AND deja.cle = v.cle WHERE ${ou}`, ...valeurs,
  );
  const ecrites = await tx.$queryRawUnsafe<Ecrite[]>(
    `INSERT INTO "FichePublique" (type, cle, "premiereEligibiliteLe", ${COLONNES.map((c) => `"${c}"`).join(", ")})
     SELECT l.type, l.cle, CASE WHEN l.indexable THEN now() END, ${COLONNES.map((c) => `l."${c}"`).join(", ")}
     FROM "VersionFiche" v LEFT JOIN "FichePublique" deja ON deja.type = v.type AND deja.cle = v.cle
     CROSS JOIN LATERAL jsonb_populate_record(NULL::"FichePublique", '{"liee": true}'::jsonb || (v.decision->'ligne') || jsonb_build_object('versionId', v.id, 'decideeLe', now()) || ${SANS_RETIRE}) AS l
     WHERE ${ou} AND ${NON_RETIREE}
     ON CONFLICT (type, cle) DO UPDATE SET "premiereEligibiliteLe" = coalesce("FichePublique"."premiereEligibiliteLe", EXCLUDED."premiereEligibiliteLe"), ${COLONNES.map((c) => `"${c}" = EXCLUDED."${c}"`).join(", ")}
     RETURNING type::text AS type, cle, chemin`,
    ...valeurs,
  );
  // Les listes de l'annuaire se lisent dans la base à chaque visite : une entrée
  // ou une sortie s'y voit aussitôt, il n'y a pas de cache à vider.
  const ancienne = new Map(avant.map((a) => [`${a.type}:${a.cle}`, a.chemin]));
  return ecrites.map((e) => {
    const a = ancienne.get(`${e.type}:${e.cle}`);
    return { chemin: e.chemin, ancien: a && a !== e.chemin ? a : null };
  });
}

/** Le compte d'essais range la file : une adresse urgente part de moins un, donc devant toutes les autres. */
const URGENT = -1;

/** Note les adresses à effacer du cache. La suite se passe dans `purge.ts`. */
export async function noterPurge(client: Client, chemins: Iterable<string | null>, { urgent = false } = {}): Promise<void> {
  const liste = [...new Set([...chemins].filter((c): c is string => Boolean(c)))];
  if (liste.length) await client.$executeRawUnsafe(`INSERT INTO "PurgeAttente" (chemin, "creeLe", essais) SELECT c, now(), $2::int FROM unnest($1::text[]) AS c ON CONFLICT (chemin) DO UPDATE SET "creeLe" = now(), essais = least($2::int, "PurgeAttente".essais)`, liste, urgent ? URGENT : 0);
}

/** Active une publication préparée. Une publication bloquée demande un accord explicite. */
export async function activer(client: PrismaClient, id: string, { accord = false } = {}): Promise<number> {
  const p = await client.publication.findUniqueOrThrow({ where: { id } });
  if (p.etat === "ACTIVE") return 0;
  if (p.etat === "ANNULEE") throw new Error("Cette publication a été annulée.");
  if (p.etat === "BLOQUEE" && !accord) throw new Error(`Publication bloquée (${p.sorties} sorties) : relisez-la, puis relancez avec --accord.`);
  return client.$transaction(async (tx) => {
    const ecrites = await ecrirePubliques(tx, `v."publicationId" = $1 AND ${PLUS_RECENTE}`, id);
    await noterPurge(tx, ecrites.flatMap((e) => [e.chemin, e.ancien]));
    await tx.publication.update({ where: { id }, data: { etat: "ACTIVE", activeeLe: new Date(), fiches: ecrites.length } });
    await tx.$executeRawUnsafe(
      `DELETE FROM "VersionFiche" v USING "FichePublique" p, "VersionFiche" n WHERE n."publicationId" = $1 AND p.type = n.type AND p.cle = n.cle AND v.type = n.type AND v.cle = n.cle AND v.numero <= p.numero - ${VERSIONS_GARDEES}`, id,
    );
    return ecrites.length;
  }, { timeout: 180_000, maxWait: 20_000 });
}

/** Rend aux fiches d'une publication l'état qu'elles avaient avant elle. */
export async function annuler(client: PrismaClient, id: string): Promise<{ restaurees: number; effacees: number }> {
  return client.$transaction(async (tx) => {
    const p = await tx.publication.findUniqueOrThrow({ where: { id } });
    if (p.etat === "ANNULEE") return { restaurees: 0, effacees: 0 };
    if (p.etat !== "ACTIVE") {
      await tx.versionFiche.deleteMany({ where: { publicationId: id } });
      await tx.publication.update({ where: { id }, data: { etat: "ANNULEE", annuleeLe: new Date() } });
      return { restaurees: 0, effacees: 0 };
    }
    // Seules les fiches encore dans l'état posé par cette publication reviennent
    // en arrière : une fiche reconstruite depuis a déjà son nouvel état.
    const visees = await tx.$queryRawUnsafe<{ type: string; cle: string; chemin: string; avant: string | null }[]>(
      `SELECT p.type::text AS type, p.cle, p.chemin, (SELECT w.id FROM "VersionFiche" w WHERE w.type = p.type AND w.cle = p.cle AND w.numero < p.numero ORDER BY w.numero DESC LIMIT 1) AS avant
       FROM "VersionFiche" v JOIN "FichePublique" p ON p."versionId" = v.id WHERE v."publicationId" = $1`, id,
    );
    const avant = visees.flatMap((v) => (v.avant ? [v.avant] : []));
    const ecrites = avant.length ? await ecrirePubliques(tx, `v.id = ANY($1::text[])`, avant) : [];
    // Ce qui pointe encore vers la publication annulée n'avait pas d'état antérieur.
    await tx.$executeRawUnsafe(`DELETE FROM "FichePublique" p USING "VersionFiche" v WHERE v."publicationId" = $1 AND p."versionId" = v.id`, id);
    await tx.versionFiche.deleteMany({ where: { publicationId: id } });
    await noterPurge(tx, [...visees.map((v) => v.chemin), ...ecrites.map((e) => e.chemin)]);
    await tx.publication.update({ where: { id }, data: { etat: "ANNULEE", annuleeLe: new Date() } });
    return { restaurees: ecrites.length, effacees: visees.length - ecrites.length };
  }, { timeout: 180_000, maxWait: 20_000 });
}
