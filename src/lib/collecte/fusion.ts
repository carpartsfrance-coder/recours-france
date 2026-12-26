/**
 * Écrire par paquets, et savoir ce qui a vraiment changé.
 *
 * Un seul ordre SQL par paquet : la base compare chaque ligne à ce qu'elle a
 * déjà et ne touche que ce qui diffère. C'est ce qui rend un import rejouable
 * (le second passage n'écrit rien) et qui permet de ne reconstruire que les
 * fiches concernées.
 */
import type { Prisma } from "@prisma/client";

export type Tx = Prisma.TransactionClient;

export type Fusion = {
  table: string;
  /** Colonnes reçues et leur type PostgreSQL. */
  colonnes: Record<string, string>;
  /** Clé d'unicité. */
  cle: string[];
  /** Une valeur absente de la source ne vide pas ce que l'on sait déjà. */
  garder?: string[];
  /** Colonnes laissées telles quelles quand la ligne en place vient d'une source qui prime sur celle-ci. */
  proteger?: { colonnes: string[]; si: string };
  /** Écrites avec la ligne, mais leur seul changement ne compte pas comme une modification. */
  suivi?: string[];
  /** Écrites à la création seulement. */
  creation?: string[];
  /** Colonnes calculées par la base à la création, comme l'identifiant. */
  calculees?: Record<string, string>;
  /** Colonnes calculées à chaque écriture, comme la date de mise à jour. */
  aChaqueFois?: Record<string, string>;
  /** Condition supplémentaire pour remplacer une ligne existante. */
  condition?: string;
  /** Condition sur la ligne reçue (`s`). */
  filtre?: string;
  /** Expression rendue pour identifier la ligne. */
  retour: string;
};

const q = (nom: string) => `"${nom}"`;

export async function fusionner<L extends Record<string, unknown>>(tx: Tx, f: Fusion, lignes: L[]): Promise<{ crees: string[]; modifies: string[] }> {
  if (lignes.length === 0) return { crees: [], modifies: [] };
  // Deux fois la même clé dans un paquet : la dernière l'emporte, comme elle
  // l'aurait fait dans deux paquets séparés.
  const uniques = [...new Map(lignes.map((l) => [f.cle.map((c) => String(l[c] ?? "")).join("\u0001"), l])).values()];
  const recues = Object.keys(f.colonnes);
  const creation = new Set([...(f.creation ?? []), ...f.cle]);
  const suivi = new Set(f.suivi ?? []);
  const garder = new Set(f.garder ?? []);
  const comparees = recues.filter((c) => !creation.has(c) && !suivi.has(c));
  const proteges = new Set(f.proteger?.colonnes ?? []);
  const recue = (c: string) => (garder.has(c) ? `coalesce(EXCLUDED.${q(c)}, ${q(f.table)}.${q(c)})` : `EXCLUDED.${q(c)}`);
  const nouvelle = (c: string) => (proteges.has(c) ? `CASE WHEN ${f.proteger!.si} THEN ${q(f.table)}.${q(c)} ELSE ${recue(c)} END` : recue(c));
  const toujours = Object.entries(f.aChaqueFois ?? {});
  const calculees = Object.entries(f.calculees ?? {});
  const affectations = [
    ...[...comparees, ...recues.filter((c) => suivi.has(c))].map((c) => `${q(c)} = ${nouvelle(c)}`),
    ...toujours.map(([c, sql]) => `${q(c)} = ${sql}`),
  ];
  const differe = comparees.length
    ? `(${comparees.map((c) => `${q(f.table)}.${q(c)}`).join(", ")}) IS DISTINCT FROM (${comparees.map(nouvelle).join(", ")})`
    : "false";
  const action = affectations.length
    ? `DO UPDATE SET ${affectations.join(", ")} WHERE ${differe}${f.condition ? ` AND (${f.condition})` : ""}`
    : "DO NOTHING";
  const sql = `INSERT INTO ${q(f.table)} (${[...calculees.map(([c]) => c), ...recues, ...toujours.map(([c]) => c)].map(q).join(", ")})
    SELECT ${[...calculees.map(([, e]) => e), ...recues.map((c) => `s.${q(c)}`), ...toujours.map(([, e]) => e)].join(", ")}
    FROM jsonb_to_recordset($1::jsonb) AS s(${Object.entries(f.colonnes).map(([c, t]) => `${q(c)} ${t}`).join(", ")})
    ${f.filtre ? `WHERE ${f.filtre}` : ""}
    ON CONFLICT (${f.cle.map(q).join(", ")}) ${action}
    RETURNING ${f.retour} AS cle, (xmax = 0) AS cree`;
  const ecrites = await tx.$queryRawUnsafe<{ cle: string; cree: boolean }[]>(sql, JSON.stringify(uniques));
  return { crees: ecrites.filter((e) => e.cree).map((e) => e.cle), modifies: ecrites.filter((e) => !e.cree).map((e) => e.cle) };
}

/**
 * Note que des lignes figurent encore dans la source.
 *
 * Une ligne inchangée n'est pas réécrite : sans cette marque, on ne la
 * distinguerait pas d'une ligne que la source a supprimée. Elle ne compte pas
 * comme une modification et ne fait rien reconstruire.
 */
export async function marquerVues<L extends Record<string, unknown>>(tx: Tx, table: string, cle: Record<string, string>, lignes: L[], lotId: string): Promise<void> {
  if (lignes.length === 0) return;
  const noms = Object.keys(cle);
  await tx.$executeRawUnsafe(
    `UPDATE ${q(table)} t SET "lotId" = $2 FROM jsonb_to_recordset($1::jsonb) AS s(${Object.entries(cle).map(([c, t]) => `${q(c)} ${t}`).join(", ")})
     WHERE ${noms.map((c) => `t.${q(c)} = s.${q(c)}`).join(" AND ")} AND t."lotId" IS DISTINCT FROM $2`,
    JSON.stringify(lignes.map((l) => Object.fromEntries(noms.map((c) => [c, l[c]])))), lotId,
  );
}

/** SIREN retirés parmi ceux d'un paquet : aucun import ne doit les recréer. */
export const NON_RETIREE = `NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = s.siren AND r.portee = 'FICHE' AND r."leveLe" IS NULL)`;

/** Inscrit d'un coup un ensemble de fiches dans la file de reconstruction. */
export async function toucherPlusieurs(
  tx: Tx, type: "ENTREPRISE" | "BOUTIQUE", cles: Iterable<string>, raison: string, lotId: string | null, priorite = 50, seulementSi = "true",
): Promise<number> {
  const liste = [...new Set(cles)];
  if (liste.length === 0) return 0;
  return tx.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "lotId", "creeLe")
     SELECT $1::"TypeFiche", c.cle, $3, $4, $5, now() FROM unnest($2::text[]) AS c(cle) WHERE ${seulementSi}
     ON CONFLICT (type, cle) DO UPDATE SET raison = CASE WHEN EXCLUDED.priorite <= "FicheTouchee".priorite THEN EXCLUDED.raison ELSE "FicheTouchee".raison END,
       priorite = least("FicheTouchee".priorite, EXCLUDED.priorite), "lotId" = EXCLUDED."lotId", "prisLe" = NULL`,
    type, liste, raison, priorite, lotId,
  );
}

/**
 * Une société dont on ne sait que l'identité n'a pas de version publique
 * enregistrée : sa page se compose à la lecture. Inscrire treize millions de
 * ces fiches à chaque stock Sirene occuperait la file pour rien.
 */
export const A_DES_FAITS = `(EXISTS (SELECT 1 FROM "FichePublique" f WHERE f.type = 'ENTREPRISE' AND f.cle = c.cle)
  OR EXISTS (SELECT 1 FROM "PartieAnnonce" p WHERE p.siren = c.cle)
  OR EXISTS (SELECT 1 FROM "ExerciceComptable" x WHERE x.siren = c.cle)
  OR EXISTS (SELECT 1 FROM "Qualification" y WHERE y.siren = c.cle)
  OR EXISTS (SELECT 1 FROM "RelationActeur" l WHERE l."versType" = 'ENTREPRISE' AND l."versCle" = c.cle))`;
