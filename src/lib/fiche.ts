import { prisma } from "./db";
import { estRetiree as sujetRetire } from "./faits/retraits";
import { sirenDepuisSlug } from "./format";

/**
 * Charge une entreprise par son slug, depuis la base et rien d'autre.
 *
 * Cette fonction constituait la fiche à la volée quand le SIREN manquait :
 * deux appels réseau et une écriture pendant une simple lecture. Depuis que les
 * pages sont mises en cache, Next refuse ce changement de régime en cours de
 * rendu et répondait 500 — pour toute adresse inconnue, donc pour chaque
 * ancien lien et chaque faute de frappe d'un robot. Un SIREN absent est absent :
 * la page répond 404, immédiatement.
 *
 * Constituer une fiche manquante reste possible, mais par un geste : voir
 * `app/entreprises/actions-registre.ts`.
 */
export async function chargerEntreprise(slug: string) {
  const siren = sirenDepuisSlug(slug);
  const entreprise =
    (await prisma.entreprise.findUnique({ where: { slug } })) ??
    (siren ? await prisma.entreprise.findUnique({ where: { siren } }) : null);
  if (!entreprise) return null;
  return (await estRetiree(entreprise.siren)) ? null : entreprise;
}

export const estRetiree = (siren: string): Promise<boolean> => sujetRetire(prisma, "ENTREPRISE", siren);

export async function detailEntreprise(entrepriseId: string) {
  const [entreprise, etablissements, evenements, comptes, donnees, decisions] = await Promise.all([
    prisma.entreprise.findUnique({ where: { id: entrepriseId }, include: { mediateur: true } }),
    prisma.etablissement.findMany({
      where: { entrepriseId },
      orderBy: [{ estSiege: "desc" }, { commune: "asc" }],
    }),
    prisma.evenement.findMany({ where: { entrepriseId }, orderBy: { date: "desc" }, take: 40 }),
    prisma.compteAnnuel.findMany({ where: { entrepriseId }, orderBy: { exercice: "desc" } }),
    prisma.donneeSource.findMany({ where: { entrepriseId } }),
    prisma.decisionJustice.findMany({ where: { entrepriseId }, orderBy: { date: "desc" }, take: 25 }),
  ]);

  const sources = new Map(donnees.map((d) => [d.champ, d]));
  return { entreprise, etablissements, evenements, comptes, sources, decisions };
}
