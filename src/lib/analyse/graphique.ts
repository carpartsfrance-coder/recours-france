/**
 * De quoi tracer des barres sans rien inventer.
 *
 * Une année sans montant garde sa place, vide : la retirer ferait croire à une
 * suite continue, et la remplir serait un mensonge. L'échelle part toujours de
 * zéro, et ses repères sont des nombres ronds.
 */
import { annee, moisLong } from "../dates";
import { aDesMontants, etatExercice, nomExercice, type Exercice, type Poste } from "./finances";

export type Barre = { cle: string; etiquette: string; nom: string; valeur: number | null; manque: string | null; duree: string | null };
export type Trace = { barres: Barre[]; min: number; max: number; reperes: number[] };

const nf = (max: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: max });

/** « 31,2 M€ », « 940 k€ », « 8 400 € » : pour un axe ou une case étroite. */
export function eurosCourts(v: number): string {
  const abs = Math.abs(v);
  const signe = v < 0 ? "−" : "";
  if (abs >= 1e9) return `${signe}${nf(1).format(abs / 1e9)} Md€`;
  if (abs >= 1e6) return `${signe}${nf(1).format(abs / 1e6)} M€`;
  if (abs >= 1e4) return `${signe}${nf(0).format(abs / 1e3)} k€`;
  return `${signe}${nf(0).format(abs)} €`;
}

/** Trois à cinq repères ronds entre le plus bas et le plus haut, zéro compris. */
export function reperes(min: number, max: number): number[] {
  if (max - min <= 0) return [0];
  const ordre = 10 ** Math.floor(Math.log10(max - min));
  // Le plus grand pas rond qui laisse au moins trois repères : l'axe reste léger.
  for (const k of [5, 2.5, 2, 1, 0.5, 0.25, 0.2, 0.1]) {
    const pas = k * ordre;
    const l: number[] = [];
    for (let i = Math.ceil(min / pas - 1e-9); i * pas <= max + pas * 1e-9; i++) l.push(i === 0 ? 0 : i * pas);
    if (l.length >= 3) return l;
  }
  return [0];
}

export function tracer(exercices: Exercice[], poste: Poste, nombre = 5): Trace | null {
  const l = exercices.slice(0, nombre).reverse();
  const valeurs = l.map((e) => e.valeurs[poste]).filter((v): v is number => typeof v === "number");
  // Une seule barre n'est pas une évolution.
  if (valeurs.length < 2) return null;
  const min = Math.min(0, ...valeurs);
  const max = Math.max(0, ...valeurs);
  if (min === max) return null;
  return {
    min, max, reperes: reperes(min, max),
    barres: l.map((e) => {
      const v = e.valeurs[poste];
      const valeur = typeof v === "number" ? v : null;
      return {
        cle: e.cloture, etiquette: e.cloture.endsWith("-12-31") ? String(annee(e.cloture)) : moisLong(e.cloture).replace(/^(\p{L}{4})\p{L}+ (\d{4})$/u, "$1. $2"), nom: nomExercice(e), valeur,
        manque: valeur === null ? (aDesMontants(e) ? "montant non publié" : (etatExercice(e) ?? "montants indisponibles").replace(/^./, (c) => c.toLowerCase())) : null,
        duree: e.dureeMois && e.dureeMois !== 12 ? `exercice de ${e.dureeMois} mois` : e.dureeIncertaine ? "durée inhabituelle" : null,
      };
    }),
  };
}
