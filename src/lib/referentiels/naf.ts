/**
 * Activités : nomenclatures, secteurs de l'annuaire, départements.
 *
 * Deux nomenclatures coexistent. Jusqu'au 5 janvier 2027 Sirene donne un code
 * NAF rév. 2 (`NAFRev2`) et, à côté, le futur code NAF 2025 (`NAF25`). Après la
 * bascule, seul le nouveau subsiste. Un même numéro n'y a pas toujours le même
 * sens : 43.91 était la charpente et la couverture, c'est désormais la
 * maçonnerie ; 47.91 était la vente à distance, c'est désormais l'intermédiation.
 * Un code ne se lit donc jamais sans sa nomenclature.
 */

import NAF_2025 from "./naf-2025.json";
import NAF_REV2 from "./naf-rev2.json";

/** Valeurs du champ `nomenclatureActivitePrincipaleUniteLegale` de Sirene. */
export type Nomenclature = "NAFRev2" | "NAF25" | "NAFRev1" | "NAF1993" | "NAP";

const REV2 = NAF_REV2 as { divisions: Record<string, string>; classes: Record<string, string>; sousClasses: Record<string, string> };

const NAF25 = NAF_2025.classes as Record<string, string>;

/** Entrée en vigueur de la NAF 2025 (décret du 31 juillet 2025). La rév. 2 vaut jusqu'à la veille. */
export const BASCULE_NAF = "2027-01-01";

/** « 4532z » et « 45.32Z » désignent le même code. */
export function normaliserNaf(code: string | null | undefined): string | null {
  const brut = (code ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  const m = brut.match(/^(\d{2})(\d{2})?([A-Z])?$/);
  if (!m) return null;
  return m[2] ? `${m[1]}.${m[2]}${m[3] ?? ""}` : m[1];
}

/**
 * La nomenclature d'un code, lue sur sa dernière lettre : Z et A à F en rév. 2,
 * Y et G à L en NAF 2025. Certaines sources donnent un code sans dire lequel, et
 * un 47.81 lu dans la mauvaise table fait d'un garagiste un marchand ambulant.
 */
export function nomenclatureDe(code: string | null | undefined, dite: string | null = null): string | null {
  const lettre = normaliserNaf(code)?.match(/^\d\d\.\d\d([A-Z])$/)?.[1];
  if (lettre) return /[G-LY]/.test(lettre) ? "NAF25" : "NAFRev2";
  return dite && /^NAF(20)?25$/i.test(dite) ? "NAF25" : dite;
}

export type Activite = { naf: string | null; nafNomenclature: string | null; naf25: string | null };

/** Le code d'activité, rangé dans sa colonne. Avant comme après janvier 2027. */
export function rangerActivite(code: string | null, dite?: string | null, nouveau?: string | null): Activite {
  const nomenclature = code ? (nomenclatureDe(code, dite || null) ?? "NAFRev2") : null;
  if (nomenclature === "NAF25") return { naf: null, nafNomenclature: null, naf25: code };
  return { naf: code, nafNomenclature: nomenclature, naf25: nouveau || null };
}

/** Regroupement affiché à l'utilisateur (filtre « Secteur » de l'annuaire). */
export const SECTEURS: { code: string; libelle: string; divisions: string[] }[] = [
  { code: "commerce-detail", libelle: "Commerce de détail et grande distribution", divisions: ["47"] },
  { code: "vente-distance", libelle: "Vente à distance et commerce en ligne", divisions: [] },
  { code: "automobile", libelle: "Automobile et deux-roues", divisions: ["45", "29"] },
  { code: "telecom", libelle: "Télécommunications et internet", divisions: ["61", "60"] },
  { code: "energie", libelle: "Énergie et eau", divisions: ["35", "36"] },
  { code: "banque-assurance", libelle: "Banque, crédit et assurance", divisions: ["64", "65", "66"] },
  { code: "travaux", libelle: "Bâtiment, travaux et rénovation", divisions: ["41", "42", "43"] },
  { code: "immobilier", libelle: "Immobilier et location", divisions: ["68", "77"] },
  { code: "voyage", libelle: "Voyage, hébergement et transport", divisions: ["49", "50", "51", "55", "79"] },
  { code: "logistique", libelle: "Livraison, transport de colis et logistique", divisions: ["52", "53"] },
  { code: "numerique", libelle: "Services numériques et abonnements", divisions: ["62", "63", "58", "59"] },
  { code: "sante-bienetre", libelle: "Santé, bien-être et services à la personne", divisions: ["86", "88", "96"] },
  { code: "formation", libelle: "Enseignement et formation", divisions: ["85"] },
  { code: "reparation", libelle: "Réparation et service après-vente", divisions: ["95", "33"] },
  { code: "restauration", libelle: "Restauration et alimentation", divisions: ["56", "10"] },
  { code: "autre", libelle: "Autres activités", divisions: [] },
];

export function libelleNaf(code: string | null | undefined, nomenclature: Nomenclature | string | null = "NAFRev2"): string | null {
  const c = normaliserNaf(code);
  if (!c) return null;
  const classe = c.slice(0, 5);
  const division = c.slice(0, 2);
  if (nomenclature === "NAF25") {
    // La division 45 n'existe plus ; un code qui l'utiliserait est mal étiqueté.
    if (division === "45") return null;
    // Un numéro absent de la liste a gardé son sens. Seul le canal de vente a disparu.
    return NAF25[classe] ?? (REV2.classes[classe] ?? REV2.divisions[division])?.replace(/ en magasin( spécialisé)?$|, à l’exception des automobiles et des motocycles$/, "") ?? null;
  }
  if (nomenclature && nomenclature !== "NAFRev2") return null;
  return REV2.sousClasses[c] ?? REV2.classes[classe] ?? REV2.divisions[division] ?? null;
}

/** L'ancien libellé tant qu'on a l'ancien code : il est plus précis. */
export const libelleActivite = (e: Partial<Activite>): string | null => libelleNaf(e.naf, e.nafNomenclature ?? "NAFRev2") ?? libelleNaf(e.naf25, "NAF25");

/**
 * Le secteur de l'annuaire, qui figure dans les adresses.
 *
 * Il ne doit pas bouger parce que l'Insee renumérote. Quand les deux codes sont
 * connus, l'ancien décide ; le nouveau ne sert qu'aux sociétés créées après la
 * bascule, qui n'ont jamais eu d'ancien code.
 */
export function secteurDepuisNaf(code: string | null | undefined, nomenclature: Nomenclature | string | null = "NAFRev2"): string {
  const c = normaliserNaf(code);
  if (!c) return "autre";
  const classe = c.slice(0, 5);
  if (nomenclature === "NAF25") {
    if (/^(46\.7[123]|47\.8[123]|95\.3[12])$/.test(classe)) return "automobile";
    if (/^47\.9[12]$/.test(classe)) return "vente-distance";
  } else if (classe === "47.91" || classe === "47.99") {
    // La vente à distance est un secteur à part entière côté consommateur.
    return "vente-distance";
  }
  return SECTEURS.find((s) => s.divisions.includes(c.slice(0, 2)))?.code ?? "autre";
}

export function libelleSecteur(code: string | null | undefined): string {
  return SECTEURS.find((s) => s.code === code)?.libelle ?? "Autres activités";
}

/** Sections NAF (A…U) utilisées comme filtre côté API Recherche d'entreprises. */
export function sectionsPourSecteur(code: string): string[] {
  switch (code) {
    case "commerce-detail":
    case "vente-distance":
    case "automobile":
      return ["G"];
    case "telecom":
    case "numerique":
      return ["J"];
    case "energie":
      return ["D", "E"];
    case "banque-assurance":
      return ["K"];
    case "travaux":
      return ["F"];
    case "immobilier":
      return ["L"];
    case "voyage":
    case "logistique":
      return ["H", "I", "N"];
    case "sante-bienetre":
      return ["Q", "S"];
    case "formation":
      return ["P"];
    case "reparation":
      return ["S", "C"];
    case "restauration":
      return ["I"];
    default:
      return [];
  }
}

export const DEPARTEMENTS: { code: string; nom: string }[] = [
  { code: "01", nom: "Ain" }, { code: "02", nom: "Aisne" }, { code: "03", nom: "Allier" },
  { code: "04", nom: "Alpes-de-Haute-Provence" }, { code: "05", nom: "Hautes-Alpes" },
  { code: "06", nom: "Alpes-Maritimes" }, { code: "07", nom: "Ardèche" }, { code: "08", nom: "Ardennes" },
  { code: "09", nom: "Ariège" }, { code: "10", nom: "Aube" }, { code: "11", nom: "Aude" },
  { code: "12", nom: "Aveyron" }, { code: "13", nom: "Bouches-du-Rhône" }, { code: "14", nom: "Calvados" },
  { code: "15", nom: "Cantal" }, { code: "16", nom: "Charente" }, { code: "17", nom: "Charente-Maritime" },
  { code: "18", nom: "Cher" }, { code: "19", nom: "Corrèze" }, { code: "2A", nom: "Corse-du-Sud" },
  { code: "2B", nom: "Haute-Corse" }, { code: "21", nom: "Côte-d’Or" }, { code: "22", nom: "Côtes-d’Armor" },
  { code: "23", nom: "Creuse" }, { code: "24", nom: "Dordogne" }, { code: "25", nom: "Doubs" },
  { code: "26", nom: "Drôme" }, { code: "27", nom: "Eure" }, { code: "28", nom: "Eure-et-Loir" },
  { code: "29", nom: "Finistère" }, { code: "30", nom: "Gard" }, { code: "31", nom: "Haute-Garonne" },
  { code: "32", nom: "Gers" }, { code: "33", nom: "Gironde" }, { code: "34", nom: "Hérault" },
  { code: "35", nom: "Ille-et-Vilaine" }, { code: "36", nom: "Indre" }, { code: "37", nom: "Indre-et-Loire" },
  { code: "38", nom: "Isère" }, { code: "39", nom: "Jura" }, { code: "40", nom: "Landes" },
  { code: "41", nom: "Loir-et-Cher" }, { code: "42", nom: "Loire" }, { code: "43", nom: "Haute-Loire" },
  { code: "44", nom: "Loire-Atlantique" }, { code: "45", nom: "Loiret" }, { code: "46", nom: "Lot" },
  { code: "47", nom: "Lot-et-Garonne" }, { code: "48", nom: "Lozère" }, { code: "49", nom: "Maine-et-Loire" },
  { code: "50", nom: "Manche" }, { code: "51", nom: "Marne" }, { code: "52", nom: "Haute-Marne" },
  { code: "53", nom: "Mayenne" }, { code: "54", nom: "Meurthe-et-Moselle" }, { code: "55", nom: "Meuse" },
  { code: "56", nom: "Morbihan" }, { code: "57", nom: "Moselle" }, { code: "58", nom: "Nièvre" },
  { code: "59", nom: "Nord" }, { code: "60", nom: "Oise" }, { code: "61", nom: "Orne" },
  { code: "62", nom: "Pas-de-Calais" }, { code: "63", nom: "Puy-de-Dôme" },
  { code: "64", nom: "Pyrénées-Atlantiques" }, { code: "65", nom: "Hautes-Pyrénées" },
  { code: "66", nom: "Pyrénées-Orientales" }, { code: "67", nom: "Bas-Rhin" }, { code: "68", nom: "Haut-Rhin" },
  { code: "69", nom: "Rhône" }, { code: "70", nom: "Haute-Saône" }, { code: "71", nom: "Saône-et-Loire" },
  { code: "72", nom: "Sarthe" }, { code: "73", nom: "Savoie" }, { code: "74", nom: "Haute-Savoie" },
  { code: "75", nom: "Paris" }, { code: "76", nom: "Seine-Maritime" }, { code: "77", nom: "Seine-et-Marne" },
  { code: "78", nom: "Yvelines" }, { code: "79", nom: "Deux-Sèvres" }, { code: "80", nom: "Somme" },
  { code: "81", nom: "Tarn" }, { code: "82", nom: "Tarn-et-Garonne" }, { code: "83", nom: "Var" },
  { code: "84", nom: "Vaucluse" }, { code: "85", nom: "Vendée" }, { code: "86", nom: "Vienne" },
  { code: "87", nom: "Haute-Vienne" }, { code: "88", nom: "Vosges" }, { code: "89", nom: "Yonne" },
  { code: "90", nom: "Territoire de Belfort" }, { code: "91", nom: "Essonne" }, { code: "92", nom: "Hauts-de-Seine" },
  { code: "93", nom: "Seine-Saint-Denis" }, { code: "94", nom: "Val-de-Marne" }, { code: "95", nom: "Val-d’Oise" },
  { code: "971", nom: "Guadeloupe" }, { code: "972", nom: "Martinique" }, { code: "973", nom: "Guyane" },
  { code: "974", nom: "La Réunion" }, { code: "976", nom: "Mayotte" },
];

export function nomDepartement(code: string | null | undefined): string | null {
  if (!code) return null;
  return DEPARTEMENTS.find((d) => d.code === code)?.nom ?? null;
}
