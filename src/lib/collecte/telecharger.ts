/**
 * Télécharger un fichier public officiel, et savoir s'il est entier.
 *
 * Deux gigaoctets sur une liaison ordinaire se coupent souvent. On garde ce qui
 * est arrivé et on demande la suite ; si la source a changé entre-temps, on
 * repart du début plutôt que de coller deux versions. Rien n'est rendu avant
 * que la taille annoncée soit atteinte.
 *
 * Seuls les sites des producteurs officiels sont joignables, redirections
 * comprises.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const HOTES_OFFICIELS = new Set([
  "www.data.gouv.fr", "static.data.gouv.fr", "files.data.gouv.fr", "object.files.data.gouv.fr", "tabular-api.data.gouv.fr",
  "data.economie.gouv.fr", "bodacc-datadila.opendatasoft.com", "data.ademe.fr", "api.insee.fr", "echanges.dila.gouv.fr",
]);

const hoteOfficiel = (u: URL): boolean => u.protocol === "https:" && HOTES_OFFICIELS.has(u.hostname) && !u.username && !u.port;

export class TelechargementRefuse extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TelechargementRefuse";
  }
}

export type OptionsTelechargement = {
  /** Nom du fichier obtenu, dans le dossier. */
  nom: string;
  dossier: string;
  /** Annoncés par le catalogue de la source, quand il les donne. */
  taille?: number | null;
  sha1?: string | null;
  sha256?: string | null;
  /** Ce que l'on avait la fois précédente : rien à reprendre si rien n'a changé. */
  etag?: string | null;
  modifieLe?: string | null;
  entetes?: Record<string, string>;
  maxOctets?: number;
  tentatives?: number;
  autorise?: (u: URL) => boolean;
  surProgression?: (recus: number, total: number | null) => void;
  /** Raccourci par les tests. */
  attendre?: (ms: number) => Promise<void>;
};

export type Telechargement = { chemin: string | null; inchange: boolean; url: string; etag: string | null; modifieLe: string | null; octetsRecus: number };

export const identite = (): string => {
  const contact = process.env.ROBOT_CONTACT?.trim() || "contact@recours-france.fr";
  return `RecoursFrance-Collecte/1.0 (+https://recours-france.fr/methodologie#robot; ${contact})`;
};

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const TROP_LONG = 15 * 60_000;

/** « Retry-After » en secondes ou en date. On respecte ce que la source demande. */
export function delaiDemande(entete: string | null, essai: number, maintenant = Date.now()): number {
  const s = Number(entete);
  if (entete && Number.isFinite(s)) return Math.max(0, s) * 1000;
  const d = entete ? Date.parse(entete) : NaN;
  if (!Number.isNaN(d)) return Math.max(0, d - maintenant);
  return Math.min(60_000, 2_000 * 2 ** essai);
}

/** Suit les redirections une à une : chacune doit rester chez un producteur connu. */
async function demander(url: string, entetes: Record<string, string>, autorise: (u: URL) => boolean): Promise<Response> {
  let courante = new URL(url);
  for (let saut = 0; saut <= 5; saut++) {
    if (!autorise(courante)) throw new TelechargementRefuse(`adresse hors de la liste des sources officielles : ${courante.hostname}`);
    const r = await fetch(courante, { headers: { "User-Agent": identite(), ...entetes }, redirect: "manual", cache: "no-store" });
    if (r.status < 300 || r.status >= 400 || r.status === 304) return r;
    const suite = r.headers.get("location");
    await r.body?.cancel();
    if (!suite) throw new TelechargementRefuse(`redirection sans destination depuis ${courante.hostname}`);
    courante = new URL(suite, courante);
  }
  throw new TelechargementRefuse("trop de redirections");
}

type Etat = { url: string; etag: string | null; modifieLe: string | null };

export async function telecharger(url: string, o: OptionsTelechargement): Promise<Telechargement> {
  const { autorise = hoteOfficiel, tentatives = 6, maxOctets = 20e9, attendre = pause } = o;
  await mkdir(o.dossier, { recursive: true });
  const final = path.join(o.dossier, o.nom);
  const partiel = `${final}.partiel`;
  const suivi = `${partiel}.json`;
  let recusEnTout = 0;

  for (let essai = 0; ; essai++) {
    const deja = (await stat(partiel).catch(() => null))?.size ?? 0;
    const etat = deja ? ((await readFile(suivi, "utf8").then(JSON.parse).catch(() => null)) as Etat | null) : null;
    const reprise = deja > 0 && etat?.url === url && Boolean(etat.etag ?? etat.modifieLe);
    const entetes: Record<string, string> = { ...o.entetes };
    if (reprise) {
      entetes.Range = `bytes=${deja}-`;
      entetes["If-Range"] = (etat!.etag?.startsWith("W/") ? etat!.modifieLe : etat!.etag) ?? etat!.modifieLe ?? "";
      if (!entetes["If-Range"]) delete entetes.Range;
    } else {
      if (o.etag) entetes["If-None-Match"] = o.etag;
      if (o.modifieLe) entetes["If-Modified-Since"] = o.modifieLe;
    }

    let r: Response;
    try {
      r = await demander(url, entetes, autorise);
    } catch (e) {
      if (e instanceof TelechargementRefuse || essai >= tentatives) throw e;
      await attendre(delaiDemande(null, essai));
      continue;
    }
    if (r.status === 304) {
      await r.body?.cancel();
      return { chemin: null, inchange: true, url, etag: o.etag ?? null, modifieLe: o.modifieLe ?? null, octetsRecus: recusEnTout };
    }
    if (r.status === 416) {
      // La source ne connaît pas cette position : le début gardé ne vaut plus rien.
      await r.body?.cancel();
      await rm(partiel, { force: true });
      if (essai >= tentatives) throw new TelechargementRefuse("la source refuse la reprise du téléchargement");
      continue;
    }
    if (r.status === 429 || r.status >= 500) {
      const delai = delaiDemande(r.headers.get("retry-after"), essai);
      await r.body?.cancel();
      if (essai >= tentatives) throw new TelechargementRefuse(`la source répond ${r.status} après ${essai + 1} essais`);
      if (delai > TROP_LONG) throw new TelechargementRefuse(`la source demande d’attendre ${Math.round(delai / 60_000)} minutes : à reprendre plus tard`);
      await attendre(delai);
      continue;
    }
    if (!r.ok || !r.body) {
      await r.body?.cancel();
      throw new TelechargementRefuse(`la source répond ${r.status}`);
    }
    // Une page d'erreur servie avec un code 200 ne doit pas passer pour des données.
    if (/text\/html/i.test(r.headers.get("content-type") ?? "")) {
      await r.body.cancel();
      throw new TelechargementRefuse("la source renvoie une page web au lieu du fichier attendu");
    }

    const suite = r.status === 206;
    const debut = suite ? deja : 0;
    const annonce = Number(r.headers.get("content-length") ?? NaN);
    const total = Number.isFinite(annonce) && !r.headers.get("content-encoding") ? debut + annonce : (o.taille ?? null);
    if (total !== null && total > maxOctets) {
      await r.body.cancel();
      throw new TelechargementRefuse(`fichier de ${Math.round(total / 1e6)} Mo, au-delà de la limite fixée`);
    }
    if (total !== null) {
      const { bavail, bsize } = await statfs(o.dossier);
      if (bavail * bsize < total - debut + 200e6) {
        await r.body.cancel();
        throw new TelechargementRefuse(`place insuffisante sur le disque : il faut ${Math.round((total - debut) / 1e6)} Mo`);
      }
    }
    const nouvel: Etat = { url, etag: r.headers.get("etag"), modifieLe: r.headers.get("last-modified") };
    await writeFile(suivi, JSON.stringify(nouvel));

    let recus = debut;
    try {
      const corps = Readable.fromWeb(r.body as never);
      corps.on("data", (m: Buffer) => {
        recus += m.length;
        recusEnTout += m.length;
        o.surProgression?.(recus, total);
        if (recus > maxOctets) corps.destroy(new TelechargementRefuse("fichier plus gros que la limite fixée"));
      });
      await pipeline(corps, createWriteStream(partiel, { flags: suite ? "a" : "w" }));
    } catch (e) {
      if (e instanceof TelechargementRefuse || essai >= tentatives) throw e;
      await attendre(delaiDemande(null, essai));
      continue;
    }
    if (total !== null && recus < total) {
      if (essai >= tentatives) throw new TelechargementRefuse(`téléchargement incomplet : ${recus} octets sur ${total}`);
      await attendre(delaiDemande(null, essai));
      continue;
    }
    if (o.taille && recus !== o.taille) {
      await rm(partiel, { force: true });
      throw new TelechargementRefuse(`taille inattendue : ${recus} octets, ${o.taille} annoncés par le catalogue`);
    }
    await verifierEmpreinte(partiel, o);
    await rename(partiel, final);
    await rm(suivi, { force: true });
    return { chemin: final, inchange: false, url, etag: nouvel.etag, modifieLe: nouvel.modifieLe, octetsRecus: recusEnTout };
  }
}

async function verifierEmpreinte(chemin: string, o: OptionsTelechargement) {
  for (const [algo, attendue] of [["sha256", o.sha256], ["sha1", o.sha1]] as const) {
    if (!attendue) continue;
    const h = createHash(algo);
    for await (const m of createReadStream(chemin, { highWaterMark: 1 << 20 })) h.update(m as Buffer);
    if (h.digest("hex") !== attendue.toLowerCase()) {
      await rm(chemin, { force: true });
      throw new TelechargementRefuse(`empreinte ${algo} différente de celle du catalogue : fichier altéré`);
    }
    return;
  }
}

/** Lecture d'une petite réponse JSON chez un producteur officiel. */
export async function lireJson<T>(url: string, o: { entetes?: Record<string, string>; autorise?: (u: URL) => boolean; tentatives?: number; attendre?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const { autorise = hoteOfficiel, tentatives = 5, attendre = pause } = o;
  for (let essai = 0; ; essai++) {
    let r: Response;
    try {
      r = await demander(url, { Accept: "application/json", ...o.entetes }, autorise);
    } catch (e) {
      if (e instanceof TelechargementRefuse || essai >= tentatives) throw e;
      await attendre(delaiDemande(null, essai));
      continue;
    }
    if ((r.status === 429 || r.status >= 500) && essai < tentatives) {
      const delai = delaiDemande(r.headers.get("retry-after"), essai);
      await r.body?.cancel();
      if (delai > TROP_LONG) throw new TelechargementRefuse(`la source demande d’attendre ${Math.round(delai / 60_000)} minutes : à reprendre plus tard`);
      await attendre(delai);
      continue;
    }
    if (!r.ok) {
      await r.body?.cancel();
      throw new TelechargementRefuse(`la source répond ${r.status}`);
    }
    return (await r.json()) as T;
  }
}

export type Ressource = { url: string; titre: string; taille: number | null; sha1: string | null; sha256: string | null; modifieeLe: string | null };

/**
 * Trouve le fichier courant d'un jeu de data.gouv.fr.
 *
 * L'adresse change à chaque millésime : on la demande au catalogue au lieu de
 * l'inscrire dans le code, où elle désignerait un jour un fichier périmé.
 */
export async function ressourceDataGouv(jeu: string, motif: RegExp, o: Parameters<typeof lireJson>[1] & { base?: string } = {}): Promise<Ressource> {
  type Rep = { resources?: { title?: string; url?: string; filesize?: number | null; checksum?: { type?: string; value?: string } | null; last_modified?: string; type?: string }[] };
  const { base = "https://www.data.gouv.fr/api/1/datasets", ...reste } = o;
  const rep = await lireJson<Rep>(`${base}/${jeu}/`, reste);
  const r = (rep.resources ?? [])
    // Le même stock existe en Parquet, avec sa notice en PDF : ni l'un ni l'autre ne se lit en flux.
    .filter((x) => x.url && !/parquet/i.test(`${x.url} ${x.title ?? ""}`) && !/\.(pdf|xlsx?|docx?)($|\?)/i.test(x.url) && (motif.test(x.title ?? "") || motif.test(x.url)))
    .sort((a, b) => (b.last_modified ?? "").localeCompare(a.last_modified ?? ""))[0];
  if (!r?.url) throw new TelechargementRefuse(`aucun fichier « ${motif.source} » dans le jeu « ${jeu} »`);
  const somme = (t: string) => (r.checksum?.type?.toLowerCase() === t ? (r.checksum.value ?? null) : null);
  return { url: r.url, titre: r.title ?? "", taille: r.filesize ?? null, sha1: somme("sha1"), sha256: somme("sha256"), modifieeLe: r.last_modified ?? null };
}
