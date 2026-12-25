/**
 * Les liens d'une fiche vers d'autres fiches.
 *
 * Deux blocs courts, qui répondent à deux besoins : joindre un autre service
 * client du même secteur, et trouver une fiche documentée tout près. Rien n'est
 * tiré au sort et rien n'est classé : chaque fiche a une position fixe sur un
 * anneau, calculée depuis sa clé, et renvoie vers celles qui la suivent. Tout le
 * monde reçoit donc à peu près autant de liens, et l'arrivée d'une fiche n'en
 * change qu'une poignée.
 *
 * Ces liens s'ajoutent aux listes de l'annuaire ; ils ne les remplacent pas.
 * Aucune fiche n'en dépend pour être atteinte.
 */
import { aCommune, de } from "../accords";
import { moisLong, versJour } from "../dates";
import type { Client } from "../faits/retraits";
import { libelleSecteur, nomDepartement } from "../maillage";
import { allumee } from "../options";
import type { Famille } from "../referentiels/familles";
import { contactsApres, LIENS_PAR_BLOC, MARGE, VIVIER_CONTACTS, voisinesApres, type Cible, type Suivi } from "./anneau";
import { anneauDe } from "./commun";
import type { Lecture } from "./lire";
import type { ContenuBoutique, ContenuEntreprise } from "./types";

export type Lien = { chemin: string; ancre: string; detail: string | null };
export type Bloc = { titre: string; liens: Lien[] };
export type { Cible };

const SERVICE_CLIENT = new Set<string>(["banque", "assurance", "energie", "eau", "telecom", "voyage", "transport-voyageurs", "formation", "immobilier", "agence-immobiliere", "location-logement", "numerique", "protection-sociale"] satisfies Famille[]);

/** Ce que l'ancre annonce, la page d'arrivée le donne. Jamais « avis », « litige » ni « arnaque » devant un nom. */
export function ancreDe(c: Pick<Cible, "type" | "cle" | "libelle" | "commune" | "famille" | "services" | "demarche">): string {
  if (c.demarche) return `Contacter le ${SERVICE_CLIENT.has(c.famille) ? "service client" : "SAV"} ${de(c.libelle)}`;
  if (c.type === "BOUTIQUE") return c.services.includes("vendeur_distingue") ? `Qui vend sur ${c.cle} ?` : c.libelle;
  return c.commune ? `${c.libelle} ${aCommune(c.commune)}` : c.libelle;
}

export const versLien = (c: Cible): Lien => ({ chemin: c.chemin, ancre: ancreDe(c), detail: c.demarche && c.demarcheVerifieeLe ? `Contact vérifié en ${moisLong(versJour(c.demarcheVerifieeLe)!)}` : null });

export type Depart = { type: Suivi; cle: string; chemin: string; secteur: string; departement: string };

/** Les cibles des deux blocs, dans l'ordre de l'anneau. `deja` : ce que la page relie déjà par ailleurs. */
export async function ciblesDe(client: Client, d: Depart, deja: Iterable<string> = [], o: { parBloc?: number; vivier?: number } = {}): Promise<{ contacts: Cible[]; proches: Cible[] }> {
  const { parBloc = LIENS_PAR_BLOC, vivier = VIVIER_CONTACTS } = o;
  if (!parBloc || !allumee("LIENS_ENTRE_FICHES")) return { contacts: [], proches: [] };
  const exclus = new Set([d.chemin, ...deja]);
  const marge = Math.min(MARGE, exclus.size);
  const depuis = anneauDe(`${d.type}:${d.cle}`);
  const [verifiees, autour] = await Promise.all([
    contactsApres(client, d.secteur, depuis, parBloc + marge, vivier),
    // Sans département connu, aucune proximité n'est inventée.
    d.type === "BOUTIQUE" || d.departement ? voisinesApres(client, d.type, d.secteur, d.departement, depuis, 2 * parBloc + marge) : [],
  ]);
  const prendre = (liste: Cible[]) => {
    const pris = liste.filter((c) => !exclus.has(c.chemin)).slice(0, parBloc);
    for (const c of pris) exclus.add(c.chemin);
    return pris;
  };
  return { contacts: prendre(verifiees), proches: prendre(autour) };
}

/** Les chemins que la fiche montre déjà : son vendeur, ses sites, les sociétés de la même histoire. */
export function dejaLies(c: ContenuEntreprise | ContenuBoutique): string[] {
  const l = c.type === "ENTREPRISE"
    ? [...c.sites.map((s) => s.chemin), ...c.successions.map((s) => s.societe.chemin), ...c.homonymes.map((h) => h.chemin)]
    : [c.vendeur?.chemin, ...c.choix.map((x) => x.chemin), ...c.precedents.map((x) => x.chemin)];
  return l.filter((x): x is string => Boolean(x));
}

/**
 * Les blocs d'une page. Seule une fiche publiée en porte : ses voisines sont
 * alors connues, et leur cache peut être effacé quand l'une d'elles se retire.
 */
export async function liensDe(client: Client, f: Lecture<ContenuEntreprise | ContenuBoutique>): Promise<Bloc[]> {
  const c = f.contenu;
  if (!f.variante.liee || !f.decision.robots.index || f.origine !== "version") return [];
  const departement = c.type === "ENTREPRISE" && nomDepartement(c.identite.departement) ? c.identite.departement! : "";
  const { contacts, proches } = await ciblesDe(client, { type: c.type, cle: c.cle, chemin: c.chemin, secteur: c.secteur, departement }, dejaLies(c));
  const secteur = libelleSecteur(c.secteur);
  return [
    { titre: "Joindre un autre service client du secteur", liens: contacts.map(versLien) },
    { titre: c.type === "BOUTIQUE" ? "Autres boutiques documentées du secteur" : `${secteur} : fiches documentées, ${nomDepartement(departement) ?? ""}`, liens: proches.map(versLien) },
  ].filter((b) => b.liens.length > 0);
}
