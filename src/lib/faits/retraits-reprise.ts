/**
 * Après le retour d'une sauvegarde.
 *
 * Une sauvegarde remet la base telle qu'elle était. Elle ne sait rien des
 * retraits décidés depuis : sans précaution, une société qui s'est opposée hier
 * reparaîtrait le jour où l'on répare autre chose. On emporte donc la liste des
 * retraits de la base que l'on quitte, et on l'applique à celle qui revient,
 * avant de rouvrir le site. Elle ne contient aucun nom, seulement des numéros.
 */
import type { PrismaClient, RetraitDiffusion } from "@prisma/client";
import { retirer, type Client, type DemandeRetrait } from "./retraits";

export type RetraitEmporte = Omit<RetraitDiffusion, "id" | "effetLe" | "poseLe" | "leveLe"> & { effetLe: string; poseLe: string; leveLe: string | null };

export async function emporterRetraits(client: Client): Promise<RetraitEmporte[]> {
  const lignes = await client.retraitDiffusion.findMany({ orderBy: [{ poseLe: "asc" }, { id: "asc" }] });
  return lignes.map((l) => ({
    sujetType: l.sujetType, sujetCle: l.sujetCle, portee: l.portee, champ: l.champ, origine: l.origine, motif: l.motif, auteur: l.auteur,
    effetLe: l.effetLe.toISOString(), poseLe: l.poseLe.toISOString(), leveLe: l.leveLe?.toISOString() ?? null, leveMotif: l.leveMotif,
  }));
}

export type BilanReprise = {
  appliques: number;
  pages: number;
  /** Levés dans l'autre base, encore actifs dans celle-ci : on les laisse, une personne décidera. */
  aLever: { type: string; cle: string; portee: string; champ: string }[];
};

/** Applique la liste. Dans le doute, une fiche reste retirée : rien n'est remis en ligne ici. */
export async function reprendreRetraits(client: PrismaClient, liste: RetraitEmporte[]): Promise<BilanReprise> {
  const b: BilanReprise = { appliques: 0, pages: 0, aLever: [] };
  const pages = new Set<string>();
  for (const l of liste) {
    const cle = { sujetType: l.sujetType, sujetCle: l.sujetCle, portee: l.portee, champ: l.champ, origine: l.origine };
    if (l.leveLe) {
      if (await client.retraitDiffusion.count({ where: { ...cle, leveLe: null } })) b.aLever.push({ type: l.sujetType, cle: l.sujetCle, portee: l.portee, champ: l.champ });
      continue;
    }
    const chemins = await client.$transaction(async (tx) => {
      const c = await retirer(tx, { type: l.sujetType as DemandeRetrait["type"], cle: l.sujetCle, portee: l.portee, champ: l.champ, origine: l.origine, motif: l.motif, auteur: l.auteur, effetLe: new Date(l.effetLe) });
      // La date où le site l'a décidé ne change pas parce que la base est revenue en arrière.
      await tx.retraitDiffusion.updateMany({ where: cle, data: { poseLe: new Date(l.poseLe) } });
      return c;
    }, { timeout: 120_000 });
    for (const c of chemins) pages.add(c);
    b.appliques++;
  }
  b.pages = pages.size;
  return b;
}
