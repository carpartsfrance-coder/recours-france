/**
 * Situer une société parmi celles qui lui ressemblent.
 *
 * Même activité, même année, même périmètre, même tranche de chiffre d'affaires
 * et même durée d'exercice. Les quartiles d'un groupe sont calculés une seule
 * fois, puis chaque société en est retirée au moment de la situer : on garde
 * pour cela trois valeurs voisines par quartile, ce qui suffit à refaire le
 * calcul exact sans relire le groupe.
 */
import { annee } from "../dates";
import { reglage } from "../options";
import { normaliserNaf } from "../referentiels/naf";
import { autonomie, evolution, margeNette, type Exercice, type Position } from "./finances";

/** Nombre minimal d'autres sociétés. Réglable, jamais sous dix. */
export const SEUIL_COMPARABLES = reglage("SEUIL_COMPARABLES", 30, { min: 10 });

const TRANCHES: [number, string, string][] = [
  [300_000, "t0", "moins de 300 000 € de ventes"],
  [1_000_000, "t1", "300 000 € à 1 million d’euros de ventes"],
  [3_000_000, "t2", "1 à 3 millions d’euros de ventes"],
  [10_000_000, "t3", "3 à 10 millions d’euros de ventes"],
  [50_000_000, "t4", "10 à 50 millions d’euros de ventes"],
  [Infinity, "t5", "plus de 50 millions d’euros de ventes"],
];

export function trancheVentes(ca: number | null | undefined): { cle: string; libelle: string } | null {
  if (typeof ca !== "number" || ca <= 0) return null;
  const t = TRANCHES.find(([max]) => ca < max)!;
  return { cle: t[1], libelle: t[2] };
}

export const libelleTranche = (cle: string): string => TRANCHES.find(([, c]) => c === cle)?.[2] ?? "";

/** `null` quand l'exercice ne peut entrer dans aucun groupe. */
export function groupeDe(naf: string | null, e: Exercice): string | null {
  const code = normaliserNaf(naf);
  const tranche = trancheVentes(e.valeurs.chiffreAffaires);
  if (!code || code.length < 5 || !tranche || e.dureeIncertaine || Math.abs((e.dureeMois ?? 12) - 12) > 1) return null;
  return `${code.slice(0, 5)}|${annee(e.cloture)}|${e.perimetre}|${tranche.cle}`;
}

export type Voisines = { q: number; debut: number; valeurs: number[] }[];

const QUARTILES = [0.25, 0.5, 0.75];

/** Prépare un groupe : trois valeurs voisines autour de chaque quartile. */
export function preparerGroupe(valeurs: number[]): Voisines {
  const tri = [...valeurs].sort((a, b) => a - b);
  const reste = tri.length - 1;
  return QUARTILES.map((q) => {
    const debut = Math.floor((reste - 1) * q);
    return { q, debut, valeurs: tri.slice(debut, debut + 3) };
  });
}

/** Les quartiles du groupe une fois `soi` retiré. */
export function quartilesSans(effectif: number, voisines: Voisines, soi: number): [number, number, number] {
  const reste = effectif - 1;
  return voisines.map(({ q, valeurs }) => {
    const p = (reste - 1) * q;
    const fraction = p - Math.floor(p);
    // Après retrait de `soi`, tout ce qui le suit avance d'un rang.
    const lire = (i: number) => (soi <= valeurs[i] ? valeurs[Math.min(i + 1, valeurs.length - 1)] : valeurs[i]);
    const bas = lire(0);
    return fraction === 0 ? bas : bas + (lire(1) - bas) * fraction;
  }) as [number, number, number];
}

export type Indicateur = Position["indicateur"];

export function indicateurs(series: Exercice[], e: Exercice): Partial<Record<Indicateur, number>> {
  const marge = margeNette(e);
  const part = autonomie(e);
  const ventes = evolution(series, "chiffreAffaires", 1, e)?.pourcent ?? null;
  return {
    ...(marge === null ? {} : { margeNette: marge }),
    ...(part === null ? {} : { autonomie: part }),
    ...(ventes === null ? {} : { evolutionCA: ventes }),
  };
}

export type GroupeCalcule = { groupe: string; indicateur: string; effectif: number; voisines: Voisines; libelle: string };

export function situer(naf: string | null, series: Exercice[], e: Exercice, groupes: GroupeCalcule[]): Position[] {
  const groupe = groupeDe(naf, e);
  if (!groupe) return [];
  const siennes = indicateurs(series, e);
  return (Object.entries(siennes) as [Indicateur, number][]).flatMap(([indicateur, valeur]) => {
    const g = groupes.find((x) => x.groupe === groupe && x.indicateur === indicateur);
    if (!g || g.effectif - 1 < SEUIL_COMPARABLES) return [];
    const [q1, mediane, q3] = quartilesSans(g.effectif, g.voisines, valeur);
    return [{ indicateur, valeur, q1, mediane, q3, comparables: g.effectif - 1, groupe: g.libelle }];
  });
}
