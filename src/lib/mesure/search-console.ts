/**
 * Lire la Search Console, et seulement la lire.
 *
 * Le compte de service demande à Google un accès limité à la lecture
 * (`webmasters.readonly`). Ce module n'écrit rien chez Google : ni demande
 * d'indexation, ni envoi de plan de site. Les deux adresses appelées sont
 * écrites ici ; celle que contient le fichier du compte est ignorée, pour qu'un
 * fichier modifié ne puisse pas envoyer notre signature ailleurs.
 *
 * Contrat : https://searchconsole.googleapis.com/$discovery/rest?version=v1
 */
import { readFileSync } from "node:fs";
import { createSign } from "node:crypto";
import { ADRESSE } from "../adresse";
import type { Jour } from "../dates";

const JETON = "https://oauth2.googleapis.com/token";
const BASE = "https://searchconsole.googleapis.com";
const DROIT = "https://www.googleapis.com/auth/webmasters.readonly";
/** Le plus grand nombre de lignes que Google rend en une fois. */
const LIGNES = 25_000;

export type CompteService = { client_email: string; private_key: string; private_key_id?: string };
export class ErreurGoogle extends Error {
  /** acces : compte refusé. quota : revenir plus tard. panne : Google ne répond pas. demande : notre demande est fausse. */
  constructor(readonly genre: "acces" | "quota" | "panne" | "demande", message: string) { super(message); this.name = "ErreurGoogle"; }
}

/** Le contenu du fichier JSON, ou son chemin. Rien n'en est jamais affiché. */
export function lireCompte(brut = process.env.SEARCH_CONSOLE_COMPTE): CompteService | null {
  const texte = (brut ?? "").trim();
  if (!texte) return null;
  let c: Partial<CompteService>;
  try { c = JSON.parse(texte.startsWith("{") ? texte : readFileSync(texte, "utf8")); } catch { throw new ErreurGoogle("acces", "SEARCH_CONSOLE_COMPTE ne contient ni un compte de service, ni le chemin de son fichier."); }
  if (!c.client_email || !c.private_key?.includes("PRIVATE KEY")) throw new ErreurGoogle("acces", "Le compte de service est incomplet : il manque son adresse ou sa clé.");
  return { client_email: c.client_email, private_key: c.private_key, private_key_id: c.private_key_id };
}
export const siteSuivi = (): string => process.env.SEARCH_CONSOLE_SITE?.trim() || `sc-domain:${new URL(ADRESSE).hostname.replace(/^www\./, "")}`;

export type Inspection = { verdict: string | null; couverture: string | null; googleCanonical: string | null; userCanonical: string | null; lastCrawlTime: Date | null; pageFetchState: string | null; robotsTxtState: string | null; indexingState: string | null };
export type LigneRecherche = { cles: string[]; clics: number; impressions: number; position: number };

type Options = { compte: CompteService; site: string; appel?: typeof fetch; attendre?: (ms: number) => Promise<void> };
type Refus = { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };
const QUOTA = /quota|rateLimit|dailyLimit|RESOURCE_EXHAUSTED/i;
const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");

export class SearchConsole {
  private jeton: { valeur: string; finLe: number } | null = null;
  constructor(private readonly o: Options) {}

  static depuisEnvironnement(): SearchConsole | null {
    const compte = lireCompte();
    return compte ? new SearchConsole({ compte, site: siteSuivi() }) : null;
  }

  private attendre(ms: number) { return (this.o.attendre ?? ((d) => new Promise((r) => setTimeout(r, d))))(ms); }
  private appel(url: string, init: RequestInit) { return (this.o.appel ?? fetch)(url, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) }); }

  private async obtenirJeton(): Promise<string> {
    if (this.jeton && this.jeton.finLe > Date.now() + 60_000) return this.jeton.valeur;
    const { compte } = this.o;
    const t = Math.floor(Date.now() / 1000);
    const corps = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT", ...(compte.private_key_id ? { kid: compte.private_key_id } : {}) }))}.${b64(JSON.stringify({ iss: compte.client_email, scope: DROIT, aud: JETON, iat: t, exp: t + 3_600 }))}`;
    let signature: string;
    try { signature = createSign("RSA-SHA256").update(corps).sign(compte.private_key, "base64url"); } catch { throw new ErreurGoogle("acces", "La clé du compte de service est illisible."); }
    const r = await this.appel(JETON, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${corps}.${signature}` }) });
    // Le détail d'un refus peut reprendre la demande signée : on ne le recopie pas.
    if (!r.ok) throw new ErreurGoogle(r.status >= 500 ? "panne" : "acces", `Google refuse le compte de service (réponse ${r.status}).`);
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new ErreurGoogle("acces", "Google n’a pas rendu de jeton.");
    this.jeton = { valeur: j.access_token, finLe: Date.now() + (j.expires_in ?? 3_600) * 1000 };
    return this.jeton.valeur;
  }

  private async demander<T>(chemin: string, corps?: unknown): Promise<T> {
    let [pannes, attentes, refaits] = [0, 0, 0];
    for (;;) {
      let r: Response;
      try {
        r = await this.appel(BASE + chemin, { method: corps ? "POST" : "GET", headers: { authorization: `Bearer ${await this.obtenirJeton()}`, "content-type": "application/json" }, ...(corps ? { body: JSON.stringify(corps) } : {}) });
      } catch (e) {
        if (e instanceof ErreurGoogle) throw e;
        if (++pannes > 3) throw new ErreurGoogle("panne", "Google ne répond pas.");
        await this.attendre(2_000 * 4 ** (pannes - 1));
        continue;
      }
      if (r.ok) return (await r.json()) as T;
      const refus = (await r.json().catch(() => ({}))) as Refus;
      const raisons = [refus.error?.status, ...(refus.error?.errors ?? []).map((x) => x.reason)].filter(Boolean).join(" ");
      if (r.status === 429 || (r.status === 403 && QUOTA.test(`${raisons} ${refus.error?.message}`))) {
        // La limite par minute se passe en attendant. Celle du jour, non.
        if (++attentes > 1) throw new ErreurGoogle("quota", "Quota de Google atteint : la suite reprendra demain.");
        await this.attendre(65_000);
      } else if (r.status >= 500) {
        if (++pannes > 3) throw new ErreurGoogle("panne", `Google répond ${r.status}.`);
        await this.attendre(2_000 * 4 ** (pannes - 1));
      } else if (r.status === 401 && refaits++ === 0) this.jeton = null;
      else if (r.status === 401 || r.status === 403) throw new ErreurGoogle("acces", `Le compte de service n’a pas accès à « ${this.o.site} ». Ajoutez son adresse dans les utilisateurs de la Search Console, avec un accès limité.`);
      else throw new ErreurGoogle("demande", `Google refuse la demande (${r.status}) : ${(refus.error?.message ?? "").slice(0, 200)}`);
    }
  }

  private get site() { return encodeURIComponent(this.o.site); }

  /** Le niveau d'accès du compte, pour vérifier le branchement sans rien consommer. */
  async acces(): Promise<string> {
    return (await this.demander<{ permissionLevel?: string }>(`/webmasters/v3/sites/${this.site}`)).permissionLevel ?? "inconnu";
  }

  /** L'état enregistré par Google pour une adresse. Ce n'est pas un test en direct. */
  async inspecter(adresse: string): Promise<Inspection> {
    const r = await this.demander<{ inspectionResult?: { indexStatusResult?: Record<string, unknown> } }>("/v1/urlInspection/index:inspect", { inspectionUrl: adresse, siteUrl: this.o.site, languageCode: "en-US" });
    const s = r.inspectionResult?.indexStatusResult ?? {};
    const texte = (k: string): string | null => (typeof s[k] === "string" && s[k] ? (s[k] as string).slice(0, 500) : null);
    const vue = texte("lastCrawlTime");
    const date = vue ? new Date(vue) : null;
    return { verdict: texte("verdict"), couverture: texte("coverageState"), googleCanonical: texte("googleCanonical"), userCanonical: texte("userCanonical"), lastCrawlTime: date && !Number.isNaN(date.getTime()) ? date : null, pageFetchState: texte("pageFetchState"), robotsTxtState: texte("robotsTxtState"), indexingState: texte("indexingState") };
  }

  /** Les performances d'une période, page par page ou au total. Google rend les premières lignes, pas toutes. */
  async performances(du: Jour, au: Jour, dimensions: ("page" | "date")[] = [], lignesMax = 100_000): Promise<LigneRecherche[]> {
    const lignes: LigneRecherche[] = [];
    while (lignes.length < lignesMax) {
      const r = await this.demander<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(`/webmasters/v3/sites/${this.site}/searchAnalytics/query`, { startDate: du, endDate: au, dimensions, type: "web", dataState: "final", rowLimit: LIGNES, startRow: lignes.length });
      const lot = (r.rows ?? []).map((l) => ({ cles: l.keys ?? [], clics: Math.round(l.clicks ?? 0), impressions: Math.round(l.impressions ?? 0), position: l.position ?? 0 }));
      lignes.push(...lot);
      if (lot.length < LIGNES) break;
    }
    return lignes;
  }
}
