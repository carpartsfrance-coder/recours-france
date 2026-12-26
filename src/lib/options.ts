/**
 * Les fonctions qu'on peut éteindre séparément, sans redéployer.
 *
 * Tout est allumé par défaut : une variable absente ne doit pas laisser une
 * fonction livrée mais muette. On écrit « non » pour l'éteindre.
 */
export type OptionSite = "PAGES_SUIVANTES" | "LIENS_ENTRE_FICHES" | "SELECTIONS" | "ESSAIS" | "COMPTAGES";

export const allumee = (nom: OptionSite): boolean => !/^(non|0|false|off)$/i.test((process.env[nom] ?? "").trim());

/**
 * Un réglage en nombre.
 *
 * Une variable laissée vide chez l'hébergeur vaut « absente », jamais zéro : un
 * sursis de zéro jour ferait sortir d'un coup des milliers de fiches de Google.
 * Une valeur illisible ou trop petite prend la valeur par défaut, ou `illisible`
 * quand la prudence en demande une autre.
 */
export function reglage(nom: string, defaut: number, { min = 0, max = Infinity, illisible = defaut } = {}): number {
  const brut = (process.env[nom] ?? "").replace(/[\s%]/g, "").replace(",", ".");
  if (!brut) return defaut;
  const n = Number(brut);
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : illisible;
}

/**
 * Les sources à lire chaque nuit, par leur nom (`npm run collecte:importer -- liste`).
 *
 * Vide par défaut, à l'inverse des fonctions du site : un import écrit dans la
 * base et appelle un producteur extérieur. Il ne part que si on l'a demandé.
 */
export const sourcesChoisies = (): string[] => [...new Set((process.env.COLLECTE_AUTO ?? "").split(/[\s,;]+/).filter(Boolean))];

export const robotActif = (): boolean => process.env.ROBOT_ACTIF === "oui";

/**
 * Courriels de suivi envoyés au plus en une nuit. Zéro, ou une valeur illisible,
 * les arrête tous.
 *
 * Le service d'envoi compte aussi les courriels des dossiers : au-delà de sa
 * limite du jour, plus rien ne partirait, pas même un lien de dossier.
 */
export const suivisParNuit = (): number => Math.floor(reglage("SUIVIS_PAR_NUIT", 50, { max: 5_000, illisible: 0 }));

/** Pourquoi les courriels de suivi ne partent pas cette nuit, ou null. */
export function suivisEteints(sources: string[], courriel: boolean): string | null {
  if (!sources.includes("bodacc")) return "le BODACC n’est pas lu chaque nuit (COLLECTE_AUTO)";
  if (suivisParNuit() === 0) return "arrêtés par le réglage SUIVIS_PAR_NUIT";
  return courriel ? null : "envoi de courriels éteint (MAIL_ENABLED)";
}
