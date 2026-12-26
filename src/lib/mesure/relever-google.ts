/**
 * Prendre les relevés de Google et les ranger, chacun à sa vraie date.
 *
 * Tout peut s'arrêter en route : le quota du jour, une panne, une coupure. Ce
 * qui est relevé est écrit tout de suite, et la commande suivante reprend à ce
 * qui manque.
 */
import type { PrismaClient } from "@prisma/client";
import { absolu } from "../adresse";
import { ajouterJours, versJour, type Jour } from "../dates";
import type { Client } from "../faits/retraits";
import { cheminDe, familleDe, identifiantDe } from "./adresses";
import { ErreurGoogle, type SearchConsole } from "./search-console";

const JOUR_MS = 86_400_000;
const PARALLELE = 4;
/** Les chiffres des derniers jours bougent encore chez Google. */
const DELAI_FINAL_JOURS = 3;
export const parJour = (): number => { const n = Number(process.env.SEARCH_CONSOLE_PAR_JOUR || 1_800); return Number.isFinite(n) && n > 0 ? Math.min(2_000, Math.floor(n)) : 1_800; };

export type BilanInspection = { faites: number; restantes: number; arret: string | null };

/** Ce qu'on peut encore demander aujourd'hui sans prendre la part des autres usages. */
export async function budgetInspections(client: Client, maintenant = new Date()): Promise<number> {
  return Math.max(0, parJour() - await client.mesureIndexation.count({ where: { origine: "inspection", mesureeLe: { gt: new Date(maintenant.getTime() - JOUR_MS) } } }));
}

export async function inspecterPages(client: PrismaClient, sc: SearchConsole, chemins: string[], o: { budget: number; surPaquet?: (faites: number, total: number) => void }): Promise<BilanInspection> {
  const file = chemins.slice(0, o.budget);
  const changements = new Map((await client.fichePublique.findMany({ where: { chemin: { in: file } }, select: { chemin: true, modifieeLe: true } })).map((f) => [f.chemin, f.modifieeLe]));
  let faites = 0;
  let arret: string | null = null;
  await Promise.all(Array.from({ length: PARALLELE }, async () => {
    for (let c = file.shift(); c && !arret; c = file.shift()) {
      try {
        const i = await sc.inspecter(absolu(c));
        // La date de la réponse, pas celle du début de la commande.
        await client.mesureIndexation.create({ data: { chemin: c, mesureeLe: new Date(), origine: "inspection", ...i, changementLe: changements.get(c) ?? null } });
        if (++faites % 100 === 0) o.surPaquet?.(faites, chemins.length);
      } catch (e) {
        if (!(e instanceof ErreurGoogle)) throw e;
        // Une adresse refusée n'arrête pas les autres. Un compte ou un quota refusé, si.
        if (e.genre !== "demande") arret = e.message;
      }
    }
  }));
  return { faites, restantes: chemins.length - faites, arret: arret ?? (chemins.length > o.budget ? "limite du jour atteinte" : null) };
}

type Compte = { jour: Jour; famille: string; detail: string; nombre: number };
/** Les chiffres de Google remplacent ceux du même jour : un relevé refait ne s'ajoute pas. */
export async function ecrireComptesGoogle(client: Client, comptes: Compte[]): Promise<void> {
  if (!comptes.length) return;
  await client.$executeRawUnsafe(
    `INSERT INTO "EvenementAgrege" (jour, nom, famille, detail, groupe, nombre) SELECT x.jour::date, 'google', x.famille, x.detail, '', x.nombre FROM jsonb_to_recordset($1::jsonb) AS x(jour text, famille text, detail text, nombre bigint)
     ON CONFLICT (jour, nom, famille, detail, groupe) DO UPDATE SET nombre = EXCLUDED.nombre`, JSON.stringify(comptes),
  );
}

export type LigneMesure = { chemin: string; jour: Jour; jours: number; impressions: number; clics: number; position: number | null };
export async function ecrireRecherche(client: Client, lignes: LigneMesure[]): Promise<void> {
  for (let i = 0; i < lignes.length; i += 5_000) {
    await client.$executeRawUnsafe(
      `INSERT INTO "MesureRecherche" (chemin, jour, jours, impressions, clics, position) SELECT x.chemin, x.jour::date, x.jours, x.impressions, x.clics, x.position FROM jsonb_to_recordset($1::jsonb) AS x(chemin text, jour text, jours int, impressions int, clics int, position float8)
       ON CONFLICT (chemin, jour, jours) DO UPDATE SET impressions = EXCLUDED.impressions, clics = EXCLUDED.clics, position = EXCLUDED.position`, JSON.stringify(lignes.slice(i, i + 5_000)),
    );
  }
}

/** Une même page peut arriver sous deux adresses (avec et sans « www ») : on additionne, et la position se pondère. */
export function regrouper(lignes: { cles: string[]; clics: number; impressions: number; position: number }[], dans = new Map<string, { clics: number; impressions: number; poids: number }>()) {
  for (const l of lignes) {
    const chemin = cheminDe(l.cles[0]);
    if (!chemin) continue;
    const t = dans.get(chemin) ?? { clics: 0, impressions: 0, poids: 0 };
    t.clics += l.clics; t.impressions += l.impressions; t.poids += l.position * l.impressions;
    dans.set(chemin, t);
  }
  return dans;
}

/**
 * Affichages et clics jour par jour : les totaux par genre de page pour tout le
 * site, et le détail pour les seules fiches d'un essai. Garder chaque page de
 * chaque jour remplirait la base sans rien apprendre de plus.
 */
export async function releverPerformances(client: PrismaClient, sc: SearchConsole, o: { maintenant?: Date; depuis?: Jour; dire?: (t: string) => void } = {}): Promise<{ jours: number }> {
  const maintenant = o.maintenant ?? new Date();
  const dernier = await client.evenementAgrege.aggregate({ where: { nom: "google", famille: "site", detail: "affichages" }, _max: { jour: true } });
  const fin = ajouterJours(versJour(maintenant)!, -DELAI_FINAL_JOURS);
  let jour = o.depuis ?? (dernier._max.jour ? ajouterJours(versJour(dernier._max.jour)!, 1) : ajouterJours(fin, -27));
  const suivies = new Set((await client.$queryRawUnsafe<{ type: string; cle: string; chemin: string | null }[]>(`SELECT DISTINCT a.type::text AS type, a.cle, f.chemin FROM "AffectationEssai" a JOIN "Essai" e ON e.nom = a.essai AND e."arreteLe" IS NULL LEFT JOIN "FichePublique" f ON f.type = a.type AND f.cle = a.cle`))
    .map((m) => (m.type === "ENTREPRISE" ? `E:${m.cle}` : m.chemin ?? "")));
  let jours = 0;
  for (; jour <= fin; jour = ajouterJours(jour, 1)) {
    const [total] = await sc.performances(jour, jour);
    const pages = regrouper(await sc.performances(jour, jour, ["page"]));
    const comptes = new Map<string, number>();
    const plus = (famille: string, detail: string, n: number) => comptes.set(`${famille}\t${detail}`, (comptes.get(`${famille}\t${detail}`) ?? 0) + n);
    plus("site", "affichages", total?.impressions ?? 0); plus("site", "clics", total?.clics ?? 0);
    for (const [chemin, p] of pages) { const f = familleDe(chemin); plus(f, "affichages", p.impressions); plus(f, "clics", p.clics); plus(f, "pages-affichees", 1); }
    await ecrireRecherche(client, [...pages].filter(([c]) => suivies.has(identifiantDe(c))).map(([chemin, p]) => ({ chemin, jour, jours: 1, impressions: p.impressions, clics: p.clics, position: p.impressions ? p.poids / p.impressions : null })));
    // Les totaux en dernier : ils disent que ce jour est fini.
    await ecrireComptesGoogle(client, [...comptes].map(([k, nombre]) => { const [famille, detail] = k.split("\t"); return { jour, famille, detail, nombre }; }));
    jours++;
    o.dire?.(`${jour} : ${(total?.impressions ?? 0).toLocaleString("fr-FR")} affichages, ${(total?.clics ?? 0).toLocaleString("fr-FR")} clics, ${pages.size.toLocaleString("fr-FR")} pages`);
  }
  return { jours };
}

/** Les pages que Google a montrées ces derniers mois : le passé dont le tirage tient compte. */
export async function releverHistorique(client: PrismaClient, sc: SearchConsole, o: { maintenant?: Date; mois?: number; dire?: (t: string) => void } = {}): Promise<{ pages: number }> {
  const mois = Math.min(16, Math.max(1, o.mois ?? 16));
  const fin = ajouterJours(versJour(o.maintenant ?? new Date())!, -DELAI_FINAL_JOURS);
  const pages = new Map<string, { clics: number; impressions: number; poids: number }>();
  // Mois par mois : Google limite le nombre de lignes par demande, pas le nombre de demandes.
  for (let m = 0; m < mois; m++) {
    const [du, au] = [ajouterJours(fin, -30 * (m + 1) + 1), ajouterJours(fin, -30 * m)];
    regrouper(await sc.performances(du, au, ["page"]), pages);
    o.dire?.(`${du} au ${au} : ${pages.size.toLocaleString("fr-FR")} pages connues`);
  }
  const lignes = [...pages].map(([chemin, p]) => ({ chemin, jour: fin, jours: 30 * mois, impressions: p.impressions, clics: p.clics, position: p.impressions ? p.poids / p.impressions : null }));
  await client.$transaction(async (tx) => {
    await tx.mesureRecherche.deleteMany({ where: { jours: { gt: 31 } } });
    await ecrireRecherche(tx, lignes);
  }, { timeout: 300_000, maxWait: 10_000 });
  return { pages: pages.size };
}
