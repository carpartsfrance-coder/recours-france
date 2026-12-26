/**
 * Une base en panne répond 503, jamais 500 ni 404.
 *
 * Les 22 650 erreurs 5xx relevées en septembre étaient des 500 : pour un robot,
 * « cette page est cassée ». Un 503 avec `Retry-After` dit « repassez plus
 * tard », et la page garde sa place. Next ne permet pas à une page de choisir
 * ce code ; on le corrige donc au moment où la réponse part, et seulement quand
 * la base vient réellement de faire défaut.
 */
import { ServerResponse } from "node:http";

/**
 * Au-delà, une erreur 500 n'est plus imputée à la panne. Qu'une autre requête ait
 * réussi entre-temps n'y change rien : au retour de la base, les pages qu'elle
 * avait fait échouer finissaient en 500.
 */
const DUREE_MS = 5_000;
export const REESSAYER_APRES_S = 120;

/** Partagé entre les copies du module que Next peut charger. */
const etat = globalThis as unknown as { __panneBaseLe?: number; __reponse503?: boolean; __baseEntendueLe?: number };

/** Connexion refusée, coupée, saturée, ou requête interrompue par le délai. */
const CODES_PRISMA = new Set(["P1000", "P1001", "P1002", "P1003", "P1008", "P1010", "P1011", "P1017", "P2024", "P2028"]);
const CODES_POSTGRES = /\b(57014|57P0[1-5]|53[0-9]{3}|08[0-9A-Z]{3})\b/;
/** Une requête écrite à la main échoue toujours en « P2010 » : seul le message dit que la base s'est tue. */
const MESSAGES = /timed? ?out|connection|kind: closed|57014/i;

export function estPanneBase(erreur: unknown): boolean {
  const e = erreur as { name?: string; code?: string; errorCode?: string; message?: string; meta?: { code?: string; message?: string } } | null;
  if (!e || typeof e !== "object") return false;
  if (e.name === "PrismaClientInitializationError" || e.name === "PrismaClientRustPanicError") return true;
  if (CODES_PRISMA.has(e.code ?? "") || CODES_PRISMA.has(e.errorCode ?? "")) return true;
  if (e.meta?.code && CODES_POSTGRES.test(e.meta.code)) return true;
  if (e.code === "P2010" && (e.meta?.code ?? "N/A") === "N/A") return MESSAGES.test(e.meta?.message ?? e.message ?? "");
  return e.name === "PrismaClientUnknownRequestError" && MESSAGES.test(e.message ?? "");
}

/**
 * Toute requête du site est bornée dans le temps, des deux côtés.
 *
 * `statement_timeout` demande à la base d'abandonner. Il ne suffit pas : une base
 * remplacée ou injoignable ne répond plus, sans raccrocher. Chaque connexion
 * restait alors prise, et le site ne repartait jamais seul, même une fois la base
 * revenue (mesuré par « npm run mesure:panne »). `socket_timeout` la rend, et
 * `attendreLaBase` s'occupe de ce qu'il oublie.
 *
 * Sans délai, c'est une tâche de fond : aucune limite, et une minute pour
 * attendre une connexion libre. Personne n'attend sa réponse, et échouer au bout
 * de dix secondes perdait une visite de site déjà faite.
 *
 * « Aucune limite » se demande. La base de production coupe d'elle-même toute
 * requête à douze secondes, quelle que soit la connexion : se taire, c'était
 * accepter cette limite, et les calculs de nuit durent des minutes.
 */
export function borner(adresse: string | undefined, delaiMs: number): string | undefined {
  if (!adresse) return adresse;
  try {
    const u = new URL(adresse);
    if (delaiMs <= 0) {
      // Ajouté aux réglages déjà là : l'adresse peut porter la lecture seule de « sur-production.sh ».
      const reglages = u.searchParams.get("options") ?? "";
      if (!reglages.includes("statement_timeout")) u.searchParams.set("options", `${reglages} -c statement_timeout=0`.trim());
      if (!u.searchParams.has("pool_timeout")) u.searchParams.set("pool_timeout", "60");
      return u.toString();
    }
    // `options` est transmis tel quel au serveur ; on n'écrase pas un réglage voulu.
    if (!u.searchParams.has("options")) u.searchParams.set("options", `-c statement_timeout=${delaiMs}`);
    // Un peu plus long : quand la base est là, c'est elle qui abandonne, et elle dit pourquoi.
    if (!u.searchParams.has("socket_timeout")) u.searchParams.set("socket_timeout", String(Math.ceil(delaiMs / 1000) + 5));
    return u.toString();
  } catch {
    return adresse;
  }
}

/** La base répond, mais cette requête-là a dépassé son temps. */
export const estTropLong = (erreur: unknown): boolean => {
  const e = erreur as { code?: string; message?: string; meta?: { code?: string } } | null;
  return e?.meta?.code === "57014" || /57014|statement timeout/i.test(e?.message ?? "");
};

/** La base ne répond plus, et n'a pas raccroché. Le code est celui de Prisma pour un délai dépassé. */
export class BaseMuette extends Error {
  readonly code = "P1008";
  constructor() { super("La base ne répond plus."); this.name = "BaseMuette"; }
}

/** La base vient de répondre, même par un refus : elle n'est pas muette. */
export const entendreLaBase = (): void => void (etat.__baseEntendueLe = performance.now());

/** Depuis combien de temps elle n'a rien répondu. `null` : jamais encore, depuis que ce programme tourne. */
export const silenceDeLaBase = (): number | null => (etat.__baseEntendueLe === undefined ? null : performance.now() - etat.__baseEntendueLe);

/**
 * Attend une réponse de la base, mais pas sans fin.
 *
 * Prisma borne l'exécution d'une requête, pas sa préparation. Posée pour la
 * première fois sur une connexion dont l'autre bout s'est tu, une requête restait
 * pendue pour toujours, et la connexion avec elle : un visiteur seul attendait
 * plus de deux minutes, et il suffisait de neuf requêtes pour figer tout le site.
 *
 * On renonce quand la base n'a donné aucun signe de vie, à personne, depuis
 * `silenceMs`. Une requête longue ou un jour d'affluence ne ressemblent pas à
 * cela : d'autres réponses arrivent. `auPlusMs` arrête celle dont la connexion
 * est seule à être morte.
 */
export function attendreLaBase<T>(promesse: Promise<T>, { silenceMs, auPlusMs, renoncer }: { silenceMs: number; auPlusMs: number; renoncer: () => void }): Promise<T> {
  const debut = performance.now();
  return new Promise<T>((rendre, refuser) => {
    let minuteur: NodeJS.Timeout;
    const veiller = () => {
      const silence = performance.now() - Math.max(debut, etat.__baseEntendueLe ?? 0);
      const reste = auPlusMs - (performance.now() - debut);
      if (silence < silenceMs && reste > 0) return void (minuteur = setTimeout(veiller, Math.min(silenceMs - silence, reste) + 1));
      renoncer();
      refuser(new BaseMuette());
    };
    minuteur = setTimeout(veiller, Math.min(silenceMs, auPlusMs));
    promesse.then((v) => { clearTimeout(minuteur); rendre(v); }, (e) => { clearTimeout(minuteur); refuser(e); });
  });
}

/** La base a redémarré : cette connexion est morte, une autre répondra. */
export const estConnexionPerimee = (erreur: unknown): boolean => (erreur as { code?: string } | null)?.code === "P1017";

export const signalerPanne = (): void => void (etat.__panneBaseLe = Date.now());
/** Pour les essais : fait comme si la dernière panne était ancienne. */
export const oublierPanne = (): void => void (etat.__panneBaseLe = 0);
export const panneEnCours = (): boolean => Date.now() - (etat.__panneBaseLe ?? 0) < DUREE_MS;

/** À appeler une fois, au démarrage du serveur. */
export function installerReponse503(): void {
  if (etat.__reponse503) return;
  etat.__reponse503 = true;
  const origine = ServerResponse.prototype.writeHead as (...a: unknown[]) => ServerResponse;
  ServerResponse.prototype.writeHead = function (this: ServerResponse, ...args: unknown[]) {
    if (args[0] === 500 && panneEnCours() && !this.headersSent) {
      args[0] = 503;
      this.statusCode = 503;
      this.statusMessage = "Service Unavailable";
      this.setHeader("Retry-After", String(REESSAYER_APRES_S));
      this.setHeader("Cache-Control", "no-store");
    }
    return origine.apply(this, args);
  } as typeof ServerResponse.prototype.writeHead;
}
