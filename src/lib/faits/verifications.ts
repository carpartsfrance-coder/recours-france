/**
 * La file de vérification : ce que la machine n'a pas le droit de trancher.
 *
 * Une question déjà réglée par une personne ne se repose pas tant que rien n'a
 * changé. Si la source dit autre chose qu'au moment de la décision, elle se
 * rouvre, avec la réponse d'avant sous les yeux.
 */
import type { Prisma, RoleRelation, TypeSujet } from "@prisma/client";
import type { Client } from "./retraits";

/** Marque, dans la base, de ce qu'une personne a décidé : la machine n'y revient pas. */
export const HUMAIN = "personne";

export type SourceComparee = { source: string; valeur: string; url?: string | null; date?: string | null; preuve?: string | null; /** Rôle de la société citée, pour les questions sur un site. */ role?: RoleRelation };

/** Chaque type a sa réponse prévue dans `decisions.ts` : le compilateur y veille. */
export type TypeDeQuestion =
  | "CHANGEMENT_EXPLOITANT" | "RATTACHEMENT_SITE" | "MEDIATEUR_INCONNU" | "MEDIATEUR_CONTRADICTOIRE" | "DECISION_ADMINISTRATIVE"
  | "ENSEIGNE_SANS_SOCIETE" | "COMPTES_INCOHERENTS" | "CORRECTION_A_REVOIR" | "CONTACT_A_REVOIR";

export type Question = {
  type: TypeDeQuestion;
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
  const pareille = JSON.stringify(deja.valeurProposee ?? null) === JSON.stringify(JSON.parse(JSON.stringify(q.proposee ?? null)));
  if (deja.etat === "OUVERTE") {
    // Mise de côté : elle le reste, sauf si la source propose maintenant autre chose.
    await client.verification.update({ where: { id: deja.id }, data: { ...contenu, ...(pareille ? {} : { reporteeJusquau: null }) } });
    return false;
  }
  // Fermée par la machine parce que la source s'était tue : personne n'a tranché.
  const sansReponse = deja.etat === "EXPIREE" && !deja.traitePar;
  if (!sansReponse && pareille) return false;
  await client.verification.update({ where: { id: deja.id }, data: { ...contenu, etat: "OUVERTE", traiteLe: null, traitePar: null, reporteeJusquau: null } });
  return true;
}
