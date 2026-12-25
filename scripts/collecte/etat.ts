/**
 * Où en est la collecte, source par source. Lecture seule.
 *
 *   npm run collecte:etat
 */
import { prisma } from "../../src/lib/db";
import { etatDesSources } from "../../src/lib/collecte/etat";
import { duree, nombre } from "./garde";

async function main() {
  for (const { nom, source: s, dernier, arrete, etat, jours, misesDeCote } of await etatDesSources(prisma)) {
    console.log(`\n${s.connecteur.titre} (${nom})`);
    if (!dernier) console.log("  jamais importée");
    else {
      console.log(`  dernier import : ${dernier.finLe!.toISOString().slice(0, 16).replace("T", " ")} UTC, millésime ${dernier.millesime ?? "inconnu"}, ${nombre(dernier.lues)} lignes en ${duree(dernier.dureeMs)}${etat === "en-retard" ? ` — EN RETARD (${jours} jours)` : ""}`);
      console.log(`  créées ${nombre(dernier.creees)} · modifiées ${nombre(dernier.modifiees)} · inchangées ${nombre(dernier.inchangees)} · rejetées ${nombre(dernier.rejetees)}`);
    }
    if (arrete) console.log(`  ${arrete.etat} à la ligne ${nombre(arrete.curseur)}${arrete.motif ? ` : ${arrete.motif}` : ""}`);
    if (misesDeCote) console.log(`  ${nombre(misesDeCote)} ligne(s) mise(s) de côté`);
    if (s.aConfirmer && !dernier) console.log(`  à confirmer avant la première écriture : ${s.aConfirmer}`);
  }
  const file = await prisma.ficheTouchee.groupBy({ by: ["type"], _count: true });
  console.log(`\nFiches à recomposer : ${file.map((f) => `${f.type.toLowerCase()} ${nombre(f._count)}`).join(" · ") || "aucune"}`);
}

main()
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
