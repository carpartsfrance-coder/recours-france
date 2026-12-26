/**
 * Dater les pages du jour où elles ont vraiment changé.
 *
 * Les fiches se calculent quelques jours avant de remplacer les anciennes pages.
 * Leur date serait donc plus vieille que la dernière visite de Google, et le plan
 * de site lui dirait que rien n'a bougé. Le jour de la mise en service, chaque
 * page du site a changé, de son titre à ses liens : c'est cette date qui est vraie.
 *
 * Une seule fois. Redonner une date neuve à des pages identiques serait un
 * mensonge, et Google cesserait de croire les suivantes.
 */
import type { PrismaClient } from "@prisma/client";
import { jourLong } from "../dates";
import { politiqueActive } from "./decider";

const RAISON = "mise en service";

export async function daterMiseEnService(client: PrismaClient, o: { maintenant?: Date; accord?: boolean } = {}): Promise<number> {
  const maintenant = o.maintenant ?? new Date();
  return client.$transaction(async (tx) => {
    const deja = await tx.publication.findFirst({ where: { raison: RAISON }, orderBy: { creeLe: "desc" }, select: { creeLe: true } });
    if (deja && !o.accord) throw new Error(`Déjà fait le ${jourLong(deja.creeLe)}. Dater de nouveau des pages qui n’ont pas changé tromperait Google. Si tout le site vient encore de changer, ajoutez --accord.`);
    const { count } = await tx.fichePublique.updateMany({ data: { modifieeLe: maintenant } });
    if (!count) throw new Error("Aucune fiche publiée : lancez d’abord « npm run nuit ».");
    await tx.publication.create({ data: { etat: "ACTIVE", raison: RAISON, politique: politiqueActive(), fiches: count, creeLe: maintenant, activeeLe: maintenant } });
    return count;
  }, { timeout: 300_000, maxWait: 20_000 });
}
