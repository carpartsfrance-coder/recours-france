/**
 * Le catalogue des sources : qui publie, à quel rythme, et comment l'obtenir.
 *
 * Ajouter une source, c'est ajouter une ligne ici et un connecteur. Les
 * commandes, les tâches planifiées et l'écran d'administration lisent tous
 * cette liste.
 */
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { ajouterJours, versDate, type Jour } from "../dates";
import { variable } from "../sources/http";
import { etatDataFair, exporterDataFair } from "../collecte/datafair";
import type { Connecteur } from "../collecte/import";
import { lireJson, ressourceDataGouv, telecharger, type OptionsTelechargement } from "../collecte/telecharger";
import { bodacc, fenetreBodacc } from "./bodacc";
import { comptesPublies } from "./comptes";
import { dgccrf } from "./dgccrf";
import { mediateursOfficiels } from "./mediateurs";
import { rappelconso } from "./rappelconso";
import { COLONNES_RGE, rge } from "./rge";
import { rne } from "./rne";
import { aDemander, lireAuRegistre, rneConfigure } from "./rne-api";
import { COLONNES_SIGNALCONSO, signalconso } from "./signalconso";
import { etablissements, etablissementsJour, successions, uniteLegales, uniteLegalesJour } from "./sirene";
import { nouveautesSirene } from "./sirene-api";
import { anciensNoms, numerosDoubles } from "./sirene-historique";

export type Arrivage = {
  chemin: string;
  millesime: string;
  url: string | null;
  attendues: number | null;
  fenetre: { debut: Date; fin: Date } | null;
  /** Ce qu'une personne doit savoir : lecture arrêtée en route, quota atteint. */
  note?: string | null;
};
export type OptionsArrivage = {
  aujourdhui: Jour;
  dossier: string;
  depuis?: Jour | null;
  jusqua?: Jour | null;
  surProgression?: OptionsTelechargement["surProgression"];
};

export type Source = {
  connecteur: Connecteur<never>;
  editeur: string;
  licence: string;
  page: string;
  cadence: "quotidienne" | "hebdomadaire" | "mensuelle" | "trimestrielle";
  /** Au-delà, l'administration signale que la source n'a plus donné de nouvelles. */
  toleranceJours: number;
  /** Ce qu'il reste à vérifier sur le fichier réel avant la première écriture. */
  aConfirmer?: string;
  /** Renvoie les fichiers à importer, dans l'ordre. Vide : rien de neuf. */
  obtenir?(client: PrismaClient, o: OptionsArrivage): Promise<Arrivage[]>;
};

const jeuSirene = "base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret";

/** Vrai si ce fichier, dans cette version, a déjà été appliqué : inutile d'en reprendre deux gigaoctets. */
const dejaPris = async (client: PrismaClient, source: string, millesime: string) => (await client.lot.count({ where: { source, millesime, etat: "APPLIQUE", simulation: false } })) > 0;

/** Une source qui change chaque jour, mais qu'il suffit de reprendre de temps en temps. */
const tropTot = async (client: PrismaClient, source: string, jours: number) =>
  (await client.lot.count({ where: { source, etat: "APPLIQUE", simulation: false, finLe: { gt: new Date(Date.now() - jours * 86_400_000) } } })) > 0;

const stockSirene = (nom: string, source: string, motif: RegExp, jours?: number) => async (client: PrismaClient, o: OptionsArrivage): Promise<Arrivage[]> => {
  if (jours && (await tropTot(client, source, jours))) return [];
  const r = await ressourceDataGouv(jeuSirene, motif);
  const millesime = (r.modifieeLe ?? o.aujourdhui).slice(0, 10);
  if (await dejaPris(client, source, millesime)) return [];
  const extension = /\.zip($|\?)/i.test(r.url) ? "zip" : /\.gz($|\?)/i.test(r.url) ? "csv.gz" : "csv";
  const t = await telecharger(r.url, { dossier: path.join(o.dossier, "sirene", millesime), nom: `${nom}.${extension}`, taille: r.taille, sha1: r.sha1, sha256: r.sha256, surProgression: o.surProgression });
  return t.chemin ? [{ chemin: t.chemin, millesime, url: r.url, attendues: null, fenetre: null }] : [];
};

const joursSirene = (quoi: "siren" | "siret", nom: string) => async (client: PrismaClient, o: OptionsArrivage): Promise<Arrivage[]> => {
  const dernier = await client.lot.findFirst({ where: { source: nom, etat: "APPLIQUE" }, orderBy: { fenetreFin: "desc" }, select: { fenetreFin: true } });
  // Un jour de recouvrement : une mise à jour faite pendant l'import de la
  // veille ne doit pas passer entre deux fenêtres.
  const debut = o.depuis ?? ajouterJours(dernier?.fenetreFin?.toISOString().slice(0, 10) ?? o.aujourdhui, -1);
  const { chemin, attendues } = await nouveautesSirene(quoi, debut, path.join(o.dossier, "sirene-jour", o.aujourdhui));
  if (attendues === 0) return [];
  return [{ chemin, millesime: `jour-${o.aujourdhui}`, url: null, attendues, fenetre: { debut: versDate(debut), fin: versDate(o.aujourdhui) } }];
};

/** Interrogation d'un jeu Opendatasoft, avec le nombre de lignes annoncé par la source. */
export async function exporterJeu(base: string, dossier: string, nom: string, filtre: string | null, o: Pick<OptionsArrivage, "surProgression"> & { colonnes?: string[] } = {}) {
  const compte = new URL(`${base}/records`);
  compte.searchParams.set("limit", "0");
  if (filtre) compte.searchParams.set("where", filtre);
  const { total_count } = await lireJson<{ total_count: number }>(compte.toString());
  const u = new URL(`${base}/exports/jsonl`);
  if (filtre) u.searchParams.set("where", filtre);
  if (o.colonnes) u.searchParams.set("select", o.colonnes.join(","));
  u.searchParams.set("timezone", "Europe/Paris");
  if (total_count === 0) return { chemin: null, attendues: 0, url: u.toString() };
  const t = await telecharger(u.toString(), { dossier, nom: `${nom}.jsonl`, surProgression: o.surProgression });
  return { chemin: t.chemin, attendues: total_count, url: u.toString() };
}

/** Date et taille d'un jeu Opendatasoft, lues dans son catalogue avant de le télécharger. */
export async function etatJeu(base: string): Promise<{ le: string | null; lignes: number | null }> {
  type Meta = { metas?: { default?: { data_processed?: string | null; modified?: string | null; records_count?: number | null } } };
  const d = (await lireJson<Meta>(base)).metas?.default;
  return { le: (d?.data_processed ?? d?.modified ?? null)?.slice(0, 10) ?? null, lignes: d?.records_count ?? null };
}

/** Un jeu repris en entier : inutile de le télécharger s'il n'a pas changé depuis la dernière fois. */
const jeuEntier = (nom: string, base: () => string, { colonnes, jours }: { colonnes?: string[]; jours?: number } = {}) => async (client: PrismaClient, o: OptionsArrivage): Promise<Arrivage[]> => {
  if (jours && (await tropTot(client, nom, jours))) return [];
  const millesime = (await etatJeu(base())).le ?? o.aujourdhui;
  if (await dejaPris(client, nom, millesime)) return [];
  const r = await exporterJeu(base(), path.join(o.dossier, nom), millesime, null, { surProgression: o.surProgression, colonnes });
  return r.chemin ? [{ chemin: r.chemin, millesime, url: r.url, attendues: r.attendues, fenetre: null }] : [];
};

const baseBodacc = () => variable("BODACC_API_URL", "https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales");
const baseEconomie = (jeu: string) => `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/${jeu}`;

export const SOURCES: Record<string, Source> = {
  "sirene-unites": {
    connecteur: uniteLegales as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 45,
    page: "https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/",
    obtenir: stockSirene("unites-legales", "sirene-unites", /stock-?unite-?legale(?!.*historique)/i),
  },
  "sirene-etablissements": {
    connecteur: etablissements as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 45,
    page: "https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/",
    obtenir: stockSirene("etablissements", "sirene-etablissements", /stock-?etablissement(?!.*(historique|liens))/i),
  },
  "sirene-successions": {
    connecteur: successions as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 45,
    page: "https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/",
    obtenir: stockSirene("successions", "sirene-successions", /stock-?etablissement-?liens-?succession/i),
  },
  // Sept cents mégaoctets pour des noms qui ne changent plus : quatre fois l'an suffit.
  "sirene-historique": {
    connecteur: anciensNoms as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "trimestrielle", toleranceJours: 120,
    page: "https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/",
    aConfirmer: "noms des colonnes, repris de la description officielle", obtenir: stockSirene("historique", "sirene-historique", /stock-?unite-?legale-?historique/i, 85),
  },
  "sirene-doublons": {
    connecteur: numerosDoubles as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 60,
    page: "https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/",
    aConfirmer: "noms des colonnes, repris de la description officielle", obtenir: stockSirene("doublons", "sirene-doublons", /stock-?doublon/i),
  },
  "sirene-unites-jour": {
    connecteur: uniteLegalesJour as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "quotidienne", toleranceJours: 3,
    page: "https://portail-api.insee.fr/", aConfirmer: "clé SIRENE_API_KEY à créer (gratuite)", obtenir: joursSirene("siren", "sirene-unites-jour"),
  },
  "sirene-etablissements-jour": {
    connecteur: etablissementsJour as never, editeur: "Insee", licence: "Licence ouverte 2.0", cadence: "quotidienne", toleranceJours: 3,
    page: "https://portail-api.insee.fr/", aConfirmer: "clé SIRENE_API_KEY à créer (gratuite)", obtenir: joursSirene("siret", "sirene-etablissements-jour"),
  },
  bodacc: {
    connecteur: bodacc as never, editeur: "DILA", licence: "Licence ouverte 2.0", cadence: "quotidienne", toleranceJours: 5,
    page: "https://bodacc-datadila.opendatasoft.com/explore/dataset/annonces-commerciales/",
    async obtenir(client, o) {
      const f = o.depuis ? { debut: o.depuis, fin: o.jusqua ?? o.aujourdhui } : await fenetreBodacc(client, o.aujourdhui);
      const arrivages: Arrivage[] = [];
      // Par mois : une coupure pendant la reprise de vingt ans d'annonces ne
      // fait relire qu'un mois.
      for (let debut = f.debut; debut <= f.fin; ) {
        const finMois = ajouterJours(`${ajouterJours(`${debut.slice(0, 7)}-01`, 32).slice(0, 7)}-01`, -1);
        const fin = finMois < f.fin ? finMois : f.fin;
        const r = await exporterJeu(baseBodacc(), path.join(o.dossier, "bodacc"), `${debut}_${fin}`, `dateparution >= date'${debut}' AND dateparution <= date'${fin}'`, o);
        if (r.chemin) arrivages.push({ chemin: r.chemin, millesime: fin, url: r.url, attendues: r.attendues, fenetre: { debut: versDate(debut), fin: versDate(fin) } });
        debut = ajouterJours(fin, 1);
      }
      return arrivages;
    },
  },
  "comptes-inpi": {
    connecteur: comptesPublies as never, editeur: "INPI et Banque de France", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 60,
    page: "https://data.economie.gouv.fr/explore/dataset/ratios_inpi_bce/", aConfirmer: "noms des colonnes et codes de confidentialité",
    async obtenir(client, o) {
      const base = baseEconomie("ratios_inpi_bce");
      const jeu = await etatJeu(base);
      const millesime = jeu.le ?? o.aujourdhui;
      if (await dejaPris(client, "comptes-inpi", millesime)) return [];
      const url = `${base}/exports/csv?delimiter=%3B&list_separator=%2C&quote_all=false&with_bom=false`;
      const t = await telecharger(url, { dossier: path.join(o.dossier, "comptes", millesime), nom: "ratios.csv", surProgression: o.surProgression });
      return t.chemin ? [{ chemin: t.chemin, millesime, url, attendues: jeu.lignes, fenetre: null }] : [];
    },
  },
  rge: {
    connecteur: rge as never, editeur: "ADEME", licence: "Licence ouverte 2.0", cadence: "hebdomadaire", toleranceJours: 21,
    page: "https://data.ademe.fr/datasets/historique-rge", aConfirmer: "adresse du jeu et noms des colonnes, lus dans le programme qui le produit",
    async obtenir(client, o) {
      if (await tropTot(client, "rge", 6)) return [];
      const base = variable("RGE_DATASET_URL", "https://data.ademe.fr/data-fair/api/v1/datasets/historique-rge");
      const millesime = (await etatDataFair(base)).le ?? o.aujourdhui;
      if (await dejaPris(client, "rge", millesime)) return [];
      const r = await exporterDataFair(base, path.join(o.dossier, "rge"), millesime, { colonnes: COLONNES_RGE, tri: "siret", surProgression: o.surProgression });
      return r.chemin ? [{ chemin: r.chemin, millesime, url: r.url, attendues: r.attendues, fenetre: null }] : [];
    },
  },
  "mediateurs-cecmc": {
    connecteur: mediateursOfficiels as never, editeur: "CECMC, ministère de l’Économie", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 60,
    page: "https://data.economie.gouv.fr/explore/dataset/mediation-consommation-annuaire-des-mediateurs/", aConfirmer: "noms des colonnes",
    obtenir: jeuEntier("mediateurs-cecmc", () => variable("MEDIATEURS_DATASET_URL", baseEconomie("mediation-consommation-annuaire-des-mediateurs"))),
  },
  rne: {
    connecteur: rne as never, editeur: "INPI", licence: "Licence de réutilisation des données du RNE", cadence: "quotidienne", toleranceJours: 30,
    page: "https://data.inpi.fr/", aConfirmer: "compte gratuit à créer (INPI_USERNAME, INPI_PASSWORD) ; rubrique des noms de domaine et comptes simplifiés, non vus sur un vrai dépôt",
    async obtenir(client, o) {
      if (!rneConfigure()) throw new Error("INPI_USERNAME et INPI_PASSWORD absents : créer un compte gratuit sur data.inpi.fr");
      const sirens = await aDemander(client, Math.min(Number(process.env.RNE_PAR_NUIT) || 3_000, 4_800));
      if (sirens.length === 0) return [];
      const { chemin, lues, arret } = await lireAuRegistre(sirens, path.join(o.dossier, "rne"), o.aujourdhui, o);
      if (lues === 0) throw new Error(arret ?? "le registre n’a rien rendu");
      return [{ chemin, millesime: `jour-${o.aujourdhui}`, url: null, attendues: lues, fenetre: null, note: arret && `lecture arrêtée après ${lues} sociétés : ${arret}` }];
    },
  },
  rappelconso: {
    connecteur: rappelconso as never, editeur: "DGCCRF", licence: "Licence ouverte 2.0", cadence: "quotidienne", toleranceJours: 7,
    page: "https://www.data.gouv.fr/datasets/rappelconso-v2-rappels-de-produits/",
    aConfirmer: "noms des colonnes distributeurs, gtin et date de fin de procédure, et du jeu « gtin-espaces »",
    obtenir: jeuEntier("rappelconso", () => variable("RAPPELCONSO_DATASET_URL", baseEconomie("rappelconso-v2-gtin-espaces"))),
  },
  signalconso: {
    connecteur: signalconso as never, editeur: "DGCCRF", licence: "Licence ouverte 2.0", cadence: "mensuelle", toleranceJours: 75,
    page: "https://www.data.gouv.fr/datasets/signalconso", aConfirmer: "noms des colonnes et forme des sous-catégories",
    obtenir: jeuEntier("signalconso", () => variable("SIGNALCONSO_DATASET_URL", baseEconomie("signalconso")), { colonnes: COLONNES_SIGNALCONSO, jours: 27 }),
  },
  dgccrf: {
    connecteur: dgccrf as never, editeur: "DGCCRF", licence: "Informations publiques, chaque publication citée et liée", cadence: "mensuelle", toleranceJours: 45,
    page: "https://www.economie.gouv.fr/dgccrf/laction-de-la-dgccrf/injonctions-et-sanctions", aConfirmer: "aucun fichier public connu : liste tenue à la main, chaque décision validée par une personne",
  },
};

export const connecteurs = (): Connecteur<never>[] => Object.values(SOURCES).map((s) => s.connecteur);

/** Dossier de travail, hors du dépôt. */
export const DOSSIER_COLLECTE = process.env.COLLECTE_DOSSIER?.trim() || path.join(process.cwd(), ".collecte");

export async function ecrireLignes(chemin: string, lignes: Iterable<unknown>): Promise<void> {
  await mkdir(path.dirname(chemin), { recursive: true });
  const f = createWriteStream(chemin);
  for (const l of lignes) if (!f.write(`${JSON.stringify(l)}\n`)) await new Promise<void>((x) => { f.once("drain", () => x()); });
  await new Promise<void>((ok, ko) => { f.on("error", ko); f.end(() => ok()); });
}
