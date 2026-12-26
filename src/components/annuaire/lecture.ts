/**
 * Ce que les pages de l'annuaire ont en commun avant d'afficher quoi que ce soit :
 * lire l'adresse, la redresser, choisir la page, dire si elle se propose à Google.
 *
 * Toutes ces pages sont rendues à la demande. Elles lisent leur numéro dans
 * l'adresse, et la page 1 comme la page 12 doivent parler du même état de la
 * base. Les lectures tiennent dans des index : le cache n'y gagnerait rien.
 */
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";
import { absolu } from "@/lib/adresse";
import { prisma } from "@/lib/db";
import { departementDepuisSlug, nomDepartement, secteurExiste, slug, slugDepartement } from "@/lib/maillage";
import { adressePage, lirePage } from "@/lib/pagination";
import { deciderListe, lireLieux, lirePageDe, type Lieu, type Niveau } from "@/lib/publication/annuaire";
import { politiqueActive } from "@/lib/publication/decider";

export type Recherche = Promise<Record<string, string | string[] | undefined>>;

/** Lue une fois par requête, même si le titre et la page la demandent tous les deux. */
export const laPageDe = cache((type: "ENTREPRISE" | "BOUTIQUE", secteur: string, departement: string, communeSlug: string | null, page: number) =>
  lirePageDe(prisma, { type, secteur, departement, ...(communeSlug === null ? {} : { communeSlug }) }, page));

/** Ce que le calcul de nuit sait de cette page. `null` : il ne l'a pas gardée. */
export const leLieu = cache(async (chemin: string): Promise<Lieu | null> => (await lireLieux(prisma, [chemin]))[0] ?? null);

/**
 * Le numéro de page, ou la bonne réponse quand il n'y en a pas.
 *
 * `?page=1` est la même page que l'adresse nue : on y renvoie. Un numéro mal
 * écrit n'est aucune page.
 */
export async function numeroDe(chemin: string, recherche: Recherche): Promise<number> {
  const { page } = await recherche;
  if (page === "1") permanentRedirect(chemin);
  return lirePage(page) ?? notFound();
}

/** Le secteur de l'adresse. Une majuscule de trop renvoie vers la bonne écriture. */
export function secteurDe(segment: string): { code: string; redresser: boolean } {
  const code = segment.toLowerCase();
  if (!secteurExiste(code)) notFound();
  return { code, redresser: code !== segment };
}

/**
 * Le département de l'adresse. Seule l'écriture officielle répond.
 *
 * Le code suffisait à trouver la page : `/13-nimporte-quoi` répondait en 200 et se
 * désignait elle-même comme adresse de référence. Elle renvoie maintenant vers
 * l'adresse exacte.
 */
export function departementDe(segment: string): { code: string; nom: string; segment: string; redresser: boolean } {
  const code = departementDepuisSlug(segment);
  if (!code) notFound();
  const exact = slugDepartement(code)!;
  return { code, nom: nomDepartement(code)!, segment: exact, redresser: exact !== segment };
}

export const communeDe = (segment: string): { slug: string; redresser: boolean } => {
  // Une adresse mal codée ne doit pas devenir une erreur du serveur.
  let brut = segment;
  try { brut = decodeURIComponent(segment); } catch { notFound(); }
  const exact = slug(brut);
  if (!exact) notFound();
  return { slug: exact, redresser: exact !== segment };
};

/** Renvoie vers l'adresse exacte en gardant le numéro de page. */
export async function redresserVers(chemin: string, recherche: Recherche): Promise<never> {
  const { page } = await recherche;
  permanentRedirect(adressePage(chemin, lirePage(page) ?? 1));
}

const dejaCalcule = cache(async (): Promise<boolean> => (await prisma.fichePublique.findFirst({ where: { type: "ANNUAIRE" }, select: { cle: true } })) !== null);

/** La page et le plan de site lisent la même décision. Une liste née dans la journée attend celle de la nuit. */
export const propositionDe = async (niveau: Niveau, lieu: Lieu | null, compte: { recensees: number; proposees: number }): Promise<boolean> =>
  lieu ? lieu.indexable : deciderListe(niveau, compte, { politique: politiqueActive(), maintenant: new Date(), nouvelle: await dejaCalcule() }).indexable;

export function metaListe(o: { titre: string; description: string; chemin: string; page: number; pages: number; index: boolean }): Metadata {
  const { titre, description, chemin, page, pages } = o;
  return {
    title: page > 1 ? `${titre}, page ${page}` : titre,
    description: page > 1 ? `Page ${page} sur ${pages}. ${description}` : description,
    alternates: { canonical: absolu(adressePage(chemin, page)) },
    pagination: { previous: page > 1 ? absolu(adressePage(chemin, page - 1)) : null, next: page < pages ? absolu(adressePage(chemin, page + 1)) : null },
    // Une liste écartée de l'index reste suivie : ses liens mènent aux fiches.
    robots: { index: o.index, follow: true },
  };
}
