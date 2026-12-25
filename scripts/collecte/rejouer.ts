/**
 * Rejouer les lignes mises de côté par les imports.
 *
 *   npm run collecte:rejouer                      celles dont l'heure est venue
 *   npm run collecte:rejouer -- bodacc --tout     toutes celles d'une source
 */
import { prisma } from "../../src/lib/db";
import { rejouerErreurs } from "../../src/lib/collecte/import";
import { connecteurs } from "../../src/lib/connecteurs";
import { autoriserEcriture, options } from "./garde";

async function main() {
  const { libres, o } = options();
  autoriserEcriture(false);
  const r = await rejouerErreurs(prisma, connecteurs(), { source: libres[0], tout: o.tout === true });
  const restent = await prisma.erreurCollecte.groupBy({ by: ["source", "rejouable"], where: { resolueLe: null }, _count: true });
  console.log(`${r.examinees} ligne(s) rejouée(s), ${r.resolues} résolue(s).`);
  for (const x of restent) console.log(`  ${x.source} : ${x._count} ${x.rejouable ? "en attente d’une nouvelle tentative" : "à examiner à la main"}`);
}

main()
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
