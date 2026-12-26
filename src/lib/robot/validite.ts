/**
 * Combien de jours vaut une information relevée sur un site.
 *
 * Au-delà, elle n'est plus proposée tant qu'on ne l'a pas relue : un vieux délai
 * ou un vieux courriel fait perdre plus de temps que leur absence.
 */
export const VALIDITE = { contact: 120, conditions: 180, mediateur: 180 };

/** Marge gardée avant la péremption d'un contact : une panne du robot ou un site fermé un mois ne doivent pas l'effacer. */
export const MARGE_RELECTURE_JOURS = 40;
