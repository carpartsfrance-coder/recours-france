/** Des fiches de laboratoire : une société complète mais sans histoire, à laquelle chaque essai ajoute un seul fait. */
import type { Fait, RelationActeur, VersionCgv } from "@prisma/client";
import { LIBRE } from "../../src/lib/faits/retraits";
import type { AnnonceBrute, DonneesBoutique, DonneesEntreprise, DossierBrut, SocieteCitee } from "../../src/lib/publication/charger";

export const MAINTENANT = new Date("2026-12-20T08:00:00Z");
export const j = (jour: string): Date => new Date(`${jour}T00:00:00Z`);
export const SIREN = "001000009";

export const societe = (siren: string, plus: Partial<SocieteCitee> = {}): SocieteCitee => ({ siren, denomination: `SOCIETE ${siren.slice(-3)}`, enseigne: null, slug: `societe-${siren}`, commune: "LYON", active: true, cesseeLe: null, categorieJuridique: "5710", vueLe: null, retiree: false, ...plus });

export function entreprise(plus: Partial<DonneesEntreprise> = {}, champs: Partial<DonneesEntreprise["e"]> = {}): DonneesEntreprise {
  return {
    e: {
      id: "e1", slug: `atelier-du-port-${SIREN}`, siren: SIREN, siretSiege: `${SIREN}00012`, denomination: "ATELIER DU PORT", enseigne: null, sigle: null, formeJuridique: null, categorieJuridique: "5710", naf: "45.32Z", nafLibelle: null, nafNomenclature: "NAFRev2", naf25: null,
      secteur: "automobile", dateImmatriculation: j("2009-04-01"), dateCessation: null, capital: null, devise: "EUR", trancheEffectif: "11", anneeEffectif: 2024, numeroTva: null, greffe: null, adresseSiege: "12 QUAI DES LICES", codePostal: "13400", commune: "AUBAGNE", communeSlug: "aubagne", departement: "13",
      etatAdministratif: "ACTIVE", nombreEtablissements: 1, nombreEtablissementsOuverts: 1, urlCgv: null, mediationDeclaree: null, mediateur: null, mediateurAdhesionDepuis: null, syncSirene: j("2026-12-01"), sireneTraiteLe: j("2026-11-28"), syncBodacc: null, boutiques: [], statutDiffusion: "O", ...champs,
    } as unknown as DonneesEntreprise["e"],
    restrictions: LIBRE, origine: { signalements: 0, decisions: 0, comptes: 0, evenements: 0, rattachee: true },
    etablissements: [], siretsMasques: new Set(), exercices: [], anciensComptes: [], annonces: [], anciensEvenements: [], procedures: [], relations: [], canaux: [], designations: [], faitsDesSites: [], faitsDuRegistre: [], corrections: [], enControle: [],
    qualifications: [], rappels: [], decisions: [], sanctions: [], dossiers: [], groupes: [], homonymes: [], boutiques: new Map(), societes: new Map(), sourcesLe: new Map(), ...plus,
  };
}

export function boutique(plus: Partial<DonneesBoutique> = {}, champs: Partial<DonneesBoutique["b"]> = {}): DonneesBoutique {
  return {
    b: { id: "b1", domaine: "atelier-du-port.fr", nom: "Atelier Du Port", slug: "atelier-du-port-fr", entrepriseId: null, entreprise: null, rattachementSource: null, rattachementLe: null, derniereActivite: null, vues: 0, creeLe: j("2026-01-01"), majLe: j("2026-01-01"), ...champs } as unknown as DonneesBoutique["b"],
    restrictions: LIBRE, origine: { signalements: 0, decisions: 0, comptes: 0, evenements: 0, rattachee: false },
    relations: [], canaux: [], designations: [], conditions: [], faits: [], enControle: [], rappels: [], cessions: [], procedures: [], dossiers: [], societes: new Map(), sourcesLe: new Map(), ...plus,
  };
}

export const relation = (deCle: string, versCle: string, plus: Partial<RelationActeur> = {}): RelationActeur => ({
  id: `${deCle}-${versCle}-${plus.role ?? "VENDEUR"}`, deType: "DOMAINE", deCle, role: "VENDEUR", versType: "ENTREPRISE", versCle, perimetre: "", du: null, au: null, etat: "CONFIRMEE", source: "SITE", sourceRef: deCle, urlSource: `https://${deCle}/mentions-legales`,
  preuve: "Mentions légales : RCS", extracteur: "regles-1", collecteLe: j("2026-10-01"), verifieLe: j("2026-12-10"), lotId: null, ...plus,
});

export const canal = (domaine: string, plus: object = {}): DonneesEntreprise["canaux"][number] => ({
  id: "c1", domaine, siren: SIREN, service: "tous", destinataires: "PARTICULIERS", type: "FORMULAIRE", motifs: [], valeur: `https://${domaine}/contact`, libelle: null, horaires: null, cout: null, justificatifs: [], piecesJointes: null, etapes: [], delaiAnnonce: null, documentId: null,
  urlSource: `https://${domaine}/contact`, preuve: "Formulaire de contact", versionDu: null, extracteur: "regles-1", etat: "CONNU", controle: "AUTOMATIQUE", collecteLe: j("2026-10-01"), verifieLe: j("2026-12-10"), echeanceLe: j("2027-04-10"), remplaceLe: null, lotId: null, ...plus,
}) as DonneesEntreprise["canaux"][number];

/** Un document de vente relevé sur le site, avec les règles qu'on y a lues. */
export const conditions = (url: string, plus: Partial<VersionCgv> = {}): VersionCgv => ({
  id: url, domaine: "atelier-du-port.fr", siren: null, type: "CGV", destinataires: "INCONNU", versionDu: null, documentId: null, url, empreinte: url, regles: {}, extracteur: "regles-1", etat: "CONNU", controle: "AUTOMATIQUE",
  collecteLe: j("2026-10-01"), verifieLe: j("2026-12-10"), remplaceLe: null, lotId: null, ...plus,
});
export const regle = (valeur: string | number, unite: string | null = null) => ({ valeur, unite, preuve: { texte: `« ${valeur} »`, repere: "Article 5", url: "" } });

export const fait = (domaine: string, champ: string, valeur: unknown): Fait => ({ id: champ, sujetType: "DOMAINE", sujetCle: domaine, champ, perimetre: "", valeur, unite: null, etat: "CONNU", source: "SITE", sourceRef: domaine, urlSource: `https://${domaine}/cgv`, preuve: "Article 7", extracteur: "regles-1", controle: "AUTOMATIQUE", collecteLe: j("2026-10-01"), verifieLe: j("2026-12-10"), remplaceLe: null }) as unknown as Fait;

export const exercice = (cloture: string, valeurs: object = {}, plus: object = {}): DonneesEntreprise["exercices"][number] => ({
  id: cloture, siren: SIREN, dateCloture: j(cloture), perimetre: "SOCIAL", typeBilan: "COMPLET", dureeMois: 12, devise: "EUR", confidentialite: "PUBLIC", depotLe: null, publicationLe: null, depotReference: null, depotUrl: null, depotAnnule: false,
  chiffreAffaires: null, margeBrute: null, ebe: null, resultatExploitation: null, resultatNet: null, totalBilan: null, capitauxPropres: null, tresorerie: null, stocks: null, creancesClients: null, dettesFinancieres: null, dettesFournisseurs: null, bfr: null, caf: null, ratios: null,
  sourceMontants: Object.keys(valeurs).length ? "INPI" : null, montantsRef: null, montantsLe: Object.keys(valeurs).length ? j("2026-11-01") : null, version: 1, ...valeurs, ...plus,
}) as unknown as DonneesEntreprise["exercices"][number];

export const annonce = (id: string, famille: string, jour: string, contenu: object = {}, plus: object = {}): AnnonceBrute => ({
  siren: SIREN, role: "CONCERNE", id, bulletin: id[0], numero: Number(id.split("-")[2]), datePublication: j(jour), typeAvis: "INITIAL", famille, nature: null, dateEffet: null, tribunal: null, viseId: null, contenu: { titre: famille, ...contenu }, etat: "ACTIVE", url: `https://www.bodacc.fr/${id}`, ...plus,
}) as AnnonceBrute;

let n = 0;
export const dossier = (jour: string, plus: Partial<DossierBrut> = {}): DossierBrut => ({
  reference: `RF-${String(++n).padStart(5, "0")}`, categorie: "LIVRAISON", demande: "REMBOURSEMENT_INTEGRAL", etatProfessionnel: "AUCUNE_REPONSE", relances: 2, dateFaits: j(jour), creeLe: j(jour), closLe: null, niveauVerification: "DECLARE", statut: "EN_COURS", contactPrealable: "ECRIT",
  reponseDeclaree: false, reponseDeclareeLe: null, resolutionConfirmee: false, resolutionConfirmeeLe: null, montant: null, montantPublic: true, email: `personne-${n}@dossier.invalid`, ...plus,
}) as DossierBrut;
