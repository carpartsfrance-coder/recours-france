/**
 * Tenue en charge : que se passe-t-il quand un robot ouvre des milliers de
 * fiches jamais lues, quand une foule arrive d'un coup, et quand on demande des
 * adresses qui n'existent pas ?
 *
 *   npm run mesure:charge -- --base=http://localhost:3310 [--pid=1234] [--cache=.next/server/route-cache]
 *                            [--pages=2000] [--foule=100,600] [--neuves] [--inconnus] [--secondes=10] [--sortie=releve.json]
 *
 * `--pid` relève la mémoire et le temps de calcul du serveur, `--cache` la place
 * prise par ses pages gardées. Le visiteur tourne sur la même machine que le
 * site : les temps servent à comparer deux versions, pas à prédire la
 * production. Le temps de calcul par page, lui, se transpose à une autre machine.
 *
 * La foule passe comme par un hébergeur, qui garde ses connexions ouvertes et les
 * réutilise. Deux réglages la durcissent :
 *   --neuves    une page sur deux n'a encore été lue par personne. C'est ce qui
 *               remplit la mémoire, donc ce qui peut tuer le site ;
 *   --inconnus  chaque demande arrive par une connexion neuve.
 *
 * Pendant la foule, la sonde de l'hébergeur frappe chaque seconde, par une
 * connexion neuve elle aussi. Au-delà de cinq secondes, il compte un échec.
 */
import { readFileSync } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { get } from "node:http";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { exigerBaseLocale } from "../essais/base-locale";
import { centile, enParallele, visiter } from "./visiteur";

exigerBaseLocale();
const prisma = new PrismaClient();
const args = process.argv.slice(2);
const option = (nom: string) => args.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const BASE = (option("base") ?? "http://localhost:3200").replace(/\/$/, "");
const PID = option("pid");
const CACHE = option("cache");
const PAGES = Number(option("pages") ?? 2000);
const SECONDES = Number(option("secondes") ?? 10);
const FOULES = (option("foule") ?? "100").split(",").map(Number).filter((n) => n > 0);
const NEUVES = args.includes("--neuves");
const INCONNUS = args.includes("--inconnus");
const SORTIE = option("sortie");

/** Rien non plus si le serveur est mort en route : la foule l'a peut-être tué. */
const lireProcessus = (quoi: string): string | null => { try { return PID ? readFileSync(`/proc/${PID}/${quoi}`, "utf8") : null; } catch { return null; } };

/** Mémoire réellement occupée par le serveur, en Mo. */
function memoire(): number | null {
  const ligne = lireProcessus("status")?.match(/VmRSS:\s+(\d+)/);
  return ligne ? Math.round(Number(ligne[1]) / 1024) : null;
}

/** Temps de calcul du serveur depuis son démarrage, tous ses fils réunis, en ms (le noyau compte en centièmes de seconde). */
function calcul(): number | null {
  const champs = lireProcessus("stat")?.replace(/^.*\) /, "").split(" ");
  return champs ? (Number(champs[11]) + Number(champs[12])) * 10 : null;
}

/** Place occupée par les pages gardées sur disque, en Mo. */
async function place(dossier = CACHE): Promise<number | null> {
  if (!dossier) return null;
  let total = 0;
  for (const e of await readdir(dossier, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (e.isFile()) total += (await stat(path.join(e.parentPath, e.name)).catch(() => null))?.blocks ?? 0;
  }
  return Math.round((total * 512) / 1048576);
}

type Visite = { statut: number | "refusée"; ms: number };
/** Un site mort ne répond plus : c'est une mesure, pas une erreur de l'outil. */
const lire = async (adresse: string): Promise<Visite> => {
  const debut = performance.now();
  return visiter(adresse).then(({ statut, ms }) => ({ statut, ms }), () => ({ statut: "refusée" as const, ms: performance.now() - debut }));
};

/** Quelqu'un que le site n'a jamais vu : il doit d'abord entrer. */
const parSaConnexion = (adresse: string) => new Promise<Visite>((rendre) => {
  const debut = performance.now();
  const fin = (statut: Visite["statut"]) => rendre({ statut, ms: performance.now() - debut });
  get(adresse, { agent: false, headers: { "accept-encoding": "gzip" } }, (r) => { r.resume().on("end", () => fin(r.statusCode!)).on("error", () => fin("refusée")); }).on("error", () => fin("refusée"));
});
/** Ce que l'hébergeur attend au plus de la sonde. */
const SONDE_MAX_MS = 5_000;

async function mesurer(nom: string, faire: () => Promise<Visite[]>, sonder = false) {
  const [avantMemoire, avantPlace] = [memoire(), await place()];
  let pointe = avantMemoire ?? 0;
  const veille = setInterval(() => { pointe = Math.max(pointe, memoire() ?? 0); }, 200);
  const avantCalcul = calcul();
  const debut = performance.now();
  const enCours: Promise<Visite>[] = [];
  const sonde = sonder ? setInterval(() => { enCours.push(parSaConnexion(`${BASE}/api/vivant`)); }, 1000) : undefined;
  const visites = await faire();
  const secondes = (performance.now() - debut) / 1000;
  clearInterval(sonde);
  const sondes = await Promise.all(enCours);
  const apresCalcul = calcul();
  clearInterval(veille);
  const temps = visites.map((v) => v.ms);
  const statuts: Record<string, number> = {};
  for (const v of visites) statuts[v.statut] = (statuts[v.statut] ?? 0) + 1;
  const apresPlace = await place();
  return {
    situation: nom,
    demandes: visites.length,
    "par seconde": Math.round(visites.length / secondes),
    "médiane (ms)": Math.round(centile(temps, 50)),
    "P95 (ms)": Math.round(centile(temps, 95)),
    "P99 (ms)": Math.round(centile(temps, 99)),
    "au pire (ms)": Math.round(Math.max(...temps)),
    "calcul par page (ms)": avantCalcul === null || apresCalcul === null ? null : Math.round((10 * (apresCalcul - avantCalcul)) / visites.length) / 10,
    "mémoire (Mo)": avantMemoire === null ? null : `${avantMemoire} → ${memoire()} (pointe ${pointe})`,
    "disque ajouté (Mo)": avantPlace === null || apresPlace === null ? null : apresPlace - avantPlace,
    ...(sonder ? { "sonde de l’hébergeur": { "au pire (ms)": Math.round(Math.max(...sondes.map((x) => x.ms))), lues: sondes.length, échecs: sondes.filter((x) => x.statut !== 200 || x.ms > SONDE_MAX_MS).length } } : {}),
    statuts,
  };
}

async function main() {
  const colonne = async (sql: string) => (await prisma.$queryRawUnsafe<{ x: string }[]>(sql)).map((l) => l.x);
  // Même tirage dans toutes les bases : des sociétés actives, sans regarder si leur fiche est proposée à Google.
  const fiches = (await colonne(
    `SELECT slug AS x FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif" = 'ACTIVE' ORDER BY md5(siren || 'charge') LIMIT ${PAGES}`,
  )).map((s) => `/entreprises/${s}`);
  const boutiques = (await colonne(`SELECT slug AS x FROM "Boutique" ORDER BY md5(slug || 'charge') LIMIT 20`)).map((s) => `/boutiques/${s}`);
  // La foule vient surtout de Google, sur des fiches ; un visiteur sur quatre circule dans le site.
  const foule = [
    ...fiches.slice(0, 40), ...boutiques,
    "/", "/", "/boutiques", "/annuaire", "/annuaire/automobile", "/annuaire/travaux", "/annuaire/automobile/13-bouches-du-rhone",
    "/annuaire/vente-distance", "/entreprises?q=atelier", "/entreprises?q=comptoir+du+port", "/signaler", "/aide",
  ].map((c) => BASE + c);
  const neuves = NEUVES
    ? (await colonne(`SELECT slug AS x FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif" = 'ACTIVE' ORDER BY md5(siren || 'charge') OFFSET ${PAGES} LIMIT 20000`)).map((s) => `${BASE}/entreprises/${s}`)
    : [];
  // Des SIREN bien formés (clé juste) que personne ne porte.
  const inventees = Array.from({ length: Math.min(PAGES, 1000) }, (_, i) => {
    const huit = String(90_000_000 + i * 7);
    const somme = [...huit].reduce((s, c, k) => { const d = Number(c) * (k % 2 ? 2 : 1); return s + (d > 9 ? d - 9 : d); }, 0);
    return `${BASE}/entreprises/societe-inventee-${huit}${(10 - (somme % 10)) % 10}`;
  });

  const resultats = [
    await mesurer("robot, fiches jamais ouvertes (4 à la fois)", () => enParallele(fiches, 4, (c) => lire(BASE + c))),
    await mesurer("les 500 dernières, une seconde fois", () => enParallele(fiches.slice(-500), 4, (c) => lire(BASE + c))),
  ];
  // Les adresses inventées passent avant les grandes foules, qui peuvent tuer le site.
  for (const [i, n] of FOULES.entries()) {
    resultats.push(await mesurer(`foule de ${n} visiteurs pendant ${SECONDES} s${NEUVES ? ", une page sur deux jamais lue" : ""}${INCONNUS ? ", chacun sa connexion" : ""}`, async () => {
      const fin = Date.now() + SECONDES * 1000;
      const visites: Visite[] = [];
      await Promise.all(Array.from({ length: n }, async (_, qui) => {
        for (let k = qui, tour = qui; Date.now() < fin; k += 7, tour++) {
          const v = await (INCONNUS ? parSaConnexion : lire)((tour % 2 && neuves.pop()) || foule[k % foule.length]);
          visites.push(v);
          if (v.statut === "refusée") await new Promise((r) => setTimeout(r, 500));
        }
      }));
      return visites;
    }, true));
    if (i === 0) resultats.push(await mesurer("adresses inventées (10 à la fois)", () => enParallele(inventees, 10, (u) => lire(u))));
  }
  for (const r of resultats) console.log(JSON.stringify(r, null, 1));
  if (SORTIE) {
    await mkdir(path.dirname(SORTIE), { recursive: true });
    await writeFile(SORTIE, JSON.stringify({ base: BASE, faitLe: new Date().toISOString(), situations: resultats }, null, 1) + "\n");
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
