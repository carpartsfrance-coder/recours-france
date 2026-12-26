/**
 * Boutiques en ligne : le sujet de fiche que le consommateur reconnaît.
 *
 * Une recherche par nom commercial dans les registres renvoie fréquemment une
 * personne morale sans rapport — « Bergamotte » désigne une société de
 * Montélimar créée en 1978, quand bergamotte.com est exploité par VERY BLOOM.
 * Publier une déclaration contre la première serait mettre en cause quelqu'un
 * qui n'a jamais rien vendu au plaignant.
 *
 * On rattache donc la déclaration au domaine, que le consommateur connaît avec
 * certitude puisqu'il y a acheté. La personne morale devient un enrichissement
 * sourcé, jamais une condition d'existence de la fiche.
 */
import { prisma } from "./db";
import { estRetiree } from "./faits/retraits";

/**
 * Réduit une saisie à un domaine comparable.
 *
 * Sans cette normalisation, « Bergamotte.com », « www.bergamotte.com/panier »
 * et « https://bergamotte.com » produiraient trois fiches distinctes pour une
 * seule boutique.
 */
export function normaliserDomaine(saisie: string): string | null {
  const propre = saisie.trim().toLowerCase().replace(/\s/g, "");
  if (!propre || propre.length > 253) return null;
  const avecSchema = /^https?:\/\//.test(propre) ? propre : `https://${propre}`;
  try {
    const url = new URL(avecSchema);
    const hote = url.hostname.replace(/^www\./, "");
    // Un domaine comporte au moins un point et une extension alphabétique.
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hote)) return null;
    return hote;
  } catch {
    return null;
  }
}

/** Nom d'affichage par défaut : le domaine sans son extension, capitalisé. */
export function nomDepuisDomaine(domaine: string): string {
  const base = domaine.split(".")[0].replace(/[-_]+/g, " ").trim();
  return base
    .split(" ")
    // Le premier mot prend toujours la majuscule : « le Slip Francais » ne se
    // lit pas. Les articles courts en milieu de nom restent en minuscules.
    .map((mot, i) => (i === 0 || mot.length > 2 ? mot.charAt(0).toUpperCase() + mot.slice(1) : mot))
    .join(" ");
}

/**
 * Le nom sous lequel la boutique est désignée au lecteur : le domaine entier,
 * majuscule initiale. « Carpartsfrance.fr », « Palomano.com ».
 *
 * `Boutique.nom` ne convient pas pour cet usage. Il ne retient que le premier
 * label du domaine — l'extension disparaît, et le sous-domaine avec :
 * `tapjoy.helpshift.com` devient « Tapjoy », qui ne désigne plus rien. Or
 * l'extension fait partie de l'identité du site, et de la requête : on cherche
 * « palomano.com avis », pas « palomano avis ». La perdre sur la fiche, alors
 * que l'annuaire affiche le domaine complet, revenait à nommer deux choses
 * différentes au même endroit.
 *
 * La forme brute, en minuscules, reste celle de la ligne « Site : » et des
 * liens : c'est une adresse, pas un nom propre.
 */
export function nomAffiche(domaine: string): string {
  return domaine.charAt(0).toUpperCase() + domaine.slice(1);
}

/**
 * Les rattachements qui prouvent quelque chose : décidés par une personne, ou
 * écrits par le site lui-même. Les autres (Wikidata, OpenStreetMap, import)
 * sont des pistes : on les montre comme telles, et aucune réclamation n'est
 * mise au nom d'une société sur cette seule base.
 */
export const RATTACHEMENTS_PROUVES = new Set(["manuel", "facture", "mentions-legales", "bodacc"]);

/**
 * Le site cite désormais une autre société, et rien n'a encore tranché. La
 * boutique garde le lien, pour qu'un changement confirmé puisse être daté, mais
 * plus personne ne donne cette société pour le vendeur d'aujourd'hui.
 */
export const RATTACHEMENT_EN_DOUTE = "en-doute";

/** La boutique d'une adresse du site, ou rien si elle n'existe pas ou a été retirée. */
export async function boutiqueParSlug(slug: string): Promise<{ domaine: string; slug: string } | null> {
  const b = await prisma.boutique.findUnique({ where: { slug }, select: { domaine: true, slug: true } });
  return b && !(await estRetiree(prisma, "BOUTIQUE", b.domaine)) ? b : null;
}

function slugDepuisDomaine(domaine: string): string {
  return domaine.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Trouve ou crée la boutique correspondant à une saisie, et tente de lui
 * rattacher sa personne morale à partir des tables importées.
 */
export async function boutiquePour(saisie: string): Promise<{ id: string; domaine: string; slug: string } | null> {
  const domaine = normaliserDomaine(saisie);
  if (!domaine) return null;

  const existante = await prisma.boutique.findUnique({
    where: { domaine },
    // Le slug part avec : c'est l'adresse de la fiche où le signalement
    // paraîtra, et l'appelant doit pouvoir y renvoyer son auteur.
    select: { id: true, domaine: true, slug: true },
  });
  if (existante) return existante;

  const boutique = await prisma.boutique.create({
    data: { domaine, nom: nomDepuisDomaine(domaine), slug: slugDepuisDomaine(domaine) },
    select: { id: true, domaine: true, slug: true },
  });
  await rattacherEntreprise(boutique.id, domaine).catch(() => undefined);
  return boutique;
}

/**
 * Rattache une boutique à sa personne morale, si l'une des tables importées
 * connaît ce domaine.
 *
 * Wikidata et OpenStreetMap sont contributives : le rattachement est enregistré
 * avec sa provenance et n'est jamais présenté comme une vérification.
 */
export async function rattacherEntreprise(boutiqueId: string, domaine: string): Promise<boolean> {
  // La table stocke les sites sous forme https://hôte : on compare sur l'hôte,
  // avec et sans « www », puisque les deux écritures y coexistent.
  const connus = await prisma.siteConnu.findMany({
    where: { OR: [{ site: `https://${domaine}` }, { site: `https://www.${domaine}` }] },
    take: 2,
  });
  // Deux SIREN pour un même domaine : on ne tranche pas, on laisse non rattaché.
  if (connus.length !== 1) return false;

  const entreprise = await prisma.entreprise.findUnique({ where: { siren: connus[0].siren }, select: { id: true } });
  if (!entreprise) return false;

  await prisma.boutique.update({
    where: { id: boutiqueId },
    data: {
      entrepriseId: entreprise.id,
      rattachementSource: connus[0].origine,
      rattachementLe: new Date(),
    },
  });
  return true;
}
