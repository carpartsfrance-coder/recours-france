/**
 * Lire un fichier public de plusieurs gigaoctets sans jamais le tenir en mémoire.
 *
 * Trois formats suffisent : CSV, JSON ligne à ligne, et leurs versions
 * compressées (gzip, zip). Le zip est lu ici plutôt que par `unzip` : le
 * programme n'existe pas partout, et surtout il rendait un fichier tronqué sans
 * le dire. Un téléchargement coupé doit être vu avant d'écrire une ligne.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";
import { createGunzip, createInflateRaw, crc32 } from "node:zlib";
import { pipeline, Transform, type Readable } from "node:stream";

export class FichierInvalide extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FichierInvalide";
  }
}

export async function empreinteFichier(chemin: string): Promise<{ empreinte: string; taille: number }> {
  const h = createHash("sha256");
  for await (const morceau of createReadStream(chemin, { highWaterMark: 1 << 20 })) h.update(morceau as Buffer);
  return { empreinte: h.digest("hex"), taille: (await stat(chemin)).size };
}

type EntreeZip = { nom: string; methode: number; compresse: number; taille: number; crc: number; decalage: number };

async function lire(fd: FileHandle, position: number, longueur: number): Promise<Buffer> {
  const tampon = Buffer.alloc(longueur);
  const { bytesRead } = await fd.read(tampon, 0, longueur, position);
  if (bytesRead !== longueur) throw new FichierInvalide("archive incomplète : lecture interrompue");
  return tampon;
}

/** Le sommaire d'un zip est à la fin : s'il manque, le téléchargement s'est arrêté avant. */
export async function sommaireZip(chemin: string): Promise<EntreeZip[]> {
  const fd = await open(chemin, "r");
  try {
    const { size } = await fd.stat();
    const queue = await lire(fd, Math.max(0, size - 65_557), Math.min(size, 65_557));
    let p = -1;
    for (let i = queue.length - 22; i >= 0; i--) if (queue.readUInt32LE(i) === 0x06054b50) { p = i; break; }
    if (p < 0) throw new FichierInvalide("archive incomplète : le sommaire de fin est absent");
    let nombre = queue.readUInt16LE(p + 10);
    let tailleSommaire = queue.readUInt32LE(p + 12);
    let debut = queue.readUInt32LE(p + 16);
    if ((nombre === 0xffff || debut === 0xffffffff || tailleSommaire === 0xffffffff) && p >= 20 && queue.readUInt32LE(p - 20) === 0x07064b50) {
      const z = await lire(fd, Number(queue.readBigUInt64LE(p - 20 + 8)), 56);
      if (z.readUInt32LE(0) !== 0x06064b50) throw new FichierInvalide("archive illisible : sommaire étendu absent");
      nombre = Number(z.readBigUInt64LE(32));
      tailleSommaire = Number(z.readBigUInt64LE(40));
      debut = Number(z.readBigUInt64LE(48));
    }
    if (nombre > 1000 || tailleSommaire > 10_000_000) throw new FichierInvalide("archive refusée : trop de fichiers");
    const s = await lire(fd, debut, tailleSommaire);
    const entrees: EntreeZip[] = [];
    for (let i = 0, n = 0; n < nombre; n++) {
      if (s.readUInt32LE(i) !== 0x02014b50) throw new FichierInvalide("archive illisible : sommaire abîmé");
      const [ln, le, lc] = [s.readUInt16LE(i + 28), s.readUInt16LE(i + 30), s.readUInt16LE(i + 32)];
      const e: EntreeZip = {
        nom: s.toString("utf8", i + 46, i + 46 + ln), methode: s.readUInt16LE(i + 10), crc: s.readUInt32LE(i + 16),
        compresse: s.readUInt32LE(i + 20), taille: s.readUInt32LE(i + 24), decalage: s.readUInt32LE(i + 42),
      };
      // Au-delà de quatre gigaoctets, les vraies valeurs sont dans un champ annexe.
      for (let x = i + 46 + ln; x < i + 46 + ln + le - 4; ) {
        const [id, longueur] = [s.readUInt16LE(x), s.readUInt16LE(x + 2)];
        if (id === 1) {
          let y = x + 4;
          for (const champ of ["taille", "compresse", "decalage"] as const) {
            if (e[champ] === 0xffffffff) { e[champ] = Number(s.readBigUInt64LE(y)); y += 8; }
          }
        }
        x += 4 + longueur;
      }
      entrees.push(e);
      i += 46 + ln + le + lc;
    }
    return entrees;
  } finally {
    await fd.close();
  }
}

/** Contrôle la taille et la somme annoncées, une fois tout lu. */
function verificateur(nom: string, taille: number, crc: number): Transform {
  let lu = 0;
  let somme = 0;
  return new Transform({
    transform(morceau: Buffer, _, suite) {
      lu += morceau.length;
      somme = crc32(morceau, somme);
      suite(lu > taille ? new FichierInvalide(`${nom} : plus long qu’annoncé`) : null, morceau);
    },
    flush(suite) {
      suite(lu !== taille ? new FichierInvalide(`${nom} : ${lu} octets lus sur ${taille} annoncés`) : somme !== crc ? new FichierInvalide(`${nom} : somme de contrôle fausse`) : null);
    },
  });
}

async function octets(chemin: string): Promise<Readable> {
  if (/\.zip$/i.test(chemin)) {
    const entrees = (await sommaireZip(chemin)).filter((e) => !e.nom.endsWith("/"));
    const utiles = entrees.filter((e) => /\.(csv|txt|jsonl?|ndjson)$/i.test(e.nom));
    if (utiles.length !== 1) throw new FichierInvalide(`archive inattendue : ${utiles.length} fichier(s) de données au lieu d’un`);
    const e = utiles[0];
    if (e.methode !== 0 && e.methode !== 8) throw new FichierInvalide(`compression ${e.methode} non prise en charge`);
    const fd = await open(chemin, "r");
    const tete = await lire(fd, e.decalage, 30);
    await fd.close();
    if (tete.readUInt32LE(0) !== 0x04034b50) throw new FichierInvalide("archive illisible : entrée introuvable");
    const debut = e.decalage + 30 + tete.readUInt16LE(26) + tete.readUInt16LE(28);
    const brut = createReadStream(chemin, { start: debut, end: debut + Math.max(0, e.compresse - 1), highWaterMark: 1 << 20 });
    const controle = verificateur(e.nom, e.taille, e.crc);
    return e.methode === 8 ? pipeline(brut, createInflateRaw(), controle, () => undefined) : pipeline(brut, controle, () => undefined);
  }
  const brut = createReadStream(chemin, { highWaterMark: 1 << 20 });
  return /\.gz$/i.test(chemin) ? pipeline(brut, createGunzip(), () => undefined) : brut;
}

async function* ouvrirTexte(chemin: string): AsyncGenerator<string> {
  const flux = await octets(chemin);
  flux.setEncoding("utf8");
  try {
    for await (const morceau of flux) yield morceau as string;
  } catch (e) {
    // « unexpected end of file » ne dit rien à personne : le fichier est coupé.
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (/^Z_|PREMATURE_CLOSE/.test(code)) throw new FichierInvalide(`fichier compressé incomplet ou abîmé (${(e as Error).message})`);
    throw e;
  }
}

const LIGNE_MAX = 4_000_000;

function champs(ligne: string, separateur: string): string[] {
  const l = ligne.endsWith("\r") ? ligne.slice(0, -1) : ligne;
  if (!l.includes('"')) return l.split(separateur);
  const sortie: string[] = [];
  let courant = "";
  let entre = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (entre) {
      if (c !== '"') courant += c;
      else if (l[i + 1] === '"') { courant += '"'; i++; }
      else entre = false;
    } else if (c === '"') entre = true;
    else if (c === separateur) { sortie.push(courant); courant = ""; }
    else courant += c;
  }
  sortie.push(courant);
  return sortie;
}

/**
 * Une ligne finit au retour à la ligne, sauf s'il est entre guillemets.
 *
 * `entiere` juge la dernière quand rien ne la termine : un fichier coupé
 * s'arrête presque toujours au milieu d'une ligne.
 */
async function* lignes(source: AsyncIterable<string>, guillemets: boolean, entiere: (l: string) => boolean): AsyncGenerator<string[]> {
  let reste = "";
  let premier = true;
  for await (const morceau of source) {
    let texte = reste + morceau;
    if (premier) { texte = texte.replace(/^\uFEFF/, ""); premier = false; }
    const lot: string[] = [];
    let debut = 0;
    let cherche = 0;
    for (;;) {
      const fin = texte.indexOf("\n", cherche);
      if (fin < 0) break;
      if (guillemets) {
        let n = 0;
        for (let i = texte.indexOf('"', debut); i >= 0 && i < fin; i = texte.indexOf('"', i + 1)) n++;
        if (n % 2 === 1) {
          if (fin - debut > LIGNE_MAX) throw new FichierInvalide("guillemet jamais refermé");
          cherche = fin + 1;
          continue;
        }
      }
      if (fin > debut) lot.push(texte.slice(debut, fin));
      debut = cherche = fin + 1;
    }
    reste = texte.slice(debut);
    if (reste.length > LIGNE_MAX) throw new FichierInvalide("ligne démesurée");
    if (lot.length) yield lot;
  }
  if (!reste.trim()) return;
  if (!entiere(reste)) throw new FichierInvalide("fichier tronqué : la dernière ligne est coupée");
  yield [reste];
}

/** Une ligne de source, quel que soit le format. `v` rend toujours un texte nettoyé. */
export type Brut = { v(nom: string): string; json?: Record<string, unknown>; colonnes: number };
export type Lecture = { entete: string[]; lots: AsyncGenerator<Brut[]> };

/**
 * Ouvre un fichier et rend son en-tête puis ses lignes, par paquets.
 *
 * L'en-tête est rendu avant tout : une colonne renommée par la source se voit
 * tout de suite, pas après deux heures d'écriture.
 */
export async function lireFichier(chemin: string): Promise<Lecture> {
  const texte = ouvrirTexte(chemin);
  if (/\.(jsonl|ndjson)(\.gz|\.zip)?$/i.test(chemin)) {
    return {
      entete: [],
      lots: (async function* () {
        for await (const lot of lignes(texte, false, (l) => objetDe(l) !== undefined)) {
          yield lot.map((l): Brut => {
            const json = objetDe(l);
            return { json, colonnes: json ? Object.keys(json).length : -1, v: (nom) => texteDe(json?.[nom]) };
          });
        }
      })(),
    };
  }
  let largeur = 0;
  let separateur = ",";
  const flux = lignes(texte, true, (l) => !largeur || champs(l, separateur).length === largeur);
  const premier = await flux.next();
  if (premier.done) throw new FichierInvalide("fichier vide");
  const [ligneEntete, ...suite] = premier.value;
  separateur = [";", ",", "\t"].map((s) => [s, ligneEntete.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const entete = champs(ligneEntete, separateur).map((c) => c.trim());
  largeur = entete.length;
  const rang = new Map(entete.map((c, i) => [c, i]));
  const versBrut = (l: string): Brut => {
    const c = champs(l, separateur);
    return { colonnes: c.length, v: (nom) => c[rang.get(nom) ?? -1]?.trim() ?? "" };
  };
  return {
    entete,
    lots: (async function* () {
      if (suite.length) yield suite.map(versBrut);
      for await (const lot of flux) yield lot.map(versBrut);
    })(),
  };
}

/** `undefined` si la ligne n'est pas un objet JSON : elle sera rejetée, avec son motif. */
function objetDe(l: string): Record<string, unknown> | undefined {
  try {
    const o: unknown = JSON.parse(l);
    return typeof o === "object" && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const texteDe = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "string" ? v.trim() : typeof v === "object" ? JSON.stringify(v) : String(v));
