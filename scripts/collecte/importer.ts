/**
 * Importer une source publique.
 *
 *   npm run collecte:importer -- bodacc                       télécharge et applique
 *   npm run collecte:importer -- bodacc --simulation          compte sans rien écrire
 *   npm run collecte:importer -- sirene-unites fichier.zip    un fichier déjà là
 *   npm run collecte:importer -- bodacc --depuis=2024-01-01 --jusqua=2024-12-31
 *   npm run collecte:importer -- liste                        les sources connues
 *
 * Relancer la même commande après une coupure reprend où l'import s'était
 * arrêté ; la relancer après un succès ne fait rien.
 */
import type { Lot } from "@prisma/client";
import { prisma } from "../../src/lib/db";
import { ImportRefuse, importer, type Controles } from "../../src/lib/collecte/import";
import { DOSSIER_COLLECTE, SOURCES, type Arrivage } from "../../src/lib/connecteurs";
import { jourValide } from "../../src/lib/dates";
import { autoriserEcriture, duree, nombre, options } from "./garde";

export function raconter(lot: Lot): string {
  const k = lot.controles as Controles | null;
  const rejets = Object.values(k?.rejets ?? {}).reduce((a, b) => a + b, 0);
  return [
    `  ${lot.etat}${lot.simulation ? " (simulation : rien n’a été gardé)" : ""} en ${duree(lot.dureeMs)}`,
    `  lues ${nombre(k?.lignes ?? lot.lues)} · hors périmètre ${nombre(k?.horsPerimetre)} · rejetées ${nombre(Math.max(rejets, lot.rejetees))} · doublons ${k?.doublons === null ? "non mesurés" : nombre(k?.doublons)}`,
    `  créées ${nombre(lot.creees)} · modifiées ${nombre(lot.modifiees)} · inchangées ${nombre(lot.inchangees)}${lot.rapprochees ? ` · rapprochées ${nombre(lot.rapprochees)}` : ""}`,
    ...(lot.motif ? [`  motif : ${lot.motif}`] : []),
    ...Object.entries(k?.rejets ?? {}).map(([m, n]) => `  rejet : ${m} (${nombre(n)})`),
  ].join("\n");
}

async function main() {
  const { libres, o } = options();
  const [nom, fichier] = libres;
  if (!nom || nom === "liste" || !SOURCES[nom]) {
    if (nom && nom !== "liste") console.log(`Source « ${nom} » inconnue.\n`);
    console.log("Sources connues :");
    for (const [n, s] of Object.entries(SOURCES)) console.log(`  ${n.padEnd(28)} ${s.connecteur.titre} — ${s.editeur}, ${s.cadence}${s.aConfirmer ? `\n  ${"".padEnd(28)} à confirmer : ${s.aConfirmer}` : ""}`);
    if (nom && nom !== "liste") process.exitCode = 1;
    return;
  }
  const simulation = o.simulation === true;
  autoriserEcriture(simulation);
  const source = SOURCES[nom];
  const jour = (v: string | true | undefined) => (typeof v === "string" ? jourValide(v) : null);
  let arrivages: Arrivage[];
  if (fichier) {
    arrivages = [{ chemin: fichier, millesime: typeof o.millesime === "string" ? o.millesime : new Date().toISOString().slice(0, 10), url: null, attendues: typeof o.attendues === "string" ? Number(o.attendues) : null, fenetre: null }];
  } else {
    if (!source.obtenir) throw new Error(`« ${nom} » se charge depuis un fichier : indiquez son chemin.`);
    console.log(`Téléchargement : ${source.connecteur.titre}`);
    arrivages = await source.obtenir(prisma, { aujourdhui: new Date().toISOString().slice(0, 10), dossier: DOSSIER_COLLECTE, depuis: jour(o.depuis), jusqua: jour(o.jusqua) });
    if (arrivages.length === 0) console.log("  rien de neuf");
  }
  for (const a of arrivages) {
    console.log(`\n${source.connecteur.titre} — ${a.chemin}`);
    let vu = 0;
    try {
      const { lot, dejaApplique } = await importer(prisma, source.connecteur, a.chemin, {
        simulation, forcer: o.forcer === true, millesime: a.millesime, attendues: a.attendues, fenetre: a.fenetre, url: a.url,
        surProgression: ({ passage, lues }) => {
          if (Date.now() - vu < 1000) return;
          vu = Date.now();
          process.stdout.write(`\r  ${passage === 1 ? "contrôle" : "écriture"} : ${nombre(lues)} lignes   `);
        },
      });
      process.stdout.write("\r".padEnd(60) + "\r");
      console.log(dejaApplique ? "  déjà appliqué : rien à faire" : raconter(lot));
    } catch (e) {
      process.stdout.write("\r".padEnd(60) + "\r");
      if (!(e instanceof ImportRefuse)) throw e;
      console.log(raconter(e.lot));
      console.log("  Rien n’a été écrit. Après examen, --forcer applique malgré tout.");
      process.exitCode = 2;
      return;
    }
  }
}

main()
  .catch((e) => {
    console.error(`\nÉchec : ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
