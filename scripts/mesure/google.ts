/**
 * Relever ce que Google sait de nos pages. Lecture seule chez Google.
 *
 *   npm run mesure:google -- verifier                       le compte de service a-t-il accès ?
 *   npm run mesure:google -- historique [--mois=16]         pages déjà montrées par Google, avant de tirer un essai
 *   npm run mesure:google -- performances [--depuis=2026-12-01]
 *   npm run mesure:google -- inspecter [essai] [--limite=500]
 *   npm run mesure:google -- inspecter --adresses=/entreprises/…,/boutiques/…
 *
 * « inspecter » ne redemande jamais une page déjà relevée pour le jalon en cours,
 * et s'arrête à la limite du jour (SEARCH_CONSOLE_PAR_JOUR). Relancez-la le
 * lendemain : elle finit le panel, sans en changer.
 */
import { PrismaClient } from "@prisma/client";
import { jourValide } from "../../src/lib/dates";
import { cheminDe } from "../../src/lib/mesure/adresses";
import { budgetInspections, inspecterPages, releverHistorique, releverPerformances } from "../../src/lib/mesure/relever-google";
import { FENETRES, panelARelever } from "../../src/lib/mesure/releves";
import { SearchConsole, siteSuivi } from "../../src/lib/mesure/search-console";
import { JALONS } from "../../src/lib/mesure/statistiques";
import { autoriserEcriture, nombre, options } from "../collecte/garde";

const prisma = new PrismaClient();

async function adressesDuPanel(nom: string | undefined): Promise<string[]> {
  const maintenant = new Date();
  const p = await panelARelever(prisma, maintenant, nom);
  if (!p) throw new Error(nom ? `L’essai « ${nom} » n’existe pas.` : "Aucun essai en cours. Donnez des adresses avec --adresses=…");
  if (!p.jalon) {
    const jour = p.departLe ? Math.floor((maintenant.getTime() - p.departLe.getTime()) / 86_400_000) : 0;
    const suivant = JALONS.find((j) => FENETRES[j].du > jour);
    throw new Error(`Essai « ${p.essai} », J+${jour} : aucun relevé prévu aujourd’hui.${suivant ? ` Le prochain, ${suivant.replace("J", "J+")}, s’ouvre à J+${FENETRES[suivant].du}.` : ""}`);
  }
  console.log(`Essai « ${p.essai} », jalon ${p.jalon.replace("J", "J+")} : ${nombre(p.chemins.length)} pages du panel restent à relever.`);
  return p.chemins;
}

async function main() {
  const { libres: [action, nom], o } = options();
  if (!["verifier", "historique", "performances", "inspecter"].includes(action)) throw new Error("Actions : verifier, historique, performances, inspecter.");
  const sc = SearchConsole.depuisEnvironnement();
  if (!sc) throw new Error("Aucun accès à la Search Console (SEARCH_CONSOLE_COMPTE). Vous pouvez importer ses exports : npm run mesure:importer-gsc -- <fichier.csv>");
  if (action === "verifier") return console.log(`Accès à « ${siteSuivi()} » : ${await sc.acces()}. ${nombre(await budgetInspections(prisma))} inspections possibles aujourd’hui.`);
  autoriserEcriture(false);
  const dire = (t: string) => console.log(`  ${t}`);
  if (action === "historique") { const { pages } = await releverHistorique(prisma, sc, { mois: Number(o.mois) || undefined, dire }); return console.log(`${nombre(pages)} pages déjà montrées par Google.`); }
  if (action === "performances") {
    const depuis = typeof o.depuis === "string" ? jourValide(o.depuis) : null;
    if (o.depuis && !depuis) throw new Error("--depuis attend une date : AAAA-MM-JJ.");
    return console.log(`${nombre((await releverPerformances(prisma, sc, { depuis: depuis ?? undefined, dire })).jours)} jours relevés.`);
  }
  const chemins = typeof o.adresses === "string" ? o.adresses.split(",").map((a) => cheminDe(a)).filter((c): c is string => Boolean(c)) : await adressesDuPanel(nom);
  const budget = Math.min(await budgetInspections(prisma), Number(o.limite) || Infinity);
  const b = await inspecterPages(prisma, sc, chemins, { budget, surPaquet: (n, t) => dire(`${nombre(n)} sur ${nombre(t)}`) });
  console.log(`${nombre(b.faites)} pages relevées, ${nombre(b.restantes)} restantes${b.arret ? ` : ${b.arret}` : ""}.`);
}

main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
