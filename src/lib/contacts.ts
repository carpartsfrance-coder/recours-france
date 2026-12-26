/**
 * Les contacts que l'on a le droit de montrer.
 *
 * Un numéro relevé il y a deux ans, une adresse disparue du site ou refusée par
 * une personne ne doivent plus envoyer quelqu'un dans le vide. Un seul filtre
 * sert donc partout : fiche, courriel, récapitulatif, interface de données.
 */
import type { CanalContact, DesignationMediateur, Mediateur, PrismaClient } from "@prisma/client";
import { versJour } from "./dates";
import { masqueDuContact, restrictions } from "./faits/retraits";
import { mediateurPublie } from "./mediation";
import type { Canal } from "./parcours/parcours";

type Client = Pick<PrismaClient, "canalContact" | "retraitDiffusion">;

/**
 * Une information vaut jusqu'à la veille de son échéance, en jours entiers. À
 * l'heure près, la page refaite dans la nuit garderait un contact périmé à midi,
 * et l'échéance passée, plus personne n'y reviendrait.
 */
export const encoreValable = (fin: Date | null, maintenant: Date): boolean => fin === null || versJour(fin)! > versJour(maintenant)!;

/** Adressé aux particuliers, vu récemment, ni remplacé, ni refusé. */
export function montrable(c: Pick<CanalContact, "etat" | "controle" | "remplaceLe" | "echeanceLe" | "destinataires">, maintenant: Date): boolean {
  return c.etat === "CONNU" && c.controle !== "REFUSE" && c.controle !== "EN_ATTENTE" && c.controle !== "EXPIRE" && !c.remplaceLe && c.destinataires !== "PROFESSIONNELS" && encoreValable(c.echeanceLe, maintenant);
}

export function versCanal(c: CanalContact): Canal {
  return {
    type: c.type, service: c.service, valeur: c.valeur, libelle: c.libelle, horaires: c.horaires, cout: c.cout, motifs: c.motifs, justificatifs: c.justificatifs, piecesJointes: c.piecesJointes,
    etapes: c.etapes, delaiAnnonce: c.delaiAnnonce, domaine: c.domaine, urlSource: c.urlSource, preuve: c.preuve ?? "", versionDu: versJour(c.versionDu), verifieLe: versJour(c.verifieLe ?? c.collecteLe)!, echeanceLe: versJour(c.echeanceLe) ?? "9999-12-31",
  };
}

/** Contacts d'une société, ou de son site quand la société n'est pas établie. */
export async function contactsDe(client: Client, sujet: { siren?: string | null; domaine?: string | null }, maintenant = new Date()): Promise<Canal[]> {
  const ou = [sujet.domaine ? { domaine: sujet.domaine } : null, sujet.siren ? { siren: sujet.siren } : null].filter((x): x is NonNullable<typeof x> => x !== null);
  if (ou.length === 0) return [];
  const lignes = await client.canalContact.findMany({ where: { OR: ou, remplaceLe: null, etat: "CONNU" }, orderBy: [{ service: "asc" }, { type: "asc" }, { valeur: "asc" }], take: 60 });
  const visibles = lignes.filter((l) => montrable(l, maintenant));
  if (visibles.length === 0) return [];
  // Masqué sur la fiche de la société ou sur celle du site, il l'est aussi dans un courrier.
  const [societes, sites] = await Promise.all([restrictions(client, "ENTREPRISE", [sujet.siren, ...visibles.map((l) => l.siren)].filter((x): x is string => Boolean(x))), restrictions(client, "BOUTIQUE", visibles.map((l) => l.domaine))]);
  const masques = [...societes.values()];
  return visibles.filter((l) => ![...masques, sites.get(l.domaine)].some((r) => r?.champs.has(masqueDuContact(l.type)))).map(versCanal);
}

/** Le contact général d'un type donné : celui qui vaut pour toute réclamation. */
export const contactGeneral = (canaux: Canal[], type: string): Canal | null =>
  canaux.find((c) => c.type === type && c.service === "tous" && c.motifs.length === 0) ?? canaux.find((c) => c.type === type && c.service === "tous") ?? null;

export type MediateurProuve = { nom: string; siteWeb: string | null; adresse: string | null; delaiInstruction: string | null; urlSource: string | null; versionDu: string | null; verifieLe: string | null };

/** Une désignation non revue depuis six mois ne se présente plus comme actuelle. */
export const VALIDITE_MEDIATEUR_JOURS = 200;

export type Designation = DesignationMediateur & { mediateur: Mediateur | null };

/**
 * Le médiateur que le professionnel a lui-même désigné.
 *
 * Jamais déduit du secteur. Et si son site en cite deux, aucun : une saisine au
 * mauvais endroit est irrecevable, et le délai est perdu.
 */
export function mediateurRetenu(designations: Designation[], maintenant: Date): { mediateur: MediateurProuve | null; contradiction: boolean } {
  const vivantes = designations.filter((d) => !d.remplaceLe && d.etat !== "REFUSEE" && d.destinataires !== "PROFESSIONNELS");
  if (vivantes.some((d) => d.etat === "CONTRADICTOIRE")) return { mediateur: null, contradiction: true };
  const sures = vivantes.filter((d) => d.etat === "CONFIRMEE" && d.mediateur && !d.mediateur.retireLe && encoreValable(new Date((d.verifieLe ?? d.collecteLe).getTime() + VALIDITE_MEDIATEUR_JOURS * 86_400_000), maintenant));
  if (new Set(sures.map((d) => d.mediateurId)).size !== 1) return { mediateur: null, contradiction: sures.length > 1 };
  const d = sures.sort((a, b) => (b.versionDu?.getTime() ?? 0) - (a.versionDu?.getTime() ?? 0))[0];
  return {
    contradiction: false,
    mediateur: { nom: d.mediateur!.nom, siteWeb: d.mediateur!.siteWeb ?? d.urlCitee, adresse: d.mediateur!.adresse ?? d.adresseCitee, delaiInstruction: d.mediateur!.delaiInstruction, urlSource: d.urlSource, versionDu: versJour(d.versionDu), verifieLe: versJour(d.verifieLe) },
  };
}

type AncienneAdhesion = Parameters<typeof mediateurPublie>[0] & { siren?: string | null };

export async function designationsDe(client: Pick<PrismaClient, "designationMediateur" | "mediateur">, ou: { siren?: string | { in: string[] }; domaine?: string | { in: string[] } }[]): Promise<Designation[]> {
  if (ou.length === 0) return [];
  const lignes = await client.designationMediateur.findMany({ where: { OR: ou, remplaceLe: null } });
  const ids = [...new Set(lignes.map((l) => l.mediateurId).filter((x): x is string => x !== null))];
  const connus = new Map(ids.length ? (await client.mediateur.findMany({ where: { id: { in: ids } } })).map((m) => [m.id, m]) : []);
  return lignes.map((l) => ({ ...l, mediateur: l.mediateurId ? (connus.get(l.mediateurId) ?? null) : null }));
}

export async function mediateurDe(client: Pick<PrismaClient, "designationMediateur" | "mediateur">, sujet: { siren?: string | null; domaine?: string | null }, ancienne: AncienneAdhesion | null = null, maintenant = new Date()): Promise<MediateurProuve | null> {
  const ou = [sujet.domaine ? { domaine: sujet.domaine } : null, sujet.siren ? { siren: sujet.siren } : null].filter((x): x is NonNullable<typeof x> => x !== null);
  const { mediateur, contradiction } = mediateurRetenu(await designationsDe(client, ou), maintenant);
  if (mediateur || contradiction || !ancienne) return mediateur;
  const publie = mediateurPublie(ancienne);
  return publie ? { ...publie, adresse: null, urlSource: null, versionDu: null, verifieLe: null } : null;
}
