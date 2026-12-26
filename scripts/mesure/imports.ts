/**
 * Ce que coûte un import : temps par lot, débit, place, et trafic avec la base.
 *
 *   npm run mesure:imports -- [--societes=100000] [--delai=0] [--sortie=releve.json]
 *
 * De faux fichiers officiels, aux colonnes et aux proportions des vrais, passent
 * par la vraie chaîne sur une base neuve, effacée à la fin. Un relais compte ce qui
 * traverse le réseau et ajoute, avec `--delai`, l'attente d'une base lointaine :
 * 25 ms d'aller-retour si l'import part d'un ordinateur de bureau.
 */
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { finished } from "node:stream/promises";
import { PrismaClient } from "@prisma/client";
import { importer, type Connecteur } from "../../src/lib/collecte/import";
import { bodacc } from "../../src/lib/connecteurs/bodacc";
import { comptesPublies } from "../../src/lib/connecteurs/comptes";
import { etablissements, uniteLegales } from "../../src/lib/connecteurs/sirene";
import { nombre, options } from "../collecte/garde";
import { exigerBaseLocale } from "../essais/base-locale";
import { annonce, COLONNES_COMPTES, COLONNES_ETABLISSEMENTS, COLONNES_UNITES, etablissement, siren, unite } from "../essais/fichiers";
import { ouvrirRelais } from "./relais";
import { centile } from "./visiteur";

/** Pour une société, 1,2 entrepreneur individuel : le fichier de l'Insee contient les deux, et le site ne garde que les premières. */
const INDIVIDUS_PAR_SOCIETE = 1.2;
const ETABLISSEMENTS_PAR_SOCIETE = 2.4;
const ACTIVITES = [["47.91A", "47.91Y"], ["43.22A", "43.22G"], ["56.10A", "56.11F"], ["45.20A", "95.31G"], ["70.22Z", "70.20Y"], ["68.20B", "68.20J"], ["62.01Z", "62.10Y"], ["96.02A", "96.21Y"]];

type Mesure = {
  source: string; lignes: number; retenues: number; octetsFichier: number; dureeMs: number; lignesParSeconde: number; tailleLot: number;
  lotMedianMs: number; lotP95Ms: number; envoyesParLigne: number; recusParLigne: number; baseAjouteeOctets: number; rejetees: number; memoireMo: number;
  rejeuMs: number; rejeuEnvoyesParLigne: number;
};

async function ecrire(chemin: string, lignes: Iterable<string>): Promise<number> {
  const f = createWriteStream(chemin);
  for (const l of lignes) if (!f.write(`${l}\n`)) await new Promise<void>((r) => f.once("drain", () => r()));
  f.end();
  await finished(f);
  return (await stat(chemin)).size;
}

const enCsv = (colonnes: string[], l: Record<string, unknown>): string => colonnes.map((c) => l[c] ?? "").join(",");

function* unites(n: number): Generator<string> {
  yield COLONNES_UNITES.join(",");
  let individus = 0;
  for (let i = 1; i <= n; i++) {
    const [naf, naf25] = ACTIVITES[i % ACTIVITES.length];
    const fermee = i % 3 === 0;
    yield enCsv(COLONNES_UNITES, unite(i, {
      denominationUniteLegale: `ATELIER ${["DU PORT", "DES LILAS", "SAINT MICHEL", "BEL AIR"][i % 4]} ${i}`, activitePrincipaleUniteLegale: naf, activitePrincipaleNAF25UniteLegale: naf25,
      dateCreationUniteLegale: `${1990 + (i % 36)}-0${1 + (i % 9)}-1${i % 9}`, ...(fermee ? { etatAdministratifUniteLegale: "C", dateDebut: "2021-06-30" } : {}),
    }));
    for (; individus < i * INDIVIDUS_PAR_SOCIETE; individus++) {
      yield enCsv(COLONNES_UNITES, unite(5_000_000 + individus, { denominationUniteLegale: "", categorieJuridiqueUniteLegale: "1000" }));
    }
  }
}

function* lieux(n: number): Generator<string> {
  yield COLONNES_ETABLISSEMENTS.join(",");
  let ecrits = 0;
  for (let i = 1; i <= n; i++) {
    // La plupart des sociétés n'ont qu'un lieu, quelques-unes en ont beaucoup.
    const voulus = Math.max(1, Math.round(i * ETABLISSEMENTS_PAR_SOCIETE) - ecrits);
    const siens = i % 20 === 0 ? voulus : i % 3 === 0 ? 2 : 1;
    ecrits += siens;
    const departement = String(1 + (i % 95)).padStart(2, "0");
    for (let k = 0; k < siens; k++) {
      yield enCsv(COLONNES_ETABLISSEMENTS, etablissement(i, String(k + 1).padStart(5, "0"), {
        etablissementSiege: k === 0 ? "true" : "false", numeroVoieEtablissement: 1 + (i % 180), codePostalEtablissement: `${departement}${String(100 + (i % 800)).padStart(3, "0")}`,
        codeCommuneEtablissement: `${departement}${String(1 + (i % 350)).padStart(3, "0")}`, libelleCommuneEtablissement: `VILLE ${i % 350}`, ...(k % 3 === 2 ? { etatAdministratifEtablissement: "F", dateDebut: "2022-01-01" } : {}),
      }));
    }
  }
}

function* annonces(n: number): Generator<string> {
  for (let i = 1; i <= n; i++) {
    const famille = i % 12 === 0 ? "collective" : i % 4 === 0 ? "modification" : "dpc";
    yield JSON.stringify(annonce(i, famille, {
      n: i, publicationavis: famille === "dpc" ? "C" : "A", dateparution: `2026-0${1 + (i % 9)}-1${i % 9}`,
      ...(famille === "dpc" ? { depot: JSON.stringify({ dateCloture: "2025-12-31", typeDepot: "Comptes annuels et rapports" }) }
        : famille === "collective" ? { jugement: JSON.stringify({ famille: "Jugement d'ouverture", nature: "Jugement d'ouverture de liquidation judiciaire", date: "2026-05-12", complementJugement: "Jugement prononçant la liquidation judiciaire, désignant liquidateur Maître Exemple. Les créances sont à déclarer dans les deux mois." }) }
          : { modificationsgenerales: JSON.stringify({ descriptif: "Modification du capital, transfert du siège social." }) }),
    }));
  }
}

function* comptes(n: number): Generator<string> {
  yield COLONNES_COMPTES.join(";");
  for (let i = 1; i <= n; i++) {
    const ca = 200_000 + (i % 977) * 9_731;
    for (const annee of [2024, 2025]) {
      yield [siren(i), `${annee}-12-31`, ca, Math.round(ca * 0.4), Math.round(ca * 0.08), Math.round(ca * 0.06), Math.round(ca * 0.04), 45.2, 131.5, 38.4, i % 3 ? "S" : "C", "Public"].join(";");
    }
  }
}

async function main() {
  const { o } = options();
  const societes = Math.min(4_000_000, Number(o.societes) || 100_000);
  const delai = Number(o.delai) || 0;
  const u = exigerBaseLocale();
  const nom = `recours_essai_imports_${process.pid}`;
  const psql = (requete: string, base = "postgres") => execFileSync("psql", ["-X", "-q", "-At", "-h", u.hostname, "-p", u.port || "5432", "-U", decodeURIComponent(u.username || "postgres"), "-d", base, "-c", requete], { encoding: "utf8", env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } }).trim();
  const dossier = await mkdtemp(path.join(process.env.TMPDIR ?? tmpdir(), "recours-imports-"));
  psql(`CREATE DATABASE ${nom}`);
  const base = new URL(u);
  base.pathname = `/${nom}`;
  try {
    execFileSync(process.execPath, [path.join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: base.toString() }, stdio: "ignore" });
    const relais = await ouvrirRelais(base, { delaiMs: delai / 2 });
    const client = new PrismaClient({ datasourceUrl: relais.url });
    const TRAVAUX: [Connecteur<never>, string, Iterable<string>][] = [
      [uniteLegales as never, "unites.csv", unites(societes)], [etablissements as never, "etablissements.csv", lieux(societes)],
      [comptesPublies as never, "comptes.csv", comptes(Math.ceil(societes / 10))], [bodacc as never, "bodacc.jsonl", annonces(Math.ceil(societes / 5))],
    ];
    const releves: Mesure[] = [];
    try {
      for (const [connecteur, fichier, lignes] of TRAVAUX) {
        const chemin = path.join(dossier, fichier);
        const octetsFichier = await ecrire(chemin, lignes);
        const taille = () => Number(psql(`SELECT pg_database_size('${nom}')`));
        const passer = async (forcer: boolean) => {
          const avant = { ...relais.octets };
          const temps: number[] = [];
          let precedent = 0;
          let memoire = 0;
          const pouls = setInterval(() => { memoire = Math.max(memoire, process.memoryUsage().rss); }, 200);
          const t = performance.now();
          const { lot } = await importer(client, connecteur, chemin, {
            millesime: "2026-12-01", forcer,
            surProgression: ({ passage }) => { const m = performance.now(); if (passage === 2 && precedent) temps.push(m - precedent); precedent = m; },
          });
          clearInterval(pouls);
          return { lot, temps, ms: performance.now() - t, envoyes: relais.octets.envoyes - avant.envoyes, recus: relais.octets.recus - avant.recus, memoire };
        };
        const place = taille();
        const p = await passer(false);
        const ajoutes = taille() - place;
        const r = await passer(true);
        const k = p.lot.controles as { lignes: number; retenues: number };
        releves.push({
          source: connecteur.nom, lignes: k.lignes, retenues: k.retenues, octetsFichier, dureeMs: Math.round(p.ms), lignesParSeconde: Math.round(k.lignes / (p.ms / 1000)), tailleLot: connecteur.tailleLot ?? 2_000,
          lotMedianMs: Math.round(centile(p.temps, 50)), lotP95Ms: Math.round(centile(p.temps, 95)), envoyesParLigne: Math.round(p.envoyes / k.retenues), recusParLigne: Math.round(p.recus / k.retenues),
          baseAjouteeOctets: ajoutes, rejetees: p.lot.rejetees, memoireMo: Math.round(Math.max(p.memoire, r.memoire) / 1e6), rejeuMs: Math.round(r.ms), rejeuEnvoyesParLigne: Math.round(r.envoyes / k.retenues),
        });
        const m = releves.at(-1)!;
        console.log(`${m.source.padEnd(24)} ${nombre(m.lignes).padStart(10)} lignes · ${(m.dureeMs / 1000).toFixed(1).replace(".", ",")} s · ${nombre(m.lignesParSeconde)}/s · lot de ${nombre(m.tailleLot)} : ${m.lotMedianMs} ms (P95 ${m.lotP95Ms}) · ${m.envoyesParLigne} octets envoyés et ${m.recusParLigne} reçus par ligne gardée · +${Math.round(ajoutes / 1e6)} Mo en base · ${m.memoireMo} Mo de mémoire · rejoué en ${(m.rejeuMs / 1000).toFixed(1).replace(".", ",")} s`);
        await rm(chemin);
      }
    } finally {
      await client.$disconnect();
      await relais.fermer();
    }
    if (typeof o.sortie === "string") {
      await mkdir(path.dirname(path.resolve(o.sortie)), { recursive: true });
      await writeFile(o.sortie, `${JSON.stringify({ mesureLe: new Date().toISOString(), societes, allerRetourMs: delai, sources: releves }, null, 1)}\n`);
    }
  } finally {
    psql(`DROP DATABASE IF EXISTS ${nom} WITH (FORCE)`);
    await rm(dossier, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
