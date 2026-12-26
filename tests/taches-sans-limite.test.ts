/**
 * La base de production coupe toute requête à douze secondes, quelle que soit
 * la connexion. Le site s'en accommode ; un calcul de nuit dure des minutes.
 *
 * En local cette limite n'existe pas : tout passait, et tout aurait été coupé en
 * production. Ces essais tournent donc sur une base qui coupe, elle aussi.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { ouvrirLaBase } from "../scripts/base";
import { borner } from "../src/lib/indisponibilite";
import { RACINE, baseNeuve, psql, type BaseEssai } from "./aide/base";

let base: BaseEssai;
before(async () => {
  base = await baseNeuve();
  psql("postgres", `ALTER DATABASE ${base.nom} SET statement_timeout = '20ms'`);
});
after(() => base.fermer());

const LONGUE = "SELECT 1 AS ok FROM pg_sleep(0.2)";
async function avec<T>(client: PrismaClient, f: (c: PrismaClient) => Promise<T>): Promise<T> {
  try { return await f(client); } finally { await client.$disconnect(); }
}

test("une connexion ordinaire subit la limite de la base", async () => {
  await avec(new PrismaClient({ datasourceUrl: base.url, log: [] }), (c) => assert.rejects(c.$queryRawUnsafe(LONGUE), /57014|statement timeout/));
});

test("une tâche de fond la lève, seule comme dans une transaction", async () => {
  await avec(ouvrirLaBase(base.url), async (c) => {
    assert.deepEqual(await c.$queryRawUnsafe(LONGUE), [{ ok: 1 }]);
    assert.deepEqual(await c.$transaction((tx) => tx.$queryRawUnsafe(LONGUE)), [{ ok: 1 }]);
  });
});

test("le programme commun aux tâches la lève aussi, et le site garde la sienne", () => {
  const essai = (env: Record<string, string>) => {
    const propre = { ...process.env, DATABASE_URL: base.url, NODE_ENV: "test", ...env } as Record<string, string>;
    if (!env.NEXT_RUNTIME) delete propre.NEXT_RUNTIME;
    return execFileSync(process.execPath, ["--import", "tsx", "-e", `
      import("./src/lib/db").then(async (m) => { const { prisma } = m.default ?? m; const [r] = await prisma.$queryRawUnsafe("SHOW statement_timeout"); console.log(r.statement_timeout); await prisma.$disconnect(); });`],
      { cwd: RACINE, encoding: "utf8", env: propre as NodeJS.ProcessEnv }).trim();
  };
  assert.equal(essai({}), "0");
  assert.equal(essai({ NEXT_RUNTIME: "nodejs", DELAI_REQUETE_MS: "10000" }), "10s");
});

test("lever la limite ne rend pas le droit d'écrire", async () => {
  const lecture = `${base.url}&options=-c%20default_transaction_read_only%3Don`;
  await avec(ouvrirLaBase(lecture), async (c) => {
    assert.deepEqual(await c.$queryRawUnsafe(LONGUE), [{ ok: 1 }]);
    await assert.rejects(c.$executeRawUnsafe(`INSERT INTO "Mediateur" (id, nom) VALUES ('m', 'Essai')`), /25006|read-only/);
  });
  const voulue = new URL(borner("postgresql://h/b?options=-c%20statement_timeout%3D5000", 0)!);
  assert.equal(voulue.searchParams.get("options"), "-c statement_timeout=5000", "un réglage posé à la main n'est pas écrasé");
});

test("« sur-production.sh » lève la limite, avec ou sans le droit d'écrire", () => {
  // Le script demande l'adresse, puis l'accord : on lui répond par l'entrée standard.
  const lancer = (accord: string) => execFileSync("bash", ["scripts/sur-production.sh", "node", "-e", `
    const { PrismaClient } = require("@prisma/client"); const p = new PrismaClient();
    p.$queryRawUnsafe("SELECT current_setting('statement_timeout') AS t, current_setting('default_transaction_read_only') AS l").then((r) => { console.log("REGLAGES", r[0].t, r[0].l); return p.$disconnect(); });`],
    { cwd: RACINE, encoding: "utf8", input: `${base.url.split("?")[0]}\n${accord}\n`, stdio: ["pipe", "pipe", "pipe"] }).match(/REGLAGES (.*)/)?.[1];
  assert.equal(lancer(""), "0 on");
  assert.equal(lancer("oui"), "0 off");
});

test("aucun script n'ouvre la base sans lever la limite", () => {
  /** Le diagnostic doit subir la limite du site ; le jeu de démonstration ne vise jamais la production. */
  const PERMIS = new Set(["scripts/base.ts", "scripts/diagnostic-fiche.ts"]);
  const fautifs = readdirSync(path.join(RACINE, "scripts"), { recursive: true, encoding: "utf8" })
    .map((f) => `scripts/${f.replaceAll(path.sep, "/")}`).filter((f) => f.endsWith(".ts") && !PERMIS.has(f))
    .filter((f) => /new PrismaClient\((?!\{ datasourceUrl: borner\()/.test(readFileSync(path.join(RACINE, f), "utf8")));
  assert.deepEqual(fautifs, [], "passer par « ouvrirLaBase » (scripts/base.ts) ou par « src/lib/db »");
});

test("chaque fichier SQL à lancer sur une base pleine lève la limite", () => {
  const evolutions = readdirSync(path.join(RACINE, "prisma/evolutions"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".sql")).map((f) => `prisma/evolutions/${f}`);
  for (const f of [...evolutions, "scripts/index-annuaire.sql"]) assert.match(readFileSync(path.join(RACINE, f), "utf8"), /^SET (LOCAL )?statement_timeout = 0;$/m, f);
  assert.match(readFileSync(path.join(RACINE, "scripts/charger-adresses.sh"), "utf8"), /^export PGOPTIONS="-c statement_timeout=0"$/m);
});
