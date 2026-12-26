/**
 * Tout ce que le public peut voir, à un instant donné.
 *
 * On ouvre chaque fiche publiée, chaque liste et ses pages suivantes, les pages
 * fixes et les fichiers du plan de site. Deux photographies se comparent : ce qui
 * a bougé, ce qui est apparu, ce qui a disparu. C'est la seule façon de prouver
 * qu'une journée de nouveautés n'a touché que ce qu'elle devait toucher.
 */
import type { PrismaClient } from "@prisma/client";
import { PAGES_FIXES } from "../../src/lib/publication/plan";
import { liensDuHtml, ouvrir, sansVoisines, type PageOuverte } from "./pages";

export type EtatPublic = {
  /** Chaque adresse ouverte, telle que servie. */
  pages: Map<string, PageOuverte>;
  /** Les adresses proposées à Google, avec leur date. */
  plan: Map<string, string | null>;
  /** Les fichiers XML, tels que servis. */
  xml: Map<string, string>;
};

const SITE = () => (process.env.APP_URL || "http://localhost:3200").replace(/\/+$/, "");
const cheminDe = (loc: string): string => loc.replace(/&amp;/g, "&").replace(SITE(), "") || "/";

export async function parLots<T>(liste: T[], n: number, faire: (x: T) => Promise<void>): Promise<void> {
  const file = [...liste];
  await Promise.all(Array.from({ length: n }, async () => { for (let x = file.shift(); x !== undefined; x = file.shift()) await faire(x); }));
}

/** Lit l'index puis chacun de ses fichiers, comme le ferait un moteur. */
export async function lirePlan(): Promise<Pick<EtatPublic, "plan" | "xml">> {
  const [plan, xml] = [new Map<string, string | null>(), new Map<string, string>()];
  const index = await ouvrir("/sitemap-index.xml");
  xml.set("/sitemap-index.xml", index.html);
  for (const [, loc] of index.html.matchAll(/<sitemap><loc>([^<]+)<\/loc>/g)) {
    const f = await ouvrir(cheminDe(loc));
    if (f.status !== 200) throw new Error(`${loc} : ${f.status}`);
    const texte = f.octets && f.octets[0] === 0x1f ? (await import("node:zlib")).gunzipSync(f.octets).toString("utf8") : f.html;
    xml.set(cheminDe(loc), texte);
    for (const [, l, d] of texte.matchAll(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<\/url>/g)) {
      if (plan.has(cheminDe(l))) throw new Error(`${l} : deux fois dans le plan`);
      plan.set(cheminDe(l), d ?? null);
    }
  }
  return { plan, xml };
}

export async function photographierPublic(prisma: PrismaClient, enPlus: string[] = []): Promise<EtatPublic> {
  const { plan, xml } = await lirePlan();
  const publiees = await prisma.fichePublique.findMany({ select: { chemin: true } });
  const pages = new Map<string, PageOuverte>();
  let suite = [...new Set([...PAGES_FIXES, ...publiees.map((f) => f.chemin), ...plan.keys(), ...enPlus])];
  // Les pages 2 et suivantes se découvrent par leurs liens, comme pour un visiteur.
  while (suite.length) {
    const trouvees = new Set<string>();
    await parLots(suite, 6, async (a) => {
      const p = await ouvrir(a);
      pages.set(a, p);
      for (const l of liensDuHtml(p.html)) if (/^\/(annuaire|boutiques)[^?]*\?page=\d+$/.test(l.href) && !l.rel.includes("nofollow")) trouvees.add(l.href);
    });
    suite = [...trouvees].filter((a) => !pages.has(a));
  }
  return { pages, plan, xml };
}

/** Ce qui entoure une fiche : ses formulaires, ses dossiers, son PDF, le point d'accès public, le service de réclamation. */
const AUTOUR = { ENTREPRISE: ["/dossiers", "/contester", "/revendiquer", "/signaler-une-erreur", "/suivre", "/tous-les-avis", "/fiche.pdf"], BOUTIQUE: ["/signaler-une-erreur"] };

/**
 * Toutes les adresses où le nom d'une société peut paraître : l'état public, ce
 * qui entoure chaque fiche, et la recherche. Sert à prouver qu'un retrait est
 * complet. Le texte des PDF est écrit en clair : il se lit comme celui des pages.
 */
export async function toutesLesSurfaces(prisma: PrismaClient, recherches: string[], enPlus: string[] = []): Promise<Map<string, string>> {
  const { pages, xml } = await photographierPublic(prisma, enPlus);
  const [societes, boutiques] = [await prisma.entreprise.findMany({ select: { siren: true, slug: true } }), await prisma.boutique.findMany({ select: { slug: true } })];
  // Un dossier par société et par site : tous passent par la même page.
  const dossiers = await prisma.signalement.findMany({ where: { moderation: "PUBLIE" }, distinct: ["entrepriseId", "boutiqueId"], select: { reference: true, entreprise: { select: { slug: true } } } });
  const adresses = [
    ...dossiers.map((d) => `/signaler/${d.entreprise?.slug ?? "autre"}/publie/${d.reference}`),
    ...societes.flatMap((e) => [`/entreprises/${e.slug}`, ...AUTOUR.ENTREPRISE.map((x) => `/entreprises/${e.slug}${x}`), `/api/entreprises/${e.siren}`, `/signaler/${e.slug}`]),
    ...boutiques.flatMap((b) => [`/boutiques/${b.slug}`, ...AUTOUR.BOUTIQUE.map((x) => `/boutiques/${b.slug}${x}`), `/signaler/${b.slug}?via=${b.slug}`]),
    ...recherches.flatMap((q) => [`/api/recherche?q=${encodeURIComponent(q)}`, `/signaler?q=${encodeURIComponent(q)}`, `/entreprises?q=${encodeURIComponent(q)}`, `/boutiques?q=${encodeURIComponent(q)}`]),
  ];
  await parLots(adresses.filter((a) => !pages.has(a)), 6, async (a) => { pages.set(a, await ouvrir(a)); });
  return new Map([...[...pages].map(([a, p]): [string, string] => [a, p.octets?.subarray(0, 5).toString() === "%PDF-" ? p.octets.toString("latin1") : p.document]), ...xml]);
}

/** Ce que la page dit d'elle-même. Les liens vers les voisines suivent la vie des autres fiches : ils se comparent à part. */
export const propre = (p: PageOuverte | undefined): string => (p ? `${p.status} ${p.vers ?? ""}\n${sansVoisines(p.document)}` : "");
export const liensVoisins = (p: PageOuverte | undefined): string[] => { const m = p?.html.match(/<nav class="rff-voisins"[\s\S]*?<\/nav>/); return m ? liensDuHtml(m[0]).map((l) => l.href) : []; };

export type Ecart = { apparues: string[]; disparues: string[]; changees: string[]; /** Même texte, mais d'autres voisines. */ voisines: string[]; planAjoutees: string[]; planRetirees: string[]; planDates: string[] };

export function comparerPublic(a: EtatPublic, b: EtatPublic): Ecart {
  const [avant, apres] = [a.pages, b.pages];
  const communes = [...apres.keys()].filter((k) => avant.has(k));
  const changees = communes.filter((k) => propre(avant.get(k)) !== propre(apres.get(k)));
  return {
    apparues: [...apres.keys()].filter((k) => !avant.has(k)).sort(), disparues: [...avant.keys()].filter((k) => !apres.has(k)).sort(), changees: changees.sort(),
    voisines: communes.filter((k) => !changees.includes(k) && avant.get(k)!.document !== apres.get(k)!.document).sort(),
    planAjoutees: [...b.plan.keys()].filter((k) => !a.plan.has(k)).sort(), planRetirees: [...a.plan.keys()].filter((k) => !b.plan.has(k)).sort(),
    planDates: [...b.plan].filter(([k, d]) => a.plan.has(k) && a.plan.get(k) !== d).map(([k]) => k).sort(),
  };
}
export const identiques = (e: Ecart): boolean => Object.values(e).every((l) => l.length === 0);
