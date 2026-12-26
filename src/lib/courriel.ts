/**
 * L'adresse électronique qu'un visiteur peut donner : une seule, toute simple.
 *
 * La norme permet d'y glisser un commentaire, un nom, des guillemets ou une liste.
 * Personne n'en tape dans un formulaire, sauf par erreur ou par malice, et chaque
 * logiciel les lit à sa façon. « jean;dupont@exemple.fr », où le doigt a pris le
 * point-virgule pour le point, partait chez dupont@exemple.fr : un inconnu recevait
 * le lien privé du dossier de Jean.
 *
 * L'écran, le serveur et l'envoi lisent cette même règle.
 */

/** Aucun serveur n'accepte plus long. Contrôlé d'abord : une adresse démesurée figeait le site. */
const LONGUEUR_MAX = 254;

/** Avant l'arobase, des mots sans accent séparés par des points. Après, un nom de domaine, accents admis. */
const ADRESSE_SIMPLE =
  /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.)+\p{L}[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}]$/u;

export const courrielValide = (adresse: string): boolean => adresse.length <= LONGUEUR_MAX && ADRESSE_SIMPLE.test(adresse);
