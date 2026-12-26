/**
 * À quelle société appartient ce site ? Une décision que l'on peut refaire.
 *
 * On ne rapproche jamais par le nom. La seule preuve recevable est le numéro
 * que le site imprime lui-même, dans le rôle où il l'imprime : l'hébergeur et
 * l'agence web ont aussi un SIREN au bas de la page.
 *
 * Quand plusieurs sociétés vendent sous le même toit, on ne choisit pas à la
 * place du client : on lui montre les noms et on l'invite à lire sa facture.
 */
import type { Identite, Role } from "./extraire";

export type SocieteConnue = { siren: string; denomination: string; active: boolean };
export type EtatLien = "CONFIRMEE" | "PROBABLE" | "A_CONTROLER" | "CONTRADICTOIRE";

export type Rattachement = {
  /** Celui à qui s'adresser, si une seule société peut l'être. */
  exploitant: string | null;
  etat: EtatLien | "NON_TROUVE";
  raison: string;
  /** Sociétés entre lesquelles seule la facture tranche. */
  choix: string[];
  relations: { siren: string; role: Role; etat: EtatLien; preuve: Identite["preuve"]; denomination: string | null }[];
  /** Le site ne désigne plus, ou plus seulement, la société que l'on avait retenue. */
  dementi: boolean;
  changement: { de: string; vers: string; confirme: boolean; du: string | null } | null;
};

/** Le rattachement déjà retenu, et d'où il vient. */
export type RattachementActuel = { siren: string; source: string | null };

/**
 * Bases contributives : elles donnent une piste, pas une preuve. Le site qui
 * imprime son propre numéro l'emporte aussitôt sur elles.
 */
export const PISTES = new Set(["wikidata", "osm", "import", "robot"]);
/** Décidé par une personne : le robot propose, il ne défait pas. */
export const HUMAINES = new Set(["manuel", "facture"]);
/** Deux lectures à une semaine d'écart : une erreur de mise en ligne ne dure pas. */
export const DELAI_CONFIRMATION_JOURS = 7;

export const INTERLOCUTEURS: Role[] = ["VENDEUR", "EXPLOITANT", "FRANCHISE", "EDITEUR"];

export function rattacher(
  identites: Identite[],
  connues: Map<string, SocieteConnue>,
  actuel: RattachementActuel | null,
  /** Reprises publiées au BODACC : (repreneur, cédant, date). */
  reprises: { de: string; vers: string; du: string | null }[] = [],
  /** Depuis combien de jours le site cite déjà chaque société. */
  citeDepuis: Map<string, number> = new Map(),
): Rattachement {
  const citees = identites.filter((i): i is Identite & { role: Role } => i.role !== null);
  const relations = citees.map((i) => ({
    siren: i.siren, role: i.role, preuve: i.preuve, denomination: i.denomination,
    etat: (!connues.has(i.siren) ? "A_CONTROLER" : !connues.get(i.siren)!.active && INTERLOCUTEURS.includes(i.role) ? "CONTRADICTOIRE" : "CONFIRMEE") as EtatLien,
  }));
  const rendre = (r: Partial<Rattachement> & Pick<Rattachement, "etat" | "raison">): Rattachement => ({ exploitant: null, choix: [], relations, dementi: false, changement: null, ...r });

  const role = INTERLOCUTEURS.find((x) => relations.some((r) => r.role === x));
  if (!role) return rendre({ etat: "NON_TROUVE", raison: "Aucun numéro d’entreprise relevé dans les mentions du site" });
  const sirens = [...new Set(relations.filter((r) => r.role === role).map((r) => r.siren))];
  const dementi = actuel !== null && !(sirens.length === 1 && sirens[0] === actuel.siren);
  if (sirens.length > 1) {
    const actives = sirens.filter((s) => connues.get(s)?.active);
    return rendre({ dementi, etat: "A_CONTROLER", raison: `${sirens.length} sociétés citées comme ${role === "FRANCHISE" ? "franchisées" : role.toLowerCase()}`, choix: actives.length > 1 ? actives : [] });
  }
  const siren = sirens[0];
  const societe = connues.get(siren);
  if (!societe) return rendre({ dementi, etat: "A_CONTROLER", raison: `Le SIREN ${siren} cité par le site n’est pas dans le catalogue` });
  if (!societe.active) return rendre({ dementi, etat: "CONTRADICTOIRE", raison: `Le site cite une société cessée (${siren})` });
  const declare = `SIREN déclaré par le site comme ${role.toLowerCase()}`;
  if (!actuel || actuel.siren === siren) return rendre({ exploitant: siren, etat: "CONFIRMEE", raison: declare });
  if (PISTES.has(actuel.source ?? "import")) return rendre({ dementi, exploitant: siren, etat: "CONFIRMEE", raison: `${declare} ; l’ancien rattachement venait d’une base contributive` });

  // Le site a changé de mains. Les anciens dossiers, eux, ne changent pas de
  // société : on date le passage, on ne transfère rien.
  const reprise = reprises.find((r) => r.de === siren && r.vers === actuel.siren);
  const constant = (citeDepuis.get(siren) ?? 0) >= DELAI_CONFIRMATION_JOURS;
  const confirme = !HUMAINES.has(actuel.source ?? "") && (Boolean(reprise) || constant);
  return rendre({
    dementi, exploitant: confirme ? siren : null,
    etat: confirme ? "CONFIRMEE" : "PROBABLE",
    raison: !confirme
      ? "Le site déclare désormais une autre société"
      : reprise ? "Changement d’exploitant confirmé par une cession publiée au BODACC" : "Le site déclare la même nouvelle société à une semaine d’écart",
    changement: { de: actuel.siren, vers: siren, confirme, du: reprise?.du ?? null },
  });
}
