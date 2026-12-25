/**
 * Reconstituer une procédure collective à partir d'annonces éparses.
 *
 * Le site posait un drapeau « procédure collective » et ne l'enlevait jamais :
 * une société sortie de redressement en 2012 restait marquée à vie. Une
 * procédure a un début, des étapes, et souvent une fin. Les annonces arrivent
 * dans le désordre, se corrigent, s'annulent ; on les range par date de
 * jugement, et l'on ne dit que la dernière étape confirmée.
 *
 * Les sanctions visant une personne (interdiction de gérer, faillite
 * personnelle) ne sont pas retenues : elles ne concernent pas l'entreprise.
 */
import { ecartJours, versDate, type Jour } from "../dates";

export type AnnonceJugement = {
  id: string;
  publieeLe: Jour;
  jugementLe: Jour | null;
  nature: string;
  tribunal: string | null;
  complement: string | null;
  url: string | null;
};

export type Phase =
  | "SAUVEGARDE" | "REDRESSEMENT" | "LIQUIDATION" | "PLAN_SAUVEGARDE" | "PLAN_REDRESSEMENT" | "PLAN_CESSION"
  | "CLOTURE_PASSIF_APURE" | "CLOTURE_INSUFFISANCE" | "CLOTURE" | "INFIRMEE";

export const LIBELLES_PHASE: Record<Phase, string> = {
  SAUVEGARDE: "sauvegarde en cours",
  REDRESSEMENT: "redressement judiciaire en cours",
  LIQUIDATION: "liquidation judiciaire en cours",
  PLAN_SAUVEGARDE: "plan de sauvegarde arrêté",
  PLAN_REDRESSEMENT: "plan de redressement arrêté",
  PLAN_CESSION: "plan de cession arrêté",
  CLOTURE_PASSIF_APURE: "procédure close, dettes réglées",
  CLOTURE_INSUFFISANCE: "procédure close pour insuffisance d’actif",
  CLOTURE: "procédure terminée",
  INFIRMEE: "ouverture annulée en appel",
};

const FINALES = new Set<Phase>(["CLOTURE_PASSIF_APURE", "CLOTURE_INSUFFISANCE", "CLOTURE", "INFIRMEE"]);
export const estTerminee = (p: Phase): boolean => FINALES.has(p);

const plat = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ");

type Lecture = { phase: Phase | null; ouverture: boolean; personnelle?: boolean };

/** Ce que dit l'intitulé d'un jugement. `phase: null` : une étape sans effet sur l'état. */
export function lireJugement(nature: string): Lecture {
  const n = plat(nature);
  const suite = (phase: Phase | null, ouverture = false): Lecture => ({ phase, ouverture });
  if (/interdiction de gerer|faillite personnelle/.test(n)) return { phase: null, ouverture: false, personnelle: true };
  if (/infirm|retract|annul(ant|ation).*(ouverture|jugement)/.test(n)) return suite("INFIRMEE");
  if (/cloture/.test(n)) return suite(/insuffisance/.test(n) ? "CLOTURE_INSUFFISANCE" : /extinction|desinteress/.test(n) ? "CLOTURE_PASSIF_APURE" : "CLOTURE");
  if (/met(tant)? fin|fin de la procedure|fin a la procedure/.test(n)) return suite("CLOTURE");
  if (/resolution/.test(n) && /plan/.test(n)) return suite(/liquidation/.test(n) ? "LIQUIDATION" : /redressement judiciaire/.test(n) ? "REDRESSEMENT" : null);
  if (/etat des creances|collocation|projet de (repartition|distribution)|avis (de|du) depot|avis aux creanciers|liste des creances/.test(n)) return suite(null);
  if (/modifi/.test(n) && /plan/.test(n)) return suite(null);
  if (/plan de cession/.test(n)) return suite("PLAN_CESSION");
  if (/plan de sauvegarde/.test(n)) return suite("PLAN_SAUVEGARDE");
  if (/plan de (redressement|continuation)/.test(n)) return suite("PLAN_REDRESSEMENT");
  if (/prolong|poursuite|renouvel|maintien|periode d observation/.test(n) && !/ouverture/.test(n)) return suite(null);
  if (/conver(sion|ti)|prononc/.test(n)) return suite(/liquidation/.test(n) ? "LIQUIDATION" : /redressement/.test(n) ? "REDRESSEMENT" : null);
  if (/liquidation judiciaire/.test(n)) return suite("LIQUIDATION", /ouverture/.test(n));
  if (/redressement judiciaire/.test(n)) return suite("REDRESSEMENT", /ouverture/.test(n));
  if (/sauvegarde/.test(n)) return suite("SAUVEGARDE", /ouverture/.test(n));
  return suite(null);
}

export type EtapeProcedure = { annonce: string; date: Jour; publieeLe: Jour; nature: string; phase: Phase | null; url: string | null };
export type Professionnel = { role: string; nom: string | null; annonce: string };
export type Procedure = {
  ouverture: string;
  ouverteLe: Jour | null;
  phase: Phase;
  derniereEtapeLe: Jour;
  derniereAnnonce: string;
  tribunal: string | null;
  enCours: boolean;
  /** Faux si l'annonce d'ouverture nous manque : on ne raconte pas ce que l'on n'a pas lu. */
  suiviComplet: boolean;
  declarationAvant: Jour | null;
  etapes: EtapeProcedure[];
  professionnels: Professionnel[];
};

/** Deux mois après la publication de l'ouverture (article R. 622-24 du code de commerce). */
export function deuxMoisApres(j: Jour): Jour {
  const d = versDate(j);
  const jour = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 2);
  const dernier = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(jour, dernier));
  return d.toISOString().slice(0, 10);
}

/**
 * Le mandataire à qui écrire, s'il est une société d'exercice.
 *
 * Le nom d'une personne n'est pas repris : la fiche dit alors « le liquidateur
 * nommé dans l'annonce » et y renvoie.
 */
export function lireProfessionnels(a: AnnonceJugement): Professionnel[] {
  if (!a.complement) return [];
  const sortie: Professionnel[] = [];
  const motif = /\b(liquidateur|mandataire judiciaire|administrateur(?: judiciaire)?|commissaire à l['’]exécution du plan)\b\s*:?\s*([^.;\n]{0,160})/gi;
  for (const m of a.complement.matchAll(motif)) {
    const societe = m[2].match(/\b(S\.?E\.?L\.?A\.?R\.?L|S\.?E\.?L\.?A\.?S|S\.?E\.?L\.?A\.?F\.?A|SCP|SAS|SELAS|SELARL|ÉTUDE|ETUDE)\b\.?\s+[^,;(]{2,80}/i)?.[0]?.trim() ?? null;
    const role = m[1].toLowerCase().replace("’", "'");
    if (!sortie.some((p) => p.role === role)) sortie.push({ role, nom: societe, annonce: a.id });
  }
  return sortie;
}

export function reconstituer(annonces: AnnonceJugement[]): Procedure[] {
  const lues = annonces
    .map((a) => ({ a, l: lireJugement(a.nature), date: a.jugementLe ?? a.publieeLe }))
    .filter((x) => !x.l.personnelle)
    // À date égale, la clôture suit l'ouverture, puis l'ordre de parution décide.
    .sort((x, y) => x.date.localeCompare(y.date) || Number(y.l.ouverture) - Number(x.l.ouverture) || x.a.publieeLe.localeCompare(y.a.publieeLe) || x.a.id.localeCompare(y.a.id));

  const procedures: Procedure[] = [];
  let courante: Procedure | null = null;
  for (const { a, l, date } of lues) {
    // Une étape de répartition après la clôture appartient encore à la procédure close.
    const nouvelle: boolean = courante === null || (estTerminee(courante.phase) && l.phase !== null && !estTerminee(l.phase));
    if (nouvelle) {
      if (l.phase === null && !l.ouverture) {
        // Une étape isolée dont on ne connaît ni le début ni l'état : elle ne
        // suffit pas à dire où en est l'entreprise.
        continue;
      }
      courante = {
        ouverture: a.id, ouverteLe: l.ouverture ? date : null, phase: l.phase!, derniereEtapeLe: date, derniereAnnonce: a.id, tribunal: a.tribunal,
        enCours: !estTerminee(l.phase!), suiviComplet: l.ouverture, declarationAvant: l.ouverture ? deuxMoisApres(a.publieeLe) : null, etapes: [], professionnels: [],
      };
      procedures.push(courante);
    }
    const p: Procedure = courante!;
    p.etapes.push({ annonce: a.id, date, publieeLe: a.publieeLe, nature: a.nature, phase: l.phase, url: a.url });
    for (const pro of lireProfessionnels(a)) p.professionnels = [...p.professionnels.filter((x) => x.role !== pro.role), pro];
    p.derniereEtapeLe = date;
    p.derniereAnnonce = a.id;
    p.tribunal = a.tribunal ?? p.tribunal;
    if (l.phase) p.phase = l.phase;
    p.enCours = !estTerminee(p.phase);
  }
  return procedures;
}

/**
 * Une procédure sans nouvelle depuis longtemps n'est pas forcément en cours.
 *
 * L'observation dure dix-huit mois au plus, un plan dix ans. Passé ce délai
 * sans annonce, on date le dernier fait au lieu d'affirmer un état.
 */
export function suiteAttendue(p: Pick<Procedure, "phase" | "derniereEtapeLe">, aujourdhui: Jour): boolean {
  const jours = ecartJours(p.derniereEtapeLe, aujourdhui);
  if (p.phase === "SAUVEGARDE" || p.phase === "REDRESSEMENT") return jours > 550;
  if (p.phase === "LIQUIDATION") return jours > 5 * 365;
  if (p.phase === "PLAN_SAUVEGARDE" || p.phase === "PLAN_REDRESSEMENT") return jours > 10 * 365 + 90;
  return false;
}

