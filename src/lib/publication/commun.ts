/**
 * Ce que les fiches entreprise et boutique calculent de la même façon.
 */
import { createHash } from "node:crypto";
import type { CanalContact, Fait, RappelProduit, VersionCgv } from "@prisma/client";
import { encoreValable, mediateurRetenu, montrable, versCanal, type Designation, type MediateurProuve } from "../contacts";
import { ajouterJours, ecartJours, versJour, type Jour } from "../dates";
import type { Client, Restrictions } from "../faits/retraits";
import type { TypeDeQuestion } from "../faits/verifications";
import { avecJustificatif } from "../format";
import { reglage } from "../options";
import type { Canal, ServiceConstate } from "../parcours/parcours";
import { VALIDITE } from "../robot/validite";
import type { DossierBrut, EnControle, SocieteCitee } from "./charger";
import type { Dossiers, DossierPublic, RappelPublic, RegleVente, Societe, Taux } from "./types";

export type { Client };

/** Au moins vingt dossiers pour afficher un taux ou une médiane. Réglable, jamais sous dix. */
export const SEUIL_TAUX = reglage("SEUIL_DOSSIERS", 20, { min: 10 });
/** Sous cet effectif, la répartition des motifs n'apprend rien et peut désigner quelqu'un. */
const SEUIL_MOTIFS = 5;
const DERNIERS_DOSSIERS = 6;

// ── Empreinte ────────────────────────────────────────────────────────────────

/**
 * Ce qui bouge sans que la page change : dates de contrôle, fenêtres glissantes,
 * homonymes, position exacte de la médiane d'un secteur. Le plan de site annonce
 * une date de modification : elle ne doit pas avancer pour cela.
 */
const VOLATILES = new Set(["vuLe", "vuAu", "vuDu", "verifieLe", "echeanceLe", "montantsLe", "etatVuLe", "trenteJours", "douzeMois", "evolution", "homonymes", "forme", "cites", "masques", "mediane", "q1", "q3", "comparables", "groupe"]);

export const stable = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k, x]) => !VOLATILES.has(k) && x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)]));
  return v;
};
export const empreinteDe = (contenu: unknown): string => createHash("sha256").update(JSON.stringify(stable(contenu))).digest("hex").slice(0, 32);

/**
 * Une place fixe, tirée de la clé seule : elle ne dépend ni de l'ordre
 * d'arrivée, ni des autres fiches. Une insertion ne déplace donc personne, ni
 * dans le plan de site, ni sur l'anneau des liens.
 */
export const PARTITIONS = 4096;
const hachage = (cle: string): Buffer => createHash("sha256").update(cle).digest();
export const partitionDe = (cle: string): number => hachage(cle).readUInt16BE(0) >> 4;
export const anneauDe = (cle: string): number => hachage(cle).readUInt32BE(4) >>> 1;

// ── Noms ─────────────────────────────────────────────────────────────────────

const sansAccent = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/**
 * Les écritures d'un même nom : la nôtre, et celle du répertoire, en capitales et
 * sans accent. Une égalité se lit dans l'index quelle que soit la taille de la
 * base ; « sans tenir compte des majuscules » peut la faire lire en entier.
 */
export const ecritures = (nom: string): string[] => [...new Set([nom, nom.toUpperCase(), sansAccent(nom).toUpperCase()])];

const FORMES = /\b(sarl|sas|sasu|sa|eurl|scop|snc|sci|selarl|societe|ste|ets|etablissements?|groupe|france|holding|and|et|co|cie)\b/g;
/** Deux noms sont-ils le même, à la forme juridique et à l'accent près ? */
export const cleNom = (s: string): string => sansAccent(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(FORMES, " ").replace(/\s+/g, "");
export const memeNom = (a: string, b: string): boolean => { const x = cleNom(a), y = cleNom(b); return x.length > 0 && x === y; };

/** Une société qui s'est retirée n'est plus nommée nulle part ; un particulier non plus. */
export function societe(siren: string, connues: Map<string, SocieteCitee>): Societe {
  const s = connues.get(siren);
  if (!s || s.retiree) return { siren: s?.retiree ? "" : siren, nom: null, chemin: null, active: null };
  const physique = s.categorieJuridique === "1000";
  return { siren, nom: physique ? (s.enseigne ?? null) : s.denomination, chemin: `/entreprises/${s.slug}`, active: s.active };
}
export const nommer = (s: Societe, defaut: string): string => s.nom ?? (s.siren ? `une société immatriculée sous le numéro ${s.siren.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3")}` : defaut);

// ── Contacts, services, règles relevés sur un site ───────────────────────────

export const canauxMontrables = (canaux: CanalContact[], maintenant: Date): Canal[] => canaux.filter((c) => montrable(c, maintenant)).map(versCanal);

/** Qui facture quoi, d'après le site. Une consigne qu'on n'a pas pu relire depuis trop longtemps se tait. */
export function servicesDe(faits: Fait[], maintenant: Date): ServiceConstate[] {
  return faits.filter((f) => f.champ.startsWith("service.") && encoreValable(f.prochaineVerificationLe, maintenant)).map((f) => {
    const v = (f.valeur ?? {}) as { facturePar?: "vendeur" | "partenaire" | null; versionDu?: string | null };
    return { service: f.champ.slice(8), facturePar: v.facturePar ?? null, preuve: f.preuve ?? "", url: f.urlSource ?? "", versionDu: v.versionDu ?? null, domaine: f.sujetCle };
  }).sort((a, b) => a.service.localeCompare(b.service) || a.domaine.localeCompare(b.domaine));
}
export const offreDe = (faits: Fait[]): string | null => { const o = faits.find((f) => f.champ === "offre")?.valeur; return typeof o === "string" ? o : null; };

/** Dans l'ordre où la page les montre. */
const LIBELLES_REGLE: Record<string, string> = {
  "retractation.delai": "Délai de rétractation annoncé",
  "retour.frais": "Frais de retour",
  "livraison.delai": "Délai de livraison annoncé",
  "remboursement.delai": "Délai de remboursement annoncé",
  "garantie.commerciale": "Garantie commerciale",
  "resiliation.preavis": "Préavis de résiliation",
  "reclamation.delai": "Délai de réponse annoncé",
};

export const echeancesServices = (faits: Fait[]): (Jour | null)[] => faits.filter((f) => f.champ.startsWith("service.")).map((f) => versJour(f.prochaineVerificationLe));

const finDesConditions = (c: Pick<VersionCgv, "verifieLe">): Date => new Date(c.verifieLe.getTime() + VALIDITE.conditions * 86_400_000);

export type ConditionsRetenues = {
  /** Celles que la fiche cite. */
  cgv: VersionCgv | null;
  /** Où lire les règles, dans l'ordre : ces conditions, puis les pages qui les complètent. */
  documents: VersionCgv[];
  /** Les jours où ce choix change sans nouvelle visite : un document périme, une version annoncée entre en vigueur. */
  echeances: (Jour | null)[];
};

/**
 * Les documents où lire les règles d'un achat, du plus engageant au moins sûr.
 *
 * Un site en publie souvent plusieurs : un sommaire, un PDF pour les
 * particuliers, un autre pour les professionnels, une page « Livraison ». Ce qui
 * lie le vendeur, ce sont ses conditions de vente, celles des particuliers, dans
 * leur dernière version en vigueur. Une version remplacée ne complète pas la
 * nouvelle, une page « Livraison » oui. L'ordre ne dépend que des documents,
 * jamais de celui où le robot les a lus.
 */
export function conditionsDe(lignes: VersionCgv[], maintenant: Date): ConditionsRetenues {
  const rang = (c: VersionCgv): number[] => [
    c.type === "CGV" ? 0 : 1,
    c.versionDu && versJour(c.versionDu)! > versJour(maintenant)! ? 1 : 0,
    c.destinataires === "PARTICULIERS" ? 0 : 1,
    c.versionDu ? -c.versionDu.getTime() : 1,
    Object.keys(c.regles ?? {}).length ? 0 : 1,
  ];
  const valides = lignes
    .filter((c) => c.destinataires !== "PROFESSIONNELS" && c.controle !== "REFUSE" && c.etat === "CONNU" && encoreValable(finDesConditions(c), maintenant))
    .map((c) => ({ c, r: rang(c) }))
    .sort((a, b) => a.r.reduce((d, x, i) => d || x - b.r[i], 0) || a.c.url.localeCompare(b.c.url) || a.c.empreinte.localeCompare(b.c.empreinte))
    .map(({ c }) => c);
  const cgv = valides[0]?.type === "CGV" ? valides[0] : null;
  return { cgv, documents: valides.filter((c) => c === cgv || c.type !== "CGV" || !c.versionDu), echeances: valides.flatMap((c) => [versJour(finDesConditions(c)), versJour(c.versionDu)]) };
}

/** « 30 jours », « 2 à 5 jours ouvrés », « à votre charge ». Une forme inconnue ne s'affiche pas. */
function direRegle(cle: string, regle: unknown): string | null {
  const { valeur, unite } = (typeof regle === "object" && regle !== null ? regle : {}) as { valeur?: unknown; unite?: unknown };
  if (cle === "retour.frais") return valeur === "client" ? "à votre charge" : valeur === "vendeur" ? "pris en charge par le vendeur" : null;
  if ((typeof valeur !== "number" && typeof valeur !== "string") || valeur === "" || typeof unite !== "string") return null;
  return `${valeur} ${valeur === 1 && unite !== "mois" ? unite.replace(/s(?= |$)/g, "") : unite}`;
}

/** Chaque règle vient du premier document qui l'énonce, et garde son adresse. */
export function reglesDe(documents: VersionCgv[]): RegleVente[] {
  return Object.entries(LIBELLES_REGLE).flatMap(([cle, libelle]) => {
    for (const d of documents) {
      const valeur = direRegle(cle, (d.regles as Record<string, unknown> | null)?.[cle]);
      if (valeur) return [{ cle, libelle, valeur, url: d.url, versionDu: versJour(d.versionDu), vuLe: versJour(d.verifieLe) }];
    }
    return [];
  });
}

export function mediateurDes(designations: Designation[], maintenant: Date, repli: MediateurProuve | null): { mediateur: MediateurProuve | null; contradiction: boolean } {
  const r = mediateurRetenu(designations, maintenant);
  return r.mediateur || r.contradiction ? r : { mediateur: repli, contradiction: false };
}

/** Une question d'administration ne regarde pas le lecteur, sauf si elle change ce qu'il doit faire. Le bloc « Médiateur » dit déjà quand le site en cite plusieurs. */
const MESSAGES_CONTROLE: Partial<Record<string, string>> = {
  CHANGEMENT_EXPLOITANT: "Le site déclare depuis peu une autre société. Nous vérifions avant de modifier cette fiche : fiez-vous au SIREN écrit sur votre facture.",
  RATTACHEMENT_SITE: "Nous vérifions quelle société vend sur ce site. D’ici là, fiez-vous au SIREN écrit sur votre facture.",
  MEDIATEUR_INCONNU: "Le site cite un médiateur que nous n’avons pas pu confirmer. Vérifiez-le dans les conditions de vente avant de le saisir.",
} satisfies Partial<Record<TypeDeQuestion, string>>;
export const messagesEnControle = (questions: EnControle[]): string[] => [...new Set(questions.flatMap((q) => MESSAGES_CONTROLE[q.type] ?? []))];

// ── Rappels de produits ──────────────────────────────────────────────────────

const RAPPELS_MONTRES = 8;

export function rappelsPublics(lignes: RappelProduit[]): { rappels: RappelPublic[]; rappelsAutres: number } {
  const tous = [...new Map(lignes.map((r) => [r.reference, r])).values()]
    .map((r) => ({ reference: r.reference, libelle: r.libelle, marque: r.marque, modeles: r.modeles, motif: r.motif, risques: r.risques, consigne: r.consigne, publieLe: versJour(r.publieLe), finLe: versJour(r.finLe), url: r.url }))
    .sort((a, b) => (b.publieLe ?? "").localeCompare(a.publieLe ?? "") || a.reference.localeCompare(b.reference));
  return { rappels: tous.slice(0, RAPPELS_MONTRES), rappelsAutres: Math.max(0, tous.length - RAPPELS_MONTRES) };
}

// ── Dossiers de Recours France ───────────────────────────────────────────────

const REPONDU = new Set(["REPONSE_SANS_SOLUTION", "PROMESSE_NON_TENUE", "REFUS_MOTIVE", "SOLUTION_PARTIELLE"]);
const mediane = (l: number[]): number => { const t = [...l].sort((a, b) => a - b); const m = t.length >> 1; return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2; };
const taux = (oui: number, sur: number): Taux | null => (sur >= SEUIL_TAUX ? { pourcent: Math.round((oui / sur) * 100), sur } : null);

const repondu = (d: DossierBrut): boolean => d.reponseDeclaree || (d.etatProfessionnel !== null && REPONDU.has(d.etatProfessionnel));
/** Une pièce, une réponse, ou une situation décrite par des choix précis. */
const etaye = (d: DossierBrut): boolean => avecJustificatif(d.niveauVerification) || repondu(d) || d.resolutionConfirmee || (d.demande !== null && d.etatProfessionnel !== null);

/** La même personne, pour le même motif et la même date : une seule fois. */
export function sansDoublons(dossiers: DossierBrut[]): DossierBrut[] {
  const vus = new Map<string, DossierBrut>();
  for (const d of [...dossiers].sort((a, b) => Number(etaye(b)) - Number(etaye(a)) || a.creeLe.getTime() - b.creeLe.getTime())) {
    const cle = `${d.email.trim().toLowerCase()}|${d.categorie}|${versJour(d.dateFaits)}`;
    if (!vus.has(cle)) vus.set(cle, d);
  }
  return [...vus.values()].sort((a, b) => b.creeLe.getTime() - a.creeLe.getTime() || a.reference.localeCompare(b.reference));
}

export function resumerDossiers(bruts: DossierBrut[], aujourdhui: Jour): Dossiers {
  const l = sansDoublons(bruts);
  const age = (d: DossierBrut) => ecartJours(versJour(d.creeLe)!, aujourdhui);
  const annee = l.filter((d) => age(d) <= 365);
  const avant = l.filter((d) => age(d) > 365 && age(d) <= 730);
  // Un taux de réponse n'a de sens que si le professionnel a été contacté, et
  // s'il a eu trente jours pour répondre.
  const transmis = annee.filter((d) => d.contactPrealable !== null && d.contactPrealable !== "AUCUN" && age(d) >= 30);
  const delai = (d: DossierBrut, fin: Date | null): number | null => (fin ? Math.max(0, ecartJours(versJour(d.creeLe)!, versJour(fin)!)) : null);
  const dansLeDelai = transmis.filter((d) => { const j = delai(d, d.reponseDeclareeLe); return j !== null ? j <= 30 : d.etatProfessionnel !== null && REPONDU.has(d.etatProfessionnel); });
  const issues = annee.filter((d) => d.resolutionConfirmee || d.statut === "NON_RESOLU");
  const delais = annee.flatMap((d) => (d.reponseDeclaree ? [delai(d, d.reponseDeclareeLe)] : [])).filter((x): x is number => x !== null);
  const delaisSolution = annee.flatMap((d) => (d.resolutionConfirmee ? [delai(d, d.resolutionConfirmeeLe)] : [])).filter((x): x is number => x !== null);
  const montants = annee.flatMap((d) => (d.montant === null ? [] : [Number(d.montant)]));
  const parMotif = new Map<string, number>();
  for (const d of l) parMotif.set(d.categorie, (parMotif.get(d.categorie) ?? 0) + 1);
  return {
    total: l.length, douzeMois: annee.length, trenteJours: l.filter((d) => age(d) <= 30).length,
    avecPiece: l.filter((d) => avecJustificatif(d.niveauVerification)).length, etayes: l.filter(etaye).length,
    resolus: l.filter((d) => d.resolutionConfirmee).length,
    sansRetour: annee.filter((d) => !repondu(d) && !d.resolutionConfirmee && age(d) >= 30).length,
    motifs: l.length < SEUIL_MOTIFS ? [] : [...parMotif].map(([categorie, nombre]) => ({ categorie, nombre })).sort((a, b) => b.nombre - a.nombre || a.categorie.localeCompare(b.categorie)),
    reponse30j: taux(dansLeDelai.length, transmis.length),
    solutions: taux(issues.filter((d) => d.resolutionConfirmee).length, issues.length),
    delaiReponse: delais.length >= SEUIL_TAUX ? { mediane: mediane(delais), effectif: delais.length } : null,
    delaiSolution: delaisSolution.length >= SEUIL_TAUX ? { mediane: mediane(delaisSolution), effectif: delaisSolution.length } : null,
    montants: montants.length >= SEUIL_TAUX ? { demandeMedian: mediane(montants), effectif: montants.length } : null,
    evolution: annee.length >= SEUIL_TAUX && avant.length >= SEUIL_TAUX ? { avant: avant.length, apres: annee.length } : null,
    derniers: l.slice(0, DERNIERS_DOSSIERS).map((d): DossierPublic => ({
      reference: d.reference, categorie: d.categorie, faitsLe: versJour(d.dateFaits)!, creeLe: versJour(d.creeLe)!, demande: d.demande, etatProfessionnel: d.etatProfessionnel, relances: d.relances,
      niveau: d.niveauVerification, statut: d.statut, resolutionConfirmee: d.resolutionConfirmee, montant: d.montantPublic && d.montant !== null ? Number(d.montant) : null,
    })),
  };
}

/** Les jours où ces dossiers changeront de colonne sans que personne n'y touche. */
export const echeancesDossiers = (dossiers: DossierBrut[]): Jour[] => dossiers.flatMap((d) => [30, 31, 366, 731].map((n) => ajouterJours(versJour(d.creeLe)!, n)));

/** Le premier jour, après aujourd'hui, où la fiche devra être relue. */
export const prochaine = (jours: (Jour | null | undefined)[], aujourdhui: Jour): Jour | null => jours.filter((j): j is Jour => Boolean(j) && j! > aujourdhui).sort()[0] ?? null;

// ── Retraits ─────────────────────────────────────────────────────────────────

/** Qui dit qu'une société tient un site. Une vérification à la main se nomme ; son motif reste dans l'administration. */
export const sourceDuLien = (source: string, duSite: string): string => (source === "SITE" ? duSite : source === "RECOURS_FRANCE" ? "Vérifié par Recours France" : source);

/** Corrections décidées par une personne : elles passent devant l'import. */
export function corriger<T extends object>(ligne: T, corrections: Fait[], permis: readonly (keyof T & string)[]): T {
  const siennes = corrections.filter((c) => (permis as readonly string[]).includes(c.champ) && c.etat !== "RETIRE");
  return siennes.length === 0 ? ligne : { ...ligne, ...Object.fromEntries(siennes.map((c) => [c.champ, c.valeur])) };
}

/** Les restrictions d'une fiche, sous une forme comparable d'un jour à l'autre. */
export const masquesDe = (r: Pick<Restrictions, "adresse" | "champs">): string[] => [...(r.adresse ? ["adresse"] : []), ...[...r.champs].map((c) => `champ:${c}`)].sort();
export const champMasque = (r: Restrictions, champ: string): boolean => r.champs.has(champ);
