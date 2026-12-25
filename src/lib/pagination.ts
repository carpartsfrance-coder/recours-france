/**
 * Des listes en pages, sans trou ni doublon.
 *
 * Chaque page a son adresse, écrite dans de vrais liens. La première n'en a
 * qu'une : `?page=1` renvoie vers l'adresse nue. Un numéro qui n'existe pas
 * répond 404 — auparavant `?page=9999` rendait la première page en 200, donc une
 * infinité d'adresses pour le même contenu.
 */
import { allumee } from "./options";

export const PAR_PAGE = 100;

/** Le numéro demandé. `null` : ce n'est pas un numéro de page. */
export function lirePage(v: string | string[] | undefined): number | null {
  if (v === undefined) return 1;
  if (typeof v !== "string" || !/^[1-9]\d{0,5}$/.test(v)) return null;
  return Number(v);
}

export const nombreDePages = (total: number, parPage = PAR_PAGE): number => (allumee("PAGES_SUIVANTES") ? Math.max(1, Math.ceil(total / parPage)) : 1);

export const adressePage = (chemin: string, page: number): string => (page > 1 ? `${chemin}?page=${page}` : chemin);

/**
 * Les numéros proposés en bas de page.
 *
 * Les voisins immédiats, puis des nombres ronds : dizaines de la même centaine,
 * centaines du même millier… Depuis la page 1, la page 738 s'atteint en trois
 * liens (700, 730, 738), et ces liens ne bougent pas quand la liste s'allonge.
 */
export function numerosAffiches(page: number, pages: number): number[] {
  const n = new Set<number>([1, pages, page - 1, page, page + 1]);
  for (let pas = 1; pas < pages; pas *= 10) {
    const debut = Math.floor(page / (pas * 10)) * pas * 10;
    for (let i = 0; i <= 10; i++) n.add(debut + i * pas);
  }
  return [...n].filter((x) => x >= 1 && x <= pages).sort((a, b) => a - b);
}
