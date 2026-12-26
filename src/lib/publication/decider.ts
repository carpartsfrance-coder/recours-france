/**
 * Une fiche va-t-elle sur Google ? Une seule réponse, et ses raisons.
 *
 * Tout ce qui parle de publication — la page, l'annuaire, le plan de site,
 * l'administration — appelle cette fonction ou lit ce qu'elle a rendu. Elle ne
 * lit ni la base, ni l'horloge, ni le réseau : la même fiche dans le même
 * contexte donne toujours la même décision, et un essai suffit à la vérifier.
 *
 * Une fiche est proposée quand elle rend un SERVICE à quelqu'un qui cherche ce
 * nom. Un champ rempli n'est pas un service. Une fiche sans service n'est pas
 * une erreur : elle reste consultable, et attend d'être complétée.
 */
import { aDesMontants } from "../analyse/finances";
import { absolu } from "../adresse";
import { ajouterJours, ecartJours, jourLong, versJour, type Jour } from "../dates";
import { boutiqueIndexable, ficheIndexable } from "../indexation";
import { reglage } from "../options";
import { vendAuxParticuliers, type Famille } from "../referentiels/familles";
import { memeNom, partitionDe, PARTITIONS } from "./commun";
import { ancienNomUtile, recente } from "./composer-entreprise";
import type { ContenuBoutique, ContenuEntreprise, FicheComposee } from "./types";

export type Politique = "origine" | "services";
export const politiqueActive = (): Politique => (process.env.REGLE_INDEXATION === "services" ? "services" : "origine");
/**
 * Part des nouvelles fiches éligibles réellement proposées, en pour cent.
 *
 * Elle s'ouvre par paliers et ne fait qu'ajouter : la baisser arrête les
 * entrées sans retirer une seule page déjà proposée. Le tirage dépend de la clé
 * seule, il est donc le même d'un jour à l'autre.
 */
// Illisible, elle ferme : mieux vaut retarder des entrées que tout ouvrir sur une faute de frappe.
export const ouvertureActive = (): number => Math.round((reglage("OUVERTURE_FICHES", 100, { max: 100, illisible: 0 }) / 100) * PARTITIONS);

export type CleService =
  | "parcours_verifie" | "vendeur_distingue" | "identite_historique" | "qualification_verifiable" | "chronologie_utile"
  | "analyse_financiere" | "dossier_public" | "decisions_publiques" | "rappel_securite";
export type Service = { cle: CleService; raison: string; sources: string[] };

export const LIBELLES_SERVICE: Record<CleService, string> = {
  parcours_verifie: "Contact de réclamation vérifié",
  vendeur_distingue: "Vendeur identifié ou distingué d’un partenaire",
  identite_historique: "Reprise, ancien exploitant ou ancien nom daté",
  qualification_verifiable: "Qualification vérifiable à une date",
  chronologie_utile: "Historique légal documenté",
  analyse_financiere: "Analyse des comptes sur plusieurs exercices",
  dossier_public: "Dossiers publics étayés",
  decisions_publiques: "Décision publique dont le rôle et l’issue sont connus",
  rappel_securite: "Rappel de produit",
};

export const LIBELLES_MOTIF: Record<string, string> = {
  retrait: "Retirée à la demande de l’entreprise ou de l’administration",
  inconnue: "Aucune entreprise ne porte ce numéro",
  indisponible: "Base de données momentanément injoignable",
  alias: "Ancienne adresse : renvoi définitif vers la bonne",
  "identite-incomplete": "Nom ou SIREN manquant",
  "sans-clientele": "Ne vend pas à des particuliers",
  "pas-une-boutique": "Site institutionnel ou associatif, sans vente",
  "site-eteint": "Site sans activité depuis plus de trois ans",
  "numero-double": "L’Insee l’a inscrite deux fois : la fiche de l’autre numéro fait foi",
  cessee: "Entreprise fermée, sans historique utile",
  "reponse-sur-la-boutique": "La réponse est déjà sur la fiche de sa boutique",
  "aucun-service": "Identité seule : à compléter avant d’être proposée",
  "regle-origine": "Répond à la règle du 30 septembre 2026",
  "hors-regle-origine": "Ne répond pas à la règle du 30 septembre 2026",
  vague: "Prête, en attente du prochain palier d’ouverture",
  "a-publier": "Prête : proposée à la prochaine publication",
  sursis: "Maintenue le temps de revérifier une information",
  "source-en-panne": "Une source est en panne : le dernier état valable est gardé",
};
export const libelleMotif = (m: string): string => (m.startsWith("service:") ? (LIBELLES_SERVICE[m.slice(8) as CleService] ?? m) : (LIBELLES_MOTIF[m] ?? m));

/** Ce qu'on avait décidé la dernière fois. */
export type Precedente = { etat: "INDEXABLE" | "CONSULTABLE" | "RETIREE"; numero: number; empreinte: string; empreinteComplete?: string | null; modifieeLe: Date; politique: string; sursisJusquau: Date | null; sourcesDecisives: string[] };

export type Contexte = {
  politique: Politique;
  maintenant: Date;
  precedente?: Precedente | null;
  /** Chemin demandé par le visiteur, s'il y en a un. */
  demande?: string;
  sourcesEnPanne?: ReadonlySet<string>;
  /** La base ne répond pas et aucune version n'est disponible. */
  indisponible?: boolean;
  /** Nombre de partitions ouvertes, sur 4096. Toutes par défaut. */
  ouverture?: number;
  /** Première construction : les fiches déjà proposées à Google gardent leur place le temps d'être vérifiées. */
  heriter?: boolean;
};

export type Decision = {
  etat: "INDEXABLE" | "CONSULTABLE" | "RETIREE" | "ABSENTE" | "INDISPONIBLE" | "DEPLACEE";
  statutHttp: 200 | 308 | 404 | 503;
  /** Codes stables ; `libelleMotif` les met en français. */
  motifs: string[];
  services: CleService[];
  raisons: string[];
  /** Sources sans lesquelles la fiche ne serait plus proposée. */
  sourcesDecisives: string[];
  urlPreferee: string | null;
  robots: { index: boolean; follow: boolean };
  dansAnnuaire: boolean;
  dansPlan: boolean;
  aEnrichir: boolean;
  sursisJusquau: Date | null;
  reessayerDansS: number | null;
  version: number;
  modifieeLe: Date;
  politique: Politique;
};

/** Une collecte manquée ne fait pas sortir une fiche : on revérifie d'abord. */
export const SURSIS_COLLECTE_JOURS = reglage("SURSIS_COLLECTE_JOURS", 45);
/** Le changement de règle, lui, laisse le temps au robot de passer partout. */
export const SURSIS_BASCULE_JOURS = reglage("SURSIS_BASCULE_JOURS", 180);

const RECLAMER = new Set(["FORMULAIRE", "EMAIL", "TELEPHONE", "ESPACE_CLIENT", "ADRESSE_RECLAMATION", "RESILIATION"]);
/** Une administration ou une SCI n'a pas de clients : aucune fiche de réclamation n'a de sens. */
const EXCLUES = new Set<Famille>(["collectivite", "administration", "enseignement-public", "societe-civile-immobiliere"]);
/** Ce qu'une société fermée peut encore apporter. */
const APRES_FERMETURE = new Set<CleService>(["identite_historique", "chronologie_utile", "dossier_public", "decisions_publiques", "rappel_securite"]);

const plusieurs = (n: number, un: string, pl: string): string => `${n} ${n > 1 ? pl : un}`;

/** Les services que la page rend réellement, jugés sur ce qu'elle affiche. */
export function servicesRendus(c: ContenuEntreprise | ContenuBoutique, aujourdhui: Jour): Service[] {
  const s: Service[] = [];
  const rendre = (cle: CleService, raison: string, ...sources: string[]) => s.push({ cle, raison, sources });
  const joignables = c.contacts.filter((x) => RECLAMER.has(x.type) && x.echeanceLe > aujourdhui);
  const partenaire = c.services.find((x) => x.facturePar === "partenaire");

  const d = c.dossiers;
  if (d.etayes > 0 || d.total >= 2) rendre("dossier_public", plusieurs(d.total, "dossier public", "dossiers publics"), "RECOURS_FRANCE");
  const rappel = c.rappels.find((r) => r.publieLe && ecartJours(r.publieLe, aujourdhui) <= 3 * 365);
  if (rappel) rendre("rappel_securite", `Rappel ${rappel.reference} du ${jourLong(rappel.publieLe)}`, "RAPPELCONSO");

  if (c.type === "BOUTIQUE") {
    if (joignables.length) rendre("parcours_verifie", `${plusieurs(joignables.length, "contact relevé", "contacts relevés")} sur ${c.domaine}`, "SITE");
    if (c.vendeur?.prouve && c.vendeur.nom) rendre("vendeur_distingue", `Vendeur : ${c.vendeur.nom}`, c.vendeur.source === "SITE" ? "SITE" : "RECOURS_FRANCE");
    else if (c.choix.length > 1) rendre("vendeur_distingue", `${c.choix.length} vendeurs possibles`, "SITE");
    else if (partenaire) rendre("vendeur_distingue", `${partenaire.service} facturé par un partenaire`, "SITE");
    const ancien = c.precedents.find((p) => p.au);
    if (ancien) rendre("identite_historique", `Vendeur précédent jusqu’au ${jourLong(ancien.au)}`, "SITE");
    return s;
  }

  if (joignables.length && !c.contactsPortesParBoutique && vendAuxParticuliers(c.famille)) rendre("parcours_verifie", plusieurs(joignables.length, "contact relevé", "contacts relevés"), "SITE");
  const prouves = c.sites.filter((x) => x.prouve && !x.au);
  // Le nom lu sur un relevé bancaire n'est pas celui du site : c'est la question
  // à laquelle cette fiche répond, et la fiche de la boutique non.
  const autreNom = prouves.find((x) => !memeNom(x.domaine.split(".")[0], c.raisonSociale ?? c.nom));
  if (prouves.length > 1) rendre("vendeur_distingue", `${prouves.length} sites tenus par cette société`, "SITE");
  else if (autreNom) rendre("vendeur_distingue", `Vend sur ${autreNom.domaine} sous un autre nom`, "SITE");

  const reprise = c.successions.find((x) => x.le && (x.societe.nom || x.societe.siren));
  const quitte = c.sites.find((x) => x.au);
  if (reprise) rendre("identite_historique", `${reprise.sens === "cede" ? "Activité vendue" : "Activité reprise"} le ${jourLong(reprise.le)}`, "BODACC");
  else if (quitte) rendre("identite_historique", `A tenu ${quitte.domaine} jusqu’au ${jourLong(quitte.au)}`, "SITE");
  else {
    // Fermée, elle ne répondra pas davantage sous son ancien nom.
    const ancien = c.identite.active ? ancienNomUtile(c, aujourdhui) : null;
    if (ancien) rendre("identite_historique", `S’appelait ${ancien.nom} jusqu’au ${jourLong(ancien.jusquAu)}`, "SIRENE");
  }

  const valide = c.qualifications.find((q) => q.au >= ajouterJours(aujourdhui, -365));
  if (valide) rendre("qualification_verifiable", `${valide.domaine}, jusqu’au ${jourLong(valide.au)}`, "RGE");

  const procedure = c.procedures.find((p) => !p.sansNouvelle && (p.enCours || ecartJours(p.derniereEtapeLe, aujourdhui) <= 5 * 365));
  // Un acte lu au registre complète l'histoire ; il ne rend pas à lui seul une page utile.
  const legales = c.chronologie.filter((x) => x.famille !== "sirene" && x.famille !== "registre" && ecartJours(x.le, aujourdhui) <= 10 * 365);
  if (procedure) rendre("chronologie_utile", `${procedure.libelle.charAt(0).toUpperCase()}${procedure.libelle.slice(1)}, ${jourLong(procedure.derniereEtapeLe)}`, "BODACC");
  else if (legales.length >= 3 && legales.some((x) => x.significative)) rendre("chronologie_utile", plusieurs(legales.length, "événement légal daté", "événements légaux datés"), "BODACC");

  const f = c.finances;
  if (f && recente(f, aujourdhui)) {
    const chiffres = f.exercices.filter(aDesMontants).length;
    if (chiffres >= 3 || (chiffres >= 2 && f.positions.length > 0)) rendre("analyse_financiere", `${chiffres} exercices${f.positions.length ? ", comparés à leur secteur" : ""}`, "INPI");
  }
  const decisions = c.decisions.filter((x) => x.le && ecartJours(x.le, aujourdhui) <= 10 * 365).length;
  if (decisions + c.sanctions.length > 0) rendre("decisions_publiques", plusieurs(decisions + c.sanctions.length, "décision", "décisions"), c.sanctions.length ? "AUTORITE" : "JUDILIBRE");

  return c.identite.active ? s : s.filter((x) => APRES_FERMETURE.has(x.cle));
}

/** Ce qui exclut une fiche quoi qu'elle contienne. */
function refusDefinitif(c: ContenuEntreprise | ContenuBoutique, aujourdhui: Jour): string | null {
  if (EXCLUES.has(c.famille)) return c.type === "BOUTIQUE" ? "pas-une-boutique" : "sans-clientele";
  if (c.type === "BOUTIQUE") {
    if (!c.commerce) return "pas-une-boutique";
    return c.derniereActivite && ecartJours(c.derniereActivite, aujourdhui) > 3 * 365.25 ? "site-eteint" : null;
  }
  const i = c.identite;
  if (c.autreNumero?.active && !i.active) return "numero-double";
  // Une ville absente n'est pas un doute sur l'identité : bien des vendeurs en ligne ont leur siège à l'étranger.
  return c.nom.length < 2 || !/^\d{9}$/.test(i.siren) ? "identite-incomplete" : null;
}

/** La règle du 30 septembre 2026, rejouée telle quelle. */
export function selonRegleOrigine(f: FicheComposee): boolean {
  const c = f.contenu;
  return c.type === "BOUTIQUE"
    ? boutiqueIndexable({ derniereActivite: c.derniereActivite ? new Date(`${c.derniereActivite}T00:00:00Z`) : null, entrepriseId: f.origine.rattachee ? "oui" : null, signalements: f.origine.signalements })
    : ficheIndexable({ etatAdministratif: c.identite.active ? "ACTIVE" : "CESSEE", categorieJuridique: c.identite.categorieJuridique }, f.origine);
}

export function deciderPublication(fiche: FicheComposee | null, contexte: Contexte): Decision {
  const { maintenant, politique, precedente = null } = contexte;
  const vide: Decision = {
    etat: "ABSENTE", statutHttp: 404, motifs: ["inconnue"], services: [], raisons: [], sourcesDecisives: [], urlPreferee: null, robots: { index: false, follow: false }, dansAnnuaire: false, dansPlan: false,
    aEnrichir: false, sursisJusquau: null, reessayerDansS: null, version: precedente?.numero ?? 0, modifieeLe: precedente?.modifieeLe ?? maintenant, politique,
  };
  // Une panne n'est pas une absence : Google garde la page et repasse.
  if (!fiche) return contexte.indisponible ? { ...vide, etat: "INDISPONIBLE", statutHttp: 503, motifs: ["indisponible"], reessayerDansS: 120 } : vide;
  // Un retrait passe avant tout le reste, sans sursis.
  if (fiche.retiree) return { ...vide, etat: "RETIREE", motifs: ["retrait"] };

  const c = fiche.contenu;
  const urlPreferee = absolu(c.chemin);
  if (contexte.demande && contexte.demande !== c.chemin) return { ...vide, etat: "DEPLACEE", statutHttp: 308, motifs: ["alias"], urlPreferee };

  const aujourdhui = versJour(maintenant)!;
  const services = servicesRendus(c, aujourdhui);
  const refus = refusDefinitif(c, aujourdhui);
  const origine = selonRegleOrigine(fiche);
  const voulue = politique === "origine" ? origine : refus === null && services.length > 0;
  const change = !precedente || precedente.empreinte !== fiche.empreinte;
  // Au départ d'un essai, deux groupes perdent des blocs alors qu'aucune donnée
  // n'a bougé. Leur donner une date neuve ferait revenir Google chez eux d'abord.
  const allegee = precedente && fiche.empreinteComplete ? fiche.empreinteComplete === (precedente.empreinteComplete ?? precedente.empreinte) : false;
  const rendre = (indexable: boolean, motifs: string[], sursisJusquau: Date | null = null): Decision => ({
    etat: indexable ? "INDEXABLE" : "CONSULTABLE", statutHttp: 200, motifs, services: services.map((s) => s.cle), raisons: services.map((s) => s.raison),
    sourcesDecisives: indexable && !sursisJusquau ? [...new Set(services.flatMap((s) => s.sources))].filter((x) => services.every((s) => s.sources.includes(x))) : (precedente?.sourcesDecisives ?? []),
    urlPreferee, robots: { index: indexable, follow: true }, dansAnnuaire: indexable, dansPlan: indexable, aEnrichir: services.length === 0 && refus === null, sursisJusquau, reessayerDansS: null,
    version: change || precedente!.etat !== (indexable ? "INDEXABLE" : "CONSULTABLE") ? (precedente?.numero ?? 0) + 1 : precedente!.numero, modifieeLe: change && !allegee ? maintenant : precedente!.modifieeLe, politique,
  });

  // Une fiche déjà proposée, ou qui l'était sous l'ancienne règle, ne repasse pas par les paliers.
  if (voulue && politique === "services" && !origine && precedente?.etat !== "INDEXABLE" && partitionDe(`${c.type}:${c.cle}`) >= (contexte.ouverture ?? PARTITIONS)) return rendre(false, ["vague", ...services.map((s) => `service:${s.cle}`)]);
  if (voulue) return rendre(true, politique === "origine" ? ["regle-origine", ...services.map((s) => `service:${s.cle}`)] : services.map((s) => `service:${s.cle}`));

  const cessee = c.type === "ENTREPRISE" && !c.identite.active;
  const motif = refus ?? (cessee ? "cessee" : politique === "origine" ? "hors-regle-origine" : c.type === "ENTREPRISE" && c.contactsPortesParBoutique ? "reponse-sur-la-boutique" : "aucun-service");
  // Un fait établi (fermeture, nature de l'organisme) s'applique tout de suite.
  // Une information simplement perdue de vue laisse le temps de la revoir.
  const proposee = precedente?.etat === "INDEXABLE" || (contexte.heriter === true && !precedente && origine);
  if (politique === "services" && proposee && !refus && !cessee) {
    const bascule = !precedente || precedente.politique !== politique;
    const enPanne = (precedente?.sourcesDecisives ?? []).some((s) => contexte.sourcesEnPanne?.has(s));
    const fin = precedente?.sursisJusquau ?? new Date(maintenant.getTime() + (bascule ? SURSIS_BASCULE_JOURS : SURSIS_COLLECTE_JOURS) * 86_400_000);
    if (enPanne) return rendre(true, ["source-en-panne", motif], new Date(Math.max(fin.getTime(), maintenant.getTime() + SURSIS_COLLECTE_JOURS * 86_400_000)));
    if (fin > maintenant) return rendre(true, ["sursis", motif], fin);
  }
  return rendre(false, [motif]);
}
