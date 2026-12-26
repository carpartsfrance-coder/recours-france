/**
 * Corriger à la main, sans que l'import suivant défasse la correction.
 *
 * La donnée de la source n'est pas touchée : la correction se pose par-dessus,
 * avec son motif, son auteur et la valeur qu'elle remplace. Chaque nuit, on
 * regarde si la source a bougé depuis. Elle dit enfin la même chose : la
 * correction n'a plus d'objet. Elle dit autre chose : une personne relit. Elle
 * n'a pas bougé : la correction tient.
 */
import type { Prisma } from "@prisma/client";
import { normaliserDomaine } from "../boutiques";
import { ajouterJours, jourLong, jourValide, lireDateFr, versDate, versJour, type Jour } from "../dates";
import type { CleFiche } from "../publication/reconstruire";
import { fichesNommant, toucherNommantes } from "./nommantes";
import type { Client } from "./retraits";
import { toucher } from "./retraits";
import { HUMAIN, ouvrirVerification } from "./verifications";

type Valeur = string | number;
export type ChampCorrigeable = { champ: string; libelle: string; aide: string; lire: (saisie: string) => Valeur | null };

const texte = (max: number) => (s: string): string | null => { const t = s.replace(/\s+/g, " ").trim(); return t.length >= 2 && t.length <= max ? t : null; };
export const CHAMPS_CORRIGEABLES: ChampCorrigeable[] = [
  { champ: "enseigne", libelle: "Enseigne", aide: "Le nom sur la devanture ou le site", lire: texte(120) },
  { champ: "denomination", libelle: "Nom officiel", aide: "Tel qu’écrit au registre", lire: texte(200) },
  { champ: "sigle", libelle: "Sigle", aide: "Sans points", lire: texte(40) },
  { champ: "adresseSiege", libelle: "Adresse du siège", aide: "Numéro, voie, code postal, commune", lire: texte(240) },
  { champ: "etatAdministratif", libelle: "État", aide: "ACTIVE ou CESSEE", lire: (s) => ({ active: "ACTIVE", "en activité": "ACTIVE", cessee: "CESSEE", cessée: "CESSEE", fermée: "CESSEE" })[s.trim().toLowerCase()] ?? null },
  { champ: "dateCessation", libelle: "Date de fermeture", aide: "Exemple : 31/12/2025", lire: (s) => jourValide(s) ?? lireDateFr(s) },
  { champ: "siteWeb", libelle: "Site internet", aide: "Exemple : exemple.fr", lire: (s) => { const d = normaliserDomaine(s); return d ? `https://${d}` : null; } },
  { champ: "capital", libelle: "Capital social", aide: "En euros, sans centimes", lire: (s) => { const n = Number(s.replace(/[\s\u00a0\u202f€]/g, "").replace(",", ".")); return s.trim() && Number.isFinite(n) && n >= 0 && n < 1e13 ? n : null; } },
];
export const champCorrigeable = (champ: string): ChampCorrigeable | undefined => CHAMPS_CORRIGEABLES.find((c) => c.champ === champ);

/** Une année sans relire, au plus : une correction n'est pas éternelle. */
const REEXAMEN_JOURS = 365;
const CORRECTION = { source: "RECOURS_FRANCE", sourceRef: "correction" } as const;
const SELECTION = { siren: true, enseigne: true, denomination: true, sigle: true, adresseSiege: true, etatAdministratif: true, dateCessation: true, siteWeb: true, capital: true } as const;

/** La valeur d'une colonne sous une forme que l'on peut ranger et comparer. */
function simple(v: unknown): Valeur | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return versJour(v);
  return typeof v === "string" ? v : Number(v);
}
const pareil = (a: unknown, b: unknown): boolean => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

export type SaisieCorrectionHumaine = { siren: string; champ: string; saisie: string; motif: string; urlSource?: string | null; revoirLe?: Jour | null; auteur: string; maintenant?: Date };

export async function poserCorrection(client: Client, o: SaisieCorrectionHumaine): Promise<{ fiches: CleFiche[]; valeur: Valeur; avant: Valeur | null } | { erreur: string }> {
  const c = champCorrigeable(o.champ);
  if (!c) return { erreur: "Cette information ne se corrige pas ici." };
  const valeur = c.lire(o.saisie);
  if (valeur === null) return { erreur: `Valeur illisible. ${c.aide}.` };
  const e = await client.entreprise.findUnique({ where: { siren: o.siren }, select: SELECTION });
  if (!e) return { erreur: "Société introuvable." };
  const maintenant = o.maintenant ?? new Date();
  const avant = simple(e[c.champ as keyof typeof e]);
  if (pareil(avant, valeur)) return { erreur: "La source dit déjà la même chose : il n’y a rien à corriger." };
  const cle = { sujetType: "ENTREPRISE" as const, sujetCle: o.siren, champ: c.champ, perimetre: "", ...CORRECTION };
  const donnees = {
    valeur, avant: avant ?? undefined, etat: "CONNU" as const, urlSource: o.urlSource || null, motif: o.motif.slice(0, 500), extracteur: HUMAIN, controle: "VALIDE" as const, controleLe: maintenant, controlePar: o.auteur,
    verifieLe: maintenant, prochaineVerificationLe: versDate(o.revoirLe ?? ajouterJours(versJour(maintenant)!, REEXAMEN_JOURS)), remplaceLe: null,
  };
  await client.fait.upsert({ where: { sujetType_sujetCle_champ_perimetre_source_sourceRef: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: donnees });
  return { fiches: await refaireAutour(client, o.siren, c.champ, "correction humaine"), valeur, avant };
}

/** La correction s'efface : la source reprend la main. La ligne reste, avec sa raison. */
export async function leverCorrection(client: Client, id: string, motif: string, auteur: string, maintenant = new Date()): Promise<CleFiche[]> {
  const f = await client.fait.findFirst({ where: { id, ...CORRECTION, remplaceLe: null } });
  if (!f) return [];
  await client.fait.update({ where: { id }, data: { remplaceLe: maintenant, controle: "EXPIRE", controleLe: maintenant, controlePar: auteur, motif: motif.slice(0, 500) } });
  return refaireAutour(client, f.sujetCle, f.champ, "correction retirée");
}

/** Ce que les autres pages disent d'une société : son nom, et si elle est ouverte. */
const CITES_AILLEURS = new Set(["denomination", "enseigne", "etatAdministratif", "dateCessation"]);
/** Une correction se voit aussitôt. Au-delà, les pages d'un grand réseau attendent la nuit. */
const TOUT_DE_SUITE = 30;

/** Inscrit la fiche et celles qui la nomment ; rend celles à refaire sans attendre. */
async function refaireAutour(client: Client, siren: string, champ: string, raison: string): Promise<CleFiche[]> {
  await toucher(client, "ENTREPRISE", siren, raison, 5);
  const siennes: CleFiche[] = [{ type: "ENTREPRISE", cle: siren }];
  if (!CITES_AILLEURS.has(champ)) return siennes;
  await toucherNommantes(client, [siren], raison, { priorite: 5 });
  return [...siennes, ...(await fichesNommant(client, [siren])).slice(0, TOUT_DE_SUITE)];
}

export const correctionsDe = (client: Client, siren: string) => client.fait.findMany({ where: { sujetType: "ENTREPRISE", sujetCle: siren, ...CORRECTION, remplaceLe: null, controle: "VALIDE" }, orderBy: { champ: "asc" } });

export const QUESTION_CORRECTION = "CORRECTION_A_REVOIR";
export const QUESTION_CONTACT = "CONTACT_A_REVOIR";
const PAQUET = 500;
/** Un contact saisi à la main se relit quinze jours avant de disparaître de la fiche. */
const PREAVIS_CONTACT_JOURS = 15;

export type BilanRelecture = { relues: number; sansObjet: number; aRevoir: number; expirees: number };

/** À passer chaque nuit, après les imports. */
export async function relireDecisions(client: Client, maintenant = new Date()): Promise<BilanRelecture> {
  const b: BilanRelecture = { relues: 0, sansObjet: 0, aRevoir: 0, expirees: 0 };
  let apres = "";
  for (;;) {
    const lot = await client.fait.findMany({ where: { id: { gt: apres }, sujetType: "ENTREPRISE", ...CORRECTION, remplaceLe: null, controle: "VALIDE" }, orderBy: { id: "asc" }, take: PAQUET });
    if (lot.length === 0) break;
    apres = lot.at(-1)!.id;
    const societes = new Map((await client.entreprise.findMany({ where: { siren: { in: lot.map((f) => f.sujetCle) } }, select: SELECTION })).map((e) => [e.siren, e]));
    for (const f of lot) {
      b.relues++;
      const e = societes.get(f.sujetCle);
      const c = champCorrigeable(f.champ);
      if (!e || !c) continue;
      const source = simple(e[c.champ as keyof typeof e]);
      if (pareil(source, f.valeur)) {
        await leverCorrection(client, f.id, "La source dit désormais la même chose", "vérification de la nuit", maintenant);
        b.sansObjet++;
        continue;
      }
      const bouge = !pareil(source, f.avant);
      const echue = f.prochaineVerificationLe !== null && f.prochaineVerificationLe <= maintenant;
      if (!bouge && !echue) continue;
      const ouverte = await ouvrirVerification(client, {
        type: QUESTION_CORRECTION, sujetType: "ENTREPRISE", sujetCle: f.sujetCle, champ: f.champ, cible: "Fait", cibleId: f.id, priorite: 30,
        cause: bouge ? `${c.libelle} : la source a changé depuis notre correction du ${jourLong(versJour(f.controleLe))}.` : `${c.libelle} : notre correction du ${jourLong(versJour(f.controleLe))} est à relire.`,
        sources: [
          { source: "Source publique, aujourd’hui", valeur: String(source ?? "rien") }, { source: "Source publique, le jour de la correction", valeur: String(f.avant ?? "rien") },
          { source: `Notre correction (${f.controlePar ?? "équipe"})`, valeur: String(f.valeur), url: f.urlSource, date: versJour(f.controleLe), preuve: f.motif },
        ],
        actuelle: f.valeur as Prisma.InputJsonValue, proposee: source,
      });
      if (ouverte) b.aRevoir++;
    }
  }
  const contacts = await client.canalContact.findMany({ where: { controle: "VALIDE", etat: "CONNU", remplaceLe: null, echeanceLe: { lte: new Date(maintenant.getTime() + PREAVIS_CONTACT_JOURS * 86_400_000) } }, take: 200, orderBy: { echeanceLe: "asc" } });
  for (const k of contacts) {
    const ouverte = await ouvrirVerification(client, {
      type: QUESTION_CONTACT, sujetType: "DOMAINE", sujetCle: k.domaine, champ: "contact", cible: "CanalContact", cibleId: k.id, priorite: 25,
      cause: `Contact vérifié à la main le ${jourLong(versJour(k.verifieLe))} : sans relecture, il quitte la fiche le ${jourLong(versJour(k.echeanceLe))}.`,
      sources: [{ source: k.domaine, valeur: k.valeur, url: k.urlSource, date: versJour(k.verifieLe), preuve: k.preuve }],
      // L'échéance fait partie de la question : l'année suivante, elle se repose.
      proposee: { valeur: k.valeur, echeance: versJour(k.echeanceLe) },
    });
    if (ouverte) b.aRevoir++;
  }
  // Le robot repose ses questions à chaque passage. Trois mois sans qu'il la
  // repose : le site ne le dit plus, ou n'existe plus.
  b.expirees = (await client.verification.updateMany({
    where: { etat: "OUVERTE", type: { in: ["RATTACHEMENT_SITE", "CHANGEMENT_EXPLOITANT", "MEDIATEUR_INCONNU", "MEDIATEUR_CONTRADICTOIRE"] }, reexamenLe: { lt: new Date(maintenant.getTime() - 60 * 86_400_000) } },
    data: { etat: "EXPIREE", decision: "La source ne pose plus la question", traiteLe: maintenant },
  })).count;
  return b;
}
