/**
 * Combien de jours vaut une information relevée sur un site.
 *
 * Au-delà, elle n'est plus proposée tant qu'on ne l'a pas relue : un vieux délai
 * ou un vieux courriel fait perdre plus de temps que leur absence.
 */
export const VALIDITE = { contact: 120, conditions: 180, mediateur: 180 };
