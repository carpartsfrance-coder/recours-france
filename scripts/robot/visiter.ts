/**
 * Le robot, à la main.
 *
 *   npm run robot -- exemple.fr --simulation     lit le site et montre ce qu'il en retient
 *   npm run robot -- exemple.fr                  idem, et enregistre
 *   npm run robot -- file --limite=50            traite la file d'attente
 *   npm run robot -- alimenter                   ajoute les domaines connus à la file, sans rien visiter
 *
 * Sortir sur l'Internet demande ROBOT_ACTIF=oui : sans cet accord, rien ne part.
 */
import { prisma } from "../../src/lib/db";
import { alimenter, passer, traiterDomaine } from "../../src/lib/robot/file";
import { autoriserEcriture, duree, nombre, options } from "../collecte/garde";

async function main() {
  const { libres, o } = options();
  const [quoi] = libres;
  const simulation = o.simulation === true;
  if (!quoi) return console.log("Usage : npm run robot -- <domaine|file|alimenter> [--simulation] [--limite=50] [--parallele=6]");
  if (quoi === "alimenter") {
    autoriserEcriture(false);
    console.log(`${nombre(await alimenter(prisma))} domaine(s) ajouté(s) ou remonté(s) dans la file.`);
    return;
  }
  if (process.env.ROBOT_ACTIF !== "oui") throw new Error("Le robot est éteint. Posez ROBOT_ACTIF=oui pour l’autoriser à visiter des sites.");
  autoriserEcriture(simulation);
  if (quoi === "file") {
    const b = await passer(prisma, {
      limite: Number(o.limite ?? 50), parallele: Number(o.parallele ?? 6),
      surVisite: (d, r, e) => console.log(`  ${d.padEnd(34)} ${e ? `ERREUR ${e.message.slice(0, 80)}` : `${r?.resultat} · ${r?.documents} document(s), ${r?.canaux} contact(s)${r?.motif ? ` · ${r.motif}` : ""}`}`),
    });
    console.log(`\n${b.visites} site(s) en ${duree(b.dureeMs)} : ${b.lues} lus, ${b.refusees} fermés aux robots, ${b.occupees} occupés, ${b.injoignables} injoignables, ${b.erreurs} erreurs.`);
    console.log(`${b.requetes} requêtes, ${(b.octets / 1e6).toFixed(1).replace(".", ",")} Mo, ${b.canaux} contacts, ${b.verifications} question(s) pour l’administration.`);
    return;
  }
  const { visite, extraction: e, bilan } = await traiterDomaine(prisma, quoi, { simulation });
  console.log(`${visite.domaine} : ${visite.resultat}${visite.motif ? ` (${visite.motif})` : ""} — ${visite.requetes} requêtes, ${nombre(Math.round(visite.octets / 1000))} Ko, ${duree(visite.dureeMs)}, robots.txt ${visite.robotsEtat.toLowerCase()}`);
  for (const d of visite.documents) console.log(`  ${d.type.padEnd(17)} ${d.format} ${d.inchange ? "inchangé" : d.lisible ? "lu" : `illisible : ${d.motif}`}  ${d.url}`);
  if (e) {
    for (const i of e.identites) console.log(`\n  ${i.role ?? "rôle inconnu"} : ${i.siren} ${i.denomination ?? ""}\n    « ${i.preuve.texte} » (${i.preuve.repere})`);
    for (const c of e.canaux) console.log(`\n  ${c.type} ${c.valeur} [${c.service}${c.motifs.length ? `, ${c.motifs.join(", ")}` : ""}] ${c.destinataires.toLowerCase()}${c.horaires ? `\n    ${c.horaires}` : ""}${c.cout ? ` · ${c.cout}` : ""}\n    « ${c.preuve.texte} »`);
    for (const c of e.conditions) console.log(`\n  Conditions ${c.destinataires.toLowerCase()}, version ${c.versionDu ?? "non datée"} — ${c.url}\n${Object.entries(c.regles).map(([k, r]) => `    ${k} = ${r.valeur}${r.unite ? ` ${r.unite}` : ""} « ${r.preuve.texte} »`).join("\n")}`);
    for (const s of e.services) console.log(`\n  ${s.service}, facturé par ${s.facturePar ?? "?"} : « ${s.preuve} »`);
    for (const m of e.mediateurs) console.log(`\n  Médiateur cité : ${m.nom} ${m.url ?? ""}`);
  }
  if (bilan?.rattachement) console.log(`\n  Exploitant : ${bilan.rattachement.exploitant ?? "non retenu"} — ${bilan.rattachement.raison}`);
  if (simulation) console.log("\n  Simulation : rien n’a été gardé.");
}

main()
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
