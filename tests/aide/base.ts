/**
 * Une base neuve par fichier de test, copiée d'un modèle.
 *
 * Copier une base vide prend un dixième de seconde ; refaire le schéma en
 * prendrait deux. Le modèle porte l'empreinte du schéma dans son nom : il se
 * refait seul quand le schéma change.
 *
 * Serveur visé : `BASE_ESSAI_URL`, sinon celui de `DATABASE_URL`. Dans les deux
 * cas il doit être local, et les bases créées ici s'appellent « recours_test_… ».
 */
import "../../scripts/essais/reglages";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { exigerBaseLocale } from "../../scripts/essais/base-locale";

export const RACINE = path.resolve(__dirname, "../..");

if (!process.env.DATABASE_URL && existsSync(path.join(RACINE, ".env"))) {
  const m = readFileSync(path.join(RACINE, ".env"), "utf8").match(/^DATABASE_URL="?([^"\n]+)"?/m);
  if (m) process.env.DATABASE_URL = m[1];
}

function serveur(base: string): string {
  const u = exigerBaseLocale(process.env.BASE_ESSAI_URL ?? process.env.DATABASE_URL);
  u.pathname = `/${base}`;
  // Les fichiers d'essai tournent ensemble : chacun se contente de peu, pour que
  // tous tiennent dans les connexions d'un PostgreSQL ordinaire.
  if (!u.searchParams.has("connection_limit")) { u.searchParams.set("connection_limit", "4"); u.searchParams.set("pool_timeout", "60"); }
  return u.toString();
}

export function psql(base: string, sql: string): string {
  const u = new URL(serveur("recours_test"));
  return execFileSync("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", u.hostname, "-p", u.port || "5432", "-U", u.username || "postgres", "-d", base, "-c", sql], {
    encoding: "utf8",
    env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function psqlFichier(base: string, fichier: string): string {
  const u = new URL(serveur("recours_test"));
  return execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", u.hostname, "-p", u.port || "5432", "-U", u.username || "postgres", "-d", base, "-f", fichier], {
    encoding: "utf8",
    env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function pousserSchema(base: string, schema: string): string {
  return execFileSync(process.execPath, [path.join(RACINE, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", schema], {
    encoding: "utf8",
    cwd: RACINE,
    env: { ...process.env, DATABASE_URL: serveur(base) },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const existe = (base: string) => psql("postgres", `SELECT count(*) FROM pg_database WHERE datname = '${base}'`) === "1";

/**
 * L'ordre alphabétique dépend de la base : celle de l'hébergeur trie en anglais,
 * sans regarder les tirets, une base neuve trie souvent octet par octet. Avec
 * TRI_ESSAI=en-US, tous les essais tournent dans l'ordre de l'hébergeur.
 */
const TRI = process.env.TRI_ESSAI?.replace(/[^A-Za-z-]/g, "");
const TRIER = TRI ? ` TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE '${TRI}' LOCALE 'C.UTF-8'` : "";

/** Le modèle est construit sous un nom provisoire puis renommé : deux tests lancés ensemble ne se marchent pas dessus. */
export function modele(schema = path.join(RACINE, "prisma/schema.prisma")): string {
  const nom = `recours_test_modele_${createHash("sha256").update(readFileSync(schema)).update(TRIER).digest("hex").slice(0, 12)}`;
  if (existe(nom)) return nom;
  const provisoire = `recours_test_prep_${randomBytes(5).toString("hex")}`;
  psql("postgres", `CREATE DATABASE ${provisoire}${TRIER}`);
  pousserSchema(provisoire, schema);
  try {
    psql("postgres", `ALTER DATABASE ${provisoire} RENAME TO ${nom}`);
  } catch {
    // Un autre test l'a fait entre-temps : on garde le sien.
    psql("postgres", `DROP DATABASE IF EXISTS ${provisoire}`);
  }
  return nom;
}

export type BaseEssai = { nom: string; url: string; prisma: PrismaClient; fermer: () => Promise<void> };

export async function baseNeuve(schema?: string): Promise<BaseEssai> {
  const nom = `recours_test_${process.pid}_${randomBytes(4).toString("hex")}`;
  const source = modele(schema);
  for (let essai = 0; ; essai++) {
    try {
      psql("postgres", `CREATE DATABASE ${nom} TEMPLATE ${source}`);
      break;
    } catch (e) {
      // PostgreSQL refuse deux copies simultanées du même modèle.
      if (essai >= 40) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const url = serveur(nom);
  const prisma = new PrismaClient({ datasourceUrl: url });
  return {
    nom,
    url,
    prisma,
    fermer: async () => {
      await prisma.$disconnect();
      psql("postgres", `DROP DATABASE IF EXISTS ${nom} WITH (FORCE)`);
    },
  };
}
