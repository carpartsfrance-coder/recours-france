/**
 * Le lendemain de la vitrine : ce qu'une journée de nouveautés apporte.
 *
 * Trois choses changent, chacune par sa vraie source :
 * - « lilas-exemple.fr » est vendu : une société se crée (Sirene), la vente est
 *   publiée (BODACC), les mentions légales du site changent (robot) ;
 * - « Duo Sud Exemple » dépose ses comptes avec un an de retard (BODACC) ;
 * - deux sociétés déclarées fermées par erreur ne le sont plus (Sirene) : un
 *   artisan qualifié, et une droguerie dont la boutique affichait la fermeture.
 *
 * Tout le reste du site doit rester tel quel. Les dates sont comptées depuis
 * aujourd'hui, pour que la démonstration se rejoue à l'identique plus tard.
 */
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { importer } from "../../src/lib/collecte/import";
import { bodacc } from "../../src/lib/connecteurs/bodacc";
import { etablissementsJour, uniteLegalesJour } from "../../src/lib/connecteurs/sirene";
import { ajouterJours, versJour, type Jour } from "../../src/lib/dates";
import type { BilanVisite } from "../../src/lib/robot/enregistrer";
import { traiterDomaine } from "../../src/lib/robot/file";
import { servirFauxSites } from "./faux-sites";
import { COLONNES_ETABLISSEMENTS, COLONNES_UNITES, annonce, csv, dossier, jsonl } from "./fichiers";
import { rcs, sirenExemple, siteSimple } from "./sites-exemples";
import { ficheSirene, NANTES, S, VENTE_SIMPLE, contact, depot, etablissementsDe, uniteDe, type FicheSirene } from "./vitrine";

export const REPRISE = sirenExemple(130);
export const SITE_VENDU = "lilas-exemple.fr";
/** Les annonces sont numérotées loin de celles de la vitrine. */
const N_VENTE = 9_101, N_DEPOT = 9_102;

const jourDe = (maintenant: Date, avant: number): Jour => ajouterJours(versJour(maintenant)!, -avant);
const FERMEES_PAR_ERREUR = [S.toiture, S.droguerie];

/** Un essai peut remplacer l'import par le même, accidenté : coupé, puis repris. */
export type Importer = typeof importer;
type OptionsFlux = { /** Rejoue les mêmes fichiers tels quels. */ forcer?: boolean; importerLot?: Importer };

async function nouveautesSirene(prisma: PrismaClient, jour: Jour, fiches: { f: FicheSirene; unite?: Record<string, unknown> }[], avecLieux: boolean, { forcer = false, importerLot = importer }: OptionsFlux) {
  const d = dossier();
  const traite = `${jour}T10:00:00`;
  const lots = [(await importerLot(prisma, uniteLegalesJour, csv(path.join(d, "unites-jour.csv"), COLONNES_UNITES, fiches.map(({ f, unite }) => ({ ...uniteDe(f), dateDernierTraitementUniteLegale: traite, ...unite }))), { millesime: jour, forcer })).lot];
  if (avecLieux) lots.push((await importerLot(prisma, etablissementsJour, csv(path.join(d, "etablissements-jour.csv"), COLONNES_ETABLISSEMENTS, fiches.flatMap(({ f }) => etablissementsDe(f).map((e) => ({ ...e, dateDernierTraitementEtablissement: traite })))), { millesime: jour, forcer })).lot);
  return lots;
}

/** Quelques jours plus tôt : Sirene déclare fermées deux sociétés qui ne le sont pas. */
export const fermerParErreur = (prisma: PrismaClient, maintenant: Date) =>
  nouveautesSirene(prisma, jourDe(maintenant, 5), FERMEES_PAR_ERREUR.map((s) => ({ f: ficheSirene(s), unite: { etatAdministratifUniteLegale: "C", dateDebut: jourDe(maintenant, 6) } })), false, {});

/** Une société fait valoir son opposition auprès de l'Insee : le fichier du jour la masque. */
export const opposerDansSirene = (prisma: PrismaClient, maintenant: Date, siren: string) =>
  nouveautesSirene(prisma, jourDe(maintenant, 0), [{ f: ficheSirene(siren), unite: { statutDiffusionUniteLegale: "P", denominationUniteLegale: "[ND]" } }], false, {});

export type Arrivages = { lots: { source: string; lues: number; creees: number; modifiees: number }[]; visite: BilanVisite };

/** La journée de nouveautés. */
export async function appliquerSecondFlux(prisma: PrismaClient, maintenant: Date, o: OptionsFlux = {}): Promise<Arrivages> {
  const { forcer = false, importerLot = importer } = o;
  const [hier, venteLe] = [jourDe(maintenant, 1), jourDe(maintenant, 30)];
  const lots = await nouveautesSirene(prisma, hier, [
    ...FERMEES_PAR_ERREUR.map((s) => ({ f: ficheSirene(s), unite: { etatAdministratifUniteLegale: "A", dateDebut: ficheSirene(s).cree } })),
    { f: { siren: REPRISE, nom: "LILAS REPRISE EXEMPLE", naf: "47.91A", lieu: NANTES, cree: jourDe(maintenant, 60) } },
  ], true, o);

  const annonces = [
    annonce(N_VENTE, "vente", {
      de: REPRISE, denomination: "LILAS REPRISE EXEMPLE", dateparution: jourDe(maintenant, 12), acte: JSON.stringify({ vente: { categorieVente: "Achat d'un fonds" }, dateCommencementActivite: venteLe }),
      listeetablissements: JSON.stringify({ etablissement: { origineFonds: "Achat d'un fonds", enseigne: "LILAS", adresse: { ville: "Nantes" } } }),
      listeprecedentproprietaire: JSON.stringify({ personne: { "@typePersonne": "pm", denomination: "MAISON DES LILAS EXEMPLE", numeroImmatriculation: { numeroIdentification: S.lilas } } }),
    }),
    // Des comptes clos il y a deux ans, publiés cette semaine.
    depot(S.duo2, "DUO SUD EXEMPLE", N_DEPOT, jourDe(maintenant, 3), `${maintenant.getUTCFullYear() - 2}-12-31`),
  ];
  lots.push((await importerLot(prisma, bodacc, jsonl(path.join(dossier(), "bodacc-jour.jsonl"), annonces), { millesime: hier, forcer })).lot);

  const sites = siteSimple(SITE_VENDU, `<h2>Éditeur du site</h2><p>Le site est édité par ${rcs("LILAS REPRISE EXEMPLE", REPRISE, "Nantes")}.</p>`, `<p>Version en vigueur au 3 mars 2026.</p>${VENTE_SIMPLE("14 jours")}<h2>Médiation</h2><p>Médiateur de la consommation : Centre de médiation Exemple, www.mediation-exemple.fr</p>`, { "/contact": contact(SITE_VENDU) });
  const s = await servirFauxSites(sites);
  try {
    const v = await traiterDomaine(prisma, SITE_VENDU, { reseau: s.reseau, attendre: async () => undefined, maintenant });
    return { lots: lots.map((l) => ({ source: l.source, lues: l.lues, creees: l.creees, modifiees: l.modifiees })), visite: v.bilan! };
  } finally {
    await s.fermer();
  }
}
