/**
 * Les fonctions qu'on peut éteindre séparément, sans redéployer.
 *
 * Tout est allumé par défaut : une variable absente ne doit pas laisser une
 * fonction livrée mais muette. On écrit « non » pour l'éteindre.
 */
export type OptionSite = "PAGES_SUIVANTES" | "LIENS_ENTRE_FICHES" | "SELECTIONS";

export const allumee = (nom: OptionSite): boolean => !/^(non|0|false|off)$/i.test((process.env[nom] ?? "").trim());
