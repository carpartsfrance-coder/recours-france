/**
 * Signaler une erreur sur une fiche.
 *
 * Ce n'est ni une réclamation ni une contestation de dossier : la personne dit
 * qu'une information publiée est fausse. Le même formulaire sert aux sociétés et
 * aux boutiques, avec la liste de ce que chacune affiche.
 */
import { z } from "zod";

export const DONNEES_ENTREPRISE = [
  "Nom ou enseigne", "Site internet rattaché", "Coordonnées du service client", "Médiateur de la consommation", "État : en activité ou fermée", "Adresse du siège",
  "Activité", "Établissements", "Comptes", "Annonce légale ou procédure", "Vente ou reprise d’activité", "Qualification RGE", "Autre information",
];
export const DONNEES_BOUTIQUE = [
  "Vendeur : société ou SIREN", "Changement de vendeur ou de propriétaire", "Coordonnées du service client", "Adresse de retour", "Conditions de vente", "Médiateur de la consommation",
  "Site fermé", "Ce n’est pas une boutique", "Autre information",
];

export const schemaCorrection = z.object({
  slug: z.string().min(1).max(200),
  champ: z.string().trim().min(2, "Indiquez l’information concernée.").max(120),
  valeurActuelle: z.string().trim().max(300).optional(),
  valeurProposee: z.string().trim().max(300).optional(),
  explication: z.string().trim().min(20, "Expliquez l’erreur en quelques lignes.").max(1500),
  email: z.string().trim().toLowerCase().email("Indiquez une adresse email valide."),
  qualite: z.string().trim().max(120).optional(),
});

export type SaisieCorrection = z.infer<typeof schemaCorrection>;

/** Ce que l'on enregistre, commun aux deux tables. */
export const donneesCorrection = (d: SaisieCorrection) => ({
  champ: d.champ, valeurActuelle: d.valeurActuelle || null, valeurProposee: d.valeurProposee || null, explication: d.explication, email: d.email, qualite: d.qualite || null,
});

export const RECU = "C’est enregistré. Nous examinons chaque signalement sous 15 jours, et nous vous répondons à cette adresse. Une erreur qui vient d’un registre public doit aussi être corrigée auprès de lui, sinon elle reviendra à la prochaine mise à jour.";
