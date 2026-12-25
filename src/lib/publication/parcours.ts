/**
 * Le « que faire » d'une fiche, déduit de ce qu'elle contient déjà.
 *
 * Il n'est pas enregistré avec elle : il découle des contacts, des services et de
 * l'état de l'entreprise. La page, l'administration et la mesure des doublons le
 * demandent ici, pour ne jamais donner trois réponses à la même question.
 */
import { jourLong } from "../dates";
import { construireParcours, type MotifResolu } from "../parcours/parcours";
import type { ContenuBoutique, ContenuEntreprise } from "./types";

/** À qui l'on écrit : la société quand le site l'établit, sinon la boutique sous le nom que le client connaît. */
export const interlocuteurDe = (c: ContenuEntreprise | ContenuBoutique): string => (c.type === "BOUTIQUE" && c.vendeur?.prouve && c.vendeur.nom ? c.vendeur.nom : c.nom);

export function parcoursDe(c: ContenuEntreprise | ContenuBoutique): MotifResolu[] {
  const r = c.relais;
  return construireParcours({
    nom: interlocuteurDe(c), famille: c.famille, offre: c.offre, services: c.services, canaux: c.contacts,
    relais: r ? { qui: r.qui, precision: r.precision, source: r.preuve.url ? { url: r.preuve.url, texte: `${r.preuve.source}${r.preuve.le ? `, ${jourLong(r.preuve.le)}` : ""}` } : null } : null,
    // Un site dont la société est fermée, mais qui répond encore, garde ses contacts.
    vendeurs: c.type === "BOUTIQUE" ? c.choix.length : 1,
    fermee: c.type === "ENTREPRISE" ? !c.identite.active : c.vendeur?.active === false && c.contacts.length === 0,
  });
}
