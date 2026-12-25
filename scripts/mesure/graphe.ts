/**
 * Mesure les liens de tout le site à partir de la base, puis les confronte à de
 * vraies pages et au plan de site.
 *
 *   npm run mesure:graphe
 *   npm run mesure:graphe -- --base=http://localhost:3310 --echantillon=300
 *   npm run mesure:graphe -- --sortie=docs/seo/releves/apres-graphe.json
 *
 * La base est seulement lue. Avec `--base`, un échantillon de chaque genre de
 * page est ouvert : le calcul n'est cru que si les liens annoncés sont bien ceux
 * du HTML reçu. L'exploration complète, page par page, est dans `explorer.ts`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { ADRESSE } from "../../src/lib/adresse";
import type { Client } from "../../src/lib/faits/retraits";
import { SECTEURS } from "../../src/lib/maillage";
import { variantesDe } from "../../src/lib/publication/essai";
import { PAGES_FIXES } from "../../src/lib/publication/plan";
import { exigerBaseLocale } from "../essais/base-locale";
import { Graphe, mesurerGraphe, type DonneesDuGraphe, type FicheDuGraphe, type ListeDuGraphe } from "./graphe-liens";
import { constater, enParallele, visiter } from "./visiteur";

// Le chemin des fiches que le contenu cite. Demandé à la base plutôt que lu ici :
// un million de contenus complets pèserait plusieurs gigaoctets.
const CITES = {
  ENTREPRISE: ["$.sites[*].chemin", "$.successions[*].societe.chemin", "$.homonymes[*].chemin"],
  BOUTIQUE: ["$.vendeur.chemin", "$.choix[*].chemin", "$.precedents[*].chemin"],
};

/** Les fiches proposées, les listes et les sélections, telles que les pages les liront. */
export async function chargerGraphe(client: Client): Promise<DonneesDuGraphe> {
  const fiches: FicheDuGraphe[] = [];
  for (const type of ["ENTREPRISE", "BOUTIQUE"] as const) {
    const cites = CITES[type].map((c) => `coalesce(jsonb_path_query_array(v.contenu, '${c}'), '[]'::jsonb)`).join(" || ");
    for (const secteur of SECTEURS) {
      // L'ordre vient de la base, comme celui des listes : même classement des accents, même départage.
      const lignes = await client.$queryRawUnsafe<(Omit<FicheDuGraphe, "liee" | "autres"> & { autres: (string | null)[] | null })[]>(
        `SELECT f.type::text AS type, f.cle, f.chemin, f.secteur, f.departement, f."communeSlug", f.anneau, f.demarche, ${cites} AS autres
         FROM "FichePublique" f LEFT JOIN "VersionFiche" v ON v.id = f."versionId"
         WHERE f.type = $1::"TypeFiche" AND f.indexable AND f.secteur = $2 ORDER BY f.departement, f."communeSlug", f."libelleTri", f.cle`, type, secteur.code,
      );
      const variantes = await variantesDe(client, type, lignes.map((l) => l.cle));
      for (const l of lignes) fiches.push({ ...l, liee: variantes.get(l.cle)?.liee ?? true, autres: (l.autres ?? []).filter((c): c is string => Boolean(c)) });
    }
  }
  const listes = await client.$queryRawUnsafe<ListeDuGraphe[]>(`SELECT famille AS niveau, chemin, secteur, departement, "communeSlug", coalesce(proposees, 0) AS proposees FROM "FichePublique" WHERE type = 'ANNUAIRE' ORDER BY secteur, departement, "libelleTri", cle`);
  const selections = new Map<string, string[]>();
  for (const s of await client.selectionFiches.findMany({ orderBy: [{ nom: "asc" }, { rang: "asc" }], select: { nom: true, chemin: true } })) selections.set(s.nom, [...(selections.get(s.nom) ?? []), s.chemin]);
  return { fiches, listes, selections };
}

/** Ce que les pages relient hors des fiches proposées : ces fiches-là existent-elles ? */
export async function verifierAilleurs(client: Client, chemins: string[]): Promise<string[]> {
  const absents: string[] = [];
  for (const [racine, table] of [["/entreprises/", "Entreprise"], ["/boutiques/", "Boutique"]] as const) {
    const slugs = chemins.filter((c) => c.startsWith(racine)).map((c) => c.slice(racine.length));
    for (let i = 0; i < slugs.length; i += 5_000) {
      const lot = slugs.slice(i, i + 5_000);
      const connus = new Set((await client.$queryRawUnsafe<{ slug: string }[]>(`SELECT slug FROM "${table}" WHERE slug = ANY($1::text[])`, lot)).map((l) => l.slug));
      absents.push(...lot.filter((s) => !connus.has(s)).map((s) => racine + s));
    }
  }
  return [...absents, ...chemins.filter((c) => !/^\/(entreprises|boutiques)\/./.test(c))];
}

/** Les adresses du plan de site en ligne. */
async function lirePlan(client: Client): Promise<string[] | null> {
  const jeu = await client.jeuPlan.findFirst({ where: { etat: "ACTIF" }, select: { contenus: { select: { contenu: true } } } });
  return jeu?.contenus.flatMap((f) => [...gunzipSync(Buffer.from(f.contenu)).toString("utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].slice(ADRESSE.length) || "/")) ?? null;
}

/** Des pages prises à intervalles réguliers dans chaque genre : début, milieu et fin des listes compris. */
export function echantillonner(g: Graphe, d: DonneesDuGraphe, combien: number): number[] {
  const parGenre = new Map<string, number[]>();
  for (let i = 0; i < g.taille; i++) {
    const niveau = i < d.fiches.length ? d.fiches[i].type : g.genres[i] === "liste" ? g.niveau(i) : "tete";
    const l = parGenre.get(niveau);
    if (l) l.push(i); else parGenre.set(niveau, [i]);
  }
  const part = Math.max(3, Math.ceil(combien / parGenre.size));
  return [...parGenre.values()].flatMap((l) => (l.length <= part ? l : Array.from({ length: part }, (_, k) => l[Math.round((k * (l.length - 1)) / (part - 1))])));
}

export type Ecart = { chemin: string; statut: number; manquants: string[]; enPlus: string[] };

/** Ouvre les pages choisies et compare leurs liens à ceux du calcul. */
export async function confronter(g: Graphe, pages: number[], base: string): Promise<{ pages: number; liens: number; ecarts: Ecart[] }> {
  let liens = 0;
  const ecarts: Ecart[] = [];
  await enParallele(pages, 6, async (i) => {
    const chemin = g.chemins[i];
    const { constat, page } = constater(await visiter(base + chemin, "googlebot", false));
    const vus = new Set<number>();
    for (const l of page?.liens ?? []) {
      if (!l.url) continue;
      const u = new URL(l.url);
      const n = u.origin === new URL(base).origin ? g.numero(u.pathname + u.search) : undefined;
      if (n !== undefined && n !== i) vus.add(n);
    }
    const attendus = new Set(g.sortants(i));
    liens += vus.size;
    const manquants = [...attendus].filter((n) => !vus.has(n)).map((n) => g.chemins[n]);
    const enPlus = [...vus].filter((n) => !attendus.has(n)).map((n) => g.chemins[n]);
    if (constat.statut !== 200 || manquants.length || enPlus.length) ecarts.push({ chemin, statut: constat.statut, manquants, enPlus });
  });
  return { pages: pages.length, liens, ecarts };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (nom: string) => args.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
  const t0 = Date.now();
  const client = new PrismaClient();
  try {
    const donnees = await chargerGraphe(client);
    const lueEnMs = Date.now() - t0;
    const graphe = new Graphe(donnees);
    const mesure = mesurerGraphe(graphe, donnees);
    const absents = await verifierAilleurs(client, [...graphe.ailleurs.keys()]);
    const plan = await lirePlan(client);
    const horsPlan = plan && new Set(plan);
    const rapport = {
      faitLe: new Date().toISOString(), methode: "calcul complet depuis la base", dureeS: Math.round((Date.now() - t0) / 100) / 10, lectureS: Math.round(lueEnMs / 100) / 10, memoireMo: Math.round(process.memoryUsage().rss / 1_048_576),
      ...mesure, liensVersFichesAbsentes: { nombre: absents.length, exemples: absents.slice(0, 5) },
      planDeSite: plan && horsPlan ? {
        adresses: plan.length, doublons: plan.length - horsPlan.size,
        sansLien: plan.filter((c) => graphe.numero(c) === undefined && !PAGES_FIXES.includes(c)).slice(0, 5), nonAtteintes: plan.filter((c) => { const n = graphe.numero(c); return n !== undefined && !mesure.atteint(n); }).length,
        fichesAbsentesDuPlan: donnees.fiches.filter((f) => !horsPlan.has(f.chemin)).length,
      } : "aucun plan en ligne",
      confrontation: null as null | { base: string; pages: number; liens: number; pagesDifferentes: number; exemples: Ecart[] },
    };
    const base = option("base")?.replace(/\/$/, "");
    if (base) {
      exigerBaseLocale();
      const c = await confronter(graphe, echantillonner(graphe, donnees, Number(option("echantillon") ?? 200)), base);
      rapport.confrontation = { base, pages: c.pages, liens: c.liens, pagesDifferentes: c.ecarts.length, exemples: c.ecarts.slice(0, 8) };
    }
    const texte = JSON.stringify(rapport, null, 1);
    console.log(texte);
    const sortie = option("sortie");
    if (sortie) { await mkdir(path.dirname(sortie), { recursive: true }); await writeFile(sortie, `${texte}\n`); }
    if (mesure.fiches.horsAtteinte || absents.length || rapport.confrontation?.pagesDifferentes) process.exitCode = 1;
  } finally {
    await client.$disconnect();
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
