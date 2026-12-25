/**
 * La vitrine, posée dans une base locale à part.
 *
 *   DATABASE_URL=postgresql://…/recours_demo npm run demo -- vitrine
 *
 * La base est vidée à chaque lancement : le nom de la base doit donc avouer
 * qu'elle sert à des essais, et la machine doit être celle-ci.
 */
import { PrismaClient } from "@prisma/client";
import { recalculerAnnuaire } from "../../src/lib/publication/annuaire";
import { purger } from "../../src/lib/publication/purge";
import { reconstruire, toucherTout } from "../../src/lib/publication/reconstruire";
import { recalculerSelections } from "../../src/lib/publication/selections";
import { exigerBaseLocale } from "./base-locale";
import { poserVitrine } from "./vitrine";

exigerBaseLocale();
process.env.REGLE_INDEXATION ??= "services";
const prisma = new PrismaClient();

export async function viderBase(p: PrismaClient): Promise<void> {
  const tables = await p.$queryRawUnsafe<{ nom: string }[]>(`SELECT format('%I', tablename) AS nom FROM pg_tables WHERE schemaname = 'public'`);
  await p.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => t.nom).join(", ")} CASCADE`);
}

async function main() {
  const debut = Date.now();
  await viderBase(prisma);
  await poserVitrine(prisma);
  const n = await toucherTout(prisma, "démonstration");
  const b = await reconstruire(prisma);
  const annuaire = await recalculerAnnuaire(prisma);
  await recalculerSelections(prisma);
  await purger(prisma);
  console.log(`${n.entreprises} sociétés et ${n.boutiques} boutiques suivies ; ${b.nouvelles} fiches publiées, ${b.entrees} proposées aux moteurs, ${annuaire.pages} listes, en ${((Date.now() - debut) / 1000).toFixed(1).replace(".", ",")} s.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
