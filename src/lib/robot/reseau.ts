/**
 * Aller chercher une page chez un tiers sans pouvoir atteindre autre chose.
 *
 * L'adresse d'un site vient d'un registre, d'un fichier ou d'un internaute. Rien
 * n'empêche son propriétaire de la faire pointer vers notre réseau interne ou
 * vers le service de métadonnées de l'hébergeur. D'où la règle : on résout le
 * nom nous-mêmes, on refuse toute adresse qui n'est pas publique, puis on se
 * connecte à l'adresse vérifiée et à aucune autre. Une seconde résolution, entre
 * le contrôle et la connexion, laisserait le temps de changer la réponse.
 *
 * Les redirections repassent toutes par le même contrôle. Aucun cookie n'est
 * gardé, aucun identifiant n'est envoyé.
 */
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, isIPv4 } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

export type Adresse = { address: string; family: number };
export type Reseau = {
  resoudre: (hote: string) => Promise<Adresse[]>;
  adresseAutorisee: (ip: string) => boolean;
  portAutorise: (port: string) => boolean;
  /**
   * Faux sites des essais : où se trouve le serveur local, et qui a signé son
   * certificat. `RESEAU_PUBLIC` n'en a pas, et rien d'autre ne sert en service.
   */
  essai?: { http: number; https: number; autorite: string };
};

const interdites = new BlockList();
for (const [base, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) interdites.addSubnet(base, bits, "ipv4");
// En IPv6, seul 2000::/3 est attribué à l'Internet public. À l'intérieur, on
// écarte les plages d'essai et celles qui transportent une adresse IPv4.
const publiquesV6 = new BlockList();
publiquesV6.addSubnet("2000::", 3, "ipv6");
for (const [base, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) interdites.addSubnet(base, bits, "ipv6");

/** Une adresse de l'Internet public, et rien d'autre. */
export function adressePublique(ip: string): boolean {
  if (isIPv4(ip)) return !interdites.check(ip, "ipv4");
  if (!isIP(ip) || ip.includes("%")) return false;
  return publiquesV6.check(ip, "ipv6") && !interdites.check(ip, "ipv6");
}

export const RESEAU_PUBLIC: Reseau = {
  resoudre: (hote) => lookup(hote, { all: true, verbatim: true }),
  adresseAutorisee: adressePublique,
  portAutorise: (port) => port === "" || port === "80" || port === "443",
};

export class DestinationInterdite extends Error {
  constructor(motif: string) {
    super(motif);
    this.name = "DestinationInterdite";
  }
}
export class ReponseExcessive extends Error {
  constructor(motif: string) {
    super(motif);
    this.name = "ReponseExcessive";
  }
}

const NOMS_INTERNES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|onion|arpa)$/i;

/** Contrôle la forme de l'adresse, avant toute résolution. */
export function verifierUrl(brut: string | URL, reseau: Reseau = RESEAU_PUBLIC): URL {
  let u: URL;
  try {
    u = new URL(brut);
  } catch {
    throw new DestinationInterdite("adresse illisible");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new DestinationInterdite(`protocole ${u.protocol} refusé`);
  if (u.username || u.password) throw new DestinationInterdite("adresse contenant un identifiant");
  const hote = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  // Un site professionnel a un nom. Une adresse chiffrée, quelle que soit sa
  // forme (« 2130706433 », « 0x7f.1 »), n'en est jamais un.
  if (isIP(hote)) throw new DestinationInterdite("adresse IP au lieu d’un nom de domaine");
  if (!hote.includes(".") || NOMS_INTERNES.test(hote)) throw new DestinationInterdite(`nom interne : ${hote}`);
  if (!reseau.portAutorise(u.port)) throw new DestinationInterdite(`port ${u.port} refusé`);
  u.hash = "";
  return u;
}

async function adressesVerifiees(hote: string, reseau: Reseau): Promise<Adresse[]> {
  const toutes = await reseau.resoudre(hote);
  if (toutes.length === 0) throw new DestinationInterdite(`${hote} ne mène à aucune adresse`);
  // Une seule adresse interne parmi plusieurs publiques suffit à refuser : c'est
  // la façon classique de contourner un contrôle qui ne regarde que la première.
  const mauvaise = toutes.find((a) => !reseau.adresseAutorisee(a.address));
  if (mauvaise) throw new DestinationInterdite(`${hote} mène à une adresse non publique`);
  return toutes;
}

export type ReponseHttp = {
  url: string;
  statut: number;
  entetes: Record<string, string>;
  corps: Buffer;
  /** Octets passés sur le réseau, avant décompression. */
  octetsRecus: number;
  ms: number;
  redirections: string[];
};

export type OptionsRequete = {
  entetes?: Record<string, string>;
  /** Taille acceptée une fois décompressée. */
  maxOctets?: number;
  delaiMs?: number;
  maxRedirections?: number;
  reseau?: Reseau;
  /** Interrogé avant chaque saut : robots.txt de la destination, par exemple. */
  avantSaut?: (u: URL) => Promise<void>;
  /** Refuse un type de contenu avant d'en télécharger le corps. */
  typeAccepte?: (type: string) => boolean;
};

const REDIRECTIONS = new Set([301, 302, 303, 307, 308]);

export async function recuperer(adresse: string, o: OptionsRequete = {}): Promise<ReponseHttp> {
  const { maxRedirections = 5, delaiMs = 20_000, reseau = RESEAU_PUBLIC } = o;
  const echeance = Date.now() + delaiMs;
  const depart = Date.now();
  const redirections: string[] = [];
  let recus = 0;
  let u = verifierUrl(adresse, reseau);
  for (;;) {
    if (redirections.length > 0) await o.avantSaut?.(u);
    const r = await requete(u, o, reseau, echeance);
    recus += r.octetsRecus;
    const suite = REDIRECTIONS.has(r.statut) ? r.entetes.location : undefined;
    if (!suite) return { ...r, url: u.toString(), octetsRecus: recus, ms: Date.now() - depart, redirections };
    if (redirections.length >= maxRedirections) throw new DestinationInterdite("trop de redirections");
    const suivante = verifierUrl(new URL(suite, u), reseau);
    if (suivante.toString() === u.toString() || redirections.includes(suivante.toString())) throw new DestinationInterdite("redirection en boucle");
    redirections.push(u.toString());
    u = suivante;
  }
}

async function requete(u: URL, o: OptionsRequete, reseau: Reseau, echeance: number): Promise<Omit<ReponseHttp, "ms" | "redirections" | "url">> {
  const { maxOctets = 4_000_000 } = o;
  const adresses = await adressesVerifiees(u.hostname, reseau);
  const reste = echeance - Date.now();
  if (reste <= 0) throw new Error("délai dépassé");

  return new Promise((ok, ko) => {
    let fini = false;
    const finir = (f: () => void) => { if (!fini) { fini = true; clearTimeout(minuteur); f(); } };
    const module = u.protocol === "https:" ? https : http;
    const q = module.request(u, {
      method: "GET",
      agent: false,
      headers: { Accept: "text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.8", "Accept-Language": "fr", "Accept-Encoding": "gzip, br, deflate", ...o.entetes },
      maxHeaderSize: 32_768,
      ...(reseau.essai ? { port: u.protocol === "https:" ? reseau.essai.https : reseau.essai.http, ca: reseau.essai.autorite } : {}),
      // Le nom reste celui du site, pour le certificat ; l'adresse est la nôtre.
      lookup: ((_h: string, opts: { all?: boolean }, suite: (e: Error | null, a: unknown, f?: number) => void) => {
        if (opts?.all) suite(null, adresses);
        else suite(null, adresses[0].address, adresses[0].family);
      }) as never,
    });
    const echouer = (e: Error) => finir(() => { q.destroy(); ko(e); });
    const minuteur = setTimeout(() => echouer(new Error("délai dépassé")), reste);
    q.on("error", echouer);
    q.on("socket", (s) => {
      s.once("connect", () => {
        const jointe = s.remoteAddress ?? "";
        const nue = jointe.replace(/^::ffff:(?=\d+\.)/i, "");
        if (!adresses.some((a) => a.address === jointe || a.address === nue) || !reseau.adresseAutorisee(nue)) echouer(new DestinationInterdite("adresse jointe différente de l’adresse vérifiée"));
      });
    });
    q.on("response", (r) => {
      const entetes = Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")]));
      // Une session ne nous concerne pas, et un cookie est une donnée d'autrui.
      delete entetes["set-cookie"];
      const statut = r.statusCode ?? 0;
      let octetsRecus = 0;
      const rendre = (corps: Buffer) => finir(() => ok({ statut, entetes, corps, octetsRecus }));
      const annonce = Number(entetes["content-length"] ?? 0);
      if (REDIRECTIONS.has(statut) || statut === 304 || statut === 204) { r.resume(); rendre(Buffer.alloc(0)); q.destroy(); return; }
      if (statut === 200 && o.typeAccepte && !o.typeAccepte((entetes["content-type"] ?? "").toLowerCase())) { q.destroy(); rendre(Buffer.alloc(0)); return; }
      if (annonce > maxOctets) return echouer(new ReponseExcessive(`document de ${Math.round(annonce / 1e6)} Mo`));
      r.on("data", (m: Buffer) => { octetsRecus += m.length; });
      const flux = decompresser(r, entetes["content-encoding"]);
      if (!flux) return echouer(new ReponseExcessive(`compression « ${entetes["content-encoding"]} » non prise en charge`));
      const morceaux: Buffer[] = [];
      let total = 0;
      flux.on("data", (m: Buffer) => {
        total += m.length;
        // Mille octets reçus peuvent en déplier un milliard : on compte après
        // décompression, et l'on coupe au premier octet de trop.
        if (total > maxOctets) { flux.destroy(); return echouer(new ReponseExcessive("document trop volumineux une fois décompressé")); }
        morceaux.push(m);
      });
      flux.on("error", echouer);
      r.on("error", echouer);
      r.on("aborted", () => echouer(new Error("connexion coupée par le site")));
      flux.on("end", () => rendre(Buffer.concat(morceaux)));
    });
    q.end();
  });
}

function decompresser(r: http.IncomingMessage, codage = ""): Readable | null {
  switch (codage.trim().toLowerCase()) {
    case "": case "identity": return r;
    case "gzip": case "x-gzip": return r.pipe(createGunzip());
    case "br": return r.pipe(createBrotliDecompress());
    case "deflate": return r.pipe(createInflate());
    default: return null;
  }
}
