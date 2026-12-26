/** Une base neuve, au schéma du projet, effacée à la fin : on mesure sans toucher à rien. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { exigerBaseLocale } from "../essais/base-locale";

export type BaseJetable = { url: URL; /** Place occupée, index compris, en octets. */ taille: () => number };

export async function avecBaseJetable<T>(suffixe: string, travail: (base: BaseJetable) => Promise<T>): Promise<T> {
  const u = exigerBaseLocale();
  const nom = `recours_essai_${suffixe}_${process.pid}`;
  const psql = (requete: string) => execFileSync("psql", ["-X", "-q", "-At", "-h", u.hostname, "-p", u.port || "5432", "-U", decodeURIComponent(u.username || "postgres"), "-d", "postgres", "-c", requete], { encoding: "utf8", env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } }).trim();
  psql(`CREATE DATABASE ${nom}`);
  try {
    const url = new URL(u);
    url.pathname = `/${nom}`;
    execFileSync(process.execPath, [path.join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: "ignore" });
    return await travail({ url, taille: () => Number(psql(`SELECT pg_database_size('${nom}')`)) });
  } finally {
    psql(`DROP DATABASE IF EXISTS ${nom} WITH (FORCE)`);
  }
}
