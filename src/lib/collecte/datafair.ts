/**
 * Exporter un jeu publié avec data-fair, l'outil du portail de l'ADEME.
 *
 * Il n'existe pas de fichier tout prêt pour un jeu tenu à jour ligne à ligne :
 * on suit le lien « suite » que la source rend avec chaque page. Seules les
 * colonnes utiles sont demandées ; les téléphones et les courriels, jamais.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { lireJson, TelechargementRefuse, type OptionsTelechargement } from "./telecharger";

type Page = { total: number; results: Record<string, unknown>[]; next?: string };
type Options = { colonnes: string[]; tri?: string; parPage?: number; surProgression?: OptionsTelechargement["surProgression"] } & Pick<NonNullable<Parameters<typeof lireJson>[1]>, "autorise" | "attendre">;

/** Le portail est public et partagé : une pause entre deux pages. */
const PAUSE_MS = 250;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function etatDataFair(base: string, o: Pick<Options, "autorise" | "attendre"> = {}): Promise<{ le: string | null; lignes: number | null }> {
  const d = await lireJson<{ dataUpdatedAt?: string; updatedAt?: string; count?: number }>(base, o);
  return { le: (d.dataUpdatedAt ?? d.updatedAt ?? null)?.slice(0, 10) ?? null, lignes: d.count ?? null };
}

export async function exporterDataFair(base: string, dossier: string, nom: string, o: Options): Promise<{ chemin: string | null; attendues: number; url: string }> {
  const { attendre = pause } = o;
  const debut = new URL(`${base}/lines`);
  debut.searchParams.set("size", String(o.parPage ?? 10_000));
  debut.searchParams.set("select", o.colonnes.join(","));
  if (o.tri) debut.searchParams.set("sort", o.tri);
  await mkdir(dossier, { recursive: true });
  const final = path.join(dossier, `${nom}.jsonl`);
  const partiel = `${final}.partiel`;
  const f = createWriteStream(partiel);
  const ferme = new Promise<void>((ok, ko) => { f.on("error", ko); f.on("close", () => ok()); });
  let total = 0;
  let lues = 0;
  try {
    for (let suite: string | undefined = debut.toString(), premiere = true; suite; premiere = false) {
      if (!premiere) await attendre(PAUSE_MS);
      const page: Page = await lireJson<Page>(suite, o);
      if (premiere) total = page.total;
      for (const l of page.results) if (!f.write(`${JSON.stringify(l)}\n`)) await new Promise<void>((x) => { f.once("drain", () => x()); });
      lues += page.results.length;
      o.surProgression?.(lues, total);
      if (!page.next || page.results.length === 0) break;
      const u: URL = new URL(page.next, debut);
      // La suite d'un jeu est dans le même jeu : ailleurs, on n'y va pas.
      if (u.host !== debut.host || u.pathname !== debut.pathname) throw new TelechargementRefuse(`suite inattendue : ${u.host}${u.pathname}`);
      u.protocol = debut.protocol;
      suite = u.toString();
    }
  } catch (e) {
    f.destroy();
    await ferme.catch(() => undefined);
    await rm(partiel, { force: true });
    throw e;
  }
  f.end();
  await ferme;
  // Le jeu peut grandir pendant la lecture, jamais rétrécir de lui-même.
  if (lues < total) { await rm(partiel, { force: true }); throw new TelechargementRefuse(`export incomplet : ${lues} lignes sur ${total}`); }
  if (lues === 0) { await rm(partiel, { force: true }); return { chemin: null, attendues: 0, url: debut.toString() }; }
  await rename(partiel, final);
  return { chemin: final, attendues: total, url: debut.toString() };
}
