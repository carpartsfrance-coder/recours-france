/**
 * Reconnaître une de nos pages dans un fichier de Google.
 *
 * Une fiche garde son numéro quand son adresse change de nom : une ancienne
 * adresse relevée en septembre et la nouvelle désignent la même société.
 */
import { ADRESSE } from "../adresse";

const HOTE = new URL(ADRESSE).hostname.replace(/^www\./, "");

/** Le chemin d'une adresse de notre site, ou null si elle est ailleurs. */
export function cheminDe(adresse: string | null | undefined): string | null {
  const brut = (adresse ?? "").trim();
  if (!brut) return null;
  let u: URL;
  try { u = new URL(brut, ADRESSE); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, "") !== HOTE) return null;
  const chemin = u.pathname.replace(/\/+$/, "") || "/";
  const page = u.searchParams.get("page");
  return chemin.length > 300 ? null : page && /^\d{1,5}$/.test(page) ? `${chemin}?page=${page}` : chemin;
}

/** Ce qui identifie la page, quel que soit le nom écrit dans son adresse. */
export function identifiantDe(chemin: string): string {
  const m = /^\/entreprises\/[^/?]*?(\d{9})$/.exec(chemin);
  return m ? `E:${m[1]}` : chemin;
}

export type FamillePage = "accueil" | "entreprise" | "boutique" | "annuaire" | "guide" | "demarche" | "plan" | "autre";
export function familleDe(chemin: string): FamillePage {
  if (chemin === "/") return "accueil";
  if (/^\/entreprises\/[^/]+$/.test(chemin)) return "entreprise";
  if (/^\/boutiques\/[^/]+$/.test(chemin)) return "boutique";
  if (/^\/annuaire(\/|$)/.test(chemin) || chemin === "/boutiques" || chemin === "/entreprises") return "annuaire";
  if (/^\/aide(\/|$)/.test(chemin)) return "guide";
  if (/^\/signaler(\/|$)/.test(chemin)) return "demarche";
  return /\.xml$|^\/robots\.txt$/.test(chemin) ? "plan" : "autre";
}
