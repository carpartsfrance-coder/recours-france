/**
 * Les adresses de l'annuaire : secteur, puis département, puis commune.
 *
 * Rien que des noms et des chemins. Ce que chaque page liste se lit dans
 * `publication/annuaire` ; les liens d'une fiche vers d'autres, dans
 * `publication/liens`. Ici, aucune base : la page, le plan de site et les outils
 * de mesure écrivent ainsi les mêmes adresses.
 */
import { DEPARTEMENTS, SECTEURS, libelleSecteur, nomDepartement } from "./referentiels/naf";

/** Réduit un libellé à un fragment d'URL stable. */
export function slug(valeur: string): string {
  return valeur
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
}

/**
 * Un département s'écrit `13-bouches-du-rhone`. Le code ouvre le segment pour
 * lever l'ambiguïté des homonymes — la Corse-du-Sud et la Haute-Corse
 * partagent une racine, et beaucoup de communes portent le même nom d'un
 * bout à l'autre du pays.
 */
export function slugDepartement(code: string): string | null {
  const nom = nomDepartement(code);
  return nom ? `${code.toLowerCase()}-${slug(nom)}` : null;
}

export function departementDepuisSlug(fragment: string): string | null {
  const code = fragment.split("-")[0]?.toUpperCase() ?? "";
  return DEPARTEMENTS.some((d) => d.code === code) ? code : null;
}

export function secteurExiste(code: string): boolean {
  return SECTEURS.some((s) => s.code === code);
}

/** Chemins canoniques des pages de regroupement. */
export const cheminSecteur = (secteur: string) => `/annuaire/${secteur}`;
export const cheminDepartement = (secteur: string, code: string) => {
  const d = slugDepartement(code);
  return d ? `/annuaire/${secteur}/${d}` : null;
};
export const cheminCommune = (secteur: string, code: string, commune: string) => {
  const d = slugDepartement(code);
  return d ? `/annuaire/${secteur}/${d}/${slug(commune)}` : null;
};

export { libelleSecteur, nomDepartement, SECTEURS, DEPARTEMENTS };
