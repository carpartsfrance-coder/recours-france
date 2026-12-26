/**
 * Ranger les relevés de Google dans les jalons d'un essai.
 *
 * Un relevé garde sa vraie date. Il ne compte pour un jalon que s'il tombe dans
 * sa fenêtre, fixée ici et non au vu des résultats ; s'il y en a plusieurs, le
 * plus proche du jour visé. Pas de relevé dans la fenêtre : la fiche est
 * inconnue à ce jalon, et le reste.
 */
import type { Client } from "../faits/retraits";
import { identifiantDe } from "./adresses";
import { issueDe } from "./connues";
import { JALONS, type Issue, type Jalon, type Suivie } from "./statistiques";
import { RELEVE_INITIAL_JOURS } from "./conduire";

const JOUR_MS = 86_400_000;
/** En jours depuis le départ. Un panel entier demande plus d'une journée : les fenêtres laissent le temps de le finir. */
export const FENETRES: Record<Jalon, { du: number; vise: number; au: number }> = {
  J0: { du: -RELEVE_INITIAL_JOURS, vise: 0, au: 0 }, J7: { du: 5, vise: 7, au: 11 }, J14: { du: 12, vise: 14, au: 21 }, J30: { du: 27, vise: 30, au: 44 }, J60: { du: 55, vise: 60, au: 74 }, J90: { du: 84, vise: 90, au: 120 },
};

export type SuivieDatee = Suivie & {
  type: "ENTREPRISE" | "BOUTIQUE"; chemin: string;
  /** Date du relevé retenu, par jalon. */
  mesurees: Partial<Record<Jalon, Date>>;
  /** Google est-il repassé depuis le départ ? D'après nos visites vérifiées, sinon d'après ses relevés. */
  relue: boolean | null;
  premierPassageLe: Date | null;
  /** Dernier état connu après le départ, quel que soit le jalon. */
  derniere: Issue;
};

type Membre = { type: "ENTREPRISE" | "BOUTIQUE"; cle: string; chemin: string | null; groupe: string; grappe: string; strate: string; premierPassageLe: Date | null };
type Releve = { chemin: string; mesureeLe: Date; verdict: string | null; couverture: string | null; googleCanonical: string | null; lastCrawlTime: Date | null };

/** Le panel d'un essai avec tout ce qu'on en a observé. `depart` : la date du départ, ou celle du jour avant de partir. */
export async function chargerSuivies(client: Client, essai: string, depart: Date): Promise<SuivieDatee[]> {
  const membres = await client.$queryRawUnsafe<Membre[]>(
    `SELECT a.type::text AS type, a.cle, f.chemin, a.groupe, a.grappe, a.strate, a."premierPassageLe" FROM "AffectationEssai" a LEFT JOIN "FichePublique" f ON f.type = a.type AND f.cle = a.cle WHERE a.essai = $1 AND a.panel ORDER BY a.groupe, a.strate, a.grappe, a.cle`, essai,
  );
  const parId = new Map<string, Releve[]>();
  // Une société renommée a changé d'adresse : ses relevés se retrouvent par son numéro.
  const ids = new Map(membres.map((m) => [m.type === "ENTREPRISE" ? `E:${m.cle}` : (m.chemin ?? `B:${m.cle}`), m]));
  const releves = await client.$queryRawUnsafe<Releve[]>(
    `SELECT chemin, "mesureeLe", verdict, couverture, "googleCanonical", "lastCrawlTime" FROM "MesureIndexation" WHERE "mesureeLe" BETWEEN $1 AND $2 AND (chemin = ANY($3::text[]) OR substring(chemin from '^/entreprises/.*([0-9]{9})$') = ANY($4::text[])) ORDER BY "mesureeLe"`,
    new Date(depart.getTime() - RELEVE_INITIAL_JOURS * JOUR_MS), new Date(depart.getTime() + (FENETRES.J90.au + 1) * JOUR_MS), membres.map((m) => m.chemin).filter(Boolean), membres.filter((m) => m.type === "ENTREPRISE").map((m) => m.cle),
  );
  for (const r of releves) { const id = identifiantDe(r.chemin); if (!ids.has(id)) continue; const l = parId.get(id); if (l) l.push(r); else parId.set(id, [r]); }

  return [...ids].map(([id, m]) => {
    const siens = parId.get(id) ?? [];
    const issues = {} as Record<Jalon, Issue>;
    const mesurees: SuivieDatee["mesurees"] = {};
    for (const j of JALONS) {
      const { du, vise, au } = FENETRES[j];
      const jours = (r: Releve) => (r.mesureeLe.getTime() - depart.getTime()) / JOUR_MS;
      // À J0, l'heure compte : un relevé fait une minute après le départ n'est plus l'état d'avant.
      const dedans = siens.filter((r) => jours(r) >= du && jours(r) < (j === "J0" ? 1e-9 : au + 1));
      const retenu = dedans.reduce<Releve | null>((a, r) => (!a || Math.abs(jours(r) - vise) < Math.abs(jours(a) - vise) ? r : a), null);
      issues[j] = retenu ? issueDe(retenu, retenu.chemin) : "inconnu";
      if (retenu) mesurees[j] = retenu.mesureeLe;
    }
    const apres = siens.filter((r) => r.mesureeLe > depart);
    const dernier = apres.at(-1);
    const relue = m.premierPassageLe || apres.some((r) => r.lastCrawlTime && r.lastCrawlTime > depart) ? true : dernier ? false : null;
    return { cle: m.cle, type: m.type, chemin: m.chemin ?? "", groupe: m.groupe, grappe: m.grappe, strate: m.strate, issues, mesurees, relue, premierPassageLe: m.premierPassageLe, derniere: dernier ? issueDe(dernier, dernier.chemin) : "inconnu" };
  });
}

/** Les adresses du panel dont le relevé manque encore pour ce jalon, dans un ordre qui ne dépend pas des résultats. */
export async function resteAMesurer(client: Client, essai: string, jalon: Jalon, depart: Date): Promise<string[]> {
  return (await chargerSuivies(client, essai, depart)).filter((s) => !s.mesurees[jalon] && s.chemin).map((s) => s.chemin);
}

/** Le jalon dont la fenêtre est ouverte ce jour-là, ou null entre deux fenêtres. */
export function jalonOuvert(depart: Date | null, maintenant: Date): Jalon | null {
  if (!depart || maintenant <= depart) return "J0";
  const jour = (maintenant.getTime() - depart.getTime()) / JOUR_MS;
  return JALONS.find((j) => j !== "J0" && jour >= FENETRES[j].du && jour < FENETRES[j].au + 1) ?? null;
}

/**
 * Ce que le panel attend ce jour-là. Un relevé fait hors de sa fenêtre ne compte
 * pour aucun jalon : on ne propose donc que ceux du jalon ouvert.
 */
export async function panelARelever(client: Client, maintenant: Date, nom?: string): Promise<{ essai: string; departLe: Date | null; jalon: Jalon | null; chemins: string[] } | null> {
  // Celui qui tourne d'abord, sinon celui qui se prépare.
  const e = nom ? await client.essai.findUnique({ where: { nom } }) : await client.essai.findFirst({ where: { arreteLe: null }, orderBy: [{ departLe: { sort: "desc", nulls: "last" } }, { figeLe: "desc" }] });
  if (!e) return null;
  const jalon = e.arreteLe ? null : jalonOuvert(e.departLe, maintenant);
  return { essai: e.nom, departLe: e.departLe, jalon, chemins: jalon ? await resteAMesurer(client, e.nom, jalon, e.departLe ?? maintenant) : [] };
}

/** Le dernier jalon atteint : celui dont parle le rapport. */
export function jalonAtteint(depart: Date | null, maintenant: Date): Jalon {
  if (!depart) return "J0";
  const jour = (maintenant.getTime() - depart.getTime()) / JOUR_MS;
  return [...JALONS].reverse().find((j) => jour >= FENETRES[j].vise) ?? "J0";
}
