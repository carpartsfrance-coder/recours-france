/**
 * Lancer le site construit le temps d'un essai, et pouvoir le redémarrer.
 *
 * Il lit la même base que l'essai, avec un secret tiré au hasard : rien à régler
 * à la main. Il faut l'avoir construit avant (`npm run build`).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { exigerBaseLocale } from "./base-locale";

export type SiteLance = { site: string; secret: string; redemarrer(): Promise<void>; arreter(): Promise<void> };

const RACINE = path.resolve(__dirname, "../..");
/** Les options de « npm start » : l'essai lance le site comme l'hébergeur le lance. */
const DEMARRAGE: string[] = JSON.parse(readFileSync(path.join(RACINE, "package.json"), "utf8")).scripts.start.split(" ").slice(1);
const repond = (site: string) => fetch(`${site}/api/vivant`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);

export async function lancerSite(port = 3310, autres: Record<string, string> = {}): Promise<SiteLance> {
  exigerBaseLocale();
  const site = `http://localhost:${port}`;
  if (!existsSync(path.join(RACINE, ".next/BUILD_ID"))) throw new Error("Le site n’est pas construit : lancez d’abord « npm run build ».");
  if (await repond(site)) throw new Error(`Un site répond déjà sur ${site}. Arrêtez-le, ou visez-le avec --site=${site}.`);
  const secret = randomBytes(24).toString("hex");
  const env = {
    ...process.env, NODE_ENV: "production" as const, APP_URL: site, PURGE_ADRESSE: site, SECRET_INTERNE: secret,
    REGLE_INDEXATION: process.env.REGLE_INDEXATION || "services", MAIL_ENABLED: "false", ...autres,
  };
  let serveur: ChildProcess | null = null;

  const demarrer = async () => {
    const lance = spawn(process.execPath, ["node_modules/next/dist/bin/next", ...DEMARRAGE, "-p", String(port)], { cwd: RACINE, env, stdio: ["ignore", "ignore", "inherit"] });
    serveur = lance;
    for (let i = 0; i < 120; i++) {
      if (await repond(site)) return;
      if (lance.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    lance.kill();
    throw new Error(`Le site ne démarre pas sur ${site}.`);
  };
  const arreter = async () => {
    const lance = serveur;
    serveur = null;
    if (!lance || lance.exitCode !== null) return;
    const fini = new Promise((r) => lance.once("exit", r));
    lance.kill("SIGTERM");
    await fini;
  };
  // Un essai interrompu ne laisse pas de site derrière lui.
  process.once("exit", () => serveur?.kill());

  await demarrer();
  return { site, secret, arreter, redemarrer: async () => { await arreter(); await demarrer(); } };
}
