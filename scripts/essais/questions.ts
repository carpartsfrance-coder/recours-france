/**
 * Un exemple de chaque question que la machine laisse à une personne.
 *
 * Les questions sur les sites (vendeur, médiateur) et sur les enseignes naissent
 * toutes seules de la vitrine. Restent celles qui demandent une histoire : une
 * sanction publiée, un bilan faux, une correction et un contact à relire.
 */
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { dgccrf } from "../../src/lib/connecteurs/dgccrf";
import { rne } from "../../src/lib/connecteurs/rne";
import { poserCorrection, relireDecisions } from "../../src/lib/faits/corrections";
import { controlerContact } from "../../src/lib/faits/decisions";
import { csv, dossier, jsonl } from "./fichiers";
import { importerLignes, registreDe, S } from "./vitrine";

const COLONNES_DGCCRF = ["reference", "type", "entite", "siren", "objet", "portee", "date_decision", "date_publication", "fin_publication", "suites", "url"];
const DECISIONS = [{
  reference: "exemple-2026-01", type: "Injonction", entite: "Droguerie Exemple", siren: "", objet: "Délais de livraison annoncés et non tenus sur le site droguerie-exemple.fr", portee: "Mettre le site en conformité sous trois mois",
  date_decision: "2026-09-14", date_publication: "2026-10-02", fin_publication: "2027-10-02", suites: "", url: "https://www.economie.gouv.fr/dgccrf",
}];

/** Un bilan dont l'actif ne vaut pas le passif : ses montants ne sont pas publiables. */
const montant = (v: number) => String(v).padStart(15, "0");
const BILAN_FAUX = {
  id: "faux", dateCloture: "2025-12-31", dateDepot: "2026-06-10", typeBilan: "C", confidentiality: "Public",
  bilanSaisi: { bilan: {
    identite: { codeTypeBilan: "C", codeConfidentialite: "0", dateClotureExercice: "2025-12-31", dateDepot: "2026-06-10", dureeExerciceN: "12", codeDevise: "EUR", codeSaisie: "00" },
    detail: { pages: [
      { numero: 1, liasses: [{ code: "CO", m3: montant(900_000) }] }, { numero: 2, liasses: [{ code: "DL", m1: montant(300_000) }, { code: "EE", m1: montant(740_000) }] },
      { numero: 3, liasses: [{ code: "FJ", m3: montant(2_000_000) }, { code: "HN", m1: montant(60_000) }] },
    ] },
  } },
};

export async function poserQuestions(prisma: PrismaClient, maintenant: Date): Promise<void> {
  const d = dossier();
  await importerLignes(prisma, dgccrf, csv(path.join(d, "dgccrf.csv"), COLONNES_DGCCRF, DECISIONS), "2026-12-01");
  const r = registreDe(S.librairie, { capital: 20_000, activite: "Vente de livres", le: "2005-10-03" });
  await importerLignes(prisma, rne, jsonl(path.join(d, "bilan-faux.jsonl"), [{ ...r, pieces: { ...r.pieces, bilansSaisis: [BILAN_FAUX] } }]), "jour-2026-12-11");

  const il_y_a = (jours: number) => new Date(maintenant.getTime() - jours * 86_400_000);
  // Une correction posée il y a plus d'un an, un contact confirmé il y a six mois : la nuit les remet sur la table.
  await poserCorrection(prisma, { siren: S.petite, champ: "enseigne", saisie: "L’atelier de Guînes", motif: "Photo de la devanture envoyée par le gérant", auteur: "Camille Exemple", maintenant: il_y_a(380) });
  await poserCorrection(prisma, { siren: S.agence, champ: "adresseSiege", saisie: "14 cours des Essais, 13100 Aix-en-Provence", motif: "Vérifié au registre du commerce", urlSource: "https://data.inpi.fr", auteur: "Camille Exemple", maintenant: il_y_a(20) });
  const contact = await prisma.canalContact.findFirst({ where: { domaine: "lilas-exemple.fr", type: "EMAIL", remplaceLe: null } });
  if (contact) await controlerContact(prisma, { id: contact.id, decision: "confirmer", maintenant: il_y_a(170) });
  await relireDecisions(prisma, maintenant);
}
