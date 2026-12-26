/**
 * Les liens privés, vus d'ensemble. Ce fichier ne dépend pas de Next : un script
 * peut l'appeler.
 */
import type { PrismaClient } from "@prisma/client";
import { courrielValide } from "./courriel";

/**
 * Ferme les liens privés ouverts avant une date, sans toucher aux dossiers : la
 * page d'un lien fermé propose d'en recevoir un nouveau à l'adresse du dépôt.
 */
export async function fermerLiensPrives(client: PrismaClient, avant: Date, appliquer: boolean): Promise<{ liens: number; dossiers: number }> {
  const vises = await client.jetonAcces.findMany({
    where: { type: "SUIVI_SIGNALEMENT", creeLe: { lt: avant }, expireLe: { gt: new Date() } }, select: { id: true, signalementId: true },
  });
  if (appliquer) await client.jetonAcces.updateMany({ where: { id: { in: vises.map((v) => v.id) } }, data: { expireLe: new Date() } });
  return { liens: vises.length, dossiers: new Set(vises.map((v) => v.signalementId)).size };
}

/**
 * Combien de dossiers portent une adresse mal écrite. Le site d'avant acceptait
 * « jean;dupont@… », et ses rappels, lien privé compris, partent chez « dupont@… ».
 */
export async function adressesMalEcrites(client: PrismaClient): Promise<number> {
  const dossiers = await client.signalement.findMany({ select: { email: true } });
  return dossiers.filter((d) => !courrielValide(d.email)).length;
}
