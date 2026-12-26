/**
 * Le tirage au sort d'un essai (docs/seo/PROTOCOLE.md).
 *
 * On ne tire pas des fiches une à une : une fiche reçoit ses liens de ses
 * voisines, elles doivent donc être du même groupe. On découpe l'anneau de
 * chaque secteur et département en tronçons, les grappes, et ce sont elles qu'on
 * répartit. Beaucoup de répartitions sont tirées, on écarte les moins
 * équilibrées, et le hasard choisit parmi celles qui restent.
 *
 * Rien n'est lu ni écrit ici : des candidates et une graine entrent, une liste
 * sort. La même graine redonne la même liste.
 */
import { regionDe } from "../referentiels/voisinage";
import { hasard, melanger, prendreParPas, type Hasard } from "./hasard";

export type Candidate = {
  type: "ENTREPRISE" | "BOUTIQUE"; cle: string; chemin: string; secteur: string; departement: string; anneau: number;
  /** Affichages dans Google relevés avant l'essai. */
  impressions: number;
  /** Année de création de la société, ou zéro quand elle est inconnue. */
  annee: number;
  comptes: boolean;
  /** Clics depuis l'accueil, quand le graphe a été calculé. */
  clics: number | null;
};
export type GroupeEssai = "A" | "B" | "C" | "D";
export const LETTRES: readonly GroupeEssai[] = ["A", "B", "C", "D"];
export type Grappe = { nom: string; strate: string; region: string; fiches: Candidate[] };
export type Affectee = { type: Candidate["type"]; cle: string; chemin: string; groupe: string; grappe: string; strate: string; panel: boolean };

/** Assez petite pour en avoir beaucoup, assez grande pour que presque tous les liens restent dedans. */
export const TAILLE_GRAPPE = 30;
/** Un petit essai raccourcit ses grappes : vingt par groupe au moins, sinon l'intervalle ne vaut rien. */
export const tailleDeGrappe = (fiches: number): number => Math.min(TAILLE_GRAPPE, Math.max(8, Math.floor(fiches / 80)));
export const TAILLE_MAX = 10_000;
/** Le quota de Google : environ deux mille inspections par jour et par site, pour tous les usages. */
export const PANEL_MAX = 400;
const REPARTITIONS = 400;
const GARDEES = 0.1;

/** Découpe chaque anneau en tronçons de fiches qui se suivent. */
export function enGrappes(candidates: Candidate[], taille = TAILLE_GRAPPE): Grappe[] {
  const anneaux = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const nom = `${c.type === "ENTREPRISE" ? "E" : "B"}:${c.secteur}:${c.departement}`;
    const l = anneaux.get(nom);
    if (l) l.push(c); else anneaux.set(nom, [c]);
  }
  return [...anneaux].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([nom, fiches]) => {
    fiches.sort((a, b) => a.anneau - b.anneau || (a.cle < b.cle ? -1 : 1));
    const morceaux = Math.max(1, Math.round(fiches.length / taille));
    return Array.from({ length: morceaux }, (_, i) => ({
      nom: `${nom}:${i + 1}`, strate: nom.slice(0, nom.lastIndexOf(":")), region: regionDe(fiches[0].departement)?.nom ?? "",
      fiches: fiches.slice(Math.round((i * fiches.length) / morceaux), Math.round(((i + 1) * fiches.length) / morceaux)),
    }));
  });
}

/** Garde environ `taille` fiches, la même part dans chaque secteur. */
export function choisirGrappes(grappes: Grappe[], taille: number, alea: Hasard): Grappe[] {
  const total = grappes.reduce((n, g) => n + g.fiches.length, 0);
  if (total <= taille) return grappes;
  const strates = new Map<string, Grappe[]>();
  for (const g of grappes) strates.set(g.strate, [...(strates.get(g.strate) ?? []), g]);
  const gardees: Grappe[] = [];
  let vues = 0;
  let prises = 0;
  for (const [, l] of [...strates].sort(([a], [b]) => (a < b ? -1 : 1))) {
    vues += l.reduce((n, g) => n + g.fiches.length, 0);
    for (const g of melanger(l, alea)) {
      // La part due à toutes les strates vues jusqu'ici : un reste passe à la suivante.
      if (prises + g.fiches.length > (vues * taille) / total) continue;
      gardees.push(g);
      prises += g.fiches.length;
    }
  }
  return gardees;
}

// ── Équilibre ────────────────────────────────────────────────────────────────

const MESURES: Record<string, (c: Candidate) => number> = {
  "affichages Google (échelle log)": (c) => Math.log1p(c.impressions),
  "déjà affichées dans Google": (c) => (c.impressions > 0 ? 1 : 0),
  "année de création": (c) => c.annee,
  "comptes connus": (c) => (c.comptes ? 1 : 0),
  "clics depuis l’accueil": (c) => c.clics ?? 0,
};
export type Equilibre = {
  effectifs: Record<GroupeEssai, { grappes: number; fiches: number }>;
  /** Pour chaque critère : la moyenne de chaque groupe, et le plus grand écart en écarts types. */
  criteres: Record<string, Record<GroupeEssai, number> & { ecart: number }>;
  /** Part des fiches qu'il faudrait déplacer pour que chaque groupe ait la même répartition que l'ensemble. */
  repartitions: Record<"secteur" | "région", number>;
  score: number;
};

export function mesurerEquilibre(parGroupe: Record<GroupeEssai, Grappe[]>): Equilibre {
  const fiches = Object.fromEntries(LETTRES.map((g) => [g, parGroupe[g].flatMap((x) => x.fiches)])) as Record<GroupeEssai, Candidate[]>;
  const toutes = LETTRES.flatMap((g) => fiches[g]);
  const n = toutes.length;
  const criteres: Equilibre["criteres"] = {};
  let score = Math.max(...LETTRES.map((g) => Math.abs(fiches[g].length - n / 4))) / (n / 4);
  for (const [nom, lire] of Object.entries(MESURES)) {
    const moyenne = toutes.reduce((s, c) => s + lire(c), 0) / n;
    const ecartType = Math.sqrt(toutes.reduce((s, c) => s + (lire(c) - moyenne) ** 2, 0) / n);
    const parLettre = Object.fromEntries(LETTRES.map((g) => [g, fiches[g].reduce((s, c) => s + lire(c), 0) / fiches[g].length])) as Record<GroupeEssai, number>;
    const ecart = ecartType ? Math.max(...LETTRES.map((g) => Math.abs(parLettre[g] - moyenne))) / ecartType : 0;
    criteres[nom] = { ...parLettre, ecart };
    score = Math.max(score, ecart);
  }
  const deplacer = (lire: (g: Grappe) => string): number => {
    const compter = (l: Grappe[]) => { const m = new Map<string, number>(); for (const g of l) m.set(lire(g), (m.get(lire(g)) ?? 0) + g.fiches.length); return m; };
    const ensemble = compter(LETTRES.flatMap((g) => parGroupe[g]));
    return Math.max(...LETTRES.map((g) => { const m = compter(parGroupe[g]); return [...ensemble].reduce((s, [k, v]) => s + Math.abs((m.get(k) ?? 0) / fiches[g].length - v / n), 0) / 2; }));
  };
  const repartitions = { secteur: deplacer((g) => g.strate), région: deplacer((g) => g.region) };
  score = Math.max(score, repartitions.secteur, repartitions.région);
  return { effectifs: Object.fromEntries(LETTRES.map((g) => [g, { grappes: parGroupe[g].length, fiches: fiches[g].length }])) as Equilibre["effectifs"], criteres, repartitions, score };
}

/** Une répartition au hasard : par quatre grappes de même secteur et de taille proche, une dans chaque groupe. */
function repartirUneFois(grappes: Grappe[], alea: Hasard): { parGroupe: Record<GroupeEssai, Grappe[]>; restes: Grappe[] } {
  const parGroupe: Record<GroupeEssai, Grappe[]> = { A: [], B: [], C: [], D: [] };
  const distribuer = (l: Grappe[]): Grappe[] => {
    const ranges = melanger(l, alea).sort((a, b) => b.fiches.length - a.fiches.length);
    const pleins = ranges.length - (ranges.length % 4);
    for (let i = 0; i < pleins; i += 4) melanger(LETTRES, alea).forEach((lettre, k) => parGroupe[lettre].push(ranges[i + k]));
    return ranges.slice(pleins);
  };
  const strates = new Map<string, Grappe[]>();
  for (const g of grappes) { const l = strates.get(g.strate); if (l) l.push(g); else strates.set(g.strate, [g]); }
  // Les secteurs trop petits pour remplir quatre groupes sont répartis ensemble. Les trois derniers restent dehors.
  return { restes: distribuer([...strates.values()].flatMap(distribuer)), parGroupe };
}

export function repartir(grappes: Grappe[], alea: Hasard, essais = REPARTITIONS): { parGroupe: Record<GroupeEssai, Grappe[]>; restes: Grappe[]; equilibre: Equilibre } {
  if (grappes.length < 4) throw new Error(`Il faut au moins quatre groupes de fiches voisines, il y en a ${grappes.length}.`);
  const tirages = Array.from({ length: essais }, () => { const t = repartirUneFois(grappes, alea); return { ...t, equilibre: mesurerEquilibre(t.parGroupe) }; }).sort((a, b) => a.equilibre.score - b.equilibre.score);
  // Parmi les meilleures, et pas la meilleure : le hasard doit garder le dernier mot.
  return tirages[Math.floor(alea() * Math.max(1, Math.floor(essais * GARDEES)))];
}

// ── Tirage complet ───────────────────────────────────────────────────────────

export type OptionsTirage = { graine: string; taille?: number; panel?: number; grappe?: number };
export type Tirage = { affectees: Affectee[]; equilibre: Equilibre; grappes: number; laissees: number };

export function tirer(candidates: Candidate[], o: OptionsTirage): Tirage {
  const taille = Math.min(TAILLE_MAX, o.taille ?? TAILLE_MAX);
  const panel = Math.min(PANEL_MAX, o.panel ?? PANEL_MAX);
  const alea = hasard(o.graine);
  // L'ordre d'arrivée ne doit rien changer : il dépend de la base, pas de la graine.
  const rangees = [...candidates].sort((a, b) => (a.type + a.cle < b.type + b.cle ? -1 : 1));
  const grappes = choisirGrappes(enGrappes(rangees, o.grappe ?? tailleDeGrappe(Math.min(taille, rangees.length))), taille, alea);
  const { parGroupe, restes, equilibre } = repartir(grappes, alea);
  const affectees = LETTRES.flatMap((groupe) => {
    const membres = parGroupe[groupe].flatMap((g) => g.fiches.map((c) => ({ c, g, rang: alea() }))).sort((x, y) => (x.g.strate === y.g.strate ? 0 : x.g.strate < y.g.strate ? -1 : 1) || (x.g.nom === y.g.nom ? 0 : x.g.nom < y.g.nom ? -1 : 1) || x.rang - y.rang);
    const suivies = new Set(prendreParPas(membres, panel, alea));
    return membres.map((m) => ({ type: m.c.type, cle: m.c.cle, chemin: m.c.chemin, groupe, grappe: m.g.nom, strate: m.g.strate, panel: suivies.has(m) }));
  });
  return { affectees, equilibre, grappes: grappes.length - restes.length, laissees: candidates.length - affectees.length };
}

/** Un panel hors essai : des fiches déjà dans Google, ou des fiches nouvelles. Toutes gardent la page complète. */
export function tirerPanel(candidates: Candidate[], groupe: "P" | "N", combien: number, graine: string): Affectee[] {
  const alea = hasard(`${graine}:${groupe}`);
  const rangees = candidates.map((c) => ({ c, strate: `${c.type === "ENTREPRISE" ? "E" : "B"}:${c.secteur}` })).sort((x, y) => (x.strate + x.c.cle < y.strate + y.c.cle ? -1 : 1)).map((x) => ({ ...x, rang: alea() }))
    .sort((x, y) => (x.strate === y.strate ? x.rang - y.rang : x.strate < y.strate ? -1 : 1));
  return prendreParPas(rangees, Math.min(combien, PANEL_MAX), alea).map(({ c, strate }) => ({ type: c.type, cle: c.cle, chemin: c.chemin, groupe, grappe: `${strate}:${c.departement}`, strate, panel: true }));
}
