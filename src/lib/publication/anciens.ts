/**
 * Relire ce qui était déjà en base avant les nouveaux imports.
 *
 * Quelques centaines de fiches ont des annonces et des comptes relevés un par
 * un. Ils restent valables et restent affichés ; ils cèdent la place, ligne par
 * ligne, à la même information reçue par l'import complet.
 */
import type { CompteAnnuel, Evenement } from "@prisma/client";
import type { Exercice } from "../analyse/finances";
import { resumerModification } from "../connecteurs/bodacc";
import type { AnnonceJugement } from "../connecteurs/procedures";
import { annee, versJour } from "../dates";
import type { AnnonceBrute } from "./charger";

/** « Annonce BODACC C n° 2026-801 » et « C-20260121-801 » désignent la même annonce. */
function reperer(reference: string | null): string | null {
  const m = (reference ?? "").match(/BODACC\s+([ABC])\s+n°\s*(\d{4})-(\d+)/i);
  return m ? `${m[1].toUpperCase()}|${m[2]}|${Number(m[3])}` : null;
}
const repere = (a: Pick<AnnonceBrute, "bulletin" | "numero" | "datePublication">): string => `${a.bulletin}|${versJour(a.datePublication)!.slice(0, 4)}|${a.numero}`;

/** Les événements d'origine que l'import complet n'a pas déjà repris. */
export function evenementsRestants(anciens: Evenement[], annonces: AnnonceBrute[]): Evenement[] {
  const connus = new Set(annonces.map(repere));
  return anciens.filter((e) => { const r = e.source === "BODACC" ? reperer(e.reference) : null; return !(r && connus.has(r)); });
}

/** Une mention de modification cite souvent un dirigeant : on n'en garde que la nature. */
export const texteAncien = (e: Evenement): string | null => (e.categorie === "modification" ? resumerModification(e.detail) : null);

export function jugementsAnciens(evenements: Evenement[]): AnnonceJugement[] {
  return evenements.filter((e) => e.categorie === "collective").map((e) => ({ id: e.reference ?? e.id, publieeLe: versJour(e.date)!, jugementLe: null, nature: e.titre, tribunal: null, complement: null, url: e.urlSource }));
}

/**
 * Les comptes d'origine : une seule ligne par année, sans dire s'il s'agit de la
 * société ou du groupe. On les garde pour les années que l'import n'a pas.
 */
export function exercicesAnciens(comptes: CompteAnnuel[], connus: Exercice[]): Exercice[] {
  const annees = new Set(connus.map((e) => annee(e.cloture)));
  return comptes.filter((c) => !annees.has(c.exercice)).map((c) => {
    const valeurs = { ...(c.chiffreAffaires === null ? {} : { chiffreAffaires: Number(c.chiffreAffaires) }), ...(c.resultatNet === null ? {} : { resultatNet: Number(c.resultatNet) }) };
    const montants = Object.keys(valeurs).length > 0;
    return {
      cloture: versJour(c.dateCloture) ?? `${c.exercice}-12-31`, perimetre: "SOCIAL" as const, typeBilan: "INCONNU", dureeMois: null, devise: "EUR",
      confidentialite: c.confidentiel ? (montants ? "RESULTAT_CONFIDENTIEL" as const : "CONFIDENTIEL" as const) : montants ? "PUBLIC" as const : "INCONNUE" as const,
      depotLe: null, publicationLe: versJour(c.dateDepot), depotReference: null, depotUrl: null, sourceMontants: montants ? "INPI" : null, montantsLe: versJour(c.verifieLe), valeurs,
    };
  });
}
