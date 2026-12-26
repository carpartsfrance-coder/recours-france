/**
 * Les démonstrations, dans une base locale à part.
 *
 *   DATABASE_URL=postgresql://…/recours_demo npm run demo                      tout, de la source au plan de site
 *   DATABASE_URL=postgresql://…/recours_demo npm run demo -- --sortie=dossier  et garde les pages avant et après
 *   DATABASE_URL=postgresql://…/recours_demo npm run demo -- vitrine           seulement les fiches, pour les regarder
 *
 * La base est vidée à chaque lancement : son nom doit donc avouer qu'elle sert à
 * des essais, et la machine doit être celle-ci.
 */
import "./reglages";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { recalculerAnnuaire } from "../../src/lib/publication/annuaire";
import { purger } from "../../src/lib/publication/purge";
import { reconstruire, toucherTout } from "../../src/lib/publication/reconstruire";
import { recalculerSelections } from "../../src/lib/publication/selections";
import { exigerBaseLocale } from "./base-locale";
import { demontrer, viderBase } from "./bout-en-bout";
import { poserVitrine } from "./vitrine";

exigerBaseLocale();
process.env.REGLE_INDEXATION ||= "services";
const prisma = new PrismaClient();

async function vitrine() {
  const debut = Date.now();
  await viderBase(prisma);
  await poserVitrine(prisma);
  await toucherTout(prisma, "démonstration");
  const b = await reconstruire(prisma);
  const annuaire = await recalculerAnnuaire(prisma);
  await recalculerSelections(prisma);
  await purger(prisma);
  console.log(`${b.nouvelles} fiches publiées, ${b.entrees} proposées aux moteurs, ${annuaire.pages} listes, en ${((Date.now() - debut) / 1000).toFixed(1).replace(".", ",")} s.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("vitrine")) return vitrine();
  const debut = Date.now();
  const sortie = args.find((a) => a.startsWith("--sortie="))?.slice(9);
  // Le cache n'est pas effacé ici : la file d'attente sert de preuve.
  delete process.env.SECRET_INTERNE;
  const controles = await demontrer(prisma, { sortie: sortie ? path.resolve(sortie) : null, dire: console.log });
  console.log(`Durée : ${((Date.now() - debut) / 1000).toFixed(1).replace(".", ",")} s.`);
  if (controles.some((c) => !c.ok)) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); await (await import("../../src/lib/db")).prisma.$disconnect(); });
