/**
 * Une vitrine de fiches très différentes, fabriquée par la vraie chaîne.
 *
 * Des fichiers officiels de synthèse passent par les imports, de faux sites sont
 * lus par le vrai robot, puis les fiches sont composées et décidées comme en
 * production. Chaque société illustre une situation : comptes riches, comptes
 * confidentiels, faillite, artisan qualifié, place de marché, commune, site qui
 * change de mains, vendeur incertain… Rien n'est réel : SIREN en « 00 », noms
 * suffixés « Exemple », adresses électroniques en « .invalid ».
 */
import path from "node:path";
import type { CategorieLitige, DemandeConsommateur, EtatProfessionnel, Prisma, PrismaClient, StatutSignalement } from "@prisma/client";
import { importer } from "../../src/lib/collecte/import";
import type { Connecteur } from "../../src/lib/collecte/import";
import { bodacc } from "../../src/lib/connecteurs/bodacc";
import { comptesPublies } from "../../src/lib/connecteurs/comptes";
import { mediateursOfficiels } from "../../src/lib/connecteurs/mediateurs";
import { rappelconso } from "../../src/lib/connecteurs/rappelconso";
import { rge } from "../../src/lib/connecteurs/rge";
import { rne } from "../../src/lib/connecteurs/rne";
import { signalconso } from "../../src/lib/connecteurs/signalconso";
import { etablissements, uniteLegales } from "../../src/lib/connecteurs/sirene";
import { anciensNoms, numerosDoubles } from "../../src/lib/connecteurs/sirene-historique";
import { traiterDomaine } from "../../src/lib/robot/file";
import { servirFauxSites, type FauxSites, type ServeurFaux } from "./faux-sites";
import { COLONNES_COMPTES, COLONNES_ETABLISSEMENTS, COLONNES_UNITES, annonce, csv, dossier, etablissement, jsonl, unite } from "./fichiers";
import { poserQuestions } from "./questions";
import { page, rcs, sirenExemple, sitePneus, siteSimple } from "./sites-exemples";

export const S = {
  pneus: sirenExemple(101), pneusLille: sirenExemple(102), lilas: sirenExemple(103), toiture: sirenExemple(104), meubles: sirenExemple(105), marche: sirenExemple(106), commune: sirenExemple(107), association: sirenExemple(108),
  coiffure: sirenExemple(109), electroAvant: sirenExemple(110), electroApres: sirenExemple(111), duo1: sirenExemple(112), duo2: sirenExemple(113), banque: sirenExemple(114), assurance: sirenExemple(115), energie: sirenExemple(116),
  telecom: sirenExemple(117), voyage: sirenExemple(118), formation: sirenExemple(119), agence: sirenExemple(120), garage: sirenExemple(121), petite: sirenExemple(122), ferme: sirenExemple(123), garageDouble: sirenExemple(124),
  droguerie: sirenExemple(125), librairie: sirenExemple(126), velosAvant: sirenExemple(127), velosApres: sirenExemple(128), hebergeur: sirenExemple(900001),
} as const;
const VOISINES = Array.from({ length: 44 }, (_, i) => sirenExemple(300 + i));

export type Lieu = { cp: string; ville: string; insee: string; voie?: string };
const AIX: Lieu = { cp: "13100", ville: "AIX-EN-PROVENCE", insee: "13001" }, LILLE: Lieu = { cp: "59000", ville: "LILLE", insee: "59350" }, LYON: Lieu = { cp: "69003", ville: "LYON", insee: "69383" }, GUINES: Lieu = { cp: "62340", ville: "GUINES", insee: "62397" };
export const NANTES: Lieu = { cp: "44000", ville: "NANTES", insee: "44109" };
const MARSEILLE: Lieu = { cp: "13008", ville: "MARSEILLE", insee: "13208" }, PARIS: Lieu = { cp: "75011", ville: "PARIS", insee: "75111" };
export type FicheSirene = { siren: string; nom: string; naf: string; lieu: Lieu; cat?: string; cree?: string; effectif?: string; enseigne?: string; unite?: Record<string, unknown>; autres?: { nic: string; lieu: Lieu; cree: string; enseigne?: string; ferme?: string; voie?: string }[] };

const SOCIETES: FicheSirene[] = [
  { siren: S.pneus, nom: "PNEUS EXEMPLE", naf: "45.32Z", lieu: AIX, cree: "1999-09-06", effectif: "22", autres: [{ nic: "00024", lieu: MARSEILLE, cree: "1999-09-06", ferme: "2011-03-31", voie: "DU PORT" }, { nic: "00040", lieu: LYON, cree: "2018-02-01", enseigne: "PNEUS EXEMPLE ENTREPOT" }] },
  { siren: S.pneusLille, nom: "PNEUS EXEMPLE", naf: "45.20A", lieu: LILLE, cree: "2019-05-02" },
  { siren: S.lilas, nom: "MAISON DES LILAS EXEMPLE", naf: "47.91A", lieu: NANTES, cree: "2016-03-14", effectif: "11", enseigne: "LILAS" },
  { siren: S.toiture, nom: "TOITURE ET ISOLATION EXEMPLE", naf: "43.91B", lieu: GUINES, cat: "5499", cree: "2008-06-02", autres: [{ nic: "00026", lieu: LILLE, cree: "2021-04-01", enseigne: "TOITURE EXEMPLE LILLE" }] },
  { siren: S.meubles, nom: "MEUBLES DU NORD EXEMPLE", naf: "47.59A", lieu: LILLE, cree: "2012-10-08", effectif: "12" },
  { siren: S.marche, nom: "GRAND MARCHE EXEMPLE", naf: "47.91B", lieu: PARIS, cree: "2010-01-11", effectif: "32" },
  { siren: S.commune, nom: "COMMUNE DE VILLE EXEMPLE", naf: "84.11Z", lieu: GUINES, cat: "7210", cree: "1900-01-01" },
  { siren: S.association, nom: "ASSOCIATION DES ESSAIS", naf: "94.99Z", lieu: AIX, cat: "9220", cree: "2004-01-15" },
  { siren: S.coiffure, nom: "SALON EXEMPLE", naf: "96.02A", lieu: GUINES, cat: "5499", cree: "2020-09-01" },
  { siren: S.electroAvant, nom: "ELECTRO ANCIEN EXEMPLE", naf: "47.43Z", lieu: LYON, cree: "2009-02-02" },
  { siren: S.electroApres, nom: "ELECTRO NOUVEAU EXEMPLE", naf: "47.43Z", lieu: LYON, cree: "2024-06-17" },
  { siren: S.duo1, nom: "DUO NORD EXEMPLE", naf: "47.91B", lieu: LILLE, cree: "2017-01-09" },
  { siren: S.duo2, nom: "DUO SUD EXEMPLE", naf: "47.91B", lieu: MARSEILLE, cree: "2018-01-08" },
  { siren: S.banque, nom: "BANQUE EXEMPLE", naf: "64.19Z", lieu: PARIS, cat: "5599", cree: "1985-01-02", effectif: "51" },
  { siren: S.assurance, nom: "ASSURANCE EXEMPLE", naf: "65.12Z", lieu: PARIS, cat: "5599", cree: "1978-01-02", effectif: "42" },
  { siren: S.energie, nom: "ENERGIE EXEMPLE", naf: "35.14Z", lieu: LYON, cree: "2015-07-01", effectif: "21" },
  { siren: S.telecom, nom: "TELECOM EXEMPLE", naf: "61.10Z", lieu: PARIS, cree: "2003-03-03", effectif: "41" },
  { siren: S.voyage, nom: "VOYAGES EXEMPLE", naf: "79.11Z", lieu: NANTES, cree: "2001-04-04" },
  { siren: S.formation, nom: "FORMATION EXEMPLE", naf: "85.59A", lieu: MARSEILLE, cree: "2014-05-05" },
  { siren: S.agence, nom: "AGENCE IMMOBILIERE EXEMPLE", naf: "68.31Z", lieu: AIX, cree: "2006-06-06" },
  { siren: S.garage, nom: "GARAGE EXEMPLE", naf: "45.20A", lieu: MARSEILLE, cat: "5499", cree: "1998-07-01" },
  { siren: S.petite, nom: "PETITE ENTREPRISE EXEMPLE", naf: "47.76Z", lieu: GUINES, cat: "5499", cree: "2022-02-14" },
  { siren: S.ferme, nom: "JOUETS FERMES EXEMPLE", naf: "47.65Z", lieu: NANTES, cree: "2011-05-09", unite: { etatAdministratifUniteLegale: "C", dateDebut: "2025-09-30" } },
  { siren: S.garageDouble, nom: "GARAGE EXEMPLE", naf: "45.20A", lieu: MARSEILLE, cat: "5499", cree: "2021-03-01", unite: { etatAdministratifUniteLegale: "C", dateDebut: "2022-01-31" } },
  // Celles-ci posent chacune une question que la machine n'a pas le droit de trancher.
  { siren: S.droguerie, nom: "DROGUERIE EXEMPLE", naf: "47.91A", lieu: LYON, cree: "2013-04-08" },
  { siren: S.librairie, nom: "LIBRAIRIE EXEMPLE", naf: "47.61Z", lieu: NANTES, cree: "2005-10-03" },
  { siren: S.velosAvant, nom: "VELOS EXEMPLE", naf: "47.64Z", lieu: LILLE, cree: "2010-03-15" },
  { siren: S.velosApres, nom: "CYCLES EXEMPLE", naf: "47.64Z", lieu: LILLE, cree: "2025-11-03" },
  ...VOISINES.map((siren, i): FicheSirene => ({ siren, nom: `PNEUS VOISINS ${String(i + 1).padStart(2, "0")}`, naf: "45.32Z", lieu: [AIX, LILLE, LYON, MARSEILLE, NANTES, PARIS][i % 6], cree: `${2000 + (i % 15)}-0${1 + (i % 9)}-15` })),
];

/** Une société de la vitrine, telle que Sirene la décrit. */
export const ficheSirene = (siren: string): FicheSirene => SOCIETES.find((f) => f.siren === siren)!;
const adresse = (l: Lieu, voie = "DES ESSAIS") => ({ libelleVoieEtablissement: l.voie ?? voie, codePostalEtablissement: l.cp, libelleCommuneEtablissement: l.ville, codeCommuneEtablissement: l.insee });
export const uniteDe = (f: FicheSirene) => unite(0, { siren: f.siren, denominationUniteLegale: f.nom, categorieJuridiqueUniteLegale: f.cat ?? "5710", activitePrincipaleUniteLegale: f.naf, activitePrincipaleNAF25UniteLegale: "", dateCreationUniteLegale: f.cree ?? "2015-03-02", trancheEffectifsUniteLegale: f.effectif ?? "NN", ...f.unite });
export function etablissementsDe(f: FicheSirene): Record<string, unknown>[] {
  const commun = { siren: f.siren, activitePrincipaleEtablissement: f.naf, activitePrincipaleNAF25Etablissement: "" };
  return [
    etablissement(0, "00016", { ...commun, siret: `${f.siren}00016`, ...adresse(f.lieu), dateCreationEtablissement: f.cree ?? "2015-03-02", enseigne1Etablissement: f.enseigne ?? "" }),
    ...(f.autres ?? []).map((a) => etablissement(0, a.nic, { ...commun, siret: `${f.siren}${a.nic}`, ...adresse(a.lieu, a.voie), etablissementSiege: "false", dateCreationEtablissement: a.cree, enseigne1Etablissement: a.enseigne ?? "", etatAdministratifEtablissement: a.ferme ? "F" : "A", dateDebut: a.ferme ?? a.cree })),
  ];
}

export const depot = (de: string, nom: string, numero: number, paru: string, cloture: string, plus = {}) => annonce(numero, "dpc", { de, denomination: nom, publicationavis: "C", dateparution: paru, depot: JSON.stringify({ dateCloture: cloture, typeDepot: "Comptes annuels et rapports", ...plus }) });
const jugement = (de: string, nom: string, numero: number, paru: string, nature: string, date: string, complementJugement = "") => annonce(numero, "collective", { de, denomination: nom, dateparution: paru, tribunal: "Tribunal de Commerce de Lille Métropole", jugement: JSON.stringify({ famille: "Jugement", nature, date, complementJugement }) });

/** Ce que le BODACC publie sur ces sociétés. La vente du site d'électroménager arrive à part, plus tard. */
export const ANNONCES: Record<string, unknown>[] = [
  depot(S.pneus, "PNEUS EXEMPLE", 801, "2026-06-28", "2025-12-31"),
  ...[2021, 2022, 2023, 2024].map((a, i) => depot(S.pneus, "PNEUS EXEMPLE", 700 + i, `${a + 1}-07-0${i + 2}`, `${a}-12-31`)),
  annonce(44, "modification", { de: S.pneus, denomination: "PNEUS EXEMPLE", publicationavis: "B", dateparution: "2011-04-12", modificationsgenerales: JSON.stringify({ descriptif: "Transfert du siège social" }) }),
  annonce(45, "modification", { de: S.pneus, denomination: "PNEUS EXEMPLE", publicationavis: "B", dateparution: "2017-09-05", modificationsgenerales: JSON.stringify({ descriptif: "Modification du capital" }) }),
  ...[2022, 2023, 2024, 2025].map((a, i) => depot(S.lilas, "MAISON DES LILAS EXEMPLE", 810 + i, `${a + 1}-07-1${i}`, `${a}-12-31`, { descriptif: "Les comptes annuels sont accompagnés d'une déclaration de confidentialité en application du premier alinéa de l'article L. 232-25 du code de commerce." })),
  jugement(S.meubles, "MEUBLES DU NORD EXEMPLE", 51, "2026-01-20", "Jugement d'ouverture d'une procédure de redressement judiciaire", "2026-01-12", "Mandataire judiciaire : SELARL Exemple Recours, 3 rue des Essais, 59000 Lille."),
  jugement(S.meubles, "MEUBLES DU NORD EXEMPLE", 52, "2026-11-24", "Jugement de conversion en liquidation judiciaire de la procédure de redressement judiciaire", "2026-11-16", "Liquidateur : SELARL Exemple Recours, 3 rue des Essais, 59000 Lille."),
  depot(S.duo1, "DUO NORD EXEMPLE", 830, "2026-07-20", "2025-12-31"),
  jugement(S.ferme, "JOUETS FERMES EXEMPLE", 55, "2024-02-14", "Jugement d'ouverture de liquidation judiciaire", "2024-02-05", "Liquidateur : SELARL Exemple Recours, 3 rue des Essais, 59000 Lille."),
  jugement(S.ferme, "JOUETS FERMES EXEMPLE", 56, "2025-10-08", "Jugement de clôture pour insuffisance d'actif", "2025-09-30"),
  jugement(S.voyage, "VOYAGES EXEMPLE", 61, "2015-03-10", "Jugement d'ouverture d'une procédure de sauvegarde", "2015-03-02"),
  jugement(S.voyage, "VOYAGES EXEMPLE", 62, "2018-04-10", "Jugement de clôture de la procédure pour extinction du passif", "2018-04-02"),
];
/** La cession qui explique le changement de vendeur, publiée après la première visite du site. */
export const VENTE = annonce(98, "vente", {
  de: S.electroApres, denomination: "ELECTRO NOUVEAU EXEMPLE", dateparution: "2026-06-16", acte: JSON.stringify({ vente: { categorieVente: "Achat d'un fonds" }, dateCommencementActivite: "2026-06-01" }),
  listeetablissements: JSON.stringify({ etablissement: { origineFonds: "Achat d'un fonds", enseigne: "ELECTRO EXEMPLE", adresse: { ville: "Lyon" } } }),
  listeprecedentproprietaire: JSON.stringify({ personne: { "@typePersonne": "pm", denomination: "ELECTRO ANCIEN EXEMPLE", numeroImmatriculation: { numeroIdentification: S.electroAvant } } }),
});

const compte = (siren: string, cloture: string, ca: number | null, rn: number | null, plus: Record<string, unknown> = {}) => ({ siren, date_cloture_exercice: cloture, chiffre_d_affaires: ca === null ? "" : Math.round(ca), resultat_net: rn === null ? "" : Math.round(rn), type_bilan: "C", confidentiality: "Public", ...plus });
const PNEUS_CA = [18.4, 19.9, 21.2, 22.6, 20.1, 24.8, 27.9, 28.6, 31.2], PNEUS_RN = [0.31, 0.44, 0.52, 0.2, -0.86, -0.12, 0.38, 0.61, 0.94];
export const COMPTES: Record<string, unknown>[] = [
  ...PNEUS_CA.map((ca, i) => compte(S.pneus, `${2016 + i}-12-31`, ca * 1e6, PNEUS_RN[i] * 1e6, { ebit: Math.round(PNEUS_RN[i] * 1.4e6), autonomie_financiere: 24 + i })),
  compte(S.pneus, "2024-12-31", 188e6, 4.1e6, { type_bilan: "K" }),
  ...VOISINES.flatMap((s, i) => [2022, 2023, 2024].map((a) => { const ca = (11 + (i * 7) % 34) * 1e6 * (1 + (a - 2022) * (0.01 * ((i % 9) - 2))); return compte(s, `${a}-12-31`, ca, ca * ((i % 13) - 3) * 0.004, { autonomie_financiere: 12 + ((i * 5) % 41) }); })),
  compte(S.toiture, "2023-09-30", 742_000, 31_000, { type_bilan: "S" }), compte(S.toiture, "2024-09-30", 803_500, 0, { type_bilan: "S" }),
  compte(S.meubles, "2023-12-31", 4_120_000, -96_000), compte(S.meubles, "2024-12-31", 3_480_000, -412_000),
  compte(S.electroApres, "2025-12-31", 1_960_000, 42_000),
  compte(S.energie, "2024-12-31", null, null, { confidentiality: "Partiellement confidentiel", autonomie_financiere: 31 }),
  compte(S.telecom, "2023-12-31", 912e6, 48e6), compte(S.telecom, "2024-12-31", 934e6, 51e6),
  compte(S.garage, "2017-12-31", 410_000, 12_000, { type_bilan: "S" }),
];

/** Les fichiers déjà importés, avec leur connecteur : un essai peut les reprendre pour les abîmer. */
export const FICHIERS: { connecteur: Connecteur<never>; fichier: string }[] = [];

export async function importerLignes<L>(prisma: PrismaClient, connecteur: Connecteur<L>, fichier: string, millesime: string) {
  FICHIERS.push({ connecteur: connecteur as unknown as Connecteur<never>, fichier });
  const { lot } = await importer(prisma, connecteur, fichier, { millesime, forcer: true });
  return lot;
}

/** Les fichiers officiels, par le vrai import. */
export async function importerVitrine(prisma: PrismaClient): Promise<void> {
  const d = dossier();
  const f = (n: string) => path.join(d, n);
  await importerLignes(prisma, uniteLegales, csv(f("unites.csv"), COLONNES_UNITES, SOCIETES.map(uniteDe).sort((a, b) => String(a.siren).localeCompare(String(b.siren)))), "2026-12");
  await importerLignes(prisma, etablissements, csv(f("etablissements.csv"), COLONNES_ETABLISSEMENTS, SOCIETES.flatMap(etablissementsDe).sort((a, b) => String(a.siret).localeCompare(String(b.siret)))), "2026-12");
  await importerLignes(prisma, bodacc, jsonl(f("bodacc.jsonl"), ANNONCES), "2026-12-01");
  await importerLignes(prisma, comptesPublies, csv(f("comptes.csv"), COLONNES_COMPTES, COMPTES), "2026-12");
  // Le bilan détaillé vient d'une autre source que les ratios publiés.
  for (let i = 0; i < PNEUS_CA.length; i++) {
    const ca = PNEUS_CA[i] * 1e6;
    await prisma.exerciceComptable.updateMany({ where: { siren: S.pneus, perimetre: "SOCIAL", dateCloture: new Date(`${2016 + i}-12-31`) }, data: { totalBilan: ca * 0.42, capitauxPropres: ca * 0.1 + i * 2e5, tresorerie: ca * 0.05 + (i % 3) * 3e5, dettesFinancieres: ca * 0.08 - i * 1.2e5 } });
  }
  await prisma.exerciceComptable.updateMany({ where: { siren: S.electroApres }, data: { dureeMois: 18 } });
}

const BOUTIQUES: [string, string][] = [["pneus-exemple.fr", S.pneus], ["lilas-exemple.fr", S.lilas], ["meubles-exemple.fr", S.meubles], ["marche-exemple.fr", S.marche], ["electro-exemple.fr", S.electroAvant], ["telecom-exemple.fr", S.telecom], ["droguerie-exemple.fr", S.droguerie], ["librairie-exemple.fr", S.librairie], ["velos-exemple.fr", S.velosAvant], ["ville-exemple.fr", S.commune]];
export const VENTE_SIMPLE = (retour: string) => `<h2>Droit de rétractation</h2><p>Vous disposez d’un délai de ${retour} à compter de la réception pour vous rétracter. Les frais de retour sont à la charge du client.</p><h2>Livraison</h2><p>Livraison sous 3 à 5 jours ouvrés.</p>
  <h2>Réclamations</h2><p>Écrivez au service client : Service clients, 8 rue des Essais, 44000 Nantes.</p>`;
export const contact = (domaine: string, plus = "") => page("Contact", `<h2>Service client</h2><p>Courriel : service.client@${domaine}</p><p>Téléphone : 02 40 00 00 04 (appel non surtaxé), du lundi au vendredi de 9h à 17h.</p>${plus}`);

const velos = (nom: string, siren: string): FauxSites => siteSimple("velos-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs(nom, siren)}.</p>`, VENTE_SIMPLE("14 jours"), { "/contact": contact("velos-exemple.fr") });
const mediation = (...noms: string[]) => `<h2>Médiation</h2>${noms.map((n) => `<p>En cas de litige, le client peut saisir le médiateur de la consommation suivant : ${n}.</p>`).join("")}`;

/** Les faux sites, tels qu'ils étaient à la première visite. */
export function sitesVitrine(): FauxSites {
  return {
    ...sitePneus({ domaine: "pneus-exemple.fr", nom: "PNEUS EXEMPLE", siren: S.pneus }),
    ...siteSimple("lilas-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("MAISON DES LILAS EXEMPLE", S.lilas, "Nantes")}.</p>`, `<p>Version en vigueur au 3 mars 2026.</p>${VENTE_SIMPLE("14 jours")}<h2>Médiation</h2><p>Médiateur de la consommation : Centre de médiation Exemple, www.mediation-exemple.fr</p>`, { "/contact": contact("lilas-exemple.fr") }),
    ...siteSimple("meubles-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("MEUBLES DU NORD EXEMPLE", S.meubles)}.</p>`, VENTE_SIMPLE("14 jours"), { "/contact": contact("meubles-exemple.fr") }),
    ...siteSimple("marche-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("GRAND MARCHE EXEMPLE", S.marche, "Paris")}.</p>`, `<p>La place de marché met en relation des vendeurs professionnels tiers et des acheteurs. Le contrat de vente est conclu directement entre le vendeur tiers et l’acheteur.</p>${VENTE_SIMPLE("14 jours")}`, { "/contact": contact("marche-exemple.fr") }),
    ...siteSimple("electro-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("ELECTRO ANCIEN EXEMPLE", S.electroAvant, "Lyon")}.</p>`, VENTE_SIMPLE("14 jours"), { "/contact": contact("electro-exemple.fr") }),
    ...siteSimple("duo-exemple.fr", `<h2>Éditeur du site</h2><p>Les ventes sont réalisées par le vendeur ${rcs("DUO NORD EXEMPLE", S.duo1)} ou par le vendeur ${rcs("DUO SUD EXEMPLE", S.duo2, "Marseille")}, selon votre région.</p>`, VENTE_SIMPLE("30 jours"), { "/contact": contact("duo-exemple.fr") }),
    ...siteSimple("telecom-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("TELECOM EXEMPLE", S.telecom, "Paris")}.</p>`, `<h2>Résiliation</h2><p>Vous pouvez résilier à tout moment, avec un préavis de 10 jours.</p><h2>Restitution du matériel</h2><p>Renvoyez la box à : Service retours, 9 rue des Essais, 75011 Paris.</p>`, {
      "/contact": contact("telecom-exemple.fr", `<p><a href="/resilier">Résilier votre contrat</a></p>`), "/resilier": page("Résilier votre contrat", `<form method="post" action="/x"><label for="a">Numéro de client *</label><input id="a"></form>`),
    }),
    ...siteSimple("droguerie-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("DROGUERIE EXEMPLE", S.droguerie, "Lyon")}.</p>`, `${VENTE_SIMPLE("14 jours")}${mediation("Centre de médiation Exemple")}`, {
      "/contact": contact("droguerie-exemple.fr", mediation("Médiateur du e-commerce de la FEVAD")),
    }),
    ...siteSimple("librairie-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("LIBRAIRIE EXEMPLE", S.librairie, "Nantes")}.</p>`, `${VENTE_SIMPLE("14 jours")}${mediation("Conciliation des libraires d’essai")}`, { "/contact": contact("librairie-exemple.fr") }),
    ...velos("VELOS EXEMPLE", S.velosAvant),
    ...siteSimple("ville-exemple.fr", `<h2>Éditeur du site</h2><p>Commune de Ville Exemple, SIREN ${S.commune.replace(/(\d{3})(?=\d)/g, "$1 ")}. Directeur de la publication : le maire.</p>`, "", { "/contact": page("Mairie", `<p>Accueil de la mairie : accueil@ville-exemple.fr</p>`) }),
  };
}

export async function ouvrirSites(): Promise<ServeurFaux> {
  return servirFauxSites(sitesVitrine());
}

/** Deux passages du robot : avant et après la reprise du site d'électroménager. */
export async function visiterVitrine(prisma: PrismaClient, maintenant: Date, s: ServeurFaux): Promise<void> {
  const passage = (domaine: string, jours: number) => traiterDomaine(prisma, domaine, { reseau: s.reseau, attendre: async () => undefined, maintenant: new Date(maintenant.getTime() - jours * 86_400_000) });
  await passage("electro-exemple.fr", 300);
  await passage("velos-exemple.fr", 40);
  await importerLignes(prisma, bodacc, jsonl(path.join(dossier(), "vente.jsonl"), [VENTE]), "2026-06-16");
  Object.assign(s.sites, siteSimple("electro-exemple.fr", `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("ELECTRO NOUVEAU EXEMPLE", S.electroApres, "Lyon")}.</p>`, VENTE_SIMPLE("14 jours"), { "/contact": contact("electro-exemple.fr") }), velos("CYCLES EXEMPLE", S.velosApres));
  for (const d of [...BOUTIQUES.map(([d]) => d), "duo-exemple.fr"]) await passage(d, 6);
}

const CATEGORIES: CategorieLitige[] = ["LIVRAISON", "LIVRAISON", "REMBOURSEMENT", "SAV", "GARANTIE"];
const DEMANDES: DemandeConsommateur[] = ["REMBOURSEMENT_INTEGRAL", "LIVRAISON", "REMBOURSEMENT_PARTIEL", "REPARATION"];
const ETATS: EtatProfessionnel[] = ["AUCUNE_REPONSE", "REPONSE_SANS_SOLUTION", "SOLUTION_PARTIELLE", "PROMESSE_NON_TENUE", "REPONSE_SANS_SOLUTION"];

/** Des dossiers de synthèse : beaucoup pour l'un, un seul pour l'autre, aucun ailleurs. */
export async function deposerDossiers(prisma: PrismaClient, maintenant: Date): Promise<void> {
  const [societes, boutiques] = [new Map((await prisma.entreprise.findMany({ where: { siren: { in: Object.values(S) } }, select: { id: true, siren: true } })).map((e) => [e.siren, e.id])), new Map((await prisma.boutique.findMany({ select: { id: true, domaine: true } })).map((b) => [b.domaine, b.id]))];
  const jour = (n: number) => new Date(maintenant.getTime() - n * 86_400_000);
  let n = 0;
  const creer = (siren: string, domaine: string | null, il_y_a: number, plus: Partial<Prisma.SignalementUncheckedCreateInput> = {}) => {
    const k = n++;
    const resolu = k % 4 === 1;
    const etat = ETATS[k % ETATS.length];
    const statut: StatutSignalement = resolu ? "RESOLU_CONFIRME" : k % 7 === 3 ? "NON_RESOLU" : etat === "AUCUNE_REPONSE" ? "EN_COURS" : "REPONSE_DECLAREE";
    return prisma.signalement.create({
      data: {
        reference: `RF-${jour(il_y_a).toISOString().slice(0, 7)}-9${String(k).padStart(4, "0")}`, entrepriseId: societes.get(siren), boutiqueId: domaine ? boutiques.get(domaine) : null, categorie: CATEGORIES[k % CATEGORIES.length], demande: DEMANDES[k % DEMANDES.length],
        etatProfessionnel: etat, relances: 1 + (k % 3), contactPrealable: k % 6 === 5 ? "TELEPHONE" : "ECRIT", dateFaits: jour(il_y_a + 12), creeLe: jour(il_y_a), montant: 89 + 41 * (k % 9), montantPublic: k % 3 !== 0, email: `personne-fictive-${k}@dossier.invalid`,
        niveauVerification: k % 3 === 0 ? "PIECE_EXAMINEE" : k % 3 === 1 ? "PIECE_DEPOSEE" : "DECLARE", statut, moderation: "PUBLIE", certifie: true, consentement: true,
        ...(etat === "AUCUNE_REPONSE" ? {} : { reponseDeclaree: true, reponseDeclareeLe: jour(Math.max(0, il_y_a - 6 - (k % 25))) }), ...(resolu ? { resolutionConfirmee: true, resolutionConfirmeeLe: jour(Math.max(0, il_y_a - 21 - (k % 30))) } : {}), ...plus,
      },
    });
  };
  for (let i = 0; i < 34; i++) await creer(S.pneus, "pneus-exemple.fr", 5 + i * 10);
  for (let i = 0; i < 22; i++) await creer(S.pneus, "pneus-exemple.fr", 370 + i * 15);
  await creer(S.meubles, "meubles-exemple.fr", 40, { statut: "EN_COURS", etatProfessionnel: "AUCUNE_REPONSE", reponseDeclaree: false, reponseDeclareeLe: null, resolutionConfirmee: false, resolutionConfirmeeLe: null });
  await creer(S.electroAvant, "electro-exemple.fr", 320);
}

/** La liste officielle : un vrai fichier en compte une centaine, il en faut assez pour que l'import la croie entière. */
const MEDIATEURS = [
  { mediateur: "Médiateur du e-commerce de la FEVAD", url: "https://www.mediateur-exemple.fr", libelle_secteur: "Vente à distance", categorie: "Commerce" },
  { mediateur: "Centre de médiation Exemple", url: "https://www.mediation-exemple.fr", libelle_secteur: "Tous secteurs", categorie: "Services" },
  ...Array.from({ length: 24 }, (_, i) => ({ mediateur: `Médiateur d’essai ${String(i + 1).padStart(2, "0")}`, url: `https://mediateur-${i + 1}.exemple.fr`, libelle_secteur: "Autres services", categorie: "Services" })),
];

const QUALIFICATIONS: [string, string, string, string, string][] = [
  ["00016", "3811", "Couverture ardoise et tuile", "Isolation des combles perdus", "2027-05-31"],
  ["00016", "7131", "Isolation thermique par l’intérieur", "Isolation des rampants de toiture", "2027-05-31"],
  ["00026", "7131", "Isolation thermique par l’intérieur", "Isolation des combles perdus", "2026-09-30"],
];
const rgeDe = (siren: string, [nic, code, nom, domaine, au]: [string, string, string, string, string]) => ({
  siret: `${siren}${nic}`, organisme: "qualibat", code_qualification: code, nom_qualification: `${nom} (${code})`, domaine, particulier: true, date_debut: "2023-06-01", date_fin: null, lien_date_debut: "2023-06-01", lien_date_fin: au,
  url_qualification: "https://www.qualibat.com/certificat-exemple", site_internet: null,
});

const RAPPELS = [
  { numero_fiche: "2026-10-0412", libelle: "Cric hydraulique 2 tonnes", marque_produit: "Levage Exemple", modeles_ou_references: "LE-2T, vendu de mars à août 2026", motif_rappel: "Le bras peut céder sous la charge.", risques_encourus: "Blessures", distributeurs: "www.pneus-exemple.fr", date_publication: "2026-10-14", date_de_fin_de_la_procedure_de_rappel: "2027-04-14" },
  { numero_fiche: "2026-05-0188", libelle: "Coussin chauffant pour siège", marque_produit: "Confort Exemple", modeles_ou_references: "CE-12V", motif_rappel: "Échauffement anormal.", risques_encourus: "Brûlures, incendie", distributeurs: "Vendu en ligne sur lilas-exemple.fr et en magasin", date_publication: "2026-05-20", date_de_fin_de_la_procedure_de_rappel: "2026-11-20" },
  ...Array.from({ length: 30 }, (_, i) => ({ numero_fiche: `2024-01-${String(i + 1).padStart(4, "0")}`, libelle: "Produit d’essai", marque_produit: "Exemple", modeles_ou_references: "", motif_rappel: "Défaut", risques_encourus: "Autres", distributeurs: "Grossistes", date_publication: "2024-01-10", date_de_fin_de_la_procedure_de_rappel: "2024-04-10" })),
  ...Array.from({ length: 6 }, (_, i) => ({ numero_fiche: `2026-0${i + 2}-0777`, libelle: `Peinture d’essai ${i + 1}`, marque_produit: "Exemple", modeles_ou_references: "", motif_rappel: "Étiquetage incomplet", risques_encourus: "Irritation", distributeurs: "Magasins Droguerie Exemple", date_publication: `2026-0${i + 2}-15`, date_de_fin_de_la_procedure_de_rappel: `2026-1${i % 3}-15` })),
].map((r) => ({ numero_version: 1, categorie_produit: "automobiles et moyens de déplacement", sous_categorie_produit: "Accessoires", identification_produits: [], conduites_a_tenir_par_le_consommateur: "Ne plus utiliser le produit|Contacter le point de vente|Demander le remboursement", lien_vers_la_fiche_rappel: `https://rappel.conso.gouv.fr/fiche-rappel/${r.numero_fiche}/Interne`, informations_complementaires_publiques: null, ...r }));

/** Ce que le registre national répond pour une société : la même forme que son interface. */
export const registreDe = (siren: string, o: { capital?: number; variable?: boolean; activite: string; nom?: string; site?: string; le: string; actes?: { id: string; le: string; type: string; decision?: string }[] }) => ({
  luLe: "2026-12-10", siren, updatedAt: "2026-11-02T10:00:00+01:00",
  formality: {
    siren, diffusionINSEE: "O", formeJuridique: "5710", typePersonne: "M",
    content: {
      natureCreation: { dateCreation: o.le }, registreAnterieur: { rncs: { estPresent: true, dateImmatriculation: o.le } },
      personneMorale: {
        identite: { entreprise: { formeJuridique: "5710" }, description: { ...(o.capital ? { montantCapital: o.capital, deviseCapital: "EUR" } : {}), capitalVariable: o.variable ?? false } },
        etablissementPrincipal: { descriptionEtablissement: { siret: `${siren}00016`, ...(o.nom ? { nomCommercial: o.nom } : {}) }, activites: [{ indicateurPrincipal: true, descriptionDetaillee: o.activite }], ...(o.site ? { nomsDeDomaine: [{ nomDomaine: o.site }] } : {}) },
      },
    },
  },
  pieces: { actes: (o.actes ?? []).map((a) => ({ id: a.id, dateDepot: a.le, nomDocument: "x", typeRdd: [{ typeActe: a.type, decision: a.decision }], confidentiality: "Public" })), bilans: [], bilansSaisis: [] },
});
const REGISTRE = [
  registreDe(S.pneus, { capital: 1_250_000, activite: "Vente de pneus et d’accessoires, sur internet et en agence", nom: "Pneus Exemple", site: "https://www.pneus-exemple.fr", le: "1999-09-06", actes: [{ id: "a1", le: "2017-08-30", type: "Procès-verbal d'assemblée générale extraordinaire", decision: "Augmentation du capital social" }] }),
  registreDe(S.lilas, { capital: 80_000, variable: true, activite: "Vente en ligne de linge de maison", le: "2016-03-14" }),
  registreDe(S.petite, { activite: "Réparation et vente de bicyclettes d’occasion", nom: "L’atelier de Guînes", le: "2022-02-14" }),
];

const COLONNES_HISTORIQUE = ["siren", "dateFin", "dateDebut", "etatAdministratifUniteLegale", "nomUniteLegale", "denominationUniteLegale"];
/** Une agence qui a changé de nom l'an dernier : la facture d'un client porte peut-être encore l'ancien. */
const HISTORIQUE = [
  { siren: S.agence, denominationUniteLegale: "CABINET DU COURS EXEMPLE", dateDebut: "2006-06-06", dateFin: "2025-02-28", etatAdministratifUniteLegale: "A" },
  { siren: S.agence, denominationUniteLegale: "AGENCE IMMOBILIERE EXEMPLE", dateDebut: "2025-03-01", dateFin: "", etatAdministratifUniteLegale: "A" },
  { siren: S.garage, denominationUniteLegale: "GARAGE EXEMPLE", dateDebut: "1998-07-01", dateFin: "", etatAdministratifUniteLegale: "A" },
];

/** Deux ans de signalements d'achat à distance, sans une seule entreprise nommée. */
function tendances(maintenant: Date): Record<string, unknown>[] {
  const l: Record<string, unknown>[] = [];
  for (let k = 25; k >= 1; k--) {
    const mois = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() - k, 15)).toISOString().slice(0, 10);
    for (let i = 0; i < 20 + (25 - k) % 7; i++) l.push({ id: `00000000-0000-4000-8000-${String(l.length + 1).padStart(12, "0")}`, creationdate: `${mois}T10:00:00+01:00`, category: "AchatInternet", subcategories: JSON.stringify([i % 3 ? "Commande jamais reçue" : "Remboursement refusé", "Le site ne répond plus"]), dep_code: "13", signalement_transmis: 1, signalement_reponse: i % 3 === 0 ? 1 : 0 });
  }
  return l;
}

/**
 * Les autres sources, chacune par son vrai connecteur. À passer après les
 * sociétés : un fait sur un SIREN inconnu n'a pas de fiche à refaire.
 */
export async function importerAutresSources(prisma: PrismaClient, maintenant: Date): Promise<void> {
  const d = dossier();
  const f = (n: string) => path.join(d, n);
  await importerLignes(prisma, rge, jsonl(f("rge.jsonl"), [...QUALIFICATIONS.map((q) => rgeDe(S.toiture, q)), ...VOISINES.slice(0, 8).map((s) => rgeDe(s, ["00016", "9999", "Pose d’essai", "Travaux d’essai", "2027-01-31"]))]), "2026-12-05");
  await importerLignes(prisma, rne, jsonl(f("rne.jsonl"), REGISTRE), "jour-2026-12-10");
  await importerLignes(prisma, anciensNoms, csv(f("historique.csv"), COLONNES_HISTORIQUE, HISTORIQUE), "2026-12");
  await importerLignes(prisma, numerosDoubles, csv(f("doublons.csv"), ["siren", "sirenDoublon", "dateDernierTraitementDoublon"], [{ siren: S.garage, sirenDoublon: S.garageDouble, dateDernierTraitementDoublon: "2026-10-01T00:00:00" }]), "2026-12");
  await importerLignes(prisma, signalconso, jsonl(f("signalconso.jsonl"), tendances(maintenant)), "2026-12-01");
}

/** Les rappels citent des sites : ils passent quand le robot a dit à qui est chaque site. */
export async function importerRappels(prisma: PrismaClient): Promise<void> {
  await importerLignes(prisma, rappelconso, jsonl(path.join(dossier(), "rappels.jsonl"), RAPPELS), "2026-12-12");
}

/** La liste officielle des médiateurs d'abord : c'est elle qui permet de reconnaître un nom lu sur un site. */
export async function completerVitrine(prisma: PrismaClient): Promise<void> {
  await importerLignes(prisma, mediateursOfficiels, jsonl(path.join(dossier(), "mediateurs.jsonl"), MEDIATEURS), "2026-12-01");
}

/** Les rattachements tels qu'ils étaient avant le robot : des pistes. */
export async function rattacherVitrine(prisma: PrismaClient): Promise<void> {
  const ids = new Map((await prisma.entreprise.findMany({ where: { siren: { in: BOUTIQUES.map(([, s]) => s) } }, select: { id: true, siren: true } })).map((e) => [e.siren, e.id]));
  const salon = (await prisma.entreprise.findUnique({ where: { siren: S.coiffure }, select: { id: true } }))?.id ?? null;
  const ligne = (domaine: string, entrepriseId: string | null, rattachementSource: string | null) => ({ domaine, nom: domaine.split(".")[0].replace(/-/g, " ").replace(/\b./g, (c) => c.toUpperCase()), slug: domaine.replace(/[^a-z0-9]+/g, "-"), entrepriseId, rattachementSource });
  await prisma.boutique.createMany({
    data: [
      ...[...BOUTIQUES, ["duo-exemple.fr", ""] as [string, string]].map(([domaine, siren]) => ligne(domaine, ids.get(siren) ?? null, siren ? "import" : null)),
      // Une piste que rien ne confirme, et un site dont on ne sait rien : la plupart des boutiques en sont là.
      ligne("piste-exemple.fr", salon, "wikidata"), ligne("inconnue-exemple.fr", null, null),
    ],
    skipDuplicates: true,
  });
}

export async function poserVitrine(prisma: PrismaClient, maintenant = new Date()): Promise<void> {
  await completerVitrine(prisma);
  await importerVitrine(prisma);
  await importerAutresSources(prisma, maintenant);
  await rattacherVitrine(prisma);
  const s = await ouvrirSites();
  try { await visiterVitrine(prisma, maintenant, s); } finally { await s.fermer(); }
  await importerRappels(prisma);
  await deposerDossiers(prisma, maintenant);
  await poserQuestions(prisma, maintenant);
}
