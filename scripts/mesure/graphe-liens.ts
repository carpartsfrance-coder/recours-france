/**
 * Le graphe des liens du site, calculé sans ouvrir une seule page.
 *
 * Ouvrir un million de pages pour savoir si chacune est reliée prendrait des
 * jours. Ici, les liens sont déduits des mêmes données et des mêmes fonctions que
 * les pages : rang des fiches dans les listes, numéros de page affichés, anneau
 * des fiches voisines. `graphe.ts` vérifie ensuite sur un échantillon que les
 * pages réelles portent bien ces liens-là, ni plus ni moins.
 *
 * Rien n'est lu ni écrit ici : des lignes entrent, un rapport sort.
 */
import { SECTEURS } from "../../src/lib/maillage";
import { PAR_PAGE, adressePage, nombreDePages, numerosAffiches } from "../../src/lib/pagination";
import { allumee } from "../../src/lib/options";
import { LIENS_PAR_BLOC, MARGE, VIVIER_CONTACTS } from "../../src/lib/publication/anneau";
import { cheminBoutiques, communesSuivantes, type Niveau } from "../../src/lib/publication/annuaire";
import { SECTEURS_VOISINS, regionDe } from "../../src/lib/referentiels/voisinage";
import { centile } from "./visiteur";

export type FicheDuGraphe = {
  type: "ENTREPRISE" | "BOUTIQUE"; cle: string; chemin: string; secteur: string; departement: string; communeSlug: string; anneau: number; demarche: boolean;
  /** Faux dans les groupes d'essai qui ne donnent ni ne reçoivent de liens complémentaires. */
  liee: boolean;
  /** Ce que le contenu relie déjà : vendeur, sites, sociétés de la même histoire. */
  autres: string[];
};
export type ListeDuGraphe = { niveau: Niveau; chemin: string; secteur: string; departement: string; communeSlug: string; proposees: number };
/** Les fiches arrivent dans l'ordre des listes : type, secteur, département, commune, nom, clé. */
export type DonneesDuGraphe = { fiches: FicheDuGraphe[]; listes: ListeDuGraphe[]; selections: Map<string, string[]> };

export type Genre = "accueil" | "rayon" | "liste" | "fiche";
type PageDeListe = { liste: ListeDuGraphe; page: number; pages: number; membres: number[] };

const groupe = (...morceaux: string[]) => morceaux.join("|");
const ajouter = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

export class Graphe {
  readonly chemins: string[] = [];
  readonly genres: Genre[] = [];
  private readonly index = new Map<string, number>();
  private readonly pages = new Map<number, PageDeListe>();
  private readonly listes = new Map<string, ListeDuGraphe>();
  private readonly communes = new Map<string, ListeDuGraphe[]>();
  /** Chaque groupe de l'anneau, trié par position puis par clé. */
  private readonly anneaux = new Map<string, number[]>();
  private readonly membres = new Map<string, number[]>();
  /** Liens écrits vers des adresses que le graphe ne connaît pas : à vérifier dans la base. */
  readonly ailleurs = new Map<string, number>();

  constructor(private readonly d: DonneesDuGraphe) {
    // Les fiches d'abord : leur numéro de nœud est leur rang dans `fiches`.
    for (const f of d.fiches) this.noeud(f.chemin, "fiche");
    this.noeud("/", "accueil"); this.noeud("/annuaire", "rayon"); this.noeud("/boutiques", "rayon");
    d.fiches.forEach((f, i) => {
      ajouter(this.membres, groupe(f.type, f.secteur, f.departement), i);
      if (f.type === "ENTREPRISE" && f.communeSlug) ajouter(this.membres, groupe(f.type, f.secteur, f.departement, f.communeSlug), i);
      if (!f.liee) return;
      ajouter(this.anneaux, groupe(f.type, f.secteur, f.departement), i);
      if (f.demarche) ajouter(this.anneaux, groupe("CONTACTS", f.secteur), i);
    });
    const { fiches } = d;
    for (const l of this.anneaux.values()) l.sort((a, b) => fiches[a].anneau - fiches[b].anneau || (fiches[a].cle < fiches[b].cle ? -1 : 1));
    for (const l of d.listes) {
      this.listes.set(l.chemin, l);
      if (l.niveau === "commune") ajouter(this.communes, groupe(l.secteur, l.departement), l);
      const type = l.niveau === "boutiques" ? "BOUTIQUE" : "ENTREPRISE";
      const membres = this.membres.get(l.niveau === "commune" ? groupe(type, l.secteur, l.departement, l.communeSlug) : groupe(type, l.secteur, l.niveau === "departement" ? l.departement : "")) ?? [];
      const pages = nombreDePages(membres.length);
      for (let page = 1; page <= pages; page++) this.pages.set(this.noeud(adressePage(l.chemin, page), "liste"), { liste: l, page, pages, membres: membres.slice((page - 1) * PAR_PAGE, page * PAR_PAGE) });
    }
  }

  private noeud(chemin: string, genre: Genre): number {
    const deja = this.index.get(chemin);
    if (deja !== undefined) return deja;
    this.index.set(chemin, this.chemins.length);
    this.genres.push(genre);
    return this.chemins.push(chemin) - 1;
  }

  get taille(): number { return this.chemins.length; }
  numero(chemin: string): number | undefined { return this.index.get(chemin); }
  niveau(i: number): Niveau { return this.pages.get(i)!.liste.niveau; }

  /** Les pages que celle-ci relie, chacune une fois, elle-même exclue. */
  sortants(i: number): number[] {
    const cibles = new Set<number>();
    const vers = (chemin: string | null | undefined) => {
      if (!chemin) return;
      const n = this.index.get(chemin);
      if (n !== undefined) cibles.add(n); else this.ailleurs.set(chemin, (this.ailleurs.get(chemin) ?? 0) + 1);
    };
    const selection = (nom: string) => { if (allumee("SELECTIONS")) for (const c of this.d.selections.get(nom) ?? []) vers(c); };
    // En-tête, pied de page et fil d'Ariane, sur toutes les pages.
    vers("/"); vers("/boutiques");
    const chemin = this.chemins[i];
    if (this.genres[i] === "fiche") this.depuisFiche(this.d.fiches[i], cibles, vers);
    else if (chemin === "/") {
      vers("/annuaire");
      for (const s of SECTEURS) vers(this.connue(`/annuaire/${s.code}`));
      for (const n of ["accueil:demarches", "accueil:consultees", "accueil:litiges"]) selection(n);
    } else if (chemin === "/annuaire" || chemin === "/boutiques") {
      vers("/annuaire");
      for (const s of SECTEURS) {
        if (chemin === "/annuaire") vers(this.connue(`/annuaire/${s.code}`));
        vers(this.connue(cheminBoutiques(s.code)));
      }
      selection(chemin === "/annuaire" ? "accueil:demarches" : "boutiques:demarches");
    } else this.depuisListe(this.pages.get(i)!, cibles, vers, selection);
    cibles.delete(i);
    return [...cibles];
  }

  private connue(chemin: string): string | null { return this.listes.has(chemin) ? chemin : null; }
  private utile(chemin: string): string | null { return (this.listes.get(chemin)?.proposees ?? 0) > 0 ? chemin : null; }

  private depuisListe(p: PageDeListe, cibles: Set<number>, vers: (c: string | null) => void, selection: (nom: string) => void) {
    const { liste: l, page, pages } = p;
    const { fiches } = this.d;
    vers("/annuaire");
    if (l.niveau !== "secteur") vers(`/annuaire/${l.secteur}`);
    vers(l.chemin);
    for (const n of numerosAffiches(page, pages)) vers(adressePage(l.chemin, n));
    for (const m of p.membres) cibles.add(m);
    const lieu = (secteur: string, departement: string) => `/annuaire/${secteur}/${segment(this.listes, departement)}`;
    const autresSecteurs = SECTEURS.filter((s) => s.code !== l.secteur).map((s) => s.code);
    if (l.niveau === "secteur") {
      vers(this.utile(cheminBoutiques(l.secteur)));
      for (const s of SECTEURS_VOISINS[l.secteur] ?? []) vers(this.connue(`/annuaire/${s}`));
      if (page === 1) {
        selection(`secteur:${l.secteur}:demarches`);
        for (const d of this.d.listes) if (d.niveau === "departement" && d.secteur === l.secteur) vers(d.chemin);
      }
    } else if (l.niveau === "departement") {
      if (page === 1) for (const c of this.communes.get(groupe(l.secteur, l.departement)) ?? []) vers(c.chemin);
      else for (const c of new Set(p.membres.map((m) => fiches[m].communeSlug))) if (c) vers(this.connue(`${l.chemin}/${c}`));
      for (const s of autresSecteurs) vers(this.utile(lieu(s, l.departement)));
      for (const d of regionDe(l.departement)?.departements ?? []) if (d !== l.departement) vers(this.utile(lieu(l.secteur, d)));
    } else if (l.niveau === "commune") {
      const dept = l.chemin.slice(0, l.chemin.lastIndexOf("/"));
      vers(dept);
      for (const c of communesSuivantes(this.communes.get(groupe(l.secteur, l.departement)) ?? [], l.communeSlug)) vers(c.chemin);
      const reste = l.chemin.slice(`/annuaire/${l.secteur}`.length);
      for (const s of autresSecteurs) vers(this.connue(`/annuaire/${s}${reste}`));
    } else for (const s of autresSecteurs) vers(this.connue(cheminBoutiques(s)));
  }

  private depuisFiche(f: FicheDuGraphe, cibles: Set<number>, vers: (c: string | null) => void) {
    vers("/annuaire");
    if (f.type === "BOUTIQUE") vers(this.connue(cheminBoutiques(f.secteur)));
    else {
      vers(this.connue(`/annuaire/${f.secteur}`));
      const dept = f.departement ? `/annuaire/${f.secteur}/${segment(this.listes, f.departement)}` : null;
      if (dept) { vers(this.connue(dept)); if (f.communeSlug) vers(this.connue(`${dept}/${f.communeSlug}`)); }
    }
    for (const c of f.autres) vers(c);
    if (!f.liee || !LIENS_PAR_BLOC || !allumee("LIENS_ENTRE_FICHES")) return;
    // La même règle que `ciblesDe`, lue en mémoire. Une égalité est vérifiée par essai.
    const exclus = new Set([f.chemin, ...f.autres]);
    const marge = Math.min(MARGE, exclus.size);
    const prendre = (cle: string, combien: number, minimum = 0) => {
      const l = this.anneaux.get(cle) ?? [];
      if (l.length < minimum) return;
      let [bas, haut] = [0, l.length];
      while (bas < haut) { const m = (bas + haut) >> 1; if (this.d.fiches[l[m]].anneau < f.anneau) bas = m + 1; else haut = m; }
      let pris = 0;
      for (let k = 0; k < Math.min(l.length, combien) && pris < LIENS_PAR_BLOC; k++) {
        const n = l[(bas + k) % l.length];
        const { chemin } = this.d.fiches[n];
        if (exclus.has(chemin)) continue;
        exclus.add(chemin); cibles.add(n); pris++;
      }
    };
    prendre(groupe("CONTACTS", f.secteur), Math.max(LIENS_PAR_BLOC + marge, VIVIER_CONTACTS), VIVIER_CONTACTS);
    if (f.type === "BOUTIQUE" || f.departement) prendre(groupe(f.type, f.secteur, f.departement), 2 * LIENS_PAR_BLOC + marge);
  }
}

/** Le segment d'adresse d'un département, lu dans les listes présentes : une seule écriture, celle du site. */
const segments = new WeakMap<Map<string, ListeDuGraphe>, Map<string, string>>();
function segment(listes: Map<string, ListeDuGraphe>, departement: string): string {
  let m = segments.get(listes);
  if (!m) { m = new Map(); for (const l of listes.values()) if (l.niveau === "departement") m.set(l.departement, l.chemin.split("/")[3]); segments.set(listes, m); }
  return m.get(departement) ?? `departement-absent-${departement}`;
}

type Repartition = { p10: number; mediane: number; p90: number; p95: number; max: number };
const repartir = (v: number[]): Repartition => ({ p10: centile(v, 10), mediane: centile(v, 50), p90: centile(v, 90), p95: centile(v, 95), max: v.reduce((a, b) => Math.max(a, b), 0) });

export type RapportGraphe = {
  noeuds: number; liens: number;
  fiches: { total: number; atteintes: number; orphelines: number; horsAtteinte: number; exemples: string[]; clics: Repartition; entrants: Repartition; unSeulLien: number };
  listes: { total: number; atteintes: number; clics: Repartition };
  parSecteur: Record<string, { fiches: number; atteintes: number; clicsMedians: number; entrantsMedians: number }>;
  ilots: { nombre: number; plusGrand: number };
  versElleMeme: number;
  versAilleurs: { adresses: number; liens: number };
};
type Mesure = RapportGraphe & { atteint: (i: number) => boolean; /** Clics depuis l’accueil, ou -1. */ clicsDe: (i: number) => number };

/** Part de l'accueil, suit les liens, et compte ce qui est atteint et par combien de pages. */
export function mesurerGraphe(g: Graphe, d: DonneesDuGraphe): Mesure {
  const n = g.taille;
  const clics = new Int32Array(n).fill(-1);
  const entrants = new Uint32Array(n);
  const file = new Int32Array(n);
  let [debut, fin, liens, versElleMeme] = [0, 0, 0, 0];
  const depart = g.numero("/")!;
  clics[depart] = 0; file[fin++] = depart;
  while (debut < fin) {
    const i = file[debut++];
    for (const j of g.sortants(i)) {
      if (i === j) { versElleMeme++; continue; }
      liens++; entrants[j]++;
      if (clics[j] < 0) { clics[j] = clics[i] + 1; file[fin++] = j; }
    }
  }
  // Ce que l'accueil n'atteint pas : des fiches seules, ou des groupes reliés entre eux et coupés du reste.
  const isoles = [];
  for (let i = 0; i < n; i++) if (clics[i] < 0) isoles.push(i);
  const parent = new Map(isoles.map((i) => [i, i]));
  const racine = (i: number): number => { let r = i; while (parent.get(r) !== r) r = parent.get(r)!; for (let k = i; parent.get(k) !== r;) { const s = parent.get(k)!; parent.set(k, r); k = s; } return r; };
  const cites = new Set<number>();
  for (const i of isoles) for (const j of g.sortants(i)) if (clics[j] < 0) { cites.add(j); parent.set(racine(i), racine(j)); }
  const tailles = new Map<number, number>();
  for (const i of isoles) { const r = racine(i); tailles.set(r, (tailles.get(r) ?? 0) + 1); }

  const indices = d.fiches.map((_, i) => i);
  const atteintes = indices.filter((i) => clics[i] >= 0);
  const listes = Array.from({ length: n - d.fiches.length }, (_, k) => k + d.fiches.length).filter((i) => g.genres[i] === "liste");
  const parSecteur: RapportGraphe["parSecteur"] = {};
  const parts = new Map<string, number[]>();
  for (const i of indices) ajouter(parts, d.fiches[i].secteur, i);
  for (const [s, l] of [...parts].sort((a, b) => b[1].length - a[1].length)) {
    const a = l.filter((i) => clics[i] >= 0);
    parSecteur[s] = { fiches: l.length, atteintes: a.length, clicsMedians: centile(a.map((i) => clics[i]), 50), entrantsMedians: centile(a.map((i) => entrants[i]), 50) };
  }
  return {
    noeuds: n, liens,
    fiches: {
      total: indices.length, atteintes: atteintes.length, horsAtteinte: indices.length - atteintes.length, orphelines: indices.filter((i) => clics[i] < 0 && !cites.has(i)).length, exemples: indices.filter((i) => clics[i] < 0).slice(0, 5).map((i) => g.chemins[i]),
      clics: repartir(atteintes.map((i) => clics[i])), entrants: repartir(atteintes.map((i) => entrants[i])), unSeulLien: atteintes.filter((i) => entrants[i] === 1).length,
    },
    listes: { total: listes.length, atteintes: listes.filter((i) => clics[i] >= 0).length, clics: repartir(listes.filter((i) => clics[i] >= 0).map((i) => clics[i])) },
    parSecteur, ilots: { nombre: tailles.size, plusGrand: Math.max(0, ...tailles.values()) }, versElleMeme,
    versAilleurs: { adresses: g.ailleurs.size, liens: [...g.ailleurs.values()].reduce((a, b) => a + b, 0) },
    atteint: (i) => clics[i] >= 0, clicsDe: (i) => clics[i],
  };
}

/**
 * Les liens d'une fiche à une autre, groupe par groupe, tels qu'ils seront
 * pendant l'essai : les groupes sans liens n'en donnent ni n'en reçoivent. Les
 * listes de l'annuaire, communes à tous, ne sont pas comptées.
 */
export function liensEntreGroupes(d: DonneesDuGraphe, groupeDe: Map<string, string>): Record<string, Record<string, number>> {
  const lettre = (f: FicheDuGraphe) => groupeDe.get(f.type + f.cle) ?? "hors";
  const fiches = d.fiches.map((f) => ({ ...f, liee: !["A", "B"].includes(lettre(f)) }));
  const g = new Graphe({ ...d, fiches });
  const liens: Record<string, Record<string, number>> = {};
  fiches.forEach((f, i) => {
    const de = lettre(f);
    if (de === "hors") return;
    for (const j of g.sortants(i)) if (j < fiches.length) { const vers = lettre(fiches[j]); (liens[de] ??= {})[vers] = (liens[de][vers] ?? 0) + 1; }
  });
  return liens;
}
