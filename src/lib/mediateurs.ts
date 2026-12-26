/**
 * Reconnaître un médiateur, et juger ce qu'un site en dit.
 *
 * Le nom cité par un site doit se retrouver dans la liste officielle de la
 * commission d'évaluation (CECMC). Un médiateur inconnu d'elle n'est pas
 * forcément faux — la liste change — mais on ne l'affiche pas comme une voie de
 * recours avant que quelqu'un ait regardé. Et si deux pages d'un même site en
 * nomment deux, on n'en recommande aucun : une saisine au mauvais endroit est
 * perdue.
 *
 * Deux moments appellent ces règles : la visite d'un site, et la mise à jour de
 * la liste officielle. Elles vivent donc ici, et non dans l'un des deux.
 */
import type { Mediateur, Prisma } from "@prisma/client";
import { versJour } from "./dates";
import { HUMAIN, ouvrirVerification } from "./faits/verifications";

type Tx = Prisma.TransactionClient;
export type MediateurOfficiel = Pick<Mediateur, "id" | "nom" | "organisme" | "alias" | "siteWeb" | "cecmcVerifieLe" | "verifieLe">;

const VIDES = /\b(le|la|les|l|du|de|des|d|mediateur|mediation|consommation|service|association|centre|asso)\b/g;
export const cleMediateur = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(VIDES, " ").replace(/[^a-z0-9]+/g, " ").trim();
const hoteDe = (u: string | null): string | null => { try { return u ? new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "") : null; } catch { return null; } };

/** Le même site, ou exactement le même nom une fois les mots vides ôtés. Jamais une ressemblance. */
export function reconnaitre<M extends Pick<MediateurOfficiel, "nom" | "organisme" | "alias" | "siteWeb">>(liste: M[], cite: { nom: string; url: string | null }): M | null {
  const hote = hoteDe(cite.url);
  const nom = cleMediateur(cite.nom);
  return liste.find((x) => hote && hoteDe(x.siteWeb) === hote)
    ?? liste.find((x) => nom.length >= 3 && [x.nom, x.organisme ?? "", ...x.alias].some((n) => cleMediateur(n) === nom)) ?? null;
}

/**
 * L'état se juge sur tout ce que le site dit encore, pas sur la seule page
 * relue aujourd'hui. Rend vrai si une question vient de s'ouvrir.
 */
export async function jugerDesignations(tx: Tx, domaine: string, maintenant: Date, auteur: string): Promise<boolean> {
  const toutes = await tx.designationMediateur.findMany({ where: { domaine, remplaceLe: null, etat: { not: "REFUSEE" }, destinataires: { not: "PROFESSIONNELS" } }, orderBy: { nomCite: "asc" } });
  const contradiction = new Set(toutes.map((d) => d.mediateurId ?? cleMediateur(d.nomCite))).size > 1;
  for (const d of toutes) {
    const etat = contradiction ? "CONTRADICTOIRE" : d.mediateurId ? "CONFIRMEE" : "A_CONTROLER";
    if (d.etat !== etat) await tx.designationMediateur.update({ where: { id: d.id }, data: { etat } });
  }
  const type = contradiction ? "MEDIATEUR_CONTRADICTOIRE" : toutes.some((d) => !d.mediateurId) ? "MEDIATEUR_INCONNU" : null;
  await tx.verification.updateMany({
    where: { sujetType: "DOMAINE", sujetCle: domaine, champ: "mediateur", etat: "OUVERTE", ...(type ? { type: { not: type } } : {}) },
    data: { etat: "EXPIREE", decision: "Il n’y a plus de doute", traiteLe: maintenant, traitePar: auteur },
  });
  if (!type) return false;
  return ouvrirVerification(tx, {
    type, sujetType: "DOMAINE", sujetCle: domaine, champ: "mediateur", priorite: contradiction ? 20 : 45,
    cause: contradiction ? "Le site cite plusieurs médiateurs différents" : "Le médiateur cité par le site n’a pas été retrouvé dans la liste officielle",
    sources: toutes.map((d) => ({ source: `Site ${domaine}`, valeur: d.nomCite, url: d.urlSource, date: versJour(d.versionDu), preuve: d.preuve })), proposee: toutes.map((d) => d.nomCite),
  });
}

/**
 * La liste officielle a changé : on relit les citations restées sans réponse, et
 * celles dont le médiateur n'y figure plus. Rend les domaines dont l'état a bougé.
 */
export async function relireDesignations(tx: Tx, maintenant: Date, auteur: string): Promise<string[]> {
  const liste = await tx.mediateur.findMany({ where: { retireLe: null } });
  const officiels = new Set(liste.map((m) => m.id));
  const vivantes = await tx.designationMediateur.findMany({ where: { remplaceLe: null, etat: { not: "REFUSEE" } }, orderBy: { domaine: "asc" } });
  const changes = new Set<string>();
  for (const d of vivantes) {
    const trouve = reconnaitre(liste, { nom: d.nomCite, url: d.urlCitee });
    // Un rapprochement déjà fait vaut tant que ce médiateur reste sur la liste ;
    // fait par une personne, il passe aussi devant ce que la machine reconnaît.
    const tenu = d.mediateurId && officiels.has(d.mediateurId) ? d.mediateurId : null;
    const mediateurId = (d.extracteur === HUMAIN ? tenu : null) ?? trouve?.id ?? tenu;
    const officiel = liste.find((m) => m.id === mediateurId);
    if (mediateurId !== d.mediateurId) changes.add(d.domaine);
    const referenceLe = officiel ? (officiel.cecmcVerifieLe ?? officiel.verifieLe) : null;
    if (mediateurId !== d.mediateurId || referenceLe?.getTime() !== d.referenceLe?.getTime()) await tx.designationMediateur.update({ where: { id: d.id }, data: { mediateurId, referenceLe } });
  }
  for (const domaine of changes) if (domaine) await jugerDesignations(tx, domaine, maintenant, auteur);
  return [...changes].filter(Boolean);
}
