/**
 * Temps de réponse, requêtes SQL et poids des modèles de page.
 *
 *   npm run mesure:performances -- --base=http://localhost:3300 --sortie=docs/seo/releves/avant-performances.json
 *
 * Trois situations par modèle : première demande (page jamais rendue), demandes
 * suivantes, puis plusieurs visiteurs à la fois. Le nombre de requêtes SQL est
 * lu dans les compteurs de PostgreSQL : il inclut donc tout ce que la page a
 * réellement demandé, même ce qu'on aurait oublié. Mesure de laboratoire, sur
 * une base locale : elle sert à comparer deux versions, pas à prédire la
 * production.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { exigerBaseLocale } from "../essais/base-locale";
import { centile, enParallele, visiter } from "./visiteur";

exigerBaseLocale();
const prisma = new PrismaClient();
const args = process.argv.slice(2);
const option = (nom: string) => args.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const BASE = (option("base") ?? "http://localhost:3200").replace(/\/$/, "");
const SORTIE = option("sortie");
const PAR_MODELE = Number(option("nombre") ?? 40);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function transactions(): Promise<number> {
  // PostgreSQL ne publie les derniers compteurs d'une connexion qu'après dix secondes de
  // repos. Lus plus tôt, ils comptent dans un modèle les requêtes du précédent.
  await pause(10_500);
  await prisma.$executeRawUnsafe("SELECT pg_stat_clear_snapshot()");
  const [l] = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT (xact_commit + xact_rollback)::float8 AS n FROM pg_stat_database WHERE datname = current_database()`,
  );
  return l.n;
}

async function echantillon(sql: string, prefixe: string): Promise<string[]> {
  const l = await prisma.$queryRawUnsafe<{ slug: string }[]>(sql);
  return l.map((x) => prefixe + x.slug);
}

async function main() {
  const modeles: { nom: string; chemins: string[]; charge: string }[] = [
    { nom: "accueil", chemins: ["/"], charge: "/" },
    // Celles que l'on propose à Google : leur page est préparée d'avance.
    { nom: "société avec des comptes", chemins: await echantillon(`SELECT slug FROM "Entreprise" e WHERE "etatAdministratif"='ACTIVE' AND EXISTS (SELECT 1 FROM "CompteAnnuel" c WHERE c."entrepriseId" = e.id) ORDER BY md5(siren || 'perf') LIMIT ${PAR_MODELE}`, "/entreprises/"), charge: "/entreprises/cdiscount-424059822" },
    // Toutes les autres : rien n'est préparé, la page se compose quand on la demande.
    { nom: "société sans donnée", chemins: await echantillon(`SELECT slug FROM "Entreprise" e WHERE siren LIKE '00%' AND "etatAdministratif"='ACTIVE' AND NOT EXISTS (SELECT 1 FROM "CompteAnnuel" c WHERE c."entrepriseId" = e.id) AND NOT EXISTS (SELECT 1 FROM "Evenement" v WHERE v."entrepriseId" = e.id) ORDER BY md5(siren || 'perf') LIMIT ${PAR_MODELE}`, "/entreprises/"), charge: "/entreprises/allopneus-327125878" },
    { nom: "boutique", chemins: await echantillon(`SELECT slug FROM "Boutique" WHERE "entrepriseId" IS NOT NULL ORDER BY md5(slug) LIMIT ${PAR_MODELE}`, "/boutiques/"), charge: "/boutiques/allopneus-com" },
    { nom: "secteur", chemins: ["/annuaire/automobile", "/annuaire/travaux", "/annuaire/autre", "/annuaire/restauration"], charge: "/annuaire/automobile" },
    { nom: "commune", chemins: await echantillon(`SELECT DISTINCT 'autre/13-bouches-du-rhone/' || "communeSlug" AS slug FROM "Entreprise" WHERE departement='13' AND secteur='autre' LIMIT 5`, "/annuaire/"), charge: "/annuaire/automobile/13-bouches-du-rhone/marseille" },
    { nom: "liste des boutiques", chemins: ["/boutiques"], charge: "/boutiques" },
    { nom: "recherche", chemins: ["/entreprises?q=atelier", "/entreprises?q=comptoir+du+port", "/entreprises?secteur=travaux"], charge: "/entreprises?q=atelier" },
  ];

  const resultats: Record<string, unknown>[] = [];
  for (const m of modeles) {
    const erreurs = new Map<number, number>();
    const noter = (s: number) => { if (s >= 400) erreurs.set(s, (erreurs.get(s) ?? 0) + 1); };
    const a0 = await transactions();
    const premiers = await enParallele(m.chemins, 1, (c) => visiter(BASE + c));
    const a1 = await transactions();
    const suivants = await enParallele([...m.chemins, ...m.chemins], 1, (c) => visiter(BASE + c));
    const a2 = await transactions();
    const charge = await enParallele(Array.from({ length: 100 }), 20, () => visiter(BASE + m.charge));
    for (const v of [...premiers, ...suivants, ...charge]) noter(v.statut);
    resultats.push({
      modele: m.nom,
      "1re demande (médiane ms)": Math.round(centile(premiers.map((v) => v.ms), 50)),
      "1re demande (P95 ms)": Math.round(centile(premiers.map((v) => v.ms), 95)),
      "suivantes (médiane ms)": Math.round(centile(suivants.map((v) => v.ms), 50)),
      "SQL 1re demande": Math.round((10 * (a1 - a0 - 2)) / premiers.length) / 10,
      "SQL suivantes": Math.max(0, Math.round((10 * (a2 - a1 - 2)) / suivants.length) / 10),
      "20 à la fois (médiane ms)": Math.round(centile(charge.map((v) => v.ms), 50)),
      "20 à la fois (P95 ms)": Math.round(centile(charge.map((v) => v.ms), 95)),
      "poids HTML (Ko)": Math.round(centile(premiers.map((v) => v.octets), 50) / 1024),
      erreurs: Object.fromEntries(erreurs),
    });
  }
  console.table(resultats);
  if (SORTIE) {
    await mkdir(path.dirname(SORTIE), { recursive: true });
    await writeFile(SORTIE, JSON.stringify({ base: BASE, faitLe: new Date().toISOString(), parModele: resultats }, null, 1) + "\n");
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
