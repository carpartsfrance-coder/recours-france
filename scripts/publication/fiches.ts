/**
 * Les fiches publiques en ligne de commande.
 *
 *   npm run publication -- simuler [--regle=services|origine] [--echantillon=20000] [--sortie=rapport.md]
 *   npm run publication -- initialiser            inscrit toutes les fiches qui ont autre chose qu'une identité
 *   npm run publication -- reconstruire [--limite=20000]
 *   npm run publication -- etat | lister
 *   npm run publication -- voir <publication>
 *   npm run publication -- activer <publication> --accord
 *   npm run publication -- annuler <publication>
 *   npm run publication -- expliquer <SIREN ou domaine>
 *   npm run publication -- rafraichir <SIREN ou domaine>
 *   npm run publication -- purger
 *   npm run publication -- mettre-en-service      une fois, le jour où les nouvelles pages remplacent les anciennes
 *
 * « simuler », « etat », « lister », « voir » et « expliquer » n'écrivent rien.
 */
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PARTITIONS } from "../../src/lib/publication/commun";
import { ouvertureActive, politiqueActive, type Politique } from "../../src/lib/publication/decider";
import { expliquer } from "../../src/lib/publication/expliquer";
import { daterMiseEnService } from "../../src/lib/publication/mise-en-service";
import { preparerPlan } from "../../src/lib/publication/plan";
import { purger } from "../../src/lib/publication/purge";
import { rafraichirFiche, reconstruire, toucherTout } from "../../src/lib/publication/reconstruire";
import { rapport, simuler } from "../../src/lib/publication/simuler";
import { activer, annuler, noterPurge } from "../../src/lib/publication/versions";
import { autoriserEcriture, duree, nombre, options } from "../collecte/garde";

const prisma = new PrismaClient();
const LECTURES = new Set(["simuler", "etat", "lister", "voir", "expliquer"]);

async function main() {
  const { libres: [action, cible], o } = options();
  if (!LECTURES.has(action)) autoriserEcriture(false);
  const exiger = () => { if (!cible) throw new Error(`Précisez la cible : npm run publication -- ${action} <identifiant>`); return cible; };

  switch (action) {
    case "simuler": {
      const regle = o.regle === undefined ? "services" : o.regle;
      if (regle !== "services" && regle !== "origine") throw new Error("--regle vaut « services » ou « origine ».");
      const r = await simuler(prisma, { regle: regle as Politique, echantillon: o.echantillon ? Number(o.echantillon) : null, surPaquet: (lues, total) => process.stderr.write(`\r${nombre(lues)} / ${nombre(total)} fiches lues `) });
      process.stderr.write("\n");
      const texte = rapport(r);
      if (typeof o.sortie === "string") { writeFileSync(o.sortie, texte); console.log(`Rapport écrit dans ${o.sortie}. Rien n’a été modifié en base.`); }
      else console.log(texte);
      return;
    }
    case "initialiser": {
      const n = await toucherTout(prisma, "initialisation");
      console.log(`${nombre(n.entreprises)} sociétés et ${nombre(n.boutiques)} boutiques inscrites. Lancez ensuite : npm run publication -- reconstruire`);
      return;
    }
    case "reconstruire": {
      const b = await reconstruire(prisma, { limite: o.limite ? Number(o.limite) : undefined, surPaquet: (x) => process.stderr.write(`\r${nombre(x.lues)} fiches relues `) });
      process.stderr.write("\n");
      console.log(`${nombre(b.lues)} fiches relues en ${duree(b.dureeMs)} : ${nombre(b.nouvelles)} nouvelles, ${nombre(b.modifiees)} modifiées, ${nombre(b.revues)} sans changement utile, ${nombre(b.sansService)} sans service à rendre.`);
      console.log(`Entrées ${nombre(b.entrees)}, sorties ${nombre(b.sorties)}. ${b.publications.map((p) => `${p.id} ${p.etat.toLowerCase()}`).join(", ")}`);
      const p = await purger(prisma);
      console.log(p.motif ? `Cache non effacé (${p.motif}) : ${nombre(p.restantes)} pages attendent.` : `${nombre(p.effacees)} pages effacées du cache.`);
      return;
    }
    case "etat": {
      const [types, file, bloquees, purge] = await Promise.all([
        prisma.fichePublique.groupBy({ by: ["type", "etat"], _count: { _all: true }, orderBy: [{ type: "asc" }, { etat: "asc" }] }), prisma.ficheTouchee.count(), prisma.publication.count({ where: { etat: "BLOQUEE" } }), prisma.purgeAttente.count(),
      ]);
      console.log(`Règle en vigueur : ${politiqueActive() === "services" ? "un service rendu" : "30 septembre 2026"} ; ouverture aux nouvelles fiches : ${Math.round((ouvertureActive() / PARTITIONS) * 100)} %`);
      for (const t of types) console.log(`  ${t.type.toLowerCase()} ${t.etat.toLowerCase()} : ${nombre(t._count._all)}`);
      console.log(`  à refaire : ${nombre(file)} ; publications bloquées : ${bloquees} ; pages à effacer du cache : ${nombre(purge)}`);
      return;
    }
    case "lister": {
      for (const p of await prisma.publication.findMany({ orderBy: { creeLe: "desc" }, take: 20 })) console.log(`${p.id}  ${p.creeLe.toISOString().slice(0, 16).replace("T", " ")}  ${p.etat.padEnd(9)} ${nombre(p.fiches)} fiches, +${nombre(p.entrees)} −${nombre(p.sorties)}`);
      return;
    }
    case "voir": {
      const p = await prisma.publication.findUniqueOrThrow({ where: { id: exiger() } });
      const m = (p.motifs ?? {}) as { compte?: Record<string, number>; exemples?: Record<string, string[]>; alerte?: string | null };
      console.log(`Publication ${p.id} — ${p.etat.toLowerCase()} — ${nombre(p.fiches)} fiches, ${nombre(p.entrees)} entrées, ${nombre(p.sorties)} sorties${m.alerte ? `\n${m.alerte}` : ""}`);
      for (const [cle, n] of Object.entries(m.compte ?? {}).sort((a, b) => b[1] - a[1])) console.log(`  ${cle} : ${nombre(n)}  ${(m.exemples?.[cle] ?? []).slice(0, 3).join(" ")}`);
      return;
    }
    case "activer": console.log(`${nombre(await activer(prisma, exiger(), { accord: o.accord === true }))} fiches mises en ligne.`); return;
    case "annuler": { const a = await annuler(prisma, exiger()); console.log(`${nombre(a.restaurees)} fiches rendues à leur état d’avant, ${nombre(a.effacees)} retirées parce qu’elles n’existaient pas.`); return; }
    case "expliquer": console.log(await expliquer(prisma, exiger())); return;
    case "rafraichir": {
      const siren = /^\d{9}$/.test(exiger());
      const chemins = await rafraichirFiche(prisma, siren ? "ENTREPRISE" : "BOUTIQUE", cible);
      await noterPurge(prisma, chemins);
      const p = await purger(prisma);
      console.log(`${chemins.join(", ") || "aucune page"}${p.motif ? ` — cache non effacé (${p.motif})` : " — cache effacé"}`);
      return;
    }
    case "purger": { const p = await purger(prisma); console.log(p.motif ? `Arrêt : ${p.motif}. ${nombre(p.restantes)} pages attendent.` : `${nombre(p.effacees)} pages effacées du cache.`); if (p.motif) process.exitCode = 1; return; }
    case "mettre-en-service": {
      const n = await daterMiseEnService(prisma, { accord: o.accord === true });
      const p = await preparerPlan(prisma, { activer: true });
      console.log(`${nombre(n)} pages datées d’aujourd’hui. Plan de site ${p.etat.toLowerCase()} : ${nombre(p.adresses)} adresses${p.anomalies.length ? ` (${p.anomalies.join(" ; ")})` : ""}.`);
      return;
    }
    default:
      console.log("Actions : simuler, initialiser, reconstruire, etat, lister, voir, activer, annuler, expliquer, rafraichir, purger, mettre-en-service");
      process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
