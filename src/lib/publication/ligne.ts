/** Ce que l'annuaire, les liens et le plan de site ont besoin de savoir d'une fiche, sans l'ouvrir. */
import type { Prisma } from "@prisma/client";
import { nomDepartement, SECTEURS } from "../referentiels/naf";
import { anneauDe, partitionDe } from "./commun";
import type { Decision } from "./decider";
import type { FicheComposee } from "./types";

export type Ligne = {
  type: "ENTREPRISE" | "BOUTIQUE"; cle: string; chemin: string; etat: "INDEXABLE" | "CONSULTABLE"; indexable: boolean; dansAnnuaire: boolean; dansPlan: boolean; motifs: string[]; services: string[]; sourcesDecisives: string[]; sursisJusquau: string | null;
  libelle: string; libelleTri: string; commune: string | null; secteur: string; departement: string; communeSlug: string; famille: string; resume: string | null; anneau: number; partition: number; liee: boolean; demarche: boolean; demarcheVerifieeLe: string | null;
  numero: number; empreinte: string; empreinteComplete: string | null; modifieeLe: string; revoirLe: string | null; politique: string;
};

export const cleTri = (nom: string): string => nom.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().slice(0, 80);

export function versLigne(f: FicheComposee, d: Decision): Ligne {
  const c = f.contenu;
  const verifiees = c.contacts.map((x) => x.verifieLe).sort();
  // Un secteur ou un département sans page d'annuaire laisserait la fiche sans
  // aucun lien : elle rejoint « Autres activités », ou la liste de son secteur.
  const secteur = SECTEURS.some((s) => s.code === c.secteur) ? c.secteur : "autre";
  const departement = c.type === "ENTREPRISE" && nomDepartement(c.identite.departement) ? c.identite.departement! : "";
  return {
    type: c.type, cle: c.cle, chemin: c.chemin, etat: d.etat as Ligne["etat"], indexable: d.robots.index, dansAnnuaire: d.dansAnnuaire, dansPlan: d.dansPlan, motifs: d.motifs, services: d.services, sourcesDecisives: d.sourcesDecisives, sursisJusquau: d.sursisJusquau?.toISOString() ?? null,
    libelle: c.nom, libelleTri: cleTri(c.nom), commune: c.type === "ENTREPRISE" ? c.identite.commune : (c.vendeur?.commune ?? null), secteur, departement, communeSlug: c.type === "ENTREPRISE" && departement ? (c.identite.communeSlug ?? "") : "",
    famille: c.famille, resume: d.raisons.slice(0, 2).join(" · ") || null, anneau: anneauDe(`${c.type}:${c.cle}`), partition: partitionDe(`${c.type}:${c.cle}`), liee: f.liee !== false, demarche: d.robots.index && d.services.includes("parcours_verifie"), demarcheVerifieeLe: verifiees.length ? `${verifiees.at(-1)}T00:00:00.000Z` : null,
    numero: d.version, empreinte: f.empreinte, empreinteComplete: f.empreinteComplete ?? null, modifieeLe: d.modifieeLe.toISOString(), revoirLe: f.revoirLe ? `${f.revoirLe}T00:00:00.000Z` : null, politique: d.politique,
  };
}

/** La décision telle qu'elle est gardée avec la version : assez pour la rejouer, et pour l'expliquer. */
export const versJson = (f: FicheComposee, d: Decision) => ({ contenu: f.contenu as unknown as Prisma.JsonObject, decision: { ligne: versLigne(f, d), raisons: d.raisons, politique: d.politique } as unknown as Prisma.JsonObject });
