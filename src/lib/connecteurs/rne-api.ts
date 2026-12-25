/**
 * Interroger le registre national, société par société.
 *
 * L'INPI accorde dix mille appels par jour et par compte, et il en faut deux
 * par société. On ne lira donc jamais treize millions de sociétés ainsi : on
 * commence par celles dont la fiche sert déjà à quelqu'un, et l'on garde une
 * part pour celles à qui il ne manque que des comptes chiffrés.
 *
 * Sans `INPI_USERNAME` et `INPI_PASSWORD`, rien ne part.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { delaiDemande, identite } from "../collecte/telecharger";
import { variable } from "../sources/http";
import { expurger } from "./rne";

const OFFICIEL = "https://registre-national-entreprises.inpi.fr/api";
const TROP_LONG = 60_000;

export const rneConfigure = (): boolean => Boolean(process.env.INPI_USERNAME?.trim() && process.env.INPI_PASSWORD?.trim());

/** Quota atteint, compte refusé, registre fermé : inutile de continuer cette nuit. */
export class RegistreFerme extends Error {
  constructor(message: string) { super(message); this.name = "RegistreFerme"; }
}

export type OptionsRegistre = { base?: string; compte?: { nom: string; secret: string }; attendre?: (ms: number) => Promise<void>; intervalleMs?: number };

export function ouvrirRegistre(o: OptionsRegistre = {}) {
  const base = o.base ?? variable("INPI_API_URL", OFFICIEL);
  const compte = o.compte ?? { nom: process.env.INPI_USERNAME?.trim() ?? "", secret: process.env.INPI_PASSWORD?.trim() ?? "" };
  const attendre = o.attendre ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const intervalle = o.intervalleMs ?? 500;
  let jeton: string | null = null;
  let dernier = 0;

  const demander = async (chemin: string, init: RequestInit = {}): Promise<Response> => {
    for (let essai = 0; ; essai++) {
      const pause = dernier + intervalle - Date.now();
      if (pause > 0) await attendre(pause);
      dernier = Date.now();
      let r: Response | null = null;
      try {
        r = await fetch(`${base}${chemin}`, { ...init, headers: { Accept: "application/json", "User-Agent": identite(), ...(init.headers ?? {}) }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        if (essai >= 3) throw new RegistreFerme(`le registre ne répond pas : ${(e as Error).message}`);
      }
      if (r && r.status !== 429 && r.status < 500) return r;
      const delai = delaiDemande(r?.headers.get("retry-after") ?? null, essai);
      await r?.body?.cancel();
      if (essai >= 3 || delai > TROP_LONG) throw new RegistreFerme(r?.status === 429 ? "quota du jour atteint" : `le registre répond ${r?.status ?? "par une coupure"}`);
      await attendre(delai);
    }
  };
  const connecter = async (): Promise<string> => {
    if (!compte.nom || !compte.secret) throw new RegistreFerme("INPI_USERNAME et INPI_PASSWORD absents : créer un compte gratuit sur data.inpi.fr");
    const r = await demander("/sso/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: compte.nom, password: compte.secret }) });
    // Un refus répété bloquerait le compte : on s'arrête au premier.
    if (!r.ok) { await r.body?.cancel(); throw new RegistreFerme(`compte INPI refusé (${r.status})`); }
    const { token } = (await r.json()) as { token?: string };
    if (!token) throw new RegistreFerme("l’INPI n’a pas donné de jeton");
    return (jeton = token);
  };
  /** `null` : le registre ne connaît pas cette adresse. */
  const lire = async (chemin: string): Promise<Record<string, unknown> | null> => {
    for (let essai = 0; ; essai++) {
      const r = await demander(chemin, { headers: { Authorization: `Bearer ${jeton ?? (await connecter())}` } });
      if (r.ok) return (await r.json()) as Record<string, unknown>;
      await r.body?.cancel();
      if (r.status === 404) return null;
      if (r.status === 401 && essai === 0) { jeton = null; continue; }
      throw new RegistreFerme(`accès refusé par le registre (${r.status})`);
    }
  };

  return {
    /** Tout ce qu'on garde d'une société, déjà débarrassé de ce qui concerne des personnes. */
    async societe(siren: string): Promise<object> {
      const luLe = new Date().toISOString().slice(0, 10);
      const s = await lire(`/companies/${siren}`);
      if (s === null) return { siren, luLe, absente: true };
      return expurger({ ...s, siren, luLe, pieces: (await lire(`/companies/${siren}/attachments`)) ?? {} }) as object;
    },
  };
}

/** Écrit une ligne par société. Un arrêt en route garde ce qui a déjà été lu. */
export async function lireAuRegistre(sirens: string[], dossier: string, nom: string, o: OptionsRegistre & { surProgression?: (recus: number, total: number | null) => void } = {}): Promise<{ chemin: string; lues: number; arret: string | null }> {
  await mkdir(dossier, { recursive: true });
  const chemin = path.join(dossier, `${nom}.jsonl`);
  const flux = createWriteStream(`${chemin}.partiel`);
  const registre = ouvrirRegistre(o);
  let lues = 0;
  let arret: string | null = null;
  for (const siren of sirens) {
    try {
      const l = await registre.societe(siren);
      if (!flux.write(`${JSON.stringify(l)}\n`)) await new Promise<void>((x) => { flux.once("drain", () => x()); });
      lues++;
      o.surProgression?.(lues, sirens.length);
    } catch (e) {
      if (!(e instanceof RegistreFerme)) throw e;
      arret = e.message;
      break;
    }
  }
  await new Promise<void>((ok, ko) => { flux.on("error", ko); flux.end(ok); });
  await rename(`${chemin}.partiel`, chemin);
  return { chemin, lues, arret };
}

const RELIRE_APRES = "90 days";
/** Les formes juridiques inscrites au registre : ni associations, ni administrations. */
const INSCRITES = `left(e."categorieJuridique", 1) IN ('3', '4', '5', '6') AND (e."syncRne" IS NULL OR e."syncRne" < now() - interval '${RELIRE_APRES}')`;

/** Dossiers publics, puis fiches lues, puis fiches sans comptes chiffrés. Un cinquième va aux sociétés qui en sont proches. */
export async function aDemander(client: PrismaClient, limite: number): Promise<string[]> {
  const proches = await client.$queryRawUnsafe<{ siren: string }[]>(
    `SELECT siren FROM (SELECT DISTINCT x.siren FROM "ExerciceComptable" x JOIN "Entreprise" e ON e.siren = x.siren
       WHERE x."sourceMontants" IS NULL AND x.confidentialite <> 'CONFIDENTIEL' AND x."dateCloture" > current_date - 1100 AND ${INSCRITES}
         AND NOT EXISTS (SELECT 1 FROM "FichePublique" f WHERE f.type = 'ENTREPRISE' AND f.cle = x.siren)) t ORDER BY md5(siren) LIMIT $1`, Math.floor(limite / 5));
  const utiles = await client.$queryRawUnsafe<{ siren: string }[]>(
    `SELECT siren FROM (SELECT e.siren, e."syncRne",
         CASE WHEN EXISTS (SELECT 1 FROM "Signalement" s WHERE s."entrepriseId" = e.id AND s.moderation = 'PUBLIE') THEN 1
              WHEN EXISTS (SELECT 1 FROM "ConsultationJour" c WHERE c.type = 'ENTREPRISE' AND c.cle = e.siren AND c.jour > current_date - 30) THEN 2
              WHEN NOT EXISTS (SELECT 1 FROM "ExerciceComptable" x WHERE x.siren = e.siren AND x."sourceMontants" IS NOT NULL) THEN 3 ELSE 4 END AS rang
       FROM "FichePublique" f JOIN "Entreprise" e ON e.siren = f.cle WHERE f.type = 'ENTREPRISE' AND ${INSCRITES}) t
     ORDER BY rang, "syncRne" NULLS FIRST, md5(siren) LIMIT $1`, limite - proches.length);
  return [...utiles, ...proches].map((x) => x.siren);
}
