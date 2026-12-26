/**
 * Recalcul de l'annuaire et des sélections, chaque nuit.
 *
 * Trois nombres par liste : les sociétés recensées, les fiches documentées, et
 * ce que le plan de site propose. Compter treize millions de lignes à chaque
 * visite n'est pas possible ; les tenir à jour une fois par nuit suffit, le
 * répertoire ne bouge qu'à son rythme. Les fiches elles-mêmes, dans les listes,
 * se lisent en direct.
 */
import "dotenv/config";
import { prisma } from "../src/lib/db";
import { recalculerAnnuaire } from "../src/lib/publication/annuaire";
import { recalculerSelections } from "../src/lib/publication/selections";
import { executerTache } from "../src/lib/taches";

const nf = new Intl.NumberFormat("fr-FR");

async function main() {
  await executerTache("compteurs", async () => {
    const debut = Date.now();
    const annuaire = await recalculerAnnuaire(prisma);
    const selections = await recalculerSelections(prisma);
    console.log("Annuaire et sélections\n");
    for (const [niveau, n] of Object.entries(annuaire.parNiveau)) console.log(`  ${niveau.padEnd(12)} ${nf.format(n.pages).padStart(9)} page(s), ${nf.format(n.proposees)} proposée(s)`);
    for (const [nom, n] of Object.entries(selections)) console.log(`  ${nom.padEnd(28)} ${n} fiche(s)`);
    const pages = Object.values(annuaire.parNiveau).reduce((s, n) => s + n.pages, 0);
    console.log(`\n  ${((Date.now() - debut) / 1000).toFixed(1)} s`);
    return { traites: pages, detail: `${pages} listes, ${Object.keys(selections).length} sélections` };
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
