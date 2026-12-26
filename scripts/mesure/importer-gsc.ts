/**
 * Importer un fichier exporté à la main depuis la Search Console.
 *
 *   npm run mesure:importer-gsc -- Pages.csv --du=2026-09-01 --au=2026-11-30     Performances, onglet Pages
 *   npm run mesure:importer-gsc -- Graphique.csv                                 Performances ou Indexation, par jour
 *   npm run mesure:importer-gsc -- Tableau.csv --etat="Indexée" --le=2026-12-20  Indexation, liste d'adresses
 *   npm run mesure:importer-gsc -- "Problèmes critiques.csv" --le=2026-12-20     Indexation, motifs
 *
 * Le genre du fichier se reconnaît à ses colonnes. Une liste d'adresses de la
 * Search Console s'arrête à mille lignes : une page absente n'est pas « non
 * indexée », elle reste inconnue.
 */
import { PrismaClient } from "@prisma/client";
import { jourValide } from "../../src/lib/dates";
import { importerExport, LIBELLES_EXPORT } from "../../src/lib/mesure/imports-google";
import { autoriserEcriture, nombre, options } from "../collecte/garde";

const prisma = new PrismaClient();

async function main() {
  const { libres: [fichier], o } = options();
  if (!fichier) throw new Error("Donnez le fichier CSV à importer.");
  autoriserEcriture(false);
  const jour = (k: string) => { if (o[k] === undefined) return undefined; const j = typeof o[k] === "string" ? jourValide(o[k]) : null; if (!j) throw new Error(`--${k} attend une date : AAAA-MM-JJ.`); return j; };
  const b = await importerExport(prisma, fichier, { du: jour("du"), au: jour("au"), le: jour("le"), etat: typeof o.etat === "string" ? o.etat : undefined });
  console.log(`${LIBELLES_EXPORT[b.genre]} : ${nombre(b.lues)} lignes lues, ${nombre(b.ecrites)} enregistrées${b.ailleurs ? `, ${nombre(b.ailleurs)} d’un autre site` : ""}${b.illisibles ? `, ${nombre(b.illisibles)} illisibles` : ""}.`);
}

main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
