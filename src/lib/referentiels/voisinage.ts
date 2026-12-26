/**
 * Ce qui est proche, pour naviguer : les secteurs où l'on se trompe de porte, les
 * départements d'une même région, les guides qui servent dans un secteur.
 *
 * Écrit à la main et court à dessein. Ces rapprochements servent à orienter un
 * lecteur ; ils ne disent rien des entreprises.
 */

/** « Automobile » mène à « Réparation » : c'est la même recherche, rangée ailleurs. */
export const SECTEURS_VOISINS: Record<string, string[]> = {
  "commerce-detail": ["vente-distance", "reparation", "restauration"],
  "vente-distance": ["commerce-detail", "logistique", "numerique"],
  automobile: ["reparation", "commerce-detail", "vente-distance"],
  telecom: ["numerique", "vente-distance", "energie"],
  energie: ["travaux", "telecom", "immobilier"],
  "banque-assurance": ["immobilier", "numerique", "autre"],
  travaux: ["energie", "immobilier", "reparation"],
  immobilier: ["travaux", "banque-assurance", "voyage"],
  voyage: ["restauration", "logistique", "immobilier"],
  logistique: ["vente-distance", "commerce-detail", "voyage"],
  numerique: ["telecom", "vente-distance", "formation"],
  "sante-bienetre": ["formation", "commerce-detail", "autre"],
  formation: ["numerique", "sante-bienetre", "autre"],
  reparation: ["automobile", "commerce-detail", "travaux"],
  restauration: ["commerce-detail", "voyage", "autre"],
  autre: ["sante-bienetre", "formation", "numerique"],
};

const COMMANDE = "/aide/commande-non-recue";
const REMBOURSEMENT = "/aide/remboursement-refuse";
const GARANTIE = "/aide/garantie-refusee";
const RESILIATION = "/aide/resiliation-prelevement";
const RECLAMER = "/aide/reclamation-ecrite";
const MEDIATEUR = "/aide/mediateur";

/** Les litiges les plus courants d'un secteur, dans l'ordre où l'on s'y prend. */
export const GUIDES_DU_SECTEUR: Record<string, string[]> = {
  "commerce-detail": [GARANTIE, REMBOURSEMENT, COMMANDE],
  "vente-distance": [COMMANDE, REMBOURSEMENT, GARANTIE],
  automobile: [GARANTIE, RECLAMER, MEDIATEUR],
  telecom: [RESILIATION, RECLAMER, MEDIATEUR],
  energie: [RESILIATION, RECLAMER, MEDIATEUR],
  "banque-assurance": [RESILIATION, RECLAMER, MEDIATEUR],
  travaux: [GARANTIE, RECLAMER, MEDIATEUR],
  immobilier: [REMBOURSEMENT, RECLAMER, MEDIATEUR],
  voyage: [REMBOURSEMENT, RECLAMER, MEDIATEUR],
  logistique: [COMMANDE, RECLAMER, MEDIATEUR],
  numerique: [RESILIATION, REMBOURSEMENT, RECLAMER],
  "sante-bienetre": [REMBOURSEMENT, RECLAMER, MEDIATEUR],
  formation: [REMBOURSEMENT, RESILIATION, RECLAMER],
  reparation: [GARANTIE, RECLAMER, MEDIATEUR],
  restauration: [REMBOURSEMENT, RECLAMER, MEDIATEUR],
  autre: [RECLAMER, REMBOURSEMENT, MEDIATEUR],
};

const REGIONS: { nom: string; departements: string[] }[] = [
  { nom: "Auvergne-Rhône-Alpes", departements: ["01", "03", "07", "15", "26", "38", "42", "43", "63", "69", "73", "74"] },
  { nom: "Bourgogne-Franche-Comté", departements: ["21", "25", "39", "58", "70", "71", "89", "90"] },
  { nom: "Bretagne", departements: ["22", "29", "35", "56"] },
  { nom: "Centre-Val de Loire", departements: ["18", "28", "36", "37", "41", "45"] },
  { nom: "Corse", departements: ["2A", "2B"] },
  { nom: "Grand Est", departements: ["08", "10", "51", "52", "54", "55", "57", "67", "68", "88"] },
  { nom: "Hauts-de-France", departements: ["02", "59", "60", "62", "80"] },
  { nom: "Île-de-France", departements: ["75", "77", "78", "91", "92", "93", "94", "95"] },
  { nom: "Normandie", departements: ["14", "27", "50", "61", "76"] },
  { nom: "Nouvelle-Aquitaine", departements: ["16", "17", "19", "23", "24", "33", "40", "47", "64", "79", "86", "87"] },
  { nom: "Occitanie", departements: ["09", "11", "12", "30", "31", "32", "34", "46", "48", "65", "66", "81", "82"] },
  { nom: "Pays de la Loire", departements: ["44", "49", "53", "72", "85"] },
  { nom: "Provence-Alpes-Côte d’Azur", departements: ["04", "05", "06", "13", "83", "84"] },
  { nom: "Outre-mer", departements: ["971", "972", "973", "974", "976"] },
];

export function regionDe(departement: string): { nom: string; departements: string[] } | null {
  return REGIONS.find((r) => r.departements.includes(departement)) ?? null;
}
