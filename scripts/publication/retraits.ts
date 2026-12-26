/**
 * Les retraits en ligne de commande.
 *
 *   npm run retraits -- liste
 *   npm run retraits -- emporter <fichier.json>     avant de restaurer une sauvegarde, depuis la base que l'on quitte
 *   npm run retraits -- reprendre <fichier.json>    sur la base revenue, avant de rouvrir le site
 *
 * Le fichier contient des numéros et des motifs, aucun nom. Gardez-le hors du
 * projet, et effacez-le une fois la reprise faite.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { emporterRetraits, reprendreRetraits, type RetraitEmporte } from "../../src/lib/faits/retraits-reprise";
import { purger } from "../../src/lib/publication/purge";
import { autoriserEcriture, nombre, options } from "../collecte/garde";

const prisma = new PrismaClient();

async function main() {
  const { libres: [action, fichier] } = options();
  const exiger = () => { if (!fichier) throw new Error(`Précisez le fichier : npm run retraits -- ${action} <fichier.json>`); return fichier; };
  switch (action) {
    case "liste": {
      const liste = await emporterRetraits(prisma);
      for (const l of liste) console.log(`${l.poseLe.slice(0, 10)}  ${l.sujetType.padEnd(13)} ${l.sujetCle.padEnd(28)} ${(l.portee === "CHAMP" ? `champ « ${l.champ} »` : l.portee.toLowerCase()).padEnd(22)} ${l.origine.toLowerCase()}${l.leveLe ? `, levé le ${l.leveLe.slice(0, 10)}` : ""}`);
      console.log(`${nombre(liste.filter((l) => !l.leveLe).length)} retraits actifs, ${nombre(liste.filter((l) => l.leveLe).length)} levés.`);
      return;
    }
    case "emporter": {
      const liste = await emporterRetraits(prisma);
      writeFileSync(exiger(), `${JSON.stringify(liste, null, 1)}\n`, { mode: 0o600 });
      console.log(`${nombre(liste.length)} retraits écrits dans ${fichier}. Rien n’a été modifié en base.`);
      return;
    }
    case "reprendre": {
      autoriserEcriture(false);
      const b = await reprendreRetraits(prisma, JSON.parse(readFileSync(exiger(), "utf8")) as RetraitEmporte[]);
      console.log(`${nombre(b.appliques)} retraits appliqués, ${nombre(b.pages)} pages à refaire.`);
      for (const l of b.aLever) console.log(`  ! ${l.type.toLowerCase()} ${l.cle} (${l.champ || l.portee.toLowerCase()}) : levé dans l’autre base, encore retiré ici. À décider dans l’administration.`);
      const p = await purger(prisma);
      console.log(p.motif ? `Cache non vidé : ${p.motif}. Les pages restent notées, à reprendre avec « npm run publication -- purger ».` : `${nombre(p.effacees)} pages effacées du cache.`);
      return;
    }
    default: console.log("Actions : liste, emporter, reprendre"); process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
