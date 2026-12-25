/**
 * Garde-fou commun à tous les outils d'essai.
 *
 * Ces outils écrivent, vident et reconstruisent des tables. Lancés par erreur
 * avec l'adresse de la production dans l'environnement, ils détruiraient treize
 * millions de fiches. Le contrôle porte donc sur deux points à la fois : la
 * machine (locale) et le nom de la base (qui doit s'avouer d'essai).
 *
 * Aucune option ne permet de passer outre : un garde-fou qu'on désactive d'un
 * drapeau finit toujours par l'être.
 */
const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const NOM_D_ESSAI = /(dev|test|essai|avant|demo|charge)/i;

export function exigerBaseLocale(url = process.env.DATABASE_URL): URL {
  if (!url) throw new Error("DATABASE_URL absente : aucun outil d'essai ne se lance sans base désignée.");
  const u = new URL(url);
  const base = u.pathname.replace(/^\//, "");
  if (!HOTES_LOCAUX.has(u.hostname)) {
    throw new Error(`Outil d'essai refusé : la base est sur « ${u.hostname} », pas sur cette machine.`);
  }
  if (!NOM_D_ESSAI.test(base)) {
    throw new Error(`Outil d'essai refusé : la base « ${base} » ne porte pas un nom d'essai (dev, test, essai, demo…).`);
  }
  return u;
}
