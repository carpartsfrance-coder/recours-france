/**
 * Où en est la collecte, source par source. Lecture seule.
 *
 *   npm run collecte:etat
 */
import { prisma } from "../../src/lib/db";
import { SOURCES } from "../../src/lib/connecteurs";
import { duree, nombre } from "./garde";

async function main() {
  const maintenant = Date.now();
  for (const [nom, s] of Object.entries(SOURCES)) {
    const [dernier, enCours, erreurs] = await Promise.all([
      prisma.lot.findFirst({ where: { source: nom, etat: "APPLIQUE" }, orderBy: { finLe: "desc" } }),
      prisma.lot.findFirst({ where: { source: nom, etat: { in: ["EN_COURS", "INTERROMPU", "REFUSE"] } }, orderBy: { debutLe: "desc" } }),
      prisma.erreurCollecte.count({ where: { source: nom, resolueLe: null } }),
    ]);
    console.log(`\n${s.connecteur.titre} (${nom})`);
    if (!dernier) console.log("  jamais importée");
    else {
      const jours = Math.floor((maintenant - dernier.finLe!.getTime()) / 86_400_000);
      console.log(`  dernier import : ${dernier.finLe!.toISOString().slice(0, 16).replace("T", " ")} UTC, millésime ${dernier.millesime ?? "inconnu"}, ${nombre(dernier.lues)} lignes en ${duree(dernier.dureeMs)}${jours > s.toleranceJours ? ` — EN RETARD (${jours} jours)` : ""}`);
      console.log(`  créées ${nombre(dernier.creees)} · modifiées ${nombre(dernier.modifiees)} · inchangées ${nombre(dernier.inchangees)} · rejetées ${nombre(dernier.rejetees)}`);
    }
    if (enCours && (!dernier || enCours.debutLe > dernier.debutLe)) console.log(`  ${enCours.etat} à la ligne ${nombre(enCours.curseur)}${enCours.motif ? ` : ${enCours.motif}` : ""}`);
    if (erreurs) console.log(`  ${nombre(erreurs)} ligne(s) mise(s) de côté`);
    if (s.aConfirmer && !dernier) console.log(`  à confirmer avant la première écriture : ${s.aConfirmer}`);
  }
  const file = await prisma.ficheTouchee.groupBy({ by: ["type"], _count: true });
  console.log(`\nFiches à recomposer : ${file.map((f) => `${f.type.toLowerCase()} ${nombre(f._count)}`).join(" · ") || "aucune"}`);
}

main()
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
