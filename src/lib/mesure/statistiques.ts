/**
 * Ce qu'on peut conclure d'un panel, et avec quelle prudence.
 *
 * Trois règles tiennent tout le module. Ce qui n'a pas été observé reste
 * inconnu, et donne une borne basse et une borne haute. Une comparaison tient
 * compte des grappes : trente fiches voisines ne valent pas trente preuves. Un
 * écart n'est jamais annoncé sans son intervalle.
 *
 * Des observations entrent, des nombres sortent : ni base, ni horloge.
 */
import { hasard } from "./hasard";

/** `autre` : indexée, mais Google a choisi une autre adresse que la nôtre. */
export type Issue = "oui" | "non" | "autre" | "inconnu";
export const JALONS = ["J0", "J7", "J14", "J30", "J60", "J90"] as const;
export type Jalon = (typeof JALONS)[number];
export type Suivie = { cle: string; groupe: string; grappe: string; strate: string; issues: Record<Jalon, Issue> };

/**
 * Le critère décidé avant l'essai : dans l'index, sous la bonne adresse, à J+30
 * et encore à J+60.
 *
 * Il faut les deux relevés. Compter tout de suite les absentes de J+30, sans
 * attendre J+60 pour les autres, ne montrerait que des échecs.
 */
export function reussite(f: Suivie): boolean | null {
  const vues = [f.issues.J30, f.issues.J60];
  return vues.includes("inconnu") ? null : vues.every((i) => i === "oui");
}

export type Part = {
  taille: number; observees: number; oui: number; inconnues: number;
  /** Parmi les observées. */ part: number | null;
  /** Dans tout le panel, si les inconnues étaient toutes absentes, puis toutes présentes. `part` est toujours entre les deux. */ basse: number; haute: number;
};
export const partDe = (issues: (boolean | null)[]): Part => {
  const taille = issues.length;
  const oui = issues.filter((x) => x === true).length;
  const inconnues = issues.filter((x) => x === null).length;
  const observees = taille - inconnues;
  return { taille, observees, oui, inconnues, part: observees ? oui / observees : null, basse: taille ? oui / taille : 0, haute: taille ? (oui + inconnues) / taille : 0 };
};
const lue = (i: Issue): boolean | null => (i === "inconnu" ? null : i === "oui");
export const partAuJalon = (l: Suivie[], j: Jalon): Part => partDe(l.map((f) => lue(f.issues[j])));

export type BilanGroupe = Part & { gagnees: number; perdues: number; confirmees: Part; autreAdresse: number };
/** Deux observations ne prouvent pas une présence continue : on compte ce qui a été vu, rien d'autre. */
export function bilanDuGroupe(l: Suivie[]): BilanGroupe {
  const issues = l.map(reussite);
  return {
    ...partDe(issues),
    gagnees: l.filter((f, i) => issues[i] === true && (f.issues.J0 === "non" || f.issues.J0 === "autre")).length,
    perdues: l.filter((f, i) => issues[i] === false && f.issues.J0 === "oui").length,
    confirmees: partDe(l.filter((_, i) => issues[i] === true).map((f) => lue(f.issues.J90))),
    autreAdresse: l.filter((f) => f.issues.J30 === "autre" || f.issues.J60 === "autre").length,
  };
}

// ── Comparer deux groupes ────────────────────────────────────────────────────

const TIRAGES = 2_000;
/** En dessous, l'intervalle lui-même n'est plus fiable. */
export const GRAPPES_MIN = 10;
/** Puissance de 80 % au seuil de 5 %. */
const PUISSANCE = 2.8;
/** Au-delà d'un dixième d'inconnues dans un groupe, on ne conclut pas. */
const INCONNUES_MAX = 0.1;

export type Comparaison = {
  essai: string; temoin: string;
  /** Écart entre les parts observées, à secteurs égaux et point de départ égal. Entre −1 et 1. */
  ecart: number; bas: number; haut: number;
  /** Écart dans le pire et dans le meilleur des cas pour les inconnues. */
  pire: number; meilleur: number;
  /** Le plus petit écart que cet échantillon pouvait montrer. */
  visible: number;
  grappes: { essai: number; temoin: number };
  avertissements: string[];
};
type Cellule = {
  n: number; oui: number;
  /** Parmi les fiches relevées aussi avant le départ : combien, combien étaient dans l'index, combien y sont, et les deux. */
  dn: number; dAvant: number; dOui: number; dDeux: number;
};
type Lot = Map<string, Map<string, Cellule>>;
const vide = (): Cellule => ({ n: 0, oui: 0, dn: 0, dAvant: 0, dOui: 0, dDeux: 0 });
const ajouter = (t: Cellule, c: Cellule): Cellule => { t.n += c.n; t.oui += c.oui; t.dn += c.dn; t.dAvant += c.dAvant; t.dOui += c.dOui; t.dDeux += c.dDeux; return t; };

/** strate → grappe → décompte, pour un groupe. */
const enLots = (l: Suivie[], valeur: (f: Suivie) => boolean | null): Lot => {
  const lot: Lot = new Map();
  for (const f of l) {
    const v = valeur(f);
    if (v === null) continue;
    const s = lot.get(f.strate) ?? new Map<string, Cellule>();
    const avant = lue(f.issues.J0);
    s.set(f.grappe, ajouter(s.get(f.grappe) ?? vide(), { n: 1, oui: Number(v), dn: Number(avant !== null), dAvant: Number(avant === true), dOui: Number(avant !== null && v), dDeux: Number(avant === true && v) }));
    lot.set(f.strate, s);
  }
  return lot;
};

/**
 * Écart moyen des secteurs présents des deux côtés, chacun pesé par sa taille.
 *
 * Le tirage ne peut pas équilibrer ce qu'il ne connaît pas encore : un groupe
 * peut partir avec quelques points d'avance. Ce que cette avance vaut à l'arrivée
 * se lit dans les fiches elles-mêmes (la pente), et se retire de l'écart. Sans
 * relevé d'avant, rien n'est corrigé.
 */
function ecartEgal(a: Map<string, Cellule>, b: Map<string, Cellule>): number | null {
  let [croise, carre] = [0, 0];
  for (const lot of [a, b]) for (const c of lot.values()) if (c.dn) { croise += c.dDeux - (c.dAvant * c.dOui) / c.dn; carre += c.dAvant - c.dAvant ** 2 / c.dn; }
  const pente = carre > 0 ? croise / carre : 0;
  let [somme, poids] = [0, 0];
  for (const [s, x] of a) {
    const y = b.get(s);
    if (!y || !x.n || !y.n) continue;
    const avance = x.dn && y.dn ? x.dAvant / x.dn - y.dAvant / y.dn : 0;
    const p = x.n + y.n;
    somme += p * (x.oui / x.n - y.oui / y.n - pente * avance);
    poids += p;
  }
  return poids ? somme / poids : null;
}
const totaux = (lot: Lot): Map<string, Cellule> => new Map([...lot].map(([s, g]) => [s, [...g.values()].reduce(ajouter, vide())]));

export function comparer(suivies: Suivie[], essai: string, temoin: string, o: { graine: string; valeur?: (f: Suivie) => boolean | null; tirages?: number }): Comparaison | null {
  const valeur = o.valeur ?? reussite;
  const [x, y] = [essai, temoin].map((g) => suivies.filter((f) => f.groupe === g));
  const [a, b] = [enLots(x, valeur), enLots(y, valeur)];
  const ecart = ecartEgal(totaux(a), totaux(b));
  if (ecart === null) return null;

  // On retire des grappes entières, avec remise, dans tout le groupe : tirer
  // secteur par secteur donnait un intervalle trop étroit dès qu'un secteur ne
  // compte que quelques grappes, et nul quand il n'en a qu'une.
  const alea = hasard(`${o.graine}:${essai}:${temoin}`);
  const aplatir = (lot: Lot) => [...lot].flatMap(([strate, g]) => [...g.values()].map((c) => ({ strate, ...c })));
  const [ga, gb] = [aplatir(a), aplatir(b)];
  const retirer = (l: typeof ga): Map<string, Cellule> => {
    const m = new Map<string, Cellule>();
    for (let i = 0; i < l.length; i++) {
      const c = l[Math.floor(alea() * l.length)];
      m.set(c.strate, ajouter(m.get(c.strate) ?? vide(), c));
    }
    return m;
  };
  const tires: number[] = [];
  for (let i = 0; i < (o.tirages ?? TIRAGES); i++) { const e = ecartEgal(retirer(ga), retirer(gb)); if (e !== null) tires.push(e); }
  tires.sort((p, q) => p - q);
  const rang = (p: number) => tires[Math.min(tires.length - 1, Math.max(0, Math.round(p * (tires.length - 1))))];
  const moyenne = tires.reduce((s, v) => s + v, 0) / tires.length;
  const erreur = Math.sqrt(tires.reduce((s, v) => s + (v - moyenne) ** 2, 0) / tires.length);

  const [pa, pb] = [x, y].map((l) => partDe(l.map(valeur)));
  const grappes = { essai: ga.length, temoin: gb.length };
  // Même correction que l'écart, pour qu'il reste entre les deux.
  const correction = ecart - (pa.part! - pb.part!);
  const pire = pa.basse - pb.haute + correction;
  const meilleur = pa.haute - pb.basse + correction;
  const avertissements: string[] = [];
  if (Math.min(grappes.essai, grappes.temoin) < GRAPPES_MIN) avertissements.push(`Moins de ${GRAPPES_MIN} groupes de fiches voisines d’un côté : l’intervalle est trop optimiste.`);
  if (pa.inconnues / pa.taille > INCONNUES_MAX || pb.inconnues / pb.taille > INCONNUES_MAX) avertissements.push("Plus d’une fiche sur dix n’a pas été observée : conclusion suspendue.");
  if (Math.sign(pire) !== Math.sign(meilleur) && (rang(0.025) > 0 || rang(0.975) < 0) && pa.inconnues + pb.inconnues > 0) avertissements.push("Les fiches inconnues suffiraient à inverser le résultat.");
  const seuls = [...a.keys()].filter((s) => !b.has(s)).length + [...b.keys()].filter((s) => !a.has(s)).length;
  if (seuls) avertissements.push(`${seuls} secteur${seuls > 1 ? "s" : ""} présent${seuls > 1 ? "s" : ""} d’un seul côté, non comparé${seuls > 1 ? "s" : ""}.`);
  return { essai, temoin, ecart, bas: rang(0.025), haut: rang(0.975), pire, meilleur, visible: PUISSANCE * erreur, grappes, avertissements };
}

/** Le résultat peut-il porter une décision ? */
export const solide = (c: Comparaison): boolean => c.avertissements.every((a) => a.includes("un seul côté"));
