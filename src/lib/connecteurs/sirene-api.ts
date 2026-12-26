/**
 * Les nouveautés quotidiennes de Sirene, par l'API de l'Insee.
 *
 * L'API rend des objets imbriqués, le stock mensuel des colonnes. On ramène les
 * premiers aux secondes et l'on écrit un fichier : à partir de là, une seule
 * chaîne, avec les mêmes contrôles et la même reprise.
 *
 * Il faut une clé gratuite (`SIRENE_API_KEY`). Trente appels par minute au plus :
 * au-delà l'Insee répond 429.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import type { Jour } from "../dates";
import { variable } from "../sources/http";
import { lireJson } from "../collecte/telecharger";

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Objet) : {});

/** La période sans date de fin est l'état actuel ; les autres sont de l'histoire. */
export function aplatir(o: Objet): Objet {
  const periodes = (o.periodesUniteLegale ?? o.periodesEtablissement ?? []) as Objet[];
  const courante = periodes.find((p) => p.dateFin === null || p.dateFin === undefined) ?? periodes[0] ?? {};
  const plat: Objet = { ...o, ...objet(o.adresseEtablissement), ...courante };
  for (const [cle, v] of Object.entries(plat)) if (typeof v === "object" && v !== null) delete plat[cle];
  return Object.fromEntries(Object.entries(plat).map(([c, v]) => [c, v === null || v === undefined ? "" : String(v)]));
}

type Reponse = { header?: { total?: number; curseur?: string; curseurSuivant?: string }; unitesLegales?: Objet[]; etablissements?: Objet[] };

export async function nouveautesSirene(
  quoi: "siren" | "siret", du: Jour, dossier: string,
  o: { base?: string; cle?: string; autorise?: (u: URL) => boolean; attendre?: (ms: number) => Promise<void>; parMinute?: number } = {},
): Promise<{ chemin: string; attendues: number }> {
  const cle = o.cle ?? process.env.SIRENE_API_KEY?.trim();
  if (!cle) throw new Error("SIRENE_API_KEY absente : les nouveautés quotidiennes attendent la clé gratuite de l’Insee.");
  const base = o.base ?? variable("SIRENE_API_URL", "https://api.insee.fr/api-sirene/3.11");
  const champ = quoi === "siren" ? "dateDernierTraitementUniteLegale" : "dateDernierTraitementEtablissement";
  const attendre = o.attendre ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pas = Math.ceil(60_000 / (o.parMinute ?? 28));
  await mkdir(dossier, { recursive: true });
  const chemin = path.join(dossier, `${quoi}-depuis-${du}.jsonl`);
  const flux = createWriteStream(`${chemin}.partiel`);
  let curseur = "*";
  let attendues = 0;
  let lues = 0;
  for (;;) {
    const u = new URL(`${base}/${quoi}`);
    u.searchParams.set("q", `${champ}:[${du}T00:00:00 TO *]`);
    u.searchParams.set("nombre", "1000");
    u.searchParams.set("curseur", curseur);
    // Les valeurs masquées ne sont pas demandées : une fiche opposée n'a besoin
    // que de son statut pour être retirée.
    const r = await lireJson<Reponse>(u.toString(), { entetes: { "X-INSEE-Api-Key-Integration": cle }, autorise: o.autorise, attendre: o.attendre });
    const lignes = r.unitesLegales ?? r.etablissements ?? [];
    attendues = r.header?.total ?? attendues;
    for (const l of lignes) {
      lues++;
      if (!flux.write(`${JSON.stringify(aplatir(l))}\n`)) await new Promise<void>((x) => { flux.once("drain", () => x()); });
    }
    const suivant = r.header?.curseurSuivant;
    if (!suivant || suivant === curseur || lignes.length === 0) break;
    curseur = suivant;
    await attendre(pas);
  }
  await new Promise<void>((ok, ko) => { flux.on("error", ko); flux.end(ok); });
  if (lues < attendues) throw new Error(`Nouveautés Sirene incomplètes : ${lues} lignes reçues sur ${attendues}.`);
  await rename(`${chemin}.partiel`, chemin);
  return { chemin, attendues };
}
