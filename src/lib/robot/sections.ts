/**
 * Découper un document en sections titrées.
 *
 * Une règle ne vaut que dans son contexte : « quatorze jours » ne veut rien dire
 * tant qu'on ne sait pas s'il s'agit de livraison ou de rétractation. Chaque
 * extrait garde aussi le repère qui permettra de le retrouver : le titre de la
 * section, ou la page du PDF.
 */
import { blocsDe } from "./html";
import type { DocumentLu } from "./visite";

export type Ligne = { texte: string; puce: boolean };
export type Section = { titre: string; lignes: Ligne[]; repere: string; pied: boolean };

const ARTICLE = /^(?:article|art\.?|chapitre|section|titre|partie)\s*(?:\d+|[ivx]+)\b|^\d{1,2}(?:\.\d{1,2}){0,2}\s*[.)°:–-]?\s+[A-ZÀ-Ý]/i;
const estTitre = (t: string): boolean => t.length <= 130 && !/[;,]$/.test(t) && ARTICLE.test(t) && !/\d{5}/.test(t);
const PUCE = /^(?:[-–•▪*]|\d{1,2}[.)]|[a-z][.)]|étape\s*\d+\s*[:.–-]?)\s+/i;

export function sectionsDe(d: Pick<DocumentLu, "page" | "pages" | "titre">): Section[] {
  const sections: Section[] = [];
  let courante: Section = { titre: d.titre ?? "", lignes: [], repere: "début de la page", pied: false };
  const ouvrir = (titre: string, repere: string, pied: boolean) => {
    if (courante.lignes.length || courante.titre) sections.push(courante);
    courante = { titre, lignes: [], repere, pied };
  };
  if (d.page) {
    for (const b of blocsDe(d.page.racine)) {
      if (b.pied !== courante.pied) ouvrir(b.titre ? b.texte : b.pied ? "Pied de page" : "", b.pied ? "pied de page" : "suite de la page", b.pied);
      if (b.titre || (!b.puce && estTitre(b.texte))) {
        if (courante.titre === b.texte && !courante.lignes.length) continue;
        ouvrir(b.texte, `${b.pied ? "pied de page, " : ""}section « ${b.texte.slice(0, 90)} »`, b.pied);
      } else courante.lignes.push({ texte: b.texte, puce: b.puce || PUCE.test(b.texte) });
    }
  } else {
    d.pages.forEach((page, i) => {
      courante = { ...courante };
      for (const brute of page.split("\n")) {
        const t = brute.replace(/\s+/g, " ").trim();
        if (!t || /^(page\s*)?\d+(\s*(\/|sur)\s*\d+)?$/i.test(t)) continue;
        const repere = `page ${i + 1}`;
        if (estTitre(t)) ouvrir(t, `${repere}, « ${t.slice(0, 80)} »`, false);
        else {
          if (!courante.lignes.length && !courante.titre) courante.repere = repere;
          const derniere = courante.lignes.at(-1);
          // Un PDF coupe ses phrases à chaque ligne : on les recoud tant que la
          // précédente ne se termine pas.
          if (derniere && !/[.:;!?]$/.test(derniere.texte) && !PUCE.test(t) && derniere.texte.length > 55) derniere.texte += ` ${t}`;
          else courante.lignes.push({ texte: t, puce: PUCE.test(t) });
        }
      }
    });
  }
  sections.push(courante);
  return sections.filter((s) => s.lignes.length > 0 || s.titre);
}

/** Texte d'une section, titre compris. */
export const texteSection = (s: Section): string => [s.titre, ...s.lignes.map((l) => l.texte)].join("\n");

/** Phrases, sans couper « art. L. 611-1 » ni « 14,90 € ». */
export function phrases(texte: string): string[] {
  return texte.split(/\n+|(?<=[a-zà-ÿ0-9)»€%][.!?;])(?<![\s('’](?:[Aa]rt|[Aa]l|[Cc]f|[Ee]x|[Rr][ée]f|[Tt][ée]l|[Bb]d|[Aa]v|[Ss]te?|Mme|Mr|Dr|[Mm]in|[Mm]ax)\.)\s+(?=[A-ZÀ-Ý«])/).map((p) => p.trim()).filter((p) => p.length > 0);
}
