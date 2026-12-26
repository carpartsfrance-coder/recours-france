/**
 * La base tombe en pleine affluence : que reçoivent les visiteurs, et le site
 * repart-il seul ?
 *
 *   npm run mesure:panne -- [--port=3310] [--sortie=releve.json]
 *
 * Un relais se place entre le site et la base. L'outil le coupe, le fait taire ou
 * le ralentit : la base elle-même n'est jamais arrêtée. Demande un site construit
 * (`npm run build`).
 *
 * La sonde de l'hébergeur est lue chaque seconde. Un refus, ou plus de cinq
 * secondes, et il cesse d'envoyer les visiteurs, puis redémarre le site.
 */
import "../essais/reglages";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { options } from "../collecte/garde";
import { exigerBaseLocale } from "../essais/base-locale";
import { lancerSite } from "../essais/serveur";
import { ouvrirRelais, type Etat } from "./relais";
import { centile } from "./visiteur";

/** Un visiteur n'attend pas davantage. */
const PATIENCE_MS = 25_000;
const SONDE = "sonde de l’hébergeur";

type Releve = { quoi: string; statut: string; ms: number; debut: number; revenir: string | null };

async function main() {
  const { o } = options();
  const base = exigerBaseLocale();
  const prisma = new PrismaClient();
  const slugs = async (sql: string) => (await prisma.$queryRawUnsafe<{ x: string }[]>(sql)).map((l) => l.x);
  const fiches = (await slugs(`SELECT slug AS x FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif" = 'ACTIVE' ORDER BY md5(siren || 'panne') LIMIT 6000`)).map((s) => `/entreprises/${s}`);
  await prisma.$disconnect();
  const connues = fiches.splice(0, 40);

  const relais = await ouvrirRelais(base);
  const s = await lancerSite(Number(o.port ?? 3310), { DATABASE_URL: relais.url });
  const releves: Releve[] = [];
  try {
    for (const c of connues) await fetch(s.site + c).then((r) => r.arrayBuffer());
    let neuve = 0;
    const DEMANDES: [string, () => string][] = [
      ["fiche déjà lue", () => connues[Math.floor(Math.random() * connues.length)]],
      ["fiche jamais lue", () => fiches[neuve++ % fiches.length]],
      ["annuaire", () => ["/annuaire", "/annuaire/automobile", "/annuaire/travaux", "/boutiques"][Math.floor(Math.random() * 4)]],
      ["recherche", () => `/entreprises?q=${["atelier", "comptoir", "garage", "boutique"][Math.floor(Math.random() * 4)]}`],
    ];
    let continuer = true;
    const visiteur = async (quoi: string, adresse: () => string, pauseMs: number) => {
      while (continuer) {
        const debut = performance.now();
        const r = await fetch(s.site + adresse(), { signal: AbortSignal.timeout(PATIENCE_MS) })
          .then(async (x) => { await x.arrayBuffer(); return { statut: String(x.status), revenir: x.headers.get("retry-after") }; }, () => ({ statut: "sans réponse", revenir: null }));
        releves.push({ quoi, debut, ms: performance.now() - debut, ...r });
        await new Promise((suite) => setTimeout(suite, pauseMs));
      }
    };
    const visiteurs = Array.from({ length: 20 }, (_, i) => visiteur(...DEMANDES[i % DEMANDES.length], 100));
    visiteurs.push(visiteur(SONDE, () => "/api/vivant", 1_000));
    const phases: { nom: string; de: number; a: number }[] = [];
    const phase = async (nom: string, etat: Etat, secondes: number) => {
      await relais.passer(etat);
      const de = performance.now();
      await new Promise((r) => setTimeout(r, secondes * 1000));
      phases.push({ nom, de, a: performance.now() });
    };
    await phase("tout va bien", "normale", 5);
    await phase("base coupée", "coupée", 12);
    await phase("base revenue", "normale", 8);
    await phase("base muette", "muette", 30);
    await phase("base revenue ", "normale", 40);
    await phase("base lente", "lente", 10);
    continuer = false;
    await relais.passer("normale");
    await Promise.all(visiteurs);

    // Une demande en cours quand la base tombe, ou revient, ne juge ni l'avant ni l'après.
    const dans = (x: Releve, p: { de: number; a: number }) => x.debut >= p.de && x.debut + x.ms < p.a;
    const aCheval = releves.filter((x) => !phases.some((p) => dans(x, p)));
    const bilan = phases.flatMap((p) => [...DEMANDES.map(([quoi]) => quoi), SONDE].map((quoi) => {
      const r = releves.filter((x) => x.quoi === quoi && dans(x, p));
      const statuts: Record<string, number> = {};
      for (const x of r) statuts[x.statut] = (statuts[x.statut] ?? 0) + 1;
      return {
        phase: p.nom.trim(), quoi, demandes: r.length, statuts: Object.entries(statuts).map(([k, n]) => `${k} × ${n}`).join(", "),
        "médiane (ms)": Math.round(centile(r.map((x) => x.ms), 50)), "au pire (ms)": Math.round(Math.max(0, ...r.map((x) => x.ms))),
        "dit de revenir": r.filter((x) => x.statut === "503").every((x) => x.revenir),
      };
    }));
    console.table(bilan);
    const passages: Record<string, number> = {};
    for (const x of aCheval) passages[x.statut] = (passages[x.statut] ?? 0) + 1;
    console.log(`${aCheval.length} demandes en cours au moment d’un changement : ${Object.entries(passages).map(([k, n]) => `${k} × ${n}`).join(", ")}`);
    // Le délai de reprise : la première page neuve servie après chaque retour, et la dernière erreur.
    const reprises = phases.filter((p) => p.nom.startsWith("base revenue")).map((p) => {
      const suite = releves.filter((x) => x.debut >= p.de && x.debut < p.a && x.quoi !== "fiche déjà lue" && x.quoi !== SONDE);
      const erreurs = suite.filter((x) => x.statut !== "200" && dans(x, p));
      return { "première page juste (ms)": Math.round(Math.min(...suite.filter((x) => x.statut === "200").map((x) => x.debut + x.ms - p.de))), "erreurs après le retour": erreurs.length, "dernière erreur (ms)": Math.round(Math.max(0, ...erreurs.map((x) => x.debut + x.ms - p.de))) };
    });
    console.table(reprises);
    if (typeof o.sortie === "string") {
      await mkdir(path.dirname(o.sortie), { recursive: true });
      await writeFile(o.sortie, JSON.stringify({ faitLe: new Date().toISOString(), bilan, "en cours lors d’un changement": passages, reprises }, null, 1) + "\n");
    }
  } finally {
    await s.arreter();
    await relais.fermer();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
