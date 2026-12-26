/**
 * À quel genre d'acteur a-t-on affaire ?
 *
 * Le secteur de l'annuaire est trop large pour adapter une démarche :
 * « automobile » rassemble un garage, un vendeur de pneus et un fabricant. La
 * famille est plus fine, et surtout elle regarde d'abord la catégorie
 * juridique : une commune, un lycée ou une association ne sont pas des
 * boutiques, quel que soit le code d'activité que l'Insee leur attribue.
 */

import { nomenclatureDe, normaliserNaf, type Nomenclature } from "./naf";

export type Famille =
  | "vente-vehicule" | "garage" | "pieces-auto" | "vente-en-ligne" | "place-de-marche" | "vente-domicile"
  | "commerce" | "grossiste" | "batiment" | "energie" | "eau" | "telecom" | "banque" | "assurance"
  | "voyage" | "transport-voyageurs" | "livraison" | "agence-immobiliere" | "location-logement"
  | "location-vehicule" | "immobilier" | "formation" | "sante" | "beaute" | "restauration" | "reparation"
  | "numerique" | "services-personne" | "loisirs" | "services" | "production"
  | "association" | "collectivite" | "enseignement-public" | "administration" | "protection-sociale"
  | "copropriete" | "organisation-professionnelle" | "societe-civile-immobiliere" | "holding";

export const LIBELLES_FAMILLE: Record<Famille, string> = {
  "vente-vehicule": "vente de véhicules",
  garage: "entretien et réparation automobile",
  "pieces-auto": "pièces et équipements automobiles",
  "vente-en-ligne": "vente en ligne",
  "place-de-marche": "place de marché",
  "vente-domicile": "vente à domicile ou hors magasin",
  commerce: "commerce de détail",
  grossiste: "commerce de gros",
  batiment: "bâtiment et travaux",
  energie: "énergie",
  eau: "eau",
  telecom: "télécommunications",
  banque: "banque et crédit",
  assurance: "assurance et mutuelle",
  voyage: "voyage et hébergement",
  "transport-voyageurs": "transport de voyageurs",
  livraison: "livraison et transport de colis",
  "agence-immobiliere": "agence immobilière",
  "location-logement": "location de logements",
  "location-vehicule": "location de véhicules",
  immobilier: "immobilier",
  formation: "enseignement et formation",
  sante: "santé",
  beaute: "coiffure et soins",
  restauration: "restauration",
  reparation: "réparation",
  numerique: "services numériques",
  "services-personne": "services à la personne",
  loisirs: "loisirs et sport",
  services: "services",
  production: "production et industrie",
  association: "association ou fondation",
  collectivite: "collectivité territoriale",
  "enseignement-public": "établissement public d’enseignement",
  administration: "administration publique",
  "protection-sociale": "organisme de protection sociale",
  copropriete: "syndicat de copropriété",
  "organisation-professionnelle": "organisation professionnelle ou syndicale",
  "societe-civile-immobiliere": "société civile immobilière",
  holding: "société holding ou siège de groupe",
};

/** Acteurs qui ne vendent pas à des consommateurs au sens du code de la consommation. */
const SANS_CLIENTELE = new Set<Famille>([
  "association", "collectivite", "enseignement-public", "administration", "protection-sociale",
  "copropriete", "organisation-professionnelle", "societe-civile-immobiliere", "holding",
]);

export const vendAuxParticuliers = (f: Famille): boolean => !SANS_CLIENTELE.has(f);

/** Ce que l'on peut présenter comme une boutique en ligne. Une holding tient parfois elle-même un site marchand. */
export const estCommerce = (f: Famille): boolean => vendAuxParticuliers(f) || f === "holding";

function selonCategorie(categorie: string): Famille | null {
  // Établissements publics locaux d'enseignement, universités, écoles.
  if (/^(7331|738[34]|7190)$/.test(categorie)) return "enseignement-public";
  // Communes, départements, régions, intercommunalités et leurs services.
  if (/^(72|731[234]|73[45]|736[127]|7378)/.test(categorie)) return "collectivite";
  if (categorie.startsWith("7")) return "administration";
  if (categorie === "8210" || categorie === "8250") return "assurance";
  if (/^8(4|31)/.test(categorie)) return "organisation-professionnelle";
  if (categorie.startsWith("8")) return "protection-sociale";
  if (categorie === "9110" || categorie === "9150") return "copropriete";
  if (/^9[23]/.test(categorie)) return "association";
  if (/^65(40|41|42|43|44|21)$/.test(categorie)) return "societe-civile-immobiliere";
  return null;
}

/** Préfixes NAF rév. 2, du plus précis au plus large. */
const REV2: [string, Famille][] = [
  ["45.11", "vente-vehicule"], ["45.19", "vente-vehicule"], ["45.40", "vente-vehicule"],
  ["45.20", "garage"], ["45.3", "pieces-auto"],
  ["47.91", "vente-en-ligne"], ["47.99", "vente-domicile"], ["47.8", "commerce"], ["47", "commerce"],
  ["46", "grossiste"],
  ["41", "batiment"], ["42", "batiment"], ["43", "batiment"],
  ["35", "energie"], ["36", "eau"], ["37", "eau"],
  ["61", "telecom"],
  // Une holding détient des sociétés, un siège les dirige : ni l'une n'est une
  // banque, ni l'autre un prestataire, malgré leur numéro.
  ["64.20", "holding"], ["70.10", "holding"],
  ["66.2", "assurance"], ["65", "assurance"], ["64", "banque"], ["66", "banque"],
  ["55", "voyage"], ["79", "voyage"],
  ["49.1", "transport-voyageurs"], ["49.3", "transport-voyageurs"], ["50.1", "transport-voyageurs"],
  ["50.3", "transport-voyageurs"], ["51.1", "transport-voyageurs"],
  ["53", "livraison"], ["49", "livraison"], ["52.29", "livraison"],
  ["68.31", "agence-immobiliere"], ["68.32", "agence-immobiliere"], ["68.2", "location-logement"], ["68", "immobilier"],
  ["77.1", "location-vehicule"],
  ["85", "formation"], ["86", "sante"], ["47.73", "commerce"],
  ["96.02", "beaute"], ["96.04", "beaute"], ["96", "services-personne"], ["87", "services-personne"], ["88", "services-personne"],
  ["56", "restauration"], ["10.7", "commerce"],
  ["95", "reparation"], ["33", "reparation"],
  ["58", "numerique"], ["59", "numerique"], ["60", "numerique"], ["62", "numerique"], ["63", "numerique"],
  ["90", "loisirs"], ["91", "loisirs"], ["92", "loisirs"], ["93", "loisirs"],
];

/** Ce que la NAF 2025 déplace ; le reste garde le sens de la rév. 2. */
const NAF25: [string, Famille][] = [
  ["47.81", "vente-vehicule"], ["47.83", "vente-vehicule"], ["46.71", "vente-vehicule"], ["46.73", "vente-vehicule"],
  ["47.82", "pieces-auto"], ["46.72", "pieces-auto"],
  ["95.31", "garage"], ["95.32", "garage"],
  ["47.91", "place-de-marche"], ["47.92", "place-de-marche"],
  ["96.21", "beaute"], ["96.22", "beaute"], ["96.23", "beaute"],
  ["64.21", "holding"], ["64.22", "holding"],
  ["52.25", "livraison"], ["52.31", "livraison"], ["52.32", "transport-voyageurs"], ["77.51", "location-vehicule"],
  // Une plateforme de mise en relation ne pose pas la toiture et ne cuisine pas.
  ["43.60", "services"], ["56.40", "services"], ["95.40", "services"], ["96.40", "services"],
];

export type PourFamille = {
  naf?: string | null;
  nomenclature?: Nomenclature | string | null;
  naf25?: string | null;
  categorieJuridique?: string | null;
};

export function familleActeur(e: PourFamille): Famille {
  const parCategorie = e.categorieJuridique ? selonCategorie(e.categorieJuridique) : null;
  if (parCategorie) return parCategorie;

  const nouveau = nomenclatureDe(e.naf, e.nomenclature ?? null) === "NAF25";
  const rev2 = nouveau ? null : normaliserNaf(e.naf);
  const naf25 = normaliserNaf(nouveau ? e.naf : e.naf25);
  const chercher = (table: [string, Famille][], code: string) => table.find(([p]) => code.startsWith(p))?.[1];

  if (rev2) {
    const f = chercher(REV2, rev2);
    if (f) return f;
  }
  if (naf25) {
    const f = chercher(NAF25, naf25) ?? (/^(45|47\.99)/.test(naf25) ? undefined : chercher(REV2, naf25));
    if (f) return f;
  }
  const division = Number((rev2 ?? naf25 ?? "").slice(0, 2));
  return division > 0 && division < 34 ? "production" : "services";
}
