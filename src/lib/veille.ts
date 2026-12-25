/**
 * Veille juridique sur l'entreprise, au profit du consommateur.
 *
 * La plateforme synchronise déjà le BODACC tous les jours et sait détecter une
 * procédure collective. Jusqu'ici cette information ne s'affichait que sur la
 * fiche, pour un visiteur de passage — jamais à la personne qui a un litige
 * ouvert contre cette entreprise, c'est-à-dire la seule qui joue quelque chose.
 *
 * Or l'enjeu est net : en sauvegarde, redressement ou liquidation, un créancier
 * dispose de DEUX MOIS à compter de la publication au BODACC pour déclarer sa
 * créance (art. L622-24 et R622-24 du code de commerce). Passé ce délai, elle
 * n'est plus éteinte depuis la loi de 2005, mais elle est écartée des
 * remboursements, sauf si le juge-commissaire relève le créancier de ce retard,
 * à sa demande, dans les six mois de la publication (art. L622-26). Presque
 * personne ne le sait, et personne ne surveille le BODACC pour son propre litige.
 *
 * C'est la seule chose que Recours France puisse faire et qu'un particulier ne
 * peut pas : croiser un litige et une publication légale.
 */

import { reconstituer, type EtapeProcedure, type Phase, type Professionnel } from "./connecteurs/procedures";
import { jourLong, versDate, versJour, type Jour } from "./dates";

/** Une procédure reconstituée à partir de toutes ses annonces. */
export type ProcedureConnue = { phase: string; enCours: boolean; ouverture: string; declarationAvant: Date | null; etapes: unknown; professionnels: unknown };

export type AlerteVeille = {
  /** Clé de suivi : une alerte n'est jamais envoyée deux fois. */
  cle: string;
  type: "procedure" | "cessation";
  objet: string;
  titre: string;
  constat: string;
  action: string;
  /** Date au-delà de laquelle il sera trop tard, quand il en existe une. */
  echeance: Date | null;
};

/**
 * L'alerte à envoyer aujourd'hui pour ce dossier, ou null.
 *
 * Une seule à la fois, la plus grave d'abord : une procédure collective prime
 * sur une cessation, car elle porte un délai couperet.
 */
export function alerteVeille(
  signalement: {
    relancesEnvoyees: string[];
    statut: string;
    closLe: Date | null;
    resolutionConfirmee: boolean;
  },
  entreprise: {
    denomination: string;
    etatAdministratif: string;
    dateCessation: Date | null;
    evenements: { id: string; titre: string; detail?: string | null; date: Date; procedureCollective: boolean }[];
    procedures?: ProcedureConnue[];
  } | null,
  maintenant: Date = new Date(),
): AlerteVeille | null {
  if (!entreprise) return null;
  // Un dossier clos ou résolu n'a plus de créance à déclarer.
  if (signalement.closLe || signalement.resolutionConfirmee) return null;
  if (signalement.statut !== "EN_COURS") return null;

  // ── Procédure collective ─────────────────────────────────────────────────
  // On ne retient qu'une ouverture dont le délai de déclaration court encore :
  // annoncer une échéance déjà dépassée n'aide pas, ça angoisse. Une clôture, un
  // plan ou une répartition n'ouvrent aucun délai.
  const ouverte = ouvertureEnCours(entreprise, versJour(maintenant)!);
  // Les alertes déjà parties portaient le numéro d'une annonce, pas une date.
  const dejaDit = (o: Ouverture) => signalement.relancesEnvoyees.some((cle) => cle === `procedure:${o.publieeLe}` || entreprise.evenements.some((e) => cle === `procedure:${e.id}` && versJour(e.date)! >= o.publieeLe));
  if (ouverte && !dejaDit(ouverte)) {
    const qui = `${ouverte.phase === "LIQUIDATION" ? "au liquidateur" : "au mandataire judiciaire"}${ouverte.nom ? `, ${ouverte.nom},` : ""}`;
    return {
      cle: `procedure:${ouverte.publieeLe}`,
      type: "procedure",
      objet: "Votre créance doit être déclarée",
      titre: `${entreprise.denomination} fait l’objet d’une procédure collective`,
      constat: `Annonce parue au BODACC le ${jourLong(ouverte.publieeLe)} : ${ouverte.nature.charAt(0).toLowerCase()}${ouverte.nature.slice(1).replace(/[.\s]+$/, "")}.`,
      action: `Si l’entreprise vous doit de l’argent, déclarez-le ${qui} avant le ${jourLong(ouverte.avant)}. Passé ce délai, votre demande est en principe écartée des remboursements. Vous pourriez encore demander au juge-commissaire d’être relevé de ce retard, dans les six mois qui suivent la parution de l’annonce, mais ce n’est pas automatique.`,
      echeance: versDate(ouverte.avant),
    };
  }

  // ── Cessation d'activité ─────────────────────────────────────────────────
  if (entreprise.etatAdministratif === "CESSEE" && !signalement.relancesEnvoyees.includes("cessation")) {
    return {
      cle: "cessation",
      type: "cessation",
      objet: "L’entreprise a cessé son activité",
      titre: `${entreprise.denomination} a cessé son activité`,
      constat: entreprise.dateCessation
        ? `Cessation enregistrée au répertoire Sirene le ${dateFr(entreprise.dateCessation)}.`
        : "Cessation enregistrée au répertoire Sirene.",
      action:
        "Votre réclamation reste possible, mais votre interlocuteur n’est probablement plus le service consommateurs. Vérifiez si une procédure collective a été publiée : dans ce cas, un mandataire judiciaire est désigné et votre créance doit lui être déclarée.",
      echeance: null,
    };
  }

  return null;
}

type Ouverture = { publieeLe: Jour; avant: Jour; nature: string; phase: Phase; nom: string | null };

/**
 * L'ouverture la plus récente dont le délai court encore.
 *
 * Les procédures reconstituées font foi. À défaut, on relit les annonces de
 * l'ancienne synchronisation avec les mêmes règles : la date limite tombe deux
 * mois de calendrier après la parution, et non soixante jours.
 */
function ouvertureEnCours(e: { evenements: { id: string; titre: string; detail?: string | null; date: Date; procedureCollective: boolean }[]; procedures?: ProcedureConnue[] }, aujourdhui: Jour): Ouverture | null {
  const procedures = e.procedures?.length
    ? e.procedures.map((p) => ({ ...p, declarationAvant: versJour(p.declarationAvant) }))
    : reconstituer(e.evenements.filter((x) => x.procedureCollective).map((x) => ({ id: x.id, publieeLe: versJour(x.date)!, jugementLe: null, nature: x.titre, tribunal: null, complement: x.detail ?? null, url: null })));
  const courantes = procedures.flatMap((p): Ouverture[] => {
    const debut = (p.etapes as EtapeProcedure[]).find((x) => x.annonce === p.ouverture);
    if (!p.enCours || !p.declarationAvant || p.declarationAvant < aujourdhui || !debut || debut.publieeLe > aujourdhui) return [];
    const role = p.phase === "LIQUIDATION" ? /liquidateur/ : /mandataire/;
    return [{ publieeLe: debut.publieeLe, avant: p.declarationAvant, nature: debut.nature, phase: p.phase as Phase, nom: ((p.professionnels ?? []) as Professionnel[]).find((x) => role.test(x.role))?.nom ?? null }];
  });
  return courantes.sort((a, b) => b.publieeLe.localeCompare(a.publieeLe))[0] ?? null;
}

function dateFr(d: Date): string {
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}
