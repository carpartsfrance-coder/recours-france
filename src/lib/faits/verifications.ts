/**
 * La file de vérification : ce que la machine n'a pas le droit de trancher.
 *
 * Une question déjà réglée par une personne ne se repose pas tant que rien n'a
 * changé. Si la source dit autre chose qu'au moment de la décision, elle se
 * rouvre, avec la réponse d'avant sous les yeux.
 */
import type { Prisma, TypeSujet } from "@prisma/client";
import type { Client } from "./retraits";

export type SourceComparee = { source: string; valeur: string; url?: string | null; date?: string | null; preuve?: string | null };

export type Question = {
  type: string;
  sujetType: TypeSujet;
  sujetCle: string;
  champ?: string;
  /** Pourquoi une personne doit regarder, en une phrase. */
  cause: string;
  sources: SourceComparee[];
  actuelle?: Prisma.InputJsonValue | null;
  proposee?: Prisma.InputJsonValue | null;
  cible?: string | null;
  cibleId?: string;
  priorite?: number;
  reexamenLe?: Date | null;
};

export async function ouvrirVerification(client: Client, q: Question): Promise<boolean> {
  const cle = { type: q.type, sujetType: q.sujetType, sujetCle: q.sujetCle, champ: q.champ ?? "", cibleId: q.cibleId ?? "" };
  const deja = await client.verification.findFirst({ where: cle });
  const contenu = {
    cause: q.cause.slice(0, 500), sources: q.sources as unknown as Prisma.InputJsonValue, valeurActuelle: q.actuelle ?? undefined, valeurProposee: q.proposee ?? undefined,
    cible: q.cible ?? null, priorite: q.priorite ?? 50, reexamenLe: q.reexamenLe ?? new Date(Date.now() + 30 * 86_400_000),
  };
  if (!deja) {
    await client.verification.create({ data: { ...cle, ...contenu } });
    return true;
  }
  if (deja.etat === "OUVERTE") {
    await client.verification.update({ where: { id: deja.id }, data: contenu });
    return false;
  }
  // Fermée par la machine parce que la source s'était tue : personne n'a tranché.
  const sansReponse = deja.etat === "EXPIREE" && !deja.traitePar;
  if (!sansReponse && JSON.stringify(deja.valeurProposee ?? null) === JSON.stringify(JSON.parse(JSON.stringify(q.proposee ?? null)))) return false;
  await client.verification.update({ where: { id: deja.id }, data: { ...contenu, etat: "OUVERTE", traiteLe: null, traitePar: null } });
  return true;
}
