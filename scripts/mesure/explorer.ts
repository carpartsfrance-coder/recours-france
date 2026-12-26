/**
 * Explore les liens HTML d'une instance locale en partant de l'accueil seul,
 * puis compare ce que l'on a atteint à la base et au plan de site.
 *
 *   npm run mesure:explorer -- --base=http://localhost:3300 --sortie=docs/seo/releves/avant-graphe.json
 *   npm run mesure:explorer -- --pages=5000        # parcours borné, donc partiel
 *   npm run mesure:explorer -- --feuilles=300      # n'ouvre qu'un échantillon des fiches
 *   npm run mesure:explorer -- --series=100        # numéros hors bornes essayés sur cent listes au plus
 *
 * Aucun JavaScript n'est exécuté : un lien compte s'il est écrit dans le HTML
 * reçu, sous la forme `<a href>`.
 *
 * Deux précautions de vocabulaire :
 *  — un parcours interrompu ne prouve rien sur ce qu'il n'a pas atteint. Le mot
 *    « orpheline » n'est employé que si le parcours est allé au bout ;
 *  — en mode échantillon, toutes les pages de navigation sont ouvertes, mais
 *    seule une partie des fiches l'est. Les liens que porteraient les autres
 *    sont alors inconnus, et le rapport le dit.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { ouvrirLaBase } from "../base";
import { cheminDepartement } from "../../src/lib/maillage";
import { cheminBoutiques } from "../../src/lib/publication/annuaire";
import { exigerBaseLocale } from "../essais/base-locale";
import { centile, constater, enParallele, visiter } from "./visiteur";

const args = process.argv.slice(2);
const option = (nom: string) => args.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const BASE = (option("base") ?? "http://localhost:3200").replace(/\/$/, "");
const MAX_PAGES = Number(option("pages") ?? 60_000);
const LARGEUR = Number(option("largeur") ?? 12);
const FEUILLES = option("feuilles") ? Number(option("feuilles")) : null;
const DUREE_MAX_S = Number(option("duree") ?? 600);
const SERIES = Number(option("series") ?? 400);
const SORTIE = option("sortie");

type Famille = "accueil" | "entreprise" | "boutique" | "annuaire" | "recherche" | "guide" | "formulaire" | "autre";

export function famille(chemin: string): Famille {
  const p = chemin.split("?")[0];
  if (p === "/") return "accueil";
  if (/^\/entreprises\/[^/]+$/.test(p)) return "entreprise";
  if (/^\/boutiques\/[^/]+$/.test(p)) return "boutique";
  if (p === "/annuaire" || p.startsWith("/annuaire/") || p === "/boutiques") return "annuaire";
  if (p === "/entreprises") return "recherche";
  if (/^\/(signaler|suivi|mon-espace|admin|api)(\/|$)/.test(p) || /\/(contester|revendiquer|suivre|signaler-une-erreur|signaler)$/.test(p)) return "formulaire";
  if (/^\/(guides?|demarches|aide|faq|methodologie|modeles)/.test(p)) return "guide";
  return "autre";
}

type Page = {
  profondeur: number;
  statut: number | null;
  noindex: boolean;
  canonique: string | null;
  famille: Famille;
  entrants: Set<string>;
  sortants: number;
  ms: number;
};

async function main() {
  const t0 = Date.now();
  const origine = new URL(BASE).origin;
  const pages = new Map<string, Page>();
  const ouvrir = (chemin: string, profondeur: number, depuis: string | null) => {
    let p = pages.get(chemin);
    if (!p) {
      p = { profondeur, statut: null, noindex: false, canonique: null, famille: famille(chemin), entrants: new Set(), sortants: 0, ms: 0 };
      pages.set(chemin, p);
    }
    if (depuis && depuis !== chemin) p.entrants.add(depuis);
    return p;
  };

  ouvrir("/", 0, null);
  let niveau = ["/"];
  let visitees = 0;
  let interrompu = false;
  let feuillesRestantes = FEUILLES ?? Infinity;
  let feuillesIgnorees = 0;
  const ecarts: string[] = [];
  /** Par liste : ses pages ouvertes, et combien de fois chaque fiche y paraît. Les liens « nofollow » n'en font pas partie. */
  const series = new Map<string, { pages: Set<number>; fiches: Map<string, number> }>();

  for (let profondeur = 0; niveau.length > 0 && !interrompu; profondeur++) {
    // Les fiches d'un même niveau sont tirées régulièrement dans la liste, pas
    // prises en tête : les premières sont presque toujours les mieux reliées.
    let aOuvrir = niveau.filter((c) => famille(c) !== "formulaire" && !c.startsWith("/api/"));
    if (FEUILLES !== null) {
      const feuilles = aOuvrir.filter((c) => ["entreprise", "boutique"].includes(famille(c)));
      const reste = aOuvrir.filter((c) => !["entreprise", "boutique"].includes(famille(c)));
      const pas = Math.max(1, Math.ceil(feuilles.length / Math.max(1, feuillesRestantes)));
      const choisies = feuillesRestantes > 0 ? feuilles.filter((_, i) => i % pas === 0).slice(0, feuillesRestantes) : [];
      feuillesRestantes -= choisies.length;
      feuillesIgnorees += feuilles.length - choisies.length;
      aOuvrir = [...reste, ...choisies];
    }
    const suivant = new Set<string>();
    await enParallele(aOuvrir, LARGEUR, async (chemin) => {
      if (visitees >= MAX_PAGES || Date.now() - t0 > DUREE_MAX_S * 1000) {
        interrompu = true;
        return;
      }
      visitees++;
      const p = pages.get(chemin)!;
      const { constat, page } = constater(await visiter(BASE + chemin, "googlebot", false));
      p.statut = constat.statut;
      p.noindex = constat.noindex;
      p.canonique = constat.canonique;
      p.ms = constat.ms;
      if (!page) return;
      const vus = new Set<string>();
      const liste = serieDe(chemin);
      const serie = liste && constat.statut === 200 ? (series.get(liste.racine) ?? { pages: new Set<number>(), fiches: new Map<string, number>() }) : null;
      if (serie) { series.set(liste!.racine, serie); serie.pages.add(liste!.page); }
      for (const l of page.liens) {
        if (!l.url) continue;
        const u = new URL(l.url);
        if (u.origin !== origine) continue;
        const cible = u.pathname + u.search;
        if (vus.has(cible)) continue;
        vus.add(cible);
        if (serie && !l.rel.includes("nofollow") && ["entreprise", "boutique"].includes(famille(cible))) serie.fiches.set(cible, (serie.fiches.get(cible) ?? 0) + 1);
        if (!pages.has(cible)) suivant.add(cible);
        ouvrir(cible, profondeur + 1, chemin);
      }
      p.sortants = vus.size;
      if (constat.canonique && constat.statut === 200) {
        try {
          const c = new URL(constat.canonique, BASE);
          if (c.pathname + c.search !== chemin) ecarts.push(`${chemin} → ${c.pathname + c.search}`);
        } catch {
          ecarts.push(`${chemin} → canonique illisible`);
        }
      }
    });
    niveau = [...suivant];
  }

  const complet = !interrompu && feuillesIgnorees === 0;
  const visites = [...pages].filter(([, p]) => p.statut !== null);
  const decompte = (f: (p: Page) => boolean) => visites.filter(([, p]) => f(p)).length;

  // ── Ce que la base et le plan de site annoncent ──────────────────────────
  exigerBaseLocale();
  const prisma = ouvrirLaBase();
  const attendues = await inventaire(prisma);
  await prisma.$disconnect();

  const atteintes = (liste: string[]) => liste.filter((c) => pages.has(c));
  const mesurer = (liste: string[]) => {
    const connues = atteintes(liste);
    const prof = connues.map((c) => pages.get(c)!.profondeur);
    const entrants = connues.map((c) => pages.get(c)!.entrants.size);
    return {
      attendues: liste.length,
      atteintes: connues.length,
      nonAtteintes: liste.length - connues.length,
      part: liste.length ? Math.round((1000 * connues.length) / liste.length) / 10 : null,
      profondeur: { mediane: centile(prof, 50), p90: centile(prof, 90), p95: centile(prof, 95), max: prof.length ? Math.max(...prof) : 0 },
      liensEntrants: { mediane: centile(entrants, 50), p10: centile(entrants, 10), max: entrants.length ? Math.max(...entrants) : 0 },
      exemplesNonAtteintes: liste.filter((c) => !pages.has(c)).slice(0, 5),
    };
  };

  const plan = await planDeSite();
  const listes = attendues.listes ? controlerSeries(series, attendues.listes) : null;
  const horsBornes = await essayerHorsBornes(series);
  const rapport = {
    base: BASE,
    faitLe: new Date().toISOString(),
    dureeS: Math.round((Date.now() - t0) / 1000),
    parcours: complet ? "complet" : interrompu ? "interrompu" : "échantillon de fiches",
    pagesDecouvertes: pages.size,
    pagesVisitees: visitees,
    fichesNonOuvertes: feuillesIgnorees,
    statuts: Object.fromEntries([...new Set(visites.map(([, p]) => p.statut))].sort().map((s) => [String(s), decompte((p) => p.statut === s)])),
    parFamille: Object.fromEntries(
      [...new Set(visites.map(([, p]) => p.famille))].sort().map((f) => [
        f,
        { visitees: decompte((p) => p.famille === f), noindex: decompte((p) => p.famille === f && p.noindex), erreurs: decompte((p) => p.famille === f && (p.statut ?? 0) >= 400) },
      ]),
    ),
    liensCasses: visites.filter(([, p]) => (p.statut ?? 0) >= 400).slice(0, 20).map(([c, p]) => ({ chemin: c, statut: p.statut, depuis: [...p.entrants].slice(0, 2) })),
    canoniquesDifferentes: { nombre: ecarts.length, exemples: ecarts.slice(0, 10) },
    entreprisesActives: mesurer(attendues.actives),
    entreprisesEligibles: mesurer(attendues.eligibles),
    boutiquesEligibles: mesurer(attendues.boutiques),
    listes,
    horsBornes,
    adressesAParametres: Object.fromEntries([...new Set([...pages.keys()].flatMap((c) => [...new URL(c, BASE).searchParams.keys()]))].sort().map((k) => [k, [...pages.keys()].filter((c) => new URL(c, BASE).searchParams.has(k)).length])),
    parSecteur: Object.fromEntries(
      Object.entries(attendues.parSecteur).map(([s, liste]) => {
        const a = atteintes(liste).length;
        return [s, `${a}/${liste.length}`];
      }),
    ),
    planDeSite: {
      adresses: plan.length,
      doublons: plan.length - new Set(plan).size,
      atteintesParLiens: atteintes(plan).length,
      horsParcours: plan.filter((c) => !pages.has(c)).slice(0, 5),
      noindexDansLePlan: plan.filter((c) => pages.get(c)?.noindex).length,
    },
    vocabulaire: complet
      ? "Parcours complet : une fiche non atteinte est orpheline."
      : "Parcours partiel : une fiche non atteinte n'est PAS déclarée orpheline.",
  };

  console.log(JSON.stringify(rapport, null, 1));
  if (SORTIE) {
    await mkdir(path.dirname(SORTIE), { recursive: true });
    await writeFile(SORTIE, JSON.stringify(rapport, null, 1) + "\n");
  }
}

/** Une adresse de liste, sans son numéro de page. */
function serieDe(chemin: string): { racine: string; page: number } | null {
  const u = new URL(chemin, BASE);
  if (!/^\/annuaire\/[^/]+\/[^/]+/.test(u.pathname)) return null;
  const autres = [...u.searchParams.keys()].filter((k) => k !== "page");
  return autres.length ? null : { racine: u.pathname, page: Number(u.searchParams.get("page") ?? 1) };
}

/** Chaque liste montre-t-elle toutes ses fiches, une seule fois chacune ? */
function controlerSeries(series: Map<string, { pages: Set<number>; fiches: Map<string, number> }>, attendues: Map<string, Set<string>>) {
  const defauts: { liste: string; manquantes: number; enDouble: number; enTrop: number }[] = [];
  let aPlusieursPages = 0;
  for (const [racine, s] of series) {
    if (s.pages.size > 1) aPlusieursPages++;
    const voulues = attendues.get(racine) ?? new Set<string>();
    const d = { liste: racine, manquantes: [...voulues].filter((c) => !s.fiches.has(c)).length, enDouble: [...s.fiches.values()].filter((n) => n > 1).length, enTrop: [...s.fiches.keys()].filter((c) => !voulues.has(c)).length };
    if (d.manquantes || d.enDouble || d.enTrop) defauts.push(d);
  }
  return { ouvertes: series.size, aPlusieursPages, plusLongue: Math.max(0, ...[...series.values()].map((s) => s.pages.size)), avecDefaut: defauts.length, exemples: defauts.slice(0, 5) };
}

/** Le numéro juste après la fin, un numéro absurde, zéro et un mot : aucun ne doit rendre une page. */
async function essayerHorsBornes(series: Map<string, { pages: Set<number> }>) {
  const longues = [...series].sort((a, b) => b[1].pages.size - a[1].pages.size || (a[0] < b[0] ? -1 : 1));
  const choisies = longues.length <= SERIES ? longues : [...longues.slice(0, SERIES / 2), ...longues.slice(SERIES / 2).filter((_, i, l) => i % Math.ceil(l.length / (SERIES / 2)) === 0)];
  const essais = choisies.flatMap(([racine, s]) => [Math.max(...s.pages) + 1, 9999, 0, "deux"].map((n) => `${racine}?page=${n}`));
  const statuts = await enParallele(essais, LARGEUR, async (c) => [c, (await visiter(BASE + c, "googlebot", false)).statut] as const);
  return { listesEssayees: choisies.length, adressesEssayees: essais.length, statuts: Object.fromEntries([...new Set(statuts.map(([, s]) => s))].sort().map((s) => [s, statuts.filter(([, x]) => x === s).length])), rendues: statuts.filter(([, s]) => s < 400).slice(0, 5).map(([c]) => c) };
}

/** Ce que le site devrait donner à voir, lu dans la base. */
async function inventaire(prisma: PrismaClient) {
  const actives = await prisma.$queryRawUnsafe<{ slug: string; secteur: string | null }[]>(
    `SELECT slug, secteur FROM "Entreprise" WHERE "etatAdministratif" = 'ACTIVE' ORDER BY siren`,
  );
  const parSecteur: Record<string, string[]> = {};
  for (const e of actives) (parSecteur[e.secteur ?? "autre"] ??= []).push(`/entreprises/${e.slug}`);

  const [{ existe }] = await prisma.$queryRawUnsafe<{ existe: boolean }[]>(`SELECT to_regclass('public."FichePublique"') IS NOT NULL AS existe`);
  let eligibles: string[];
  let boutiques: string[];
  let listes: Map<string, Set<string>> | null = null;
  if (existe) {
    const lignes = await prisma.$queryRawUnsafe<{ chemin: string; type: string; secteur: string; departement: string; communeSlug: string }[]>(`SELECT chemin, type::text, secteur, departement, "communeSlug" FROM "FichePublique" WHERE indexable AND type <> 'ANNUAIRE'`);
    listes = new Map();
    for (const l of lignes) {
      const dept = l.type === "BOUTIQUE" ? cheminBoutiques(l.secteur) : l.departement ? cheminDepartement(l.secteur, l.departement) : null;
      for (const racine of [dept, dept && l.type === "ENTREPRISE" && l.communeSlug ? `${dept}/${l.communeSlug}` : null]) {
        if (racine) (listes.get(racine) ?? listes.set(racine, new Set()).get(racine)!).add(l.chemin);
      }
    }
    eligibles = lignes.filter((l) => l.type === "ENTREPRISE").map((l) => l.chemin);
    boutiques = lignes.filter((l) => l.type === "BOUTIQUE").map((l) => l.chemin);
  } else {
    // La règle d'origine, recopiée de src/lib/indexation.ts au 30 septembre.
    eligibles = (
      await prisma.$queryRawUnsafe<{ slug: string }[]>(`
        SELECT slug FROM "Entreprise" e WHERE "etatAdministratif" = 'ACTIVE'
          AND coalesce("categorieJuridique", '') NOT IN ('6540', '6588') AND coalesce("categorieJuridique", '') NOT LIKE '7%'
          AND (EXISTS (SELECT 1 FROM "Signalement" s WHERE s."entrepriseId" = e.id) OR EXISTS (SELECT 1 FROM "DecisionJustice" d WHERE d."entrepriseId" = e.id)
            OR EXISTS (SELECT 1 FROM "CompteAnnuel" c WHERE c."entrepriseId" = e.id) OR EXISTS (SELECT 1 FROM "Evenement" v WHERE v."entrepriseId" = e.id))`)
    ).map((l) => `/entreprises/${l.slug}`);
    boutiques = (
      await prisma.$queryRawUnsafe<{ slug: string }[]>(`
        SELECT slug FROM "Boutique" WHERE ("derniereActivite" IS NULL OR "derniereActivite" >= now() - interval '3 years') AND "entrepriseId" IS NOT NULL`)
    ).map((l) => `/boutiques/${l.slug}`);
  }
  return { actives: actives.map((e) => `/entreprises/${e.slug}`), eligibles, boutiques, listes, parSecteur };
}

async function planDeSite(): Promise<string[]> {
  const index = await visiter(`${BASE}/sitemap-index.xml`, "googlebot");
  const enfants = [...index.corps.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const adresses: string[] = [];
  for (const e of enfants) {
    const v = await visiter(BASE + e, "googlebot");
    for (const m of v.corps.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = new URL(m[1].replace(/&amp;/g, "&"));
      adresses.push(u.pathname + u.search);
    }
  }
  return adresses;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
