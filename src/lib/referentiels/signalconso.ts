/**
 * Les domaines de SignalConso, le service de signalement de l'État.
 *
 * Le fichier public nomme ses catégories tantôt par leur code, tantôt par leur
 * libellé, et les a renommées plusieurs fois. On les reconnaît à leurs mots.
 */
const plat = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, "");

export const DOMAINES = {
  achat: "Achat en magasin ou sur internet", automobile: "Voiture, véhicule et vélo", telecom: "Téléphonie, accès à internet et médias", energie: "Eau, gaz et électricité",
  banque: "Banque, assurance et mutuelle", travaux: "Travaux et rénovation", immobilier: "Immobilier", voyage: "Voyage et loisirs", sante: "Santé",
  restauration: "Café et restaurant", internet: "Internet, hors achats", services: "Services aux particuliers", animaux: "Animaux", demarchage: "Démarchage abusif",
} as const;
export type Domaine = keyof typeof DOMAINES;

/** Dans cet ordre : « AchatInternet » est un achat, « TelephonieFaiMedias » n'est pas « Internet ». */
const MOTS: [RegExp, Domaine][] = [
  [/^achat|magasin/, "achat"], [/telephonie|fournisseurdacces|medias/, "telecom"], [/banque|assurance|mutuelle/, "banque"], [/cafe|restaurant/, "restauration"],
  [/electricite|^eaugaz/, "energie"], [/travaux|renovation/, "travaux"], [/voyage|loisir/, "voyage"], [/immobilier/, "immobilier"], [/^(secteurdela)?sante/, "sante"],
  [/voiture|vehicule/, "automobile"], [/demarchage|bloctel/, "demarchage"], [/servicesauxparticuliers/, "services"], [/animaux/, "animaux"], [/^internet/, "internet"],
];
/** `null` : hors du champ des litiges entre un client et un professionnel. */
export const domaineDe = (categorie: string): Domaine | null => MOTS.find(([m]) => m.test(plat(categorie)))?.[1] ?? null;

/** Seulement là où les deux périmètres se recouvrent vraiment. */
export const DOMAINE_DU_SECTEUR: Record<string, Domaine | undefined> = {
  "commerce-detail": "achat", "vente-distance": "achat", automobile: "automobile", telecom: "telecom", energie: "energie", "banque-assurance": "banque", travaux: "travaux",
  immobilier: "immobilier", voyage: "voyage", numerique: "internet", "sante-bienetre": "sante", restauration: "restauration",
};
