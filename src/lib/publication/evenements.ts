/**
 * Ce qui a changé pour le client, et rien de plus.
 *
 * Une annonce légale n'intéresse un acheteur que si elle change la personne à
 * qui il doit écrire, ou le délai qu'il lui reste. On n'en retient qu'une, avec
 * sa date, sa preuve et ce qu'elle implique. Une annonce ancienne ou sans suite
 * connue reste dans l'historique : elle ne dit pas où en est l'entreprise.
 */
import type { ProcedureCollective } from "@prisma/client";
import { LIBELLES_PHASE, estTerminee, suiteAttendue, type EtapeProcedure, type Phase, type Procedure, type Professionnel } from "../connecteurs/procedures";
import { ajouterJours, ecartJours, jourLong, versJour, type Jour } from "../dates";
import type { EvenementImportant, Preuve, ProcedurePublique, RappelPublic, RelaisPublic, Societe } from "./types";
import { de } from "../accords";
import { nommer } from "./commun";

/** Au-delà, une procédure close ou une cession n'oriente plus grand monde. */
const RECENT_JOURS = 3 * 365;
const RAPPEL_RECENT_JOURS = 180;
const RAPPELS_NOMBREUX = 3;

export const LIEN_BODACC = "https://www.bodacc.fr/";
export function preuveBodacc(id: string, url: string | null, publieeLe: Jour | null): Preuve {
  const m = id.match(/^([ABC])-(\d{8})-(\d+)$/);
  return { source: "BODACC", texte: m ? `Bulletin ${m[1]} n° ${m[2]}, annonce n° ${m[3]}` : id, url, le: publieeLe, vuLe: null };
}

type AnnonceDatee = { id: string; url: string | null; publieeLe: Jour };

export function procedurePublique(p: Procedure | ProcedureCollective, annonces: Map<string, AnnonceDatee>, aujourdhui: Jour): ProcedurePublique {
  const derniereEtapeLe = versJour(p.derniereEtapeLe)!;
  const etapes = (p.etapes ?? []) as unknown as EtapeProcedure[];
  const derniere = etapes.find((e) => e.annonce === p.derniereAnnonce);
  const a = annonces.get(p.derniereAnnonce);
  return {
    phase: p.phase, libelle: LIBELLES_PHASE[p.phase as Phase] ?? "procédure collective", enCours: p.enCours, ouverteLe: versJour(p.ouverteLe), derniereEtapeLe, tribunal: p.tribunal, suiviComplet: p.suiviComplet,
    sansNouvelle: p.enCours && suiteAttendue({ phase: p.phase as Phase, derniereEtapeLe }, aujourdhui),
    declarationAvant: versJour(p.declarationAvant), professionnels: ((p.professionnels ?? []) as unknown as Professionnel[]).map((x) => ({ role: x.role, nom: x.nom })),
    preuve: preuveBodacc(p.derniereAnnonce, a?.url ?? derniere?.url ?? null, a?.publieeLe ?? derniere?.publieeLe ?? derniereEtapeLe),
  };
}

/** Les jours où une procédure sans nouvelle cessera d'être présentée comme en cours. */
export function echeancesProcedure(p: ProcedurePublique): (Jour | null)[] {
  const duree = p.phase === "SAUVEGARDE" || p.phase === "REDRESSEMENT" ? 551 : p.phase === "LIQUIDATION" ? 5 * 365 + 1 : p.phase.startsWith("PLAN_") ? 10 * 365 + 91 : RECENT_JOURS + 1;
  return [p.declarationAvant ? ajouterJours(p.declarationAvant, 1) : null, ajouterJours(p.derniereEtapeLe, duree)];
}

const CLE: Partial<Record<string, EvenementImportant["cle"]>> = { LIQUIDATION: "liquidation", REDRESSEMENT: "redressement", SAUVEGARDE: "sauvegarde", PLAN_SAUVEGARDE: "plan", PLAN_REDRESSEMENT: "plan", PLAN_CESSION: "plan" };

function duProcedure(p: ProcedurePublique, aujourdhui: Jour): EvenementImportant | null {
  const chez = p.tribunal ? ` par le ${p.tribunal.charAt(0).toLowerCase()}${p.tribunal.slice(1)}` : "";
  const liquidateur = p.professionnels.find((x) => /liquidateur/.test(x.role));
  const mandataire = p.professionnels.find((x) => /mandataire/.test(x.role));
  const encore = p.declarationAvant !== null && p.declarationAvant >= aujourdhui;
  const depuis = p.ouverteLe ? `Ouverte le ${jourLong(p.ouverteLe)}${chez}.` : `Dernière décision publiée : ${jourLong(p.derniereEtapeLe)}${chez}.`;
  const base = { le: p.derniereEtapeLe, preuve: p.preuve, lien: p.preuve.url ? { libelle: "Lire l’annonce officielle", url: p.preuve.url } : null };
  switch (p.phase) {
    case "LIQUIDATION": {
      const qui = liquidateur?.nom ? `au liquidateur, ${liquidateur.nom}` : "au liquidateur nommé dans l’annonce";
      return {
        ...base, cle: "liquidation", titre: "Liquidation judiciaire en cours", texte: depuis,
        consequence: encore
          ? `Vous avez payé une commande non livrée, ou l’entreprise vous doit de l’argent ? Écrivez ${qui} pour déclarer votre créance avant le ${jourLong(p.declarationAvant)}.`
          : `Votre interlocuteur n’est plus le service client. Écrivez ${qui}. Le délai habituel de déclaration est passé : demandez-lui si une demande tardive reste possible.`,
      };
    }
    case "REDRESSEMENT": case "SAUVEGARDE": {
      const qui = mandataire?.nom ? `au mandataire judiciaire, ${mandataire.nom}` : "au mandataire judiciaire nommé dans l’annonce";
      return {
        ...base, cle: CLE[p.phase]!, titre: p.phase === "REDRESSEMENT" ? "Redressement judiciaire en cours" : "Procédure de sauvegarde en cours", texte: `${depuis} L’entreprise poursuit son activité.`,
        consequence: `Pour un achat récent, écrivez à l’entreprise comme d’habitude. Une somme due avant le jugement se déclare ${qui}${encore ? `, avant le ${jourLong(p.declarationAvant)}` : ""}.`,
      };
    }
    case "PLAN_CESSION":
      return { ...base, cle: "plan", titre: "Activité cédée par le tribunal", texte: `Un plan de cession a été arrêté le ${jourLong(p.derniereEtapeLe)}${chez}.`, consequence: "Regardez la date de votre achat : le repreneur ne reprend pas toujours les commandes passées avant lui." };
    case "PLAN_SAUVEGARDE": case "PLAN_REDRESSEMENT":
      return ecartJours(p.derniereEtapeLe, aujourdhui) > RECENT_JOURS ? null
        : { ...base, cle: "plan", titre: "Plan arrêté par le tribunal", texte: `Le ${jourLong(p.derniereEtapeLe)}, un plan a été arrêté${chez} : l’entreprise continue et rembourse ses dettes selon un calendrier.`, consequence: "Pour un achat récent, écrivez à l’entreprise comme d’habitude." };
    case "CLOTURE_INSUFFISANCE":
      return { ...base, cle: "cloture", titre: "Procédure close, entreprise liquidée", texte: `La procédure a été close le ${jourLong(p.derniereEtapeLe)}${chez}, faute d’argent pour rembourser les dettes.`, consequence: "L’entreprise n’a plus d’interlocuteur. Si vous aviez payé par carte, demandez à votre banque si l’opération peut encore être contestée." };
    default:
      return null;
  }
}

/** Pendant une liquidation, le liquidateur répond à la place de l'entreprise. Une procédure sans nouvelle ne dit plus rien. */
export function relaisDe(procedures: ProcedurePublique[]): RelaisPublic | null {
  const p = procedures.find((x) => x.phase === "LIQUIDATION" && x.enCours && !x.sansNouvelle);
  if (!p) return null;
  const nom = p.professionnels.find((x) => /liquidateur/.test(x.role))?.nom;
  return { qui: nom ? `Le liquidateur, ${nom}` : "Le liquidateur nommé dans l’annonce", precision: "Depuis le jugement, il reçoit les demandes à la place de l’entreprise. Son adresse figure dans l’annonce officielle.", preuve: p.preuve };
}

export type PourEvenement = {
  aujourdhui: Jour;
  nom: string;
  procedures: ProcedurePublique[];
  active: boolean;
  cesseeLe: Jour | null;
  /** Ventes où cette société est le vendeur. */
  cessions: { acheteur: Societe; objet: string | null; le: Jour | null; preuve: Preuve }[];
  sites: { domaine: string; au: Jour | null; suivant: Societe | null; preuve: Preuve }[];
  rappels: RappelPublic[];
};

export function evenementImportant(d: PourEvenement): EvenementImportant | null {
  const recent = (j: Jour | null, jours = RECENT_JOURS): j is Jour => j !== null && j <= d.aujourdhui && ecartJours(j, d.aujourdhui) <= jours;

  for (const p of d.procedures) {
    if (p.sansNouvelle) continue;
    if (p.enCours || (estTerminee(p.phase as Phase) && recent(p.derniereEtapeLe))) {
      const e = duProcedure(p, d.aujourdhui);
      if (e) return e;
    }
  }
  const cession = d.cessions.filter((c) => recent(c.le)).sort((a, b) => b.le!.localeCompare(a.le!))[0];
  if (!d.active) {
    const suite = cession ? ` ${cession.objet ? `« ${cession.objet} » a été repris` : "Son fonds de commerce a été repris"} par ${nommer(cession.acheteur, "une autre société")}.` : "";
    return {
      cle: "cessation", titre: "Entreprise fermée", texte: `Le répertoire Sirene la déclare cessée${d.cesseeLe ? ` depuis le ${jourLong(d.cesseeLe)}` : ""}.${suite}`,
      consequence: cession ? "Pour un achat fait avant la reprise, le nouveau propriétaire n’est pas forcément tenu de répondre : regardez la date et le SIREN de votre facture." : "Elle ne peut plus traiter une réclamation. Regardez sur votre facture si un autre vendeur, un repreneur ou un assureur est indiqué.",
      le: d.cesseeLe ?? cession?.le ?? null, preuve: cession?.preuve ?? { source: "Sirene (Insee)", texte: "État administratif de l’unité légale", url: "https://www.sirene.fr/", le: d.cesseeLe, vuLe: null },
      lien: cession?.acheteur.chemin ? { libelle: `Voir la fiche ${de(nommer(cession.acheteur, "la société"))}`, url: cession.acheteur.chemin } : null,
    };
  }
  if (cession) {
    const acheteur = nommer(cession.acheteur, "une autre société");
    return {
      cle: "cession", titre: "Activité vendue", texte: `${cession.objet ? `« ${cession.objet} »` : "Un fonds de commerce"} a été vendu à ${acheteur} le ${jourLong(cession.le)}.`,
      consequence: `Pour un achat fait avant cette date, écrivez à ${d.nom}. Pour un achat fait après, ${cession.acheteur.siren ? `écrivez à ${acheteur}` : "écrivez à la société nommée sur votre facture"}.`, le: cession.le!, preuve: cession.preuve,
      lien: cession.acheteur.chemin ? { libelle: `Voir la fiche ${de(acheteur)}`, url: cession.acheteur.chemin } : null,
    };
  }
  const site = d.sites.filter((s) => recent(s.au)).sort((a, b) => b.au!.localeCompare(a.au!))[0];
  if (site) {
    const suivant = site.suivant ? nommer(site.suivant, "une autre société") : null;
    // Tant que rien ne confirme qui a pris la suite, on dit ce que l'on a vu, pas davantage.
    return {
      cle: "exploitant", ...(suivant
        ? { titre: "Un site a changé de vendeur", texte: `${site.domaine} est désormais tenu par ${suivant}. ${d.nom} y figurait jusqu’au ${jourLong(site.au)}.` }
        : { titre: "Un site ne cite plus cette société", texte: `Les mentions de ${site.domaine} ne nomment plus ${d.nom}. Ce nom y figurait encore le ${jourLong(site.au)}.` }),
      consequence: "Votre interlocuteur dépend de la date de votre achat : fiez-vous au SIREN de votre facture.", le: site.au!, preuve: site.preuve,
      lien: suivant && site.suivant?.chemin ? { libelle: `Voir la fiche ${de(suivant)}`, url: site.suivant.chemin } : null,
    };
  }
  // Une grande enseigne est citée par des dizaines de fiches : aucune n'est
  // alors l'événement du jour. Leur liste est plus bas dans la page.
  const rappels = d.rappels.filter((r) => recent(r.publieLe, 365));
  const rappel = rappels.length <= RAPPELS_NOMBREUX ? rappels.find((r) => recent(r.publieLe, RAPPEL_RECENT_JOURS)) : undefined;
  if (rappel) {
    return {
      cle: "rappel", titre: "Produit rappelé", texte: `${rappel.libelle}, rappel publié le ${jourLong(rappel.publieLe)}${rappel.motif ? ` : ${rappel.motif}` : ""}.`, consequence: rappel.consigne ?? "Cessez d’utiliser le produit et suivez les consignes de la fiche officielle.",
      le: rappel.publieLe!, preuve: { source: "RappelConso", texte: `Fiche ${rappel.reference}`, url: rappel.url, le: rappel.publieLe, vuLe: null }, lien: rappel.url ? { libelle: "Lire la fiche officielle", url: rappel.url } : null,
    };
  }
  return null;
}

export const echeancesEvenement = (jours: (Jour | null)[]): Jour[] => jours.filter((j): j is Jour => j !== null).flatMap((j) => [ajouterJours(j, 366), ajouterJours(j, RECENT_JOURS + 1)]);
export const echeancesRappels = (rappels: RappelPublic[]): Jour[] => rappels.flatMap((r) => (r.publieLe ? [ajouterJours(r.publieLe, RAPPEL_RECENT_JOURS + 1), ajouterJours(r.publieLe, 366), ajouterJours(r.publieLe, RECENT_JOURS + 1), ...(r.finLe ? [ajouterJours(r.finLe, 1)] : [])] : []));
