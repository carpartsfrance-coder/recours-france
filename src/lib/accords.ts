/** Les petits mots devant un nom propre, pour qu'un titre construit se lise comme une phrase. */

/** « d’Amazon », « de Darty ». */
export const de = (nom: string): string => (/^[aeiouàâäéèêëîïôöùûü]/i.test(nom) ? `d’${nom}` : `de ${nom}`);

/** « à Lyon », « au Mans », « aux Ulis ». */
export const aCommune = (commune: string): string => (/^Le\s/i.test(commune) ? `au ${commune.slice(3)}` : /^Les\s/i.test(commune) ? `aux ${commune.slice(4)}` : `à ${commune}`);
