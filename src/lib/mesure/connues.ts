/**
 * Ce que Google sait déjà de nos fiches, d'après les relevés que nous avons.
 *
 * Trois sources, aucune complète : les performances de recherche, les relevés
 * d'indexation et les passages de Googlebot vérifiés par le serveur. Une fiche
 * absente des trois n'est pas « inconnue de Google », elle est inconnue de nous.
 */
import type { Client } from "../faits/retraits";
import { cheminDe, identifiantDe } from "./adresses";
import type { Issue } from "./statistiques";

export type Observation = { verdict: string | null; couverture: string | null; googleCanonical: string | null };

/** Les phrases de Google changent de langue avec celle du compte : on reconnaît les deux. */
const INDEXEE = /^(submitted and indexed|indexed|envoyée et indexée|indexée)/i;
const INCONNUE = /unknown to google|google ne reconnaît pas|inconnue de google/i;

/**
 * Ce qu'un relevé dit d'une page. « Autorisée à l'indexation » ou une réponse
 * 200 ne prouvent rien : seul l'état enregistré par Google compte.
 */
export function issueDe(o: Observation, chemin: string): Issue {
  const choisie = o.googleCanonical ? cheminDe(o.googleCanonical) : null;
  // Google a préféré une autre page, chez nous ou ailleurs. Le même numéro sous un ancien nom est une autre adresse.
  const ailleurs = Boolean(o.googleCanonical) && choisie !== chemin;
  if (o.verdict === "PASS" || (!o.verdict && INDEXEE.test(o.couverture ?? ""))) return ailleurs ? "autre" : "oui";
  if (o.verdict === "NEUTRAL" || o.verdict === "FAIL" || o.verdict === "PARTIAL") return ailleurs ? "autre" : "non";
  return !o.verdict && o.couverture ? (ailleurs ? "autre" : "non") : "inconnu";
}

export type Connue = { impressions: number; clics: number; /** Dernier relevé d'indexation, s'il y en a un. */ indexee: boolean | null; jamaisVue: boolean };

/** Par identifiant (`identifiantDe`) : une adresse a pu changer de nom depuis le relevé. */
export async function connuesDeGoogle(client: Client): Promise<Map<string, Connue>> {
  const connues = new Map<string, Connue>();
  const de = (chemin: string): Connue => {
    const id = identifiantDe(chemin);
    let c = connues.get(id);
    if (!c) connues.set(id, (c = { impressions: 0, clics: 0, indexee: null, jamaisVue: false }));
    return c;
  };
  // Un export fait à la main couvre toute une période et peut recouvrir des relevés journaliers : on garde le plus grand des deux totaux, jamais leur somme.
  const recherche = await client.$queryRawUnsafe<{ chemin: string; impressions: number; clics: number }[]>(
    `SELECT chemin, greatest(coalesce(sum(impressions) FILTER (WHERE jours = 1), 0), coalesce(max(impressions) FILTER (WHERE jours > 1), 0))::int AS impressions,
            greatest(coalesce(sum(clics) FILTER (WHERE jours = 1), 0), coalesce(max(clics) FILTER (WHERE jours > 1), 0))::int AS clics
     FROM "MesureRecherche" WHERE chemin ~ '^/(entreprises|boutiques)/' GROUP BY chemin`,
  );
  for (const l of recherche) { const c = de(l.chemin); c.impressions += l.impressions; c.clics += l.clics; }
  const releves = await client.$queryRawUnsafe<(Observation & { chemin: string })[]>(
    `SELECT DISTINCT ON (chemin) chemin, verdict, couverture, "googleCanonical" FROM "MesureIndexation" WHERE chemin ~ '^/(entreprises|boutiques)/' ORDER BY chemin, "mesureeLe" DESC`,
  );
  for (const l of releves) {
    const c = de(l.chemin);
    const issue = issueDe(l, l.chemin);
    if (issue !== "inconnu") c.indexee = issue === "oui";
    if (INCONNUE.test(l.couverture ?? "")) c.jamaisVue = true;
  }
  for (const l of await client.$queryRawUnsafe<{ chemin: string }[]>(`SELECT chemin FROM "PassageRobot" WHERE chemin ~ '^/(entreprises|boutiques)/'`)) de(l.chemin).jamaisVue = false;
  return connues;
}
