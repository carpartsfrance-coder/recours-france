/**
 * Mesurer la couverture de chaque champ, et réécrire la matrice.
 *
 *   npm run mesure:champs -- [--echantillon=20000] [--sortie=docs/seo/MATRICE-CHAMPS.md] [--sans-mesure]
 *
 * Lecture seule : cette commande peut tourner sur la vraie base.
 */
import { writeFileSync } from "node:fs";
import { prisma } from "../../src/lib/db";
import { jourLong, versJour } from "../../src/lib/dates";
import { documentChamps, mesurerChamps } from "../../src/lib/mesure/champs";

async function main() {
  const option = (nom: string) => process.argv.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
  const sansMesure = process.argv.includes("--sans-mesure");
  const debut = Date.now();
  const releve = sansMesure ? null : await mesurerChamps(prisma, { echantillon: Number(option("echantillon") ?? 20_000) });
  const base = sansMesure ? null : (await prisma.$queryRawUnsafe<{ nom: string }[]>("SELECT current_database() AS nom"))[0].nom;
  const texte = documentChamps(releve, { le: jourLong(versJour(new Date())), base });
  const sortie = option("sortie");
  if (sortie) writeFileSync(sortie, texte); else console.log(texte);
  console.error(`${sortie ? `${sortie} écrit` : "Mesure faite"} en ${((Date.now() - debut) / 1000).toFixed(1)} s.`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
