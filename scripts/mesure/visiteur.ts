/**
 * Demander une page comme le font un visiteur, Googlebot ou l'outil
 * d'inspection de Google — et décrire exactement ce qui est revenu.
 *
 * Réservé à une instance de test locale : ces identités servent à comparer nos
 * propres réponses entre elles, jamais à se présenter comme Google chez un tiers.
 */
import { analyserPage, estNoindex, textePrincipal, type PageHtml } from "../../src/lib/robot/html";

export const IDENTITES = {
  visiteur:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  googlebot:
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  inspection:
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Google-InspectionTool/1.0;)",
} as const;

export type Identite = keyof typeof IDENTITES;

export type Visite = {
  adresse: string;
  statut: number;
  /** Étapes suivies, si la réponse redirigeait. */
  redirections: { statut: number; vers: string }[];
  finale: string;
  entetes: Record<string, string>;
  type: string;
  corps: string;
  octets: number;
  ms: number;
};

const HOTES = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function visiter(adresse: string, identite: Identite = "visiteur", suivre = true): Promise<Visite> {
  const depart = new URL(adresse);
  if (!HOTES.has(depart.hostname)) {
    throw new Error(`Ces outils ne visitent qu'une instance locale, pas « ${depart.hostname} ».`);
  }
  const redirections: Visite["redirections"] = [];
  let courante = depart.toString();
  const t0 = performance.now();
  for (let saut = 0; ; saut++) {
    const reponse = await fetch(courante, {
      redirect: "manual",
      headers: { "User-Agent": IDENTITES[identite], Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "fr" },
    });
    const vers = reponse.headers.get("location");
    if (suivre && vers && reponse.status >= 300 && reponse.status < 400 && saut < 6) {
      await reponse.arrayBuffer();
      courante = new URL(vers, courante).toString();
      redirections.push({ statut: reponse.status, vers: courante });
      if (!HOTES.has(new URL(courante).hostname)) {
        return { adresse, statut: reponse.status, redirections, finale: courante, entetes: {}, type: "", corps: "", octets: 0, ms: performance.now() - t0 };
      }
      continue;
    }
    const corps = await reponse.text();
    return {
      adresse,
      statut: reponse.status,
      redirections,
      finale: courante,
      entetes: Object.fromEntries(reponse.headers.entries()),
      type: reponse.headers.get("content-type") ?? "",
      corps,
      octets: Buffer.byteLength(corps),
      ms: performance.now() - t0,
    };
  }
}

export type Constat = {
  statut: number;
  redirections: { statut: number; vers: string }[];
  titre: string | null;
  nbTitres: number;
  titreDansHead: boolean;
  canonique: string | null;
  nbCanoniques: number;
  canoniqueDansHead: boolean;
  robots: string | null;
  robotsDansHead: boolean;
  xRobots: string | null;
  noindex: boolean;
  h1: string[];
  mots: number;
  liens: number;
  ldInvalides: number;
  octets: number;
  ms: number;
};

export function constater(v: Visite): { constat: Constat; page: PageHtml | null } {
  const html = v.type.includes("html") && v.corps ? analyserPage(v.corps, v.finale) : null;
  const xRobots = v.entetes["x-robots-tag"] ?? null;
  return {
    page: html,
    constat: {
      statut: v.statut,
      redirections: v.redirections,
      titre: html?.titres[0] ?? null,
      nbTitres: html?.titres.length ?? 0,
      titreDansHead: html ? html.titres.length > 0 && html.titreDansHead : false,
      canonique: html?.canoniques[0] ?? null,
      nbCanoniques: html?.canoniques.length ?? 0,
      canoniqueDansHead: html ? html.canoniqueDansHead : false,
      robots: html?.robots.map((r) => r.contenu).join(" | ") || null,
      robotsDansHead: html ? html.robots.every((r) => r.dansHead) : false,
      xRobots,
      noindex: html ? estNoindex(html, xRobots) : /noindex/i.test(xRobots ?? ""),
      h1: html?.h1 ?? [],
      mots: html ? textePrincipal(html).split(/\s+/).filter(Boolean).length : 0,
      liens: html?.liens.filter((l) => l.url).length ?? 0,
      ldInvalides: html?.donneesStructurees.filter((d) => !d.valide).length ?? 0,
      octets: v.octets,
      ms: Math.round(v.ms),
    },
  };
}

/** Exécute `travail` sur chaque élément, jamais plus de `largeur` à la fois. */
export async function enParallele<A, B>(elements: A[], largeur: number, travail: (a: A, i: number) => Promise<B>): Promise<B[]> {
  const resultats = new Array<B>(elements.length);
  let suivant = 0;
  await Promise.all(
    Array.from({ length: Math.min(largeur, elements.length) }, async () => {
      while (suivant < elements.length) {
        const i = suivant++;
        resultats[i] = await travail(elements[i], i);
      }
    }),
  );
  return resultats;
}

export function centile(valeurs: number[], p: number): number {
  if (valeurs.length === 0) return 0;
  const tri = [...valeurs].sort((a, b) => a - b);
  return tri[Math.min(tri.length - 1, Math.ceil((p / 100) * tri.length) - 1)] ?? tri[0];
}
