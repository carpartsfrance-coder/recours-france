/**
 * Les fonctions qu'on peut éteindre séparément, sans redéployer.
 *
 * Tout est allumé par défaut : une variable absente ne doit pas laisser une
 * fonction livrée mais muette. On écrit « non » pour l'éteindre.
 */
export type OptionSite = "PAGES_SUIVANTES" | "LIENS_ENTRE_FICHES" | "SELECTIONS" | "ESSAIS" | "COMPTAGES";

export const allumee = (nom: OptionSite): boolean => !/^(non|0|false|off)$/i.test((process.env[nom] ?? "").trim());

/**
 * Les sources à lire chaque nuit, par leur nom (`npm run collecte:importer -- liste`).
 *
 * Vide par défaut, à l'inverse des fonctions du site : un import écrit dans la
 * base et appelle un producteur extérieur. Il ne part que si on l'a demandé.
 */
export const sourcesChoisies = (): string[] => [...new Set((process.env.COLLECTE_AUTO ?? "").split(/[\s,;]+/).filter(Boolean))];

export const robotActif = (): boolean => process.env.ROBOT_ACTIF === "oui";
