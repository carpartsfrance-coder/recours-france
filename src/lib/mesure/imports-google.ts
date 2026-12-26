/**
 * Lire les fichiers que la Search Console laisse télécharger.
 *
 * Sans accès automatique, ce sont les seuls relevés disponibles. Ils se
 * reconnaissent à leurs colonnes, en français ou en anglais. Ce qu'un fichier ne
 * dit pas (la période, l'état d'une liste d'adresses) doit être donné par la
 * personne qui l'importe : le deviner fausserait toute la suite.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { lireFichier, type Brut } from "../collecte/fichiers";
import { ecartJours, jourValide, versJour, type Jour } from "../dates";
import { cheminDe } from "./adresses";
import { ecrireComptesGoogle, ecrireRecherche, regrouper } from "./relever-google";

export type GenreExport = "pages-affichees" | "affichages-par-jour" | "indexation-par-jour" | "adresses-d-un-etat" | "motifs" | "inspections";
export const LIBELLES_EXPORT: Record<GenreExport, string> = {
  "pages-affichees": "Performances, onglet Pages", "affichages-par-jour": "Performances, graphique par jour", "indexation-par-jour": "Indexation des pages, graphique par jour",
  "adresses-d-un-etat": "Indexation des pages, liste d’adresses d’un état", motifs: "Indexation des pages, motifs", inspections: "Relevés d’inspection",
};
export type OptionsExport = { du?: Jour; au?: Jour; le?: Jour; etat?: string; maintenant?: Date };
export type BilanExport = { genre: GenreExport; lues: number; ecrites: number; ailleurs: number; illisibles: number };

const plat = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’`]/g, "'").toLowerCase().trim();
const COLONNES: Record<string, RegExp> = {
  page: /^(pages? les plus populaires|pages? principales?|top pages|pages?|urls?|adresses?|inspectionurl|inspection_url)$/,
  date: /^(date|jour|day)$/, clics: /^(clics|clicks)$/, impressions: /^(impressions|affichages)$/, position: /^(position|position moyenne|average position)$/,
  indexees: /^(indexees?|indexed|pages indexees|indexed pages)$/, nonIndexees: /^(non indexees?|not indexed|pages non indexees|non-indexed pages)$/,
  exploration: /^(derniere exploration|last crawled|lastcrawltime|last_crawl_time)$/, motif: /^(raison|motif|reason|why pages aren't indexed)$/, nombre: /^(pages|nombre de pages)$/,
  verdict: /^verdict$/, couverture: /^(coveragestate|coverage_state|couverture|etat)$/, googleCanonical: /^(googlecanonical|google_canonical|google-selected canonical)$/, userCanonical: /^(usercanonical|user_canonical|user-declared canonical)$/,
  pageFetchState: /^(pagefetchstate|page_fetch_state)$/, robotsTxtState: /^(robotstxtstate|robots_txt_state)$/, indexingState: /^(indexingstate|indexing_state)$/, mesureeLe: /^(mesureele|mesuree le|inspectedat|inspected_at|date de mesure)$/,
};
type Colonnes = Partial<Record<keyof typeof COLONNES, string>>;

/** Les motifs de Google, ramenés à une liste fermée : ses phrases changent avec la langue et les années. */
const MOTIFS: [string, RegExp][] = [
  ["exploree-non-indexee", /(exploree|crawled).*(actuellement|currently)/], ["detectee-non-indexee", /(detectee|discovered).*(actuellement|currently)/], ["noindex", /noindex/], ["soft-404", /soft 404/], ["introuvable", /404|introuvable|not found/],
  ["erreur-serveur", /5xx|serveur|server error/], ["erreur-redirection", /erreur.*redirection|redirect error/], ["redirection", /redirection|redirect/], ["google-autre-adresse", /google.*(choisi|chose)/], ["doublon", /en double|duplicate/],
  ["autre-page-correcte", /autre page|alternate page/], ["robots", /robots\.txt/], ["acces-refuse", /401|403|acces|access|4xx/],
];
export const motifGoogle = (texte: string): string => { const t = plat(texte); return MOTIFS.find(([, r]) => r.test(t))?.[0] ?? "autre"; };

/** « 1 234 », « 1,234 » ou « 1234 » ; null si ce n'est pas un nombre entier. */
const entier = (s: string): number | null => { const t = s.replace(/[\s\u00a0\u202f.,]/g, ""); return /^\d+$/.test(t) ? Number(t) : null; };
const decimal = (s: string): number | null => { const n = Number(s.replace(/\s/g, "").replace(",", ".")); return s.trim() && Number.isFinite(n) ? n : null; };

export function genreDe(entete: string[]): { genre: GenreExport; c: Colonnes } | null {
  const c: Colonnes = {};
  for (const nom of entete) for (const [k, r] of Object.entries(COLONNES)) if (!c[k] && r.test(plat(nom))) c[k] = nom;
  const genre: GenreExport | null = c.page && (c.verdict || c.couverture) ? "inspections" : c.date && c.indexees && c.nonIndexees ? "indexation-par-jour" : c.motif && c.nombre ? "motifs"
    : c.page && c.exploration ? "adresses-d-un-etat" : c.date && c.clics && c.impressions ? "affichages-par-jour" : c.page && c.clics && c.impressions ? "pages-affichees" : null;
  return genre ? { genre, c } : null;
}

export async function importerExport(client: PrismaClient, chemin: string, o: OptionsExport = {}): Promise<BilanExport> {
  const { entete, lots } = await lireFichier(chemin);
  const reconnu = genreDe(entete);
  if (!reconnu) throw new Error(`Fichier non reconnu. Colonnes lues : ${entete.slice(0, 8).join(", ")}.`);
  const { genre, c } = reconnu;
  const v = (l: Brut, k: keyof typeof COLONNES) => (c[k] ? l.v(c[k]!) : "");
  const aujourdhui = versJour(o.maintenant ?? new Date())!;
  const le = o.le ?? aujourdhui;
  if (le > aujourdhui) throw new Error("La date du relevé est dans le futur.");
  if (genre === "pages-affichees" && !(o.du && o.au && o.du <= o.au && o.au <= aujourdhui)) throw new Error("Cet export ne dit pas sa période : ajoutez --du=AAAA-MM-JJ et --au=AAAA-MM-JJ, telles qu’affichées dans la Search Console.");
  if (genre === "adresses-d-un-etat" && !o.etat?.trim()) throw new Error("Cet export ne dit pas de quel état il s’agit : ajoutez --etat=\"Indexée\", ou le motif affiché au-dessus de la liste, par exemple --etat=\"Explorée, actuellement non indexée\".");

  const b: BilanExport = { genre, lues: 0, ecrites: 0, ailleurs: 0, illisibles: 0 };
  const pages = new Map<string, { clics: number; impressions: number; poids: number }>();
  const jours: { jour: Jour; famille: string; detail: string; nombre: number }[] = [];
  const mesures = new Map<string, Prisma.MesureIndexationCreateManyInput>();
  const texte = (l: Brut, k: keyof typeof COLONNES) => v(l, k).slice(0, 500) || null;

  for await (const lot of lots) for (const l of lot) {
    b.lues++;
    // Dans la liste des motifs, « Pages » est un nombre de pages et non une adresse.
    if (c.page && genre !== "motifs") {
      const brut = v(l, "page");
      const p = cheminDe(brut);
      if (!p) { if (/^https?:\/\//i.test(brut)) b.ailleurs++; else b.illisibles++; continue; }
      if (genre === "pages-affichees") {
        const [impressions, clics] = [entier(v(l, "impressions")), entier(v(l, "clics"))];
        if (impressions === null || clics === null) { b.illisibles++; continue; }
        regrouper([{ cles: [brut], impressions, clics, position: decimal(v(l, "position")) ?? 0 }], pages);
        continue;
      }
      const vue = v(l, "exploration");
      const vueLe = vue && !Number.isNaN(Date.parse(vue)) ? new Date(vue) : null;
      const mesuree = v(l, "mesureeLe");
      const mesureeLe = mesuree && !Number.isNaN(Date.parse(mesuree)) ? new Date(mesuree) : new Date(`${le}T12:00:00Z`);
      if (genre === "inspections" && !v(l, "verdict") && !v(l, "couverture")) { b.illisibles++; continue; }
      mesures.set(`${p}\t${mesureeLe.toISOString()}`, genre === "adresses-d-un-etat"
        ? { chemin: p, mesureeLe, origine: "export", couverture: o.etat!.trim().slice(0, 500), lastCrawlTime: vueLe }
        : { chemin: p, mesureeLe, origine: "manuel", verdict: texte(l, "verdict"), couverture: texte(l, "couverture"), googleCanonical: texte(l, "googleCanonical"), userCanonical: texte(l, "userCanonical"), lastCrawlTime: vueLe, pageFetchState: texte(l, "pageFetchState"), robotsTxtState: texte(l, "robotsTxtState"), indexingState: texte(l, "indexingState") });
      continue;
    }
    if (genre === "motifs") {
      const n = entier(v(l, "nombre"));
      if (n === null) b.illisibles++;
      else { const detail = `motif:${motifGoogle(v(l, "motif"))}`; const deja = jours.find((x) => x.detail === detail); if (deja) deja.nombre += n; else jours.push({ jour: le, famille: "site", detail, nombre: n }); }
      continue;
    }
    const jour = jourValide(v(l, "date"));
    const paires: [string, string][] = genre === "indexation-par-jour" ? [["indexees", v(l, "indexees")], ["non-indexees", v(l, "nonIndexees")]] : [["affichages", v(l, "impressions")], ["clics", v(l, "clics")]];
    const nombres = paires.map(([d, x]) => [d, entier(x)] as const);
    if (!jour || nombres.some(([, n]) => n === null)) { b.illisibles++; continue; }
    for (const [detail, nombre] of nombres) jours.push({ jour, famille: "site", detail, nombre: nombre! });
  }

  // Un fichier dont la moitié des lignes ne se lit pas n'est pas celui qu'on croit.
  if (b.lues && b.illisibles > b.lues / 2) throw new Error(`${b.illisibles} lignes illisibles sur ${b.lues} : rien n’a été importé.`);
  if (pages.size) {
    await ecrireRecherche(client, [...pages].map(([p, x]) => ({ chemin: p, jour: o.au!, jours: ecartJours(o.du!, o.au!) + 1, impressions: x.impressions, clics: x.clics, position: x.impressions ? x.poids / x.impressions : null })));
    b.ecrites = pages.size;
  }
  if (mesures.size) b.ecrites = (await client.mesureIndexation.createMany({ data: [...mesures.values()], skipDuplicates: true })).count;
  if (jours.length) { await ecrireComptesGoogle(client, jours); b.ecrites = jours.length; }
  return b;
}
