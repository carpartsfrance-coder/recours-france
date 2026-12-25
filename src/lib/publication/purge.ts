/**
 * Effacer du cache du site les pages qui viennent de changer.
 *
 * Le cache des pages est sur le disque du serveur web. Une tâche planifiée
 * tourne ailleurs : elle ne peut pas y toucher, elle le lui demande. Ce qui n'a
 * pas pu l'être reste noté en base et repart au passage suivant. Sans secret
 * configuré, les pages se renouvellent seules à l'échéance de leur cache.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Client } from "../faits/retraits";

const PAR_APPEL = 300;
export const CHEMIN_PURGE = "/api/interne/purger";

/** Comparaison à durée constante : la réponse ne renseigne pas sur le secret. */
export function secretValable(recu: string | null, attendu = process.env.SECRET_INTERNE): boolean {
  if (!attendu || attendu.length < 24 || !recu) return false;
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(recu), h(`Bearer ${attendu}`));
}

/** Seuls des chemins publics du site : ni adresse extérieure, ni motif, ni zone privée. */
export const cheminPublic = (c: unknown): c is string => typeof c === "string" && c.length <= 300 && /^\/(?:$|entreprises\/|boutiques(?:\/|$)|annuaire(?:\/|$))[a-z0-9\/_-]*$/i.test(c) && !c.includes("//");

export type BilanPurge = { effacees: number; restantes: number; motif: string | null };

export async function purger(client: Client, o: { adresse?: string; secret?: string; delaiMs?: number; max?: number } = {}): Promise<BilanPurge> {
  const adresse = (o.adresse ?? process.env.PURGE_ADRESSE ?? process.env.APP_URL ?? "").replace(/\/+$/, "");
  const secret = o.secret ?? process.env.SECRET_INTERNE;
  let effacees = 0;
  let motif: string | null = null;
  if (!adresse || !secret) motif = "SECRET_INTERNE ou adresse du site non configurés";
  while (!motif && effacees < (o.max ?? 50_000)) {
    const lignes = await client.purgeAttente.findMany({ orderBy: [{ essais: "asc" }, { creeLe: "asc" }], take: PAR_APPEL });
    if (lignes.length === 0) break;
    const chemins = lignes.map((l) => l.chemin);
    try {
      const r = await fetch(`${adresse}${CHEMIN_PURGE}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` }, body: JSON.stringify({ chemins }), signal: AbortSignal.timeout(o.delaiMs ?? 15_000), redirect: "error" });
      if (!r.ok) motif = `le site a répondu ${r.status}`;
    } catch (e) {
      motif = e instanceof Error ? e.name : "erreur réseau";
    }
    if (motif) await client.purgeAttente.updateMany({ where: { chemin: { in: chemins } }, data: { essais: { increment: 1 } } });
    else {
      // Une adresse redemandée entre-temps garde sa ligne.
      await client.$executeRawUnsafe(`DELETE FROM "PurgeAttente" p USING jsonb_to_recordset($1::jsonb) AS s(chemin text, le timestamptz) WHERE p.chemin = s.chemin AND p."creeLe" <= s.le AT TIME ZONE 'UTC'`, JSON.stringify(lignes.map((l) => ({ chemin: l.chemin, le: l.creeLe.toISOString() }))));
      effacees += chemins.length;
    }
  }
  return { effacees, restantes: await client.purgeAttente.count(), motif };
}
