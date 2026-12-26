/**
 * La mémoire des pages prêtes à servir (réglage `cacheHandler` de Next).
 *
 * Par défaut, Next écrit chaque page sur le disque et n'y fait jamais le ménage.
 * À l'échelle de l'annuaire, cela pose trois problèmes, tous constatés :
 *
 *  - une fiche y prend 180 Ko : le jour où Google en ouvre cinquante mille, il
 *    faut 9 Go, et l'hébergeur arrête un service qui dépasse sa place ;
 *  - effacer une page ne fait que la marquer en mémoire. Au redémarrage la marque
 *    est perdue, le fichier non : une société retirée reparaissait telle quelle ;
 *  - une page en préparation au moment où on l'efface se rangeait juste après,
 *    avec son ancien contenu.
 *
 * Ici, rien ne va sur le disque, la place est comptée, et effacer supprime. Les
 * pages sont gardées comprimées : 26 Ko au lieu de 180, soit six fois plus de
 * fiches pour la même mémoire. Au redémarrage tout est vide, et se refait à la
 * demande.
 *
 * Ce fichier est chargé par Next sans passer par la construction : du JavaScript
 * ordinaire, sans import du projet.
 */
const { promisify } = require("node:util");
const v8 = require("node:v8");
const zlib = require("node:zlib");

const comprimer = promisify(zlib.brotliCompress);
const decomprimer = promisify(zlib.brotliDecompress);
/**
 * Niveau 3 : aussi rapide que gzip au plus vite, et un tiers plus petit. Avec une
 * fenêtre de 256 Ko, plus grande qu'une fiche : celle d'origine, quatre mégaoctets
 * réservés pour chaque page, obligeait une petite machine à faire le ménage complet
 * de sa mémoire toutes les huit fiches.
 */
const COMPRESSION = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3, [zlib.constants.BROTLI_PARAM_LGWIN]: 18 } };

const PLACE = Math.max(1, Number(process.env.MEMOIRE_PAGES_MO) || 48) * 1024 * 1024;
/** Une page met bien moins à se préparer, même sous la charge : passé ce délai, elle date d'après l'effacement. */
const PREPARATION_MS = 30_000;
/** Ce que coûte une entrée en plus de sa page : clé, étiquettes, place dans la table. */
const SURCOUT = 1024;
/** Next retient la durée de vie de chaque adresse servie, sans limite : 230 octets, soit 23 Mo pour cent mille. */
const DUREES_MAX = 10_000;

/** @type {Map<string, { page: Buffer, etiquettes: string[], lastModified: number, cacheControl: unknown }>} De la plus anciennement lue à la plus récente. */
const pages = new Map();
/** @type {Map<string, number>} Étiquettes effacées il y a peu, et quand. */
const effacees = new Map();
let occupee = 0;
let rangees = 0;

function retirer(cle) {
  const e = pages.get(cle);
  if (!e) return;
  occupee -= e.page.length + SURCOUT;
  pages.delete(cle);
}

function oublierEffacements(maintenant) {
  for (const [etiquette, le] of effacees) {
    if (maintenant - le < PREPARATION_MS) return;
    effacees.delete(etiquette);
  }
}

/** La durée de vie voyage avec chaque page : la copie que Next garde à part ne nous sert pas. */
function oublierDurees() {
  if (++rangees % DUREES_MAX) return;
  try {
    require("next/dist/server/lib/incremental-cache/shared-cache-controls.external").SharedCacheControls.cacheControls.clear();
  } catch {
    // Rangé ailleurs dans une autre version de Next : on y perd un peu de mémoire, rien d'autre.
  }
}

/** Une page servie telle quelle, sans rien préparer : elle a sa propre file à l'entrée du site (`lib/affluence.ts`). */
globalThis.__pagePrete = (chemin) => {
  const e = pages.get(chemin);
  return e !== undefined && Date.now() - e.lastModified < (e.cacheControl?.expire ?? Infinity) * 1000;
};

module.exports = class MemoirePages {
  async get(cle) {
    const e = pages.get(cle);
    if (!e) return null;
    pages.delete(cle);
    pages.set(cle, e);
    return { value: v8.deserialize(await decomprimer(e.page)), lastModified: e.lastModified, cacheControl: e.cacheControl };
  }

  async set(cle, valeur, contexte) {
    // Le site ne garde pas les réponses des services qu'il interroge, seulement ses pages.
    if (valeur?.kind === "FETCH") return;
    oublierDurees();
    // Une adresse inconnue ne prend pas la place d'une vraie page, et la fiche qui y naîtra se verra tout de suite.
    const introuvable = valeur?.status >= 400 && !cle.endsWith("/_not-found");
    if (!valeur || introuvable) return retirer(cle);

    const lastModified = Date.now();
    const page = await comprimer(v8.serialize(valeur), COMPRESSION);
    const etiquettes = String(valeur.headers?.["x-next-cache-tags"] ?? "").split(",").filter(Boolean);
    retirer(cle);
    oublierEffacements(Date.now());
    if (etiquettes.some((x) => effacees.has(x))) return;
    pages.set(cle, { page, etiquettes, lastModified, cacheControl: contexte?.cacheControl });
    occupee += page.length + SURCOUT;
    for (const ancienne of pages.keys()) {
      if (occupee <= PLACE) break;
      retirer(ancienne);
    }
  }

  async revalidateTag(etiquettes) {
    const demandees = new Set([etiquettes].flat());
    const maintenant = Date.now();
    oublierEffacements(maintenant);
    for (const x of demandees) {
      effacees.delete(x);
      effacees.set(x, maintenant);
    }
    for (const [cle, e] of pages) if (e.etiquettes.some((x) => demandees.has(x))) retirer(cle);
  }

  resetRequestCache() {}

  /** Pour les essais : ce qui est gardé en ce moment. */
  static etat() {
    return { pages: pages.size, octets: occupee, place: PLACE };
  }
};
