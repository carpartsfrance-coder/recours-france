/**
 * Une tâche à la fois.
 *
 * Deux imports de la même source lancés ensemble écriraient chacun par-dessus
 * l'autre. Le verrou est une ligne en base, avec une date de fin : si la machine
 * s'arrête en plein travail, il se libère tout seul. Un Ctrl-C ou un arrêt demandé
 * par l'hébergeur le rend aussitôt. Chaque transaction vérifie
 * qu'elle le détient encore — une tâche figée une heure puis réveillée ne doit
 * pas reprendre l'écriture comme si de rien n'était.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "../faits/retraits";

export class VerrouPris extends Error {
  constructor(nom: string, public readonly jusquau: Date) {
    super(`« ${nom} » est déjà en cours (verrou jusqu’au ${jusquau.toISOString()})`);
    this.name = "VerrouPris";
  }
}
export class VerrouPerdu extends Error {
  constructor(nom: string) {
    super(`Le verrou « ${nom} » a été repris par une autre tâche : écriture abandonnée`);
    this.name = "VerrouPerdu";
  }
}

/** Ce que ce programme tient en ce moment. */
const tenus = new Map<string, () => Promise<unknown>>();
const SIGNAUX = ["SIGINT", "SIGTERM"] as const;
/** Une écriture en cours retient le verrou : on l'attend, mais pas indéfiniment. */
const ADIEU_MS = 5_000;

async function rendre(signal: NodeJS.Signals): Promise<void> {
  for (const s of SIGNAUX) process.off(s, rendre);
  await Promise.race([Promise.allSettled([...tenus.values()].map((lacher) => lacher())), new Promise((r) => setTimeout(r, ADIEU_MS))]);
  // Écouter un signal empêche l'arrêt ordinaire : on le redemande, sauf si un autre s'en charge.
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

export type Verrou = { nom: string; jeton: string; prolonger(client?: Client): Promise<void> };

export async function avecVerrou<T>(client: Client, nom: string, travail: (v: Verrou) => Promise<T>, dureeS = 900): Promise<T> {
  const jeton = randomUUID();
  const pris = await client.$queryRawUnsafe<{ jeton: string }[]>(
    `INSERT INTO "VerrouTache" (nom, jeton, "prisLe", "expireLe") VALUES ($1, $2, now(), now() + make_interval(secs => $3::int))
     ON CONFLICT (nom) DO UPDATE SET jeton = EXCLUDED.jeton, "prisLe" = now(), "expireLe" = EXCLUDED."expireLe" WHERE "VerrouTache"."expireLe" < now()
     RETURNING jeton`,
    nom, jeton, dureeS,
  );
  if (pris.length === 0) {
    const v = await client.verrouTache.findUnique({ where: { nom } });
    throw new VerrouPris(nom, v?.expireLe ?? new Date());
  }
  const verrou: Verrou = {
    nom,
    jeton,
    async prolonger(c = client) {
      const n = await c.$executeRawUnsafe(
        `UPDATE "VerrouTache" SET "expireLe" = now() + make_interval(secs => $3::int) WHERE nom = $1 AND jeton = $2`,
        nom, jeton, dureeS,
      );
      if (n !== 1) throw new VerrouPerdu(nom);
    },
  };
  const lacher = () => client.$executeRawUnsafe(`DELETE FROM "VerrouTache" WHERE nom = $1 AND jeton = $2`, nom, jeton).catch(() => undefined);
  if (tenus.size === 0) for (const s of SIGNAUX) process.on(s, rendre);
  tenus.set(jeton, lacher);
  try {
    return await travail(verrou);
  } finally {
    await lacher();
    tenus.delete(jeton);
    if (tenus.size === 0) for (const s of SIGNAUX) process.off(s, rendre);
  }
}
