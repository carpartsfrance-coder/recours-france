/**
 * Conduire un essai : quatre groupes de fiches comparables (docs/seo/PROTOCOLE.md).
 *
 *   npm run mesure:essai -- liste
 *   npm run mesure:essai -- preparer janvier-2027 [--taille=10000] [--panel=400] [--graine=…] [--sans-historique]
 *   npm run mesure:essai -- demarrer janvier-2027 [--sans-releve]
 *   npm run mesure:essai -- nouvelles janvier-2027       suit aussi les fiches devenues proposables depuis
 *   npm run mesure:essai -- rapport janvier-2027 [--sortie=docs/seo/releves/essai-j30.md]
 *   npm run mesure:essai -- arreter janvier-2027 --motif="résultats à J+90"
 *
 * « preparer » fige la liste et la graine : le même nom ne peut pas être tiré
 * deux fois. Rien ne change sur le site avant « demarrer », puis la
 * reconstruction qui suit (npm run publication -- reconstruire, ou la nuit).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { jourLong } from "../../src/lib/dates";
import { arreterEssai, completerNouvelles, demarrerEssai, preparerEssai } from "../../src/lib/mesure/conduire";
import { pct } from "../../src/lib/mesure/decisions";
import { construireRapport, enMarkdown, ROLES } from "../../src/lib/mesure/rapport";
import { LETTRES } from "../../src/lib/mesure/tirage";
import { autoriserEcriture, duree, nombre, options } from "../collecte/garde";
import { chargerGraphe } from "./graphe";
import { Graphe, liensEntreGroupes, mesurerGraphe } from "./graphe-liens";

const prisma = new PrismaClient();
const decimale = (x: number) => x.toLocaleString("fr-FR", { maximumFractionDigits: 2, useGrouping: false });

async function preparer(nom: string, o: Record<string, string | true>) {
  const debut = Date.now();
  console.log("Lecture des liens du site…");
  const d = await chargerGraphe(prisma);
  const m = mesurerGraphe(new Graphe(d), d);
  const clics = new Map(d.fiches.flatMap((f, i) => (m.clicsDe(i) >= 0 ? [[f.chemin, m.clicsDe(i)] as const] : [])));
  let dit = 0;
  const { reglages: r, affectees } = await preparerEssai(prisma, nom, {
    graine: typeof o.graine === "string" && o.graine ? o.graine : nom, taille: Number(o.taille) || undefined, panel: Number(o.panel) || undefined, sansHistorique: Boolean(o["sans-historique"]), clics,
    liens: (l) => liensEntreGroupes(d, new Map(l.map((a) => [a.type + a.cle, a.groupe]))),
    surPaquet: (n, total) => { if (Date.now() - dit > 5_000) { dit = Date.now(); console.log(`  ${nombre(n)} fiches essayées sur ${nombre(total)}`); } },
  });
  console.log(`\nEssai « ${nom} » tiré en ${duree(Date.now() - debut)}. Liste et graine sont figées.`);
  console.log(`  ${nombre(r.vivier.candidates)} fiches pouvaient participer (${nombre(r.vivier.sansServiceSeules)} écartées : sans les ajouts, leur page ne servirait plus à rien).`);
  console.log(`  ${nombre(r.taille)} participent, en ${nombre(r.grappes)} groupes de fiches voisines ; ${nombre(r.laissees)} laissées dehors.\n`);
  const compter = (g: string) => affectees.filter((a) => a.groupe === g);
  for (const g of [...LETTRES, "P", "N"]) { const l = compter(g); if (l.length) console.log(`  ${g}  ${nombre(l.length).padStart(7)} fiches, ${nombre(l.filter((a) => a.panel).length).padStart(4)} suivies  ${ROLES[g]}`); }
  console.log("\nÉquilibre entre A, B, C et D (écart le plus grand, en écarts types) :");
  for (const [k, v] of Object.entries(r.equilibre.criteres)) console.log(`  ${k.padEnd(34)} ${decimale(v.ecart).padStart(5)}   A ${decimale(v.A)}  B ${decimale(v.B)}  C ${decimale(v.C)}  D ${decimale(v.D)}`);
  console.log(`  secteurs différents : ${pct(r.equilibre.repartitions.secteur, 1)} ; régions différentes : ${pct(r.equilibre.repartitions.région, 1)}`);
  if (r.liens) {
    console.log("\nLiens entre fiches pendant l’essai, du groupe de gauche vers celui du haut :");
    const colonnes = ["A", "B", "C", "D", "P", "N", "hors"];
    console.log(`      ${colonnes.map((c) => c.padStart(8)).join("")}`);
    for (const de of colonnes.slice(0, 4)) console.log(`  ${de}   ${colonnes.map((c) => nombre(r.liens![de]?.[c] ?? 0).padStart(8)).join("")}`);
  }
  console.log(`\nSuite : relever l’indexation du panel, puis « npm run mesure:essai -- demarrer ${nom} ».`);
}

async function main() {
  const { libres: [action, nom], o } = options();
  if (action !== "liste" && action && !nom) throw new Error("Donnez le nom de l’essai.");
  if (["preparer", "demarrer", "nouvelles", "arreter"].includes(action)) autoriserEcriture(false);
  switch (action) {
    case "preparer": return preparer(nom, o);
    case "demarrer": {
      const { touchees } = await demarrerEssai(prisma, nom, { sansReleve: Boolean(o["sans-releve"]) });
      console.log(`Essai « ${nom} » parti. ${nombre(touchees)} fiches seront refaites ensemble : « npm run publication -- reconstruire », puis « npm run plan -- preparer », ou attendez la nuit.`);
      return;
    }
    case "nouvelles": return console.log(`${nombre(await completerNouvelles(prisma, nom))} fiches nouvelles suivies.`);
    case "arreter": {
      const { touchees } = await arreterEssai(prisma, nom, typeof o.motif === "string" ? o.motif : "");
      console.log(`Essai « ${nom} » arrêté. ${nombre(touchees)} fiches retrouveront la page complète à la prochaine reconstruction.`);
      return;
    }
    case "rapport": {
      const texte = enMarkdown(await construireRapport(prisma, nom));
      if (typeof o.sortie !== "string" || !o.sortie) return console.log(texte);
      await mkdir(path.dirname(o.sortie), { recursive: true });
      await writeFile(o.sortie, texte);
      return console.log(`Rapport écrit dans ${o.sortie}.`);
    }
    case "liste": {
      const essais = await prisma.essai.findMany({ orderBy: { figeLe: "desc" }, include: { _count: { select: { affectations: true } } } });
      if (!essais.length) console.log("Aucun essai.");
      for (const e of essais) console.log(`${e.nom.padEnd(24)} ${nombre(e._count.affectations).padStart(7)} fiches   tiré le ${jourLong(e.figeLe)}   ${e.arreteLe ? `arrêté le ${jourLong(e.arreteLe)} (${e.motifArret})` : e.departLe ? `en cours depuis le ${jourLong(e.departLe)}` : "pas encore parti"}`);
      return;
    }
    default: throw new Error("Actions : liste, preparer, demarrer, nouvelles, rapport, arreter.");
  }
}

main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
