/**
 * Dates sans fuseau.
 *
 * Une clôture d'exercice ou une parution au BODACC est un jour, pas un instant.
 * Lu dans le fuseau du serveur, « 2025-12-31 » peut devenir le 30 décembre.
 * Ici, un jour est une chaîne « AAAA-MM-JJ », et rien d'autre.
 */
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export type Jour = string;

export function versJour(d: Date | string | null | undefined): Jour | null {
  if (!d) return null;
  if (typeof d === "string") return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null;
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Refuse une date impossible : « 2025-02-30 » ne devient pas le 2 mars. */
export function jourValide(s: string | null | undefined): Jour | null {
  const m = (s ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null;
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export const versDate = (j: Jour): Date => new Date(`${j}T00:00:00Z`);

export function jourLong(j: Jour | Date | null | undefined): string {
  const s = versJour(j);
  if (!s) return "date inconnue";
  const [a, m, d] = s.split("-").map(Number);
  return `${d === 1 ? "1er" : d} ${MOIS[m - 1]} ${a}`;
}

export function moisLong(j: Jour | Date | null | undefined): string {
  const s = versJour(j);
  if (!s) return "date inconnue";
  const [a, m] = s.split("-").map(Number);
  return `${MOIS[m - 1]} ${a}`;
}

/** « 28 juin 2026 », « 1er mars 2025 », « 03/12/2024 » → AAAA-MM-JJ. */
export function lireDateFr(texte: string): Jour | null {
  const t = texte.normalize("NFC").toLowerCase();
  const lettres = t.match(/\b(\d{1,2})(?:er)?\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(\d{4})\b/);
  if (lettres) {
    const nom = lettres[2].replace("fevrier", "février").replace("aout", "août").replace("decembre", "décembre");
    return jourValide(`${lettres[3]}-${String(MOIS.indexOf(nom) + 1).padStart(2, "0")}-${lettres[1].padStart(2, "0")}`);
  }
  const chiffres = t.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/);
  return chiffres ? jourValide(`${chiffres[3]}-${chiffres[2].padStart(2, "0")}-${chiffres[1].padStart(2, "0")}`) : null;
}

export const ajouterJours = (j: Jour, n: number): Jour => new Date(versDate(j).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const ecartJours = (a: Jour, b: Jour): number => Math.round((versDate(b).getTime() - versDate(a).getTime()) / 86_400_000);
export const annee = (j: Jour): number => Number(j.slice(0, 4));
