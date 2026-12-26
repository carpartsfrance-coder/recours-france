/**
 * Lecture des comptes, sans jamais combler un trou.
 *
 * Trois règles tiennent tout le reste :
 *  — un montant absent n'est pas zéro, et zéro est un montant ;
 *  — on ne compare que ce qui se compare : même périmètre, et même durée pour ce
 *    qui s'accumule au fil de l'année (chiffre d'affaires, résultat) ;
 *  — aucune phrase ne conclut sur la fiabilité de l'entreprise.
 */
import { annee, ecartJours, jourLong, type Jour } from "../dates";

export type Poste =
  | "chiffreAffaires" | "margeBrute" | "ebe" | "resultatExploitation" | "resultatNet" | "totalBilan"
  | "capitauxPropres" | "tresorerie" | "stocks" | "creancesClients" | "dettesFinancieres"
  | "dettesFournisseurs" | "bfr" | "caf";

export type Perimetre = "SOCIAL" | "CONSOLIDE";
export type Confidentialite = "PUBLIC" | "RESULTAT_CONFIDENTIEL" | "CONFIDENTIEL" | "INCONNUE";

export type Exercice = {
  cloture: Jour;
  perimetre: Perimetre;
  typeBilan: string;
  dureeMois: number | null;
  /** L'exercice n'a visiblement pas douze mois, mais la source ne dit pas combien. */
  dureeIncertaine?: boolean;
  devise: string;
  confidentialite: Confidentialite;
  depotLe: Jour | null;
  publicationLe: Jour | null;
  depotReference: string | null;
  depotUrl: string | null;
  sourceMontants: string | null;
  montantsLe: Jour | null;
  valeurs: Partial<Record<Poste, number>>;
  /** Ratios fournis par la source quand elle ne donne pas les montants qui les composent. */
  ratios?: Record<string, number>;
};

/** Ce qui s'accumule pendant l'exercice, et dépend donc de sa durée. */
const FLUX = new Set<Poste>(["chiffreAffaires", "margeBrute", "ebe", "resultatExploitation", "resultatNet", "caf"]);

export const aDesMontants = (e: Exercice): boolean => Object.values(e.valeurs).some((v) => typeof v === "number");

export function margeNette(e: Pick<Exercice, "valeurs">): number | null {
  const ca = e.valeurs.chiffreAffaires;
  const rn = e.valeurs.resultatNet;
  return typeof ca === "number" && typeof rn === "number" && ca > 0 ? (rn / ca) * 100 : null;
}

export function autonomie(e: Pick<Exercice, "valeurs" | "ratios">): number | null {
  const cp = e.valeurs.capitauxPropres;
  const total = e.valeurs.totalBilan;
  if (typeof cp === "number" && typeof total === "number" && total > 0) return (cp / total) * 100;
  return e.ratios?.autonomieFinanciere ?? null;
}

export type Evolution = {
  du: Jour;
  au: Jour;
  avant: number;
  apres: number;
  /** Toujours donné, en euros. */
  ecart: number;
  /** Seulement entre deux montants positifs : sinon le pourcentage n'a pas de sens. */
  pourcent: number | null;
};

const duree = (e: Exercice): number => e.dureeMois ?? 12;

/**
 * Signale les exercices dont la durée ne peut pas être douze mois.
 *
 * Les sources donnent rarement la durée. L'écart avec la clôture précédente la
 * trahit : dix-huit mois entre deux clôtures, c'est un exercice long ou un
 * exercice manquant, on ne sait pas lequel. Dans le doute, on ne compare pas.
 */
export function verifierDurees(exercices: Exercice[], creation: Jour | null = null): Exercice[] {
  return exercices.map((e) => {
    if (e.dureeMois !== null) return e;
    const precedente = exercices.filter((x) => x.perimetre === e.perimetre && x.cloture < e.cloture).map((x) => x.cloture).sort().at(-1) ?? creation;
    if (!precedente || precedente >= e.cloture) return e;
    const mois = ecartJours(precedente, e.cloture) / 30.44;
    const multiple = Math.abs(mois / 12 - Math.round(mois / 12)) * 12 <= 1.1 && mois > 10;
    return multiple || (precedente === creation && mois > 24) ? e : { ...e, dureeIncertaine: true };
  });
}

/** Deux exercices se comparent-ils pour ce poste ? */
export function comparables(a: Exercice, b: Exercice, poste: Poste): boolean {
  if (a.perimetre !== b.perimetre || a.devise !== b.devise) return false;
  return !FLUX.has(poste) || (!a.dureeIncertaine && !b.dureeIncertaine && Math.abs(duree(a) - duree(b)) <= 1);
}

export function evolution(series: Exercice[], poste: Poste, ans: number, depuis = series[0]): Evolution | null {
  if (!depuis || typeof depuis.valeurs[poste] !== "number") return null;
  const cible = series.find((e) => {
    const ecart = ecartJours(e.cloture, depuis.cloture);
    return Math.abs(ecart - ans * 365.25) <= 45 && typeof e.valeurs[poste] === "number";
  });
  if (!cible || !comparables(depuis, cible, poste)) return null;
  const avant = cible.valeurs[poste]!;
  const apres = depuis.valeurs[poste]!;
  return {
    du: cible.cloture,
    au: depuis.cloture,
    avant,
    apres,
    ecart: apres - avant,
    pourcent: avant > 0 && apres > 0 ? ((apres - avant) / avant) * 100 : null,
  };
}

/** Écart entre deux taux : en points, jamais en pourcentage de pourcentage. */
export const ecartPoints = (apres: number | null, avant: number | null): number | null =>
  apres === null || avant === null ? null : apres - avant;

export type Position = {
  indicateur: "margeNette" | "autonomie" | "evolutionCA";
  valeur: number;
  q1: number;
  mediane: number;
  q3: number;
  /** Autres sociétés du groupe, celle-ci exclue. */
  comparables: number;
  groupe: string;
};

export type SyntheseFinances = {
  perimetre: Perimetre;
  /** Du plus récent au plus ancien, sans exercice inventé. */
  exercices: Exercice[];
  dernier: Exercice | null;
  dernierChiffre: Exercice | null;
  evolutions: Partial<Record<Poste, Partial<Record<1 | 3 | 5, Evolution>>>>;
  marge: { valeur: number; points: number | null } | null;
  beneficiaires: number;
  deficitaires: number;
  positions: Position[];
  phrases: string[];
  consolide: Exercice[];
};

const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** Un montant lisible : « 1,2 million d’euros », « 45 300 € ». */
export function euros(v: number): string {
  const abs = Math.abs(v);
  const signe = v < 0 ? "−" : "";
  // Le pluriel suit le nombre écrit : 1,98 s'arrondit à « 2 millions ».
  const s = (x: number) => (Math.round(x * 10) >= 20 ? "s" : "");
  if (abs >= 1e9) return `${signe}${nf1.format(abs / 1e9)} milliard${s(abs / 1e9)} d’euros`;
  if (abs >= 1e6) return `${signe}${nf1.format(abs / 1e6)} million${s(abs / 1e6)} d’euros`;
  return `${signe}${nf.format(abs)} €`;
}
export const pourcent = (v: number): string => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} %`;
export const taux = (v: number): string => `${v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} %`;
export const points = (v: number): string => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} point${Math.abs(v) >= 2 ? "s" : ""}`;

/** Le nom de l'exercice, en clair quand il n'est pas une année civile. */
export function nomExercice(e: Exercice): string {
  const civil = e.cloture.endsWith("-12-31");
  const longueur = e.dureeMois && e.dureeMois !== 12 ? `, ${e.dureeMois} mois` : "";
  return civil ? `${annee(e.cloture)}${longueur}` : `clos le ${jourLong(e.cloture)}${longueur}`;
}

/** Ce que l'on peut dire d'un exercice dont les montants manquent. */
export function etatExercice(e: Exercice): string | null {
  if (aDesMontants(e)) {
    return e.confidentialite === "RESULTAT_CONFIDENTIEL" ? "Bilan public, compte de résultat confidentiel" : null;
  }
  if (e.confidentialite === "CONFIDENTIEL") return "Comptes déposés, confidentiels";
  return e.publicationLe || e.depotLe
    ? `Dépôt confirmé pour l’exercice ${nomExercice(e)}, montants indisponibles`
    : "Montants indisponibles";
}

function phraser(nom: string, s: Omit<SyntheseFinances, "phrases">): string[] {
  const phrases: string[] = [];
  const e = s.dernierChiffre;
  if (e) {
    const ca = e.valeurs.chiffreAffaires;
    const rn = e.valeurs.resultatNet;
    const quand = e.cloture.endsWith("-12-31") ? `En ${annee(e.cloture)}` : `Pour l’exercice ${nomExercice(e)}`;
    if (typeof ca === "number") {
      const suite =
        typeof rn !== "number" ? "" : rn > 0 ? ` et gagné ${euros(rn)}` : rn < 0 ? ` et perdu ${euros(-rn)}` : " et terminé l’exercice à l’équilibre";
      phrases.push(`${quand}, ${nom} a vendu pour ${euros(ca)}${suite}.`);
    } else if (typeof rn === "number") {
      phrases.push(`${quand}, ${nom} a ${rn > 0 ? `gagné ${euros(rn)}` : rn < 0 ? `perdu ${euros(-rn)}` : "terminé l’exercice à l’équilibre"}. Son chiffre d’affaires n’est pas public.`);
    }
    const an = s.evolutions.chiffreAffaires?.[1];
    if (an) {
      phrases.push(
        an.pourcent !== null
          ? `Ses ventes ont ${Math.abs(an.pourcent) < 1 ? "peu changé" : an.pourcent > 0 ? `augmenté de ${nf1.format(an.pourcent)} %` : `baissé de ${nf1.format(-an.pourcent)} %`} en un an.`
          : `Ses ventes ont varié de ${euros(an.ecart)} en un an.`,
      );
    }
    const resultat = s.evolutions.resultatNet?.[1];
    if (resultat && Math.sign(resultat.avant) !== Math.sign(resultat.apres) && resultat.avant !== 0 && resultat.apres !== 0) {
      phrases.push(resultat.apres > 0 ? "Elle est redevenue bénéficiaire après un exercice en perte." : "Elle est passée en perte après un exercice bénéficiaire.");
    }
    if (s.marge && typeof ca === "number") {
      phrases.push(`Sur 100 € vendus, il lui ${s.marge.valeur >= 0 ? "reste" : "manque"} ${nf1.format(Math.abs(s.marge.valeur))} € une fois tout payé.`);
    }
  }
  if (s.dernier && s.dernier !== e) {
    const etat = etatExercice(s.dernier);
    if (etat) phrases.push(`${etat}${s.dernier.publicationLe ? ` (annonce parue le ${jourLong(s.dernier.publicationLe)})` : ""}.`);
  }
  return phrases;
}

const POSTES_SUIVIS: Poste[] = ["chiffreAffaires", "resultatNet", "tresorerie", "dettesFinancieres", "capitauxPropres"];

/**
 * Prépare la lecture des comptes d'une société.
 *
 * Les comptes sociaux — ceux de la société elle-même — passent d'abord. Les
 * comptes consolidés, qui décrivent un groupe, restent à part : les mélanger
 * ferait croire qu'une société a multiplié ses ventes par dix.
 */
export function analyserComptes(nom: string, tous: Exercice[], positions: Position[] = []): SyntheseFinances | null {
  if (tous.length === 0) return null;
  const trier = (l: Exercice[]) => [...l].sort((a, b) => b.cloture.localeCompare(a.cloture));
  const sociaux = trier(tous.filter((e) => e.perimetre === "SOCIAL"));
  const consolides = trier(tous.filter((e) => e.perimetre === "CONSOLIDE"));
  const exercices = sociaux.length > 0 ? sociaux : consolides;
  const dernierChiffre = exercices.find(aDesMontants) ?? null;
  const evolutions: SyntheseFinances["evolutions"] = {};
  if (dernierChiffre) {
    for (const poste of POSTES_SUIVIS) {
      const parDuree: Partial<Record<1 | 3 | 5, Evolution>> = {};
      for (const ans of [1, 3, 5] as const) {
        const ev = evolution(exercices, poste, ans, dernierChiffre);
        if (ev) parDuree[ans] = ev;
      }
      if (Object.keys(parDuree).length) evolutions[poste] = parDuree;
    }
  }
  const m = dernierChiffre ? margeNette(dernierChiffre) : null;
  const precedent = dernierChiffre
    ? exercices.find((e) => Math.abs(ecartJours(e.cloture, dernierChiffre.cloture) - 365) <= 45 && comparables(e, dernierChiffre, "resultatNet"))
    : undefined;
  const base = {
    perimetre: exercices[0].perimetre,
    exercices,
    dernier: exercices[0],
    dernierChiffre,
    evolutions,
    marge: m === null ? null : { valeur: m, points: ecartPoints(m, precedent ? margeNette(precedent) : null) },
    beneficiaires: exercices.filter((e) => (e.valeurs.resultatNet ?? 0) > 0).length,
    deficitaires: exercices.filter((e) => (e.valeurs.resultatNet ?? 0) < 0).length,
    positions,
    consolide: sociaux.length > 0 ? consolides : [],
  };
  return { ...base, phrases: phraser(nom, base) };
}
