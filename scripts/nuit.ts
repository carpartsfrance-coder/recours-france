/**
 * Tout ce qui se fait la nuit, dans le bon ordre.
 *
 *   npm run nuit                              toute la chaîne
 *   npm run nuit -- --seulement=fiches,cache  certaines étapes
 *   npm run nuit -- --sans=robot              toutes sauf une
 *   npm run nuit -- liste                     ce qui serait fait, sans rien faire
 *
 * Étapes : collecte, robot, decisions, fiches, cache, suivis, compteurs, plan,
 * mesure. Les deux premières sont éteintes tant que COLLECTE_AUTO et ROBOT_ACTIF
 * ne sont pas réglées ; « suivis », tant que COLLECTE_AUTO ne contient pas bodacc.
 */
import "dotenv/config";
import { prisma } from "../src/lib/db";
import { ETAPES, nuit } from "../src/lib/nuit";
import { robotActif, sourcesChoisies } from "../src/lib/options";
import { autoriserEcriture, duree, options } from "./collecte/garde";

async function main() {
  const { libres: [action], o } = options();
  const liste = (v: string | true | undefined) => (typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : undefined);
  if (action === "liste") {
    for (const e of ETAPES) console.log(`  ${e.nom.padEnd(10)} ${e.quoi}`);
    console.log(`\nSources choisies : ${sourcesChoisies().join(", ") || "aucune"} ; robot ${robotActif() ? "allumé" : "éteint"}.`);
    return;
  }
  autoriserEcriture(false);
  const b = await nuit(prisma, { seulement: liste(o.seulement), sans: liste(o.sans), dire: (t) => console.log(t) });
  if (b.occupee) return console.log("Une exécution est déjà en cours : rien n’a été fait.");
  console.log(`\nTerminé en ${duree(b.dureeMs)} : ${b.etapes.map((e) => `${e.nom} ${e.etat === "FAITE" ? duree(e.dureeMs) : e.etat.toLowerCase()}`).join(", ")}.`);
  for (const l of b.aSurveiller) console.log(`  ! ${l}`);
  if (b.etapes.some((e) => e.etat === "ECHEC")) process.exitCode = 1;
}

main()
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
