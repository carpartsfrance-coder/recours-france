/**
 * Compter ce que le site sert, sans garder qui l'a demandé.
 *
 * Trois questions du suivi n'ont de réponse que dans le serveur : combien de
 * pages partent en erreur, en combien de temps, et lesquelles Googlebot a lues.
 * Les réponses sont comptées en mémoire et écrites une fois par minute, hors de
 * toute visite. Rien n'identifie personne : ni adresse IP, ni navigateur, ni
 * parcours, seulement des totaux par jour.
 *
 * N'importe qui peut se dire Googlebot. Un passage n'est retenu que si l'adresse
 * d'où il vient porte un nom de Google dans le DNS, dans les deux sens : c'est
 * la vérification que Google recommande.
 */
import { channel } from "node:diagnostics_channel";
import { promises as dns } from "node:dns";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { PrismaClient } from "@prisma/client";
import { cheminDe, familleDe } from "./adresses";
import { essaiEnCours } from "../publication/essai";

/** Bornes en millisecondes. La dernière case reçoit tout ce qui dépasse. */
export const DUREES = [50, 100, 200, 300, 500, 800, 1_200, 2_000, 5_000] as const;
const caseDe = (ms: number): string => String(DUREES.find((d) => ms <= d) ?? "plus");
/** Au-delà, les passages d'une minute exceptionnelle sont comptés sans être vérifiés un à un. */
const PASSAGES_MAX = 5_000;
const LIGNES_MAX = 20_000;

/** Ce qu'un visiteur fait d'une fiche. Une liste fermée : jamais un texte, jamais un motif. */
export const GESTES = ["telephone", "courriel", "formulaire", "espace-client", "suivi", "resiliation", "aide", "mediateur", "demarche"] as const;
export type Geste = (typeof GESTES)[number];

type Compte = { jour: string; nom: string; famille: string; detail: string; groupe: string };
type Passage = { chemin: string; statut: number; le: Date; ips: string[] };
type Action = { type: "ENTREPRISE" | "BOUTIQUE"; cle: string; geste: Geste; jour: string };
/** Partagé entre les copies du module que Next peut charger. */
type Etat = { comptes: Map<string, number>; passages: Passage[]; /** Vérifiés, pas encore écrits. */ verifies: Passage[]; actions: Action[]; ecoute: boolean; connues: Map<string, boolean> };
const global = globalThis as unknown as { __comptages?: Etat };
const etat: Etat = (global.__comptages ??= { comptes: new Map(), passages: [], verifies: [], actions: [], ecoute: false, connues: new Map() });

const jourDe = (d: Date) => d.toISOString().slice(0, 10);
const cleDe = (c: Compte) => [c.jour, c.nom, c.famille, c.detail, c.groupe].join("\t");
export function compter(c: Omit<Compte, "groupe" | "jour"> & Partial<Compte>, combien = 1, le = new Date()): void {
  const cle = cleDe({ jour: jourDe(le), groupe: "", ...c });
  if (etat.comptes.size < LIGNES_MAX || etat.comptes.has(cle)) etat.comptes.set(cle, (etat.comptes.get(cle) ?? 0) + combien);
}
export function noterGeste(type: Action["type"], cle: string, geste: Geste, le = new Date()): void {
  if (etat.actions.length < PASSAGES_MAX) etat.actions.push({ type, cle, geste, jour: jourDe(le) });
}

const PRIVEE = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd]|fe80)/i;
const publiques = (liste: string[]): string[] => [...new Set(liste.map((x) => x.trim().replace(/^::ffff:/i, "")).filter((ip) => isIP(ip) && !PRIVEE.test(ip)))];
/**
 * Les adresses d'où la demande a pu venir. L'hébergeur ajoute la sienne à la fin
 * de la liste, et ce qui précède peut avoir été écrit par le demandeur : on ne
 * regarde que les trois dernières.
 */
export function adressesDe(entetes: IncomingMessage["headers"]): string[] {
  return publiques([String(entetes["cf-connecting-ip"] ?? ""), ...String(entetes["x-forwarded-for"] ?? "").split(",").slice(-3)]);
}
/**
 * L'adresse du lecteur seul, jamais celle d'un relais : derrière un relais il y a
 * tout le monde. À défaut de celle que garantit l'hébergeur, la première de la
 * liste. Un robot peut l'inventer ; il n'y gagne que de passer pour un inconnu.
 */
export function adresseDuLecteur(entetes: IncomingMessage["headers"]): string | undefined {
  return publiques([String(entetes["cf-connecting-ip"] ?? "")])[0] ?? publiques([String(entetes["x-forwarded-for"] ?? "").split(",", 1)[0]])[0];
}

/** Une réponse vient de partir. Une page seulement : ni image, ni navigation interne de l'application. */
export function noterReponse(r: { methode?: string; url?: string; entetes: IncomingMessage["headers"]; statut: number; ms: number; le?: Date }): void {
  if ((r.methode !== "GET" && r.methode !== "HEAD") || r.entetes.rsc !== undefined || r.entetes["next-router-prefetch"] !== undefined) return;
  const chemin = cheminDe(r.url?.startsWith("/") && !r.url.startsWith("//") ? r.url : null);
  if (!chemin || /^\/(_next|api|admin|mon-espace)(\/|$)/.test(chemin) || (/\.[a-z0-9]{2,5}$/i.test(chemin) && !/\.xml$|^\/robots\.txt$/.test(chemin))) return;
  const famille = familleDe(chemin);
  const le = r.le ?? new Date();
  const detail = r.statut >= 500 ? "5xx" : String(r.statut);
  compter({ nom: "page", famille, detail }, 1, le);
  // Une réponse « rien n'a changé » ou une redirection ne dit rien du temps de calcul d'une page.
  if (r.statut === 200) compter({ nom: "duree", famille, detail: caseDe(r.ms) }, 1, le);
  if (!/Googlebot\/2\.1/i.test(String(r.entetes["user-agent"] ?? ""))) return;
  if (etat.passages.length < PASSAGES_MAX) etat.passages.push({ chemin, statut: r.statut, le, ips: adressesDe(r.entetes) });
  else compter({ nom: "googlebot-non-verifie", famille, detail: "trop-nombreux" }, 1, le);
}

// ── Reconnaître Googlebot ────────────────────────────────────────────────────

export type Dns = { reverse(ip: string): Promise<string[]>; adresses(nom: string): Promise<string[]> };
const DE_GOOGLE = /^(crawl|geo-crawl)-[0-9a-f-]+\.(geo\.)?googlebot\.com$/i;

function resolveur(): Dns {
  const r = new dns.Resolver({ timeout: 2_000, tries: 2 });
  return { reverse: (ip) => r.reverse(ip), adresses: async (nom) => (await Promise.all([r.resolve4(nom).catch(() => []), r.resolve6(nom).catch(() => [])])).flat() };
}

export async function estGooglebot(ip: string, d: Dns): Promise<boolean> {
  const connue = etat.connues.get(ip);
  if (connue !== undefined) return connue;
  let oui: boolean;
  try {
    const noms = (await d.reverse(ip)).filter((n) => DE_GOOGLE.test(n));
    oui = (await Promise.all(noms.slice(0, 2).map((n) => d.adresses(n)))).flat().includes(ip);
  } catch (e) {
    // « Aucun nom » est une réponse. Un serveur DNS muet n'en est pas une : on redemandera.
    if (!["ENOTFOUND", "ENODATA"].includes((e as { code?: string }).code ?? "")) return false;
    oui = false;
  }
  if (etat.connues.size >= 5_000) etat.connues.clear();
  etat.connues.set(ip, oui);
  return oui;
}

// ── Écrire, une fois par minute ──────────────────────────────────────────────

async function trierPassages(passages: Passage[], d: Dns): Promise<Passage[]> {
  const ips = [...new Set(passages.flatMap((p) => p.ips))].slice(0, 500);
  const verifiees = new Set<string>();
  for (let i = 0; i < ips.length; i += 8) await Promise.all(ips.slice(i, i + 8).map(async (ip) => { if (await estGooglebot(ip, d)) verifiees.add(ip); }));
  return passages.filter((p) => {
    const vrai = p.ips.some((ip) => verifiees.has(ip));
    compter({ nom: vrai ? "googlebot" : "googlebot-non-verifie", famille: familleDe(p.chemin), detail: p.statut >= 500 ? "5xx" : String(p.statut) }, 1, p.le);
    return vrai;
  });
}

/**
 * Écrit tout ce qui attend, d'un bloc ou pas du tout. Base en panne : rien n'est
 * perdu, et rien ne sera compté deux fois à la minute suivante.
 */
export async function ecrireComptages(client: PrismaClient, d: Dns = resolveur()): Promise<{ comptes: number; passages: number }> {
  const passages = etat.passages.splice(0);
  if (passages.length) etat.verifies.push(...(await trierPassages(passages, d)));
  const vrais = etat.verifies.splice(0);
  const actions = etat.actions.splice(0);
  const comptes = [...etat.comptes];
  if (!comptes.length && !vrais.length && !actions.length) return { comptes: 0, passages: 0 };
  etat.comptes.clear();
  try {
    await client.$transaction(async (tx) => {
      if (comptes.length) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "EvenementAgrege" (jour, nom, famille, detail, groupe, nombre) SELECT x.jour::date, x.nom, x.famille, x.detail, x.groupe, x.nombre FROM jsonb_to_recordset($1::jsonb) AS x(jour text, nom text, famille text, detail text, groupe text, nombre bigint)
           ON CONFLICT (jour, nom, famille, detail, groupe) DO UPDATE SET nombre = "EvenementAgrege".nombre + EXCLUDED.nombre`,
          JSON.stringify(comptes.map(([cle, nombre]) => { const [jour, nom, famille, detail, groupe] = cle.split("\t"); return { jour, nom, famille, detail, groupe, nombre }; })),
        );
      }
      const essai = vrais.length || actions.length ? await essaiEnCours(tx) : null;
      const lus = JSON.stringify(vrais.map((p) => ({ chemin: p.chemin, le: p.le.toISOString(), statut: p.statut })));
      if (vrais.length) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "PassageRobot" (chemin, "premierLe", "dernierLe", nombre, statut)
           SELECT x.chemin, min(x.le), max(x.le), count(*)::int, (array_agg(x.statut ORDER BY x.le DESC))[1] FROM jsonb_to_recordset($1::jsonb) AS x(chemin text, le timestamp, statut int) GROUP BY x.chemin
           ON CONFLICT (chemin) DO UPDATE SET "dernierLe" = greatest("PassageRobot"."dernierLe", EXCLUDED."dernierLe"), nombre = "PassageRobot".nombre + EXCLUDED.nombre, statut = CASE WHEN EXCLUDED."dernierLe" >= "PassageRobot"."dernierLe" THEN EXCLUDED.statut ELSE "PassageRobot".statut END`, lus,
        );
      }
      if (vrais.length && essai) {
        // Une page lue en erreur n'a rien appris à Google : ce n'est pas un premier passage.
        await tx.$executeRawUnsafe(
          `UPDATE "AffectationEssai" a SET "premierPassageLe" = x.le FROM (SELECT v.chemin, min(v.le) AS le FROM jsonb_to_recordset($1::jsonb) AS v(chemin text, le timestamp, statut int) WHERE v.le > $3::timestamp AND v.statut < 400 GROUP BY v.chemin) x
           JOIN "FichePublique" f ON f.chemin = x.chemin WHERE a.essai = $2 AND a.type = f.type AND a.cle = f.cle AND a."premierPassageLe" IS NULL`, lus, essai.nom, essai.departLe,
        );
      }
      if (actions.length) {
        // Le groupe est cherché ici, dans la base : la page ne le connaît pas et ne l'envoie pas.
        await tx.$executeRawUnsafe(
          `INSERT INTO "EvenementAgrege" (jour, nom, famille, detail, groupe, nombre)
           SELECT x.jour::date, 'geste', lower(x.type), x.geste, coalesce(a.groupe, ''), count(*) FROM jsonb_to_recordset($1::jsonb) AS x(type text, cle text, geste text, jour text)
           JOIN "FichePublique" f ON f.type = x.type::"TypeFiche" AND f.cle = x.cle LEFT JOIN "AffectationEssai" a ON a.essai = $2 AND a.type = f.type AND a.cle = f.cle GROUP BY 1, 2, 3, 4, 5
           ON CONFLICT (jour, nom, famille, detail, groupe) DO UPDATE SET nombre = "EvenementAgrege".nombre + EXCLUDED.nombre`, JSON.stringify(actions), essai?.nom ?? "",
        );
      }
    }, { timeout: 30_000, maxWait: 5_000 });
  } catch (e) {
    for (const [cle, n] of comptes) etat.comptes.set(cle, (etat.comptes.get(cle) ?? 0) + n);
    etat.verifies.unshift(...vrais.slice(0, PASSAGES_MAX));
    etat.actions.unshift(...actions.slice(0, PASSAGES_MAX));
    throw e;
  }
  return { comptes: comptes.length, passages: vrais.length };
}

/** À appeler une fois, au démarrage du serveur. */
export function observerLeServeur(client: () => PrismaClient, chaqueMs = 60_000): void {
  if (etat.ecoute) return;
  etat.ecoute = true;
  const debuts = new WeakMap<ServerResponse, number>();
  channel("http.server.request.start").subscribe((m) => { debuts.set((m as { response: ServerResponse }).response, performance.now()); });
  channel("http.server.response.finish").subscribe((m) => {
    const { request, response } = m as { request: IncomingMessage; response: ServerResponse };
    const debut = debuts.get(response);
    // Un compteur ne doit jamais faire échouer une page.
    try { noterReponse({ methode: request.method, url: request.url, entetes: request.headers, statut: response.statusCode, ms: debut === undefined ? 0 : performance.now() - debut }); } catch { /* rien */ }
  });
  let enCours = false;
  setInterval(() => {
    if (enCours) return;
    enCours = true;
    // `client()` peut échouer tout de suite : dans la promesse, il n'arrête pas le serveur.
    Promise.resolve().then(() => ecrireComptages(client())).catch(() => undefined).finally(() => { enCours = false; });
  }, chaqueMs).unref();
}
