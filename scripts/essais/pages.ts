/**
 * Ouvrir une page du site sans démarrer de serveur.
 *
 * L'adresse choisit le fichier de `src/app`, comme le fait Next. La page est
 * rendue en HTML ; une page introuvable ou une redirection se lit comme un robot
 * la recevrait. L'en-tête du document ne porte que ce qui décide de sa place
 * dans Google : titre, description, consigne aux robots, adresse de référence.
 *
 * `src/lib/db.ts` lit DATABASE_URL à son premier chargement : la base se choisit
 * avant le premier appel.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import type { Metadata } from "next";
import type { ReactNode } from "react";

const APP = path.resolve(__dirname, "../../src/app");
/** Les adresses que `next.config.ts` sert par une autre. */
const REECRITURES: [RegExp, string][] = [[/^\/sitemap-([a-z]+(?:-[01]+)?)\.xml$/, "/api/plan/$1"]];

type Parametres = Record<string, string>;
type Args = { params: Promise<Parametres>; searchParams: Promise<Parametres> };
export type ModulePage = { default: (a: Args) => ReactNode | Promise<ReactNode>; generateMetadata?: (a: Args) => Promise<Metadata>; metadata?: Metadata };
type ModuleRoute = { GET: (r: Request, a: { params: Promise<Parametres> }) => Promise<Response> };
export type PageOuverte = {
  status: number;
  /** Où mène la redirection, s'il y en a une. */
  vers: string | null;
  /** Le corps seul. */
  html: string;
  /** Le document entier, tel qu'un robot le lirait. */
  document: string;
  meta: Metadata | null;
  octets: Buffer | null;
};

type Trouvee = { fichier: string; route: boolean; params: Parametres };
function trouver(segments: string[], dossier: string, params: Parametres): Trouvee | null {
  if (!segments.length) {
    if (existsSync(path.join(dossier, "page.tsx"))) return { fichier: path.join(dossier, "page"), route: false, params };
    if (existsSync(path.join(dossier, "route.ts"))) return { fichier: path.join(dossier, "route"), route: true, params };
  }
  const enfants = readdirSync(dossier, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const [premier, ...reste] = segments;
  if (premier !== undefined) {
    // Un nom écrit en toutes lettres passe avant un segment variable. Next le donne tel quel, sans le décoder.
    if (enfants.includes(premier)) { const t = trouver(reste, path.join(dossier, premier), params); if (t) return t; }
    for (const n of enfants.filter((x) => /^\[\w+\]$/.test(x))) { const t = trouver(reste, path.join(dossier, n), { ...params, [n.slice(1, -1)]: premier }); if (t) return t; }
  }
  for (const n of enfants.filter((x) => /^\(.+\)$/.test(x))) { const t = trouver(segments, path.join(dossier, n), params); if (t) return t; }
  return null;
}

export async function rendre(n: ReactNode): Promise<string> {
  const { renderToPipeableStream } = await import("react-dom/server");
  return new Promise((ok, non) => {
    let html = "";
    const sortie = new Writable({ write(m: Buffer, _e, fin) { html += m.toString(); fin(); }, final(fin) { ok(html); fin(); } });
    const flux = renderToPipeableStream(n, { onAllReady: () => flux.pipe(sortie), onError: non });
  });
}

const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
export const titreDe = (m: Metadata | null): string => { const t = m?.title; return typeof t === "string" ? t : t && typeof t === "object" && "absolute" in t && t.absolute ? t.absolute : ""; };
/** Indexable, sauf consigne contraire. */
export const proposee = (m: Metadata | null): boolean => { const r = m?.robots; return !(typeof r === "object" && r?.index === false); };

function enDocument(html: string, m: Metadata | null): string {
  const canonique = m?.alternates?.canonical;
  return `<!doctype html>\n<html lang="fr"><head><meta charset="utf-8"><title>${echapper(titreDe(m))}</title>${m?.description ? `<meta name="description" content="${echapper(m.description)}">` : ""}<meta name="robots" content="${proposee(m) ? "index" : "noindex"}, follow">${canonique ? `<link rel="canonical" href="${echapper(String(canonique))}">` : ""}</head>\n<body>${html}</body></html>\n`;
}

const sans = (status: number, vers: string | null = null): PageOuverte => ({ status, vers, html: "", document: "", meta: null, octets: null });

export async function ouvrir(adresse: string): Promise<PageOuverte> {
  const u = new URL(adresse, "http://essai.local");
  // Une page qui existe passe avant une réécriture : « /sitemap-index.xml » n'est pas un fichier du plan.
  const chercher = (chemin: string) => trouver(chemin.split("/").filter(Boolean), APP, {});
  const t = chercher(u.pathname) ?? chercher(REECRITURES.reduce((c, [de, vers]) => c.replace(de, vers), u.pathname));
  if (!t) return sans(404);
  const args = (): Args => ({ params: Promise.resolve(t.params), searchParams: Promise.resolve(Object.fromEntries(u.searchParams)) });
  try {
    if (t.route) {
      const r = await ((await import(t.fichier)) as ModuleRoute).GET(new Request(u), args());
      const octets = Buffer.from(await r.arrayBuffer());
      return { ...sans(r.status, r.headers.get("location")), html: octets.toString("utf8"), document: octets.toString("utf8"), octets };
    }
    const m = (await import(t.fichier)) as ModulePage;
    const html = await rendre(await m.default(args()));
    const meta = m.generateMetadata ? await m.generateMetadata(args()) : m.metadata ?? null;
    return { ...sans(200), html, meta, document: enDocument(html, meta) };
  } catch (e) {
    // Next signale une page introuvable ou une redirection par une erreur dont il lit la marque.
    const marque = String((e as { digest?: string }).digest ?? "").split(";");
    if (marque[0] === "NEXT_HTTP_ERROR_FALLBACK") return sans(Number(marque[1]));
    if (marque[0] === "NEXT_REDIRECT") return sans(Number(marque[3]), marque[2]);
    throw e;
  }
}

export type Lien = { href: string; rel: string };
export const liensDuHtml = (html: string): Lien[] => [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => ({ href: (m[1].match(/href="([^"]*)"/)?.[1] ?? "").replace(/&amp;/g, "&"), rel: m[1].match(/rel="([^"]*)"/)?.[1] ?? "" }));

/** La page sans son bloc « Autres fiches utiles » : lui seul dépend des voisines. */
export const sansVoisines = (html: string): string => html.replace(/<nav class="rff-voisins"[\s\S]*?<\/nav>/g, "");
