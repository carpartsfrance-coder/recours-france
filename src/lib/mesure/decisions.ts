/**
 * Que faire de ce qu'on observe ? Le tableau de décision, écrit avant l'essai.
 *
 * Chaque ligne reçoit des constats et rend un état, une phrase et une action.
 * Une donnée qui manque ne vaut ni feu vert ni alerte : la ligne le dit. Les
 * seuils viennent du cahier des charges, ou de la mesure du premier jour.
 */
import type { Comparaison, Part } from "./statistiques";
import { solide } from "./statistiques";

export type EtatDecision = "arreter" | "geler" | "verifier" | "avancer" | "rien" | "inconnu";
export type LigneDecision = { cle: string; observation: string; etat: EtatDecision; constat: string; action: string };

export type Technique = { pages: number; erreurs: number; /** Millisecondes sous lesquelles tombent 95 % des réponses. */ p95: number | null; jours: number };
export type Constats = {
  /** Jours écoulés depuis le départ, ou null avant. */
  jour: number | null;
  securite: { retireesEnLigne: number; publicationsBloquees: number; importsRefuses: number; attributionsEnDoute: number };
  technique: { initiale: Technique | null; actuelle: Technique | null };
  /** Panel des fiches déjà dans Google au départ. */
  historiques: { indexees: number; perdues: number; inconnues: number } | null;
  /** Part de chaque groupe relue par Google depuis le départ. */
  relues: Record<string, Part>;
  /** Parmi les fiches relues, la part présente dans l'index. */
  retour: Record<string, Part>;
  /** D contre A sur le critère principal, à J+60. */
  principale: Comparaison | null;
  confirmation: "attendue" | "faite" | null;
};

export const SEUILS = {
  /** Cahier des charges : sous 60 % du panel relu à J+30, on ne conclut pas sur l'utilité. */
  relecture: 0.6,
  /** Cahier des charges : dix points d'écart à J+60 avant de proposer le palier suivant. */
  gain: 0.1,
  /** Une fiche relue sur deux absente de l'index : c'est la page qu'il faut regarder. */
  retour: 0.5,
  /** Hausse des erreurs : le double du départ, et jamais sous une page sur deux cents. */
  erreursFois: 2, erreursPlancher: 0.005,
  /** Ralentissement : moitié plus lent qu'au départ, et au moins deux dixièmes de seconde. */
  lenteurFois: 1.5, lenteurPlancherMs: 200,
  /** Une page déjà dans l'index sur vingt qui en sort. */
  pertes: 0.05,
  /** En dessous, un taux ne veut rien dire. */
  pagesMin: 500, fichesMin: 30,
} as const;

const nf = (n: number) => n.toLocaleString("fr-FR");
/** « 1 import refusé », « 3 imports refusés ». */
const compte = (n: number, un: string, plusieurs: string) => `${nf(n)} ${n < 2 ? un : plusieurs}`;
export const pct = (x: number, decimales = 0) => `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: decimales, minimumFractionDigits: 0 })} %`;
export const points = (x: number) => { const v = Math.round(x * 1000) / 10; return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("fr-FR")} point${Math.abs(v) >= 2 ? "s" : ""}`; };
const taux = (t: Technique) => (t.pages ? t.erreurs / t.pages : 0);
const nommer = (l: string[]) => (l.length === 1 ? `le groupe ${l[0]}` : `les groupes ${l.slice(0, -1).join(", ")} et ${l.at(-1)}`);
const JAMAIS = "Rien à faire pour l’instant.";
const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function securite(c: Constats): LigneDecision {
  const s = c.securite;
  const graves = [s.retireesEnLigne ? compte(s.retireesEnLigne, "fiche retirée encore en ligne", "fiches retirées encore en ligne") : null, s.publicationsBloquees ? `${compte(s.publicationsBloquees, "publication retenue", "publications retenues")} : trop de fiches sortiraient de Google` : null, s.importsRefuses ? compte(s.importsRefuses, "import refusé cette semaine", "imports refusés cette semaine") : null].filter((x): x is string => x !== null);
  const base = { cle: "securite", observation: "Fuite, mauvaise attribution, sortie massive ou import destructeur" };
  if (graves.length) return { ...base, etat: "arreter", constat: `${graves.join(" ; ")}.`, action: "Arrêter la vague, isoler la source, purger les faits fautifs et revenir à la dernière version sûre (Données et publication)." };
  if (s.attributionsEnDoute) return { ...base, etat: "verifier", constat: `${compte(s.attributionsEnDoute, "changement de vendeur attend une réponse", "changements de vendeur attendent une réponse")}.`, action: "Répondre dans « Vérifications ». Les fiches concernées gardent leur ancienne information d’ici là." };
  return { ...base, etat: "rien", constat: "Aucun signal.", action: JAMAIS };
}

function technique(c: Constats): LigneDecision {
  const base = { cle: "technique", observation: "Erreurs, lenteur ou perte de pages déjà indexées" };
  const { initiale: i, actuelle: a } = c.technique;
  const h = c.historiques;
  const maux: string[] = [];
  const dits: string[] = [];
  if (a && a.pages >= SEUILS.pagesMin) {
    dits.push(`erreurs serveur : ${pct(taux(a), 2)} des pages`);
    if (i && i.pages >= SEUILS.pagesMin) {
      dits[0] += ` (${pct(taux(i), 2)} au départ)`;
      if (taux(a) > Math.max(SEUILS.erreursPlancher, SEUILS.erreursFois * taux(i))) maux.push("les erreurs montent");
      if (a.p95 !== null && i.p95 !== null && a.p95 > Math.max(i.p95 * SEUILS.lenteurFois, i.p95 + SEUILS.lenteurPlancherMs)) maux.push(`le site ralentit (95 % des pages en moins de ${nf(a.p95)} ms, contre ${nf(i.p95)} ms)`);
    } else if (taux(a) > SEUILS.erreursPlancher) maux.push("trop de pages en erreur");
  }
  if (h && h.indexees >= SEUILS.fichesMin) {
    dits.push(`pages déjà indexées perdues : ${nf(h.perdues)} sur ${nf(h.indexees)}${h.inconnues ? `, ${nf(h.inconnues)} sans relevé` : ""}`);
    if (h.perdues / h.indexees > SEUILS.pertes) maux.push("des pages sortent de l’index");
  }
  if (maux.length) return { ...base, etat: "geler", constat: `${majuscule(maux.join(" ; "))}. ${majuscule(dits.join(" ; "))}.`, action: "Geler l’extension, comparer au départ et au groupe témoin, et n’élargir qu’une fois la cause trouvée." };
  if (!dits.length) return { ...base, etat: "inconnu", constat: "Pas encore assez de pages servies ni de relevés.", action: "Laisser tourner les comptages, et importer un relevé d’indexation." };
  return { ...base, etat: "rien", constat: `${majuscule(dits.join(" ; "))}.`, action: JAMAIS };
}

const suffisant = (p: Part) => p.taille >= SEUILS.fichesMin && p.observees / p.taille >= 0.9;

function relecture(c: Constats): LigneDecision {
  const base = { cle: "relecture", observation: "Moins de 60 % du panel relu par Google à J+30" };
  const mesures = Object.entries(c.relues).filter(([, p]) => p.taille > 0);
  if (c.jour === null || c.jour < 30 || !mesures.length || !mesures.every(([, p]) => suffisant(p))) return { ...base, etat: "inconnu", constat: c.jour === null ? "L’essai n’est pas parti." : c.jour < 30 ? `J+${c.jour} : se lit à partir de J+30.` : "Trop de fiches sans relevé.", action: c.jour !== null && c.jour >= 30 ? "Terminer le relevé du panel." : JAMAIS };
  const bas = mesures.filter(([, p]) => p.part! < SEUILS.relecture).map(([g]) => g);
  const constat = `${mesures.map(([g, p]) => `${g} : ${pct(p.part!)}`).join(", ")}.`;
  return bas.length
    ? { ...base, etat: "verifier", constat, action: `Pour ${nommer(bas)}, vérifier les accès, la profondeur, les erreurs et les dates. Prolonger la mesure avant de juger l’utilité des pages.` }
    : { ...base, etat: "rien", constat, action: JAMAIS };
}

function retour(c: Constats): LigneDecision {
  const base = { cle: "retour", observation: "Google repasse, mais garde peu de pages" };
  const mesures = Object.entries(c.retour).filter(([g, p]) => p.observees >= SEUILS.fichesMin && (c.relues[g]?.part ?? 0) >= SEUILS.relecture);
  if (c.jour === null || c.jour < 30 || !mesures.length) return { ...base, etat: "inconnu", constat: "Se lit une fois le panel relu par Google.", action: JAMAIS };
  const faibles = mesures.filter(([, p]) => p.part! < SEUILS.retour).map(([g]) => g);
  const constat = `Pages gardées parmi les pages relues : ${mesures.map(([g, p]) => `${g} ${pct(p.part!)}`).join(", ")}.`;
  return faibles.length
    ? { ...base, etat: "verifier", constat, action: `Pour ${nommer(faibles)}, contrôler l’adresse choisie par Google, les doublons et ce que la page répond vraiment. Corriger avant d’élargir.` }
    : { ...base, etat: "rien", constat, action: JAMAIS };
}

function gain(c: Constats): LigneDecision {
  const base = { cle: "gain", observation: "Au moins 10 points de mieux que le témoin à J+60" };
  const p = c.principale;
  if (c.jour === null || c.jour < 60 || !p) return { ...base, etat: "inconnu", constat: c.jour === null ? "L’essai n’est pas parti." : c.jour < 60 ? `J+${c.jour} : se lit à partir de J+60.` : "Pas assez de relevés à J+30 et J+60.", action: JAMAIS };
  const constat = `D contre A : ${points(p.ecart)}, entre ${points(p.bas)} et ${points(p.haut)}.${p.avertissements.length ? ` ${p.avertissements.join(" ")}` : ""}`;
  if (p.ecart >= SEUILS.gain && p.bas > 0 && solide(p)) {
    const sain = securite(c).etat === "rien" && technique(c).etat === "rien";
    return sain
      ? { ...base, etat: "avancer", constat, action: c.confirmation === "faite" ? "Gain confirmé à J+90 : passer au palier suivant." : "Proposer le palier suivant, puis confirmer à J+90." }
      : { ...base, etat: "verifier", constat, action: "Le gain est là, mais les deux premières lignes ne sont pas au vert : les régler avant d’élargir." };
  }
  return { ...base, etat: "rien", constat, action: "Pas de palier suivant sur ce seul résultat." };
}

function incertain(c: Constats): LigneDecision {
  const base = { cle: "incertain", observation: "Écart faible ou trop incertain" };
  const p = c.principale;
  if (c.jour === null || c.jour < 60 || !p) return { ...base, etat: "inconnu", constat: "Se lit à partir de J+60.", action: JAMAIS };
  if (p.ecart >= SEUILS.gain && p.bas > 0 && solide(p)) return { ...base, etat: "rien", constat: "L’écart est net.", action: JAMAIS };
  const nul = p.bas <= 0 && p.haut >= 0;
  return {
    ...base, etat: "verifier",
    constat: `${p.haut < 0 ? "Le groupe complet fait moins bien que le témoin." : nul ? "L’intervalle contient zéro : aucun gagnant." : "L’écart existe, mais il reste sous dix points ou mal observé."} Cet essai ne peut montrer qu’un écart d’au moins ${pct(p.visible)}.`.replace(/ %\.$/, " points."),
    action: "Ne pas déclarer de gagnant. Prolonger, compléter les relevés, ou ajuster l’essai.",
  };
}

export const decider = (c: Constats): LigneDecision[] => [securite(c), technique(c), relecture(c), retour(c), gain(c), incertain(c)];
