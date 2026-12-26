/** Ce que montre la page « Mesure » de l'administration. Lecture seule. */
import type { PrismaClient } from "@prisma/client";
import { ajouterJours, versJour, type Jour } from "../dates";
import { decompteFiches, type Decompte } from "./conduire";
import { decider, type LigneDecision } from "./decisions";
import { constaterSecurite, constaterTechnique, construireRapport, type Rapport } from "./rapport";

export const JOURS_MONTRES = 90;

/** Une valeur par jour. `null` : ce jour-là n'a pas été mesuré, ce n'est pas zéro. */
export type Serie = { nom: string; valeurs: (number | null)[] };
export type Courbes = { jours: Jour[]; proposees: Serie; indexees: Serie; googlebot: Serie; affichages: Serie; clics: Serie };
export type Tableau = {
  fiches: Decompte;
  google: { indexees: { nombre: number; le: Jour } | null; affichages28: number | null; clics28: number | null; jusquau: Jour | null };
  /** Pages relues par Googlebot depuis sept jours, vérifiées par le DNS. null : aucun passage vérifié à ce jour. */
  relues7: number | null; nonVerifies7: number;
  courbes: Courbes;
  familles: { famille: string; pages: number; erreurs: number }[];
  gestes: { detail: string; nombre: number }[];
  technique: Rapport["technique"];
  decisions: LigneDecision[];
  essai: Rapport | null;
};

export async function chargerTableau(client: PrismaClient, maintenant = new Date()): Promise<Tableau> {
  const aujourdhui = versJour(maintenant)!;
  // Les courbes s'arrêtent à hier : un jour commencé ressemblerait à une chute.
  const debut = ajouterJours(aujourdhui, -JOURS_MONTRES);
  // L'essai en cours, sinon le dernier préparé, sinon le dernier terminé.
  const essais = await client.essai.findMany({ select: { nom: true, departLe: true, arreteLe: true, initial: true, figeLe: true }, orderBy: { figeLe: "desc" } });
  const choisi = essais.find((e) => e.departLe && !e.arreteLe) ?? essais.find((e) => !e.arreteLe) ?? essais[0] ?? null;
  const [fiches, lignes, dernierIndex, periode, relues, familles, gestes, securite, technique, essai] = await Promise.all([
    decompteFiches(client),
    client.$queryRawUnsafe<{ jour: string; cle: string; n: number }[]>(
      `SELECT to_char(jour, 'YYYY-MM-DD') AS jour, CASE WHEN nom = 'photo' THEN 'proposees' WHEN nom = 'googlebot' THEN 'googlebot' ELSE detail END AS cle, sum(nombre)::float8 AS n FROM "EvenementAgrege"
       WHERE jour >= $1::date AND ((nom = 'photo' AND detail = 'proposees' AND groupe = '' AND famille <> 'annuaire') OR nom = 'googlebot' OR (nom = 'google' AND famille = 'site' AND detail IN ('indexees', 'affichages', 'clics'))) GROUP BY 1, 2`, debut,
    ),
    client.evenementAgrege.findFirst({ where: { nom: "google", famille: "site", detail: "indexees" }, orderBy: { jour: "desc" } }),
    client.$queryRawUnsafe<{ jusquau: string | null; affichages: number | null; clics: number | null }[]>(
      `WITH fin AS (SELECT max(jour) AS j FROM "EvenementAgrege" WHERE nom = 'google' AND famille = 'site' AND detail = 'affichages')
       SELECT to_char(fin.j, 'YYYY-MM-DD') AS jusquau, sum(nombre) FILTER (WHERE detail = 'affichages')::float8 AS affichages, sum(nombre) FILTER (WHERE detail = 'clics')::float8 AS clics
       FROM fin LEFT JOIN "EvenementAgrege" e ON e.nom = 'google' AND e.famille = 'site' AND e.jour > fin.j - 28 AND e.jour <= fin.j GROUP BY fin.j`,
    ),
    client.$queryRawUnsafe<{ total: number; semaine: number; douteuses: number }[]>(
      `SELECT (SELECT count(*)::int FROM "PassageRobot") AS total, (SELECT count(*)::int FROM "PassageRobot" WHERE "dernierLe" > $1::timestamp - interval '7 days') AS semaine,
        (SELECT coalesce(sum(nombre), 0)::int FROM "EvenementAgrege" WHERE nom = 'googlebot-non-verifie' AND jour > $1::date - 7) AS douteuses`, maintenant,
    ),
    client.$queryRawUnsafe<{ famille: string; pages: number; erreurs: number }[]>(`SELECT famille, sum(nombre)::float8 AS pages, coalesce(sum(nombre) FILTER (WHERE detail = '5xx'), 0)::float8 AS erreurs FROM "EvenementAgrege" WHERE nom = 'page' AND jour > $1::date - 7 GROUP BY famille ORDER BY 2 DESC`, maintenant),
    client.$queryRawUnsafe<{ detail: string; nombre: number }[]>(`SELECT detail, sum(nombre)::float8 AS nombre FROM "EvenementAgrege" WHERE nom = 'geste' AND jour > $1::date - 28 GROUP BY detail ORDER BY 2 DESC`, maintenant),
    constaterSecurite(client, maintenant), constaterTechnique(client, maintenant, choisi),
    choisi ? construireRapport(client, choisi.nom, maintenant) : null,
  ]);
  const parCle = new Map(lignes.map((l) => [`${l.cle}:${l.jour}`, l.n]));
  const jours = Array.from({ length: JOURS_MONTRES }, (_, i) => ajouterJours(debut, i));
  // Un jour sans passage de Googlebot vaut zéro une fois que le serveur compte, et rien avant.
  const premierPassage = lignes.filter((l) => l.cle === "googlebot").map((l) => l.jour).sort()[0] ?? null;
  const serie = (nom: string, cle: string): Serie => ({ nom, valeurs: jours.map((j) => parCle.get(`${cle}:${j}`) ?? (cle === "googlebot" && premierPassage && j >= premierPassage ? 0 : null)) });
  const p = periode[0];
  return {
    fiches, technique, essai, familles, gestes,
    google: { indexees: dernierIndex ? { nombre: Number(dernierIndex.nombre), le: versJour(dernierIndex.jour)! } : null, affichages28: p?.jusquau ? p.affichages : null, clics28: p?.jusquau ? p.clics : null, jusquau: p?.jusquau ?? null },
    relues7: relues[0].total ? relues[0].semaine : null, nonVerifies7: relues[0].douteuses,
    courbes: { jours, proposees: serie("Fiches proposées", "proposees"), indexees: serie("Pages indexées, selon Google", "indexees"), googlebot: serie("Passages de Googlebot", "googlebot"), affichages: serie("Affichages dans Google", "affichages"), clics: serie("Clics depuis Google", "clics") },
    decisions: essai?.decisions ?? decider({ jour: null, securite, technique, historiques: null, relues: {}, retour: {}, principale: null, confirmation: null }),
  };
}
