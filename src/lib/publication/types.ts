/**
 * Ce qu'une fiche dit, une seule fois.
 *
 * Le résumé, le détail, le titre, la description, les liens et le plan de site
 * lisent tous ce même objet. Deux surfaces ne peuvent donc plus se contredire :
 * il n'y a rien d'autre à lire. Ce qui dépend du jour où l'on regarde (un
 * contact expiré) est retiré à la lecture, voir `lire.ts`.
 */
import type { SyntheseFinances } from "../analyse/finances";
import type { MediateurProuve } from "../contacts";
import type { Jour } from "../dates";
import type { Canal, ServiceConstate } from "../parcours/parcours";
import type { Famille } from "../referentiels/familles";

/** À changer quand la forme ci-dessous change : les versions plus anciennes se recomposent. */
export const FORME = 3;

export type TypeFiche = "ENTREPRISE" | "BOUTIQUE";

/**
 * D'où vient un fait. `le` est la date du document ; `vuLe`, celle de notre
 * dernier contrôle, qui change sans que la page ait changé.
 */
export type Preuve = { source: string; texte: string | null; url: string | null; le: Jour | null; vuLe: Jour | null };
export type FaitCourt = { cle: string; texte: string; preuve: Preuve | null };

/** Une société citée par une fiche. Sans nom : la société s'y est opposée ou n'est pas au catalogue. */
export type Societe = { siren: string; nom: string | null; chemin: string | null; active: boolean | null };

/** Qui répond à la place de l'entreprise, quand un tribunal en a décidé ainsi. */
export type RelaisPublic = { qui: string; precision: string; preuve: Preuve };

export type EvenementImportant = {
  cle: "liquidation" | "redressement" | "sauvegarde" | "plan" | "cloture" | "cessation" | "cession" | "exploitant" | "rappel";
  titre: string;
  texte: string;
  /** Ce que cela change pour le client. */
  consequence: string;
  /** Vide quand la source ne donne pas de date. Jamais le jour du calcul : la page semblerait changer chaque nuit. */
  le: Jour | null;
  preuve: Preuve;
  lien: { libelle: string; url: string } | null;
};

export type Etape = { le: Jour; famille: string; titre: string; texte: string | null; preuve: Preuve; significative: boolean };

export type ProcedurePublique = {
  phase: string;
  libelle: string;
  enCours: boolean;
  ouverteLe: Jour | null;
  derniereEtapeLe: Jour;
  tribunal: string | null;
  /** Faux si l'annonce d'ouverture nous manque. */
  suiviComplet: boolean;
  /** Vrai quand rien n'a été publié depuis trop longtemps pour affirmer l'état actuel. */
  sansNouvelle: boolean;
  declarationAvant: Jour | null;
  professionnels: { role: string; nom: string | null }[];
  preuve: Preuve;
};

export type SiteLie = {
  domaine: string;
  /** Fiche boutique, si elle existe. */
  chemin: string | null;
  nom: string;
  role: string;
  prouve: boolean;
  du: Jour | null;
  /** Fin de la période, si le site est passé à une autre société. */
  au: Jour | null;
  preuve: Preuve;
};

export type EtablissementPublic = {
  siret: string;
  siege: boolean;
  enseigne: string | null;
  commune: string | null;
  adresse: string | null;
  actif: boolean;
  creeLe: Jour | null;
  fermeLe: Jour | null;
};

export type QualificationPublique = { nom: string; domaine: string; organisme: string; du: Jour; au: Jour; url: string | null; siret: string; commune: string | null };
export type RappelPublic = { reference: string; libelle: string; marque: string | null; modeles: string | null; motif: string | null; risques: string | null; consigne: string | null; publieLe: Jour | null; finLe: Jour | null; url: string | null };
export type DecisionPublique = { le: Jour | null; juridiction: string; objet: string | null; role: string; issue: string; url: string | null; suites: string | null };

export type DossierPublic = {
  reference: string;
  categorie: string;
  faitsLe: Jour;
  creeLe: Jour;
  demande: string | null;
  etatProfessionnel: string | null;
  relances: number | null;
  niveau: string;
  statut: string;
  resolutionConfirmee: boolean;
  /** Seulement si la personne a accepté de le montrer. */
  montant: number | null;
};

export type Taux = { pourcent: number; sur: number };
export type Dossiers = {
  total: number;
  douzeMois: number;
  trenteJours: number;
  avecPiece: number;
  /** Étayés : une pièce, une réponse, ou une situation décrite par des choix précis. */
  etayes: number;
  resolus: number;
  sansRetour: number;
  motifs: { categorie: string; nombre: number }[];
  /** Réponses reçues dans les trente jours, parmi les dossiers transmis il y a au moins trente jours. */
  reponse30j: Taux | null;
  solutions: Taux | null;
  delaiReponse: { mediane: number; effectif: number } | null;
  delaiSolution: { mediane: number; effectif: number } | null;
  montants: { demandeMedian: number; effectif: number } | null;
  /** Douze derniers mois contre les douze précédents, si les deux périodes sont fournies. */
  evolution: { avant: number; apres: number } | null;
  derniers: DossierPublic[];
};

/** Une règle que le site écrit, avec la page où elle se lit : les conditions de vente, ou une page qui les complète. */
export type RegleVente = { cle: string; libelle: string; valeur: string; url: string; versionDu: Jour | null; vuLe: Jour | null };

export type SourceCitee = { nom: string; objet: string; url: string | null; vuLe: Jour | null };
export type Question = { question: string; reponse: string };

type Commun = {
  forme: number;
  cle: string;
  chemin: string;
  nom: string;
  famille: Famille;
  secteur: string;
  contacts: Canal[];
  services: ServiceConstate[];
  offre: string | null;
  mediateur: MediateurProuve | null;
  mediateurContradictoire: boolean;
  dossiers: Dossiers;
  /** Deux ou trois faits propres à cette fiche, visibles dès le premier écran. */
  reponse: FaitCourt[];
  evenement: EvenementImportant | null;
  relais: RelaisPublic | null;
  sources: SourceCitee[];
  questions: Question[];
  titre: string;
  description: string;
  /** Sociétés (SIREN) et sites (domaine) cités : si l'un d'eux se retire, son nom disparaît d'ici aussi. */
  cites: string[];
  /** Un fait contredit et mis en attente : la fiche le dit sans choisir. */
  enControle: string[];
  /** Restrictions appliquées à la composition. Si elles changent, la fiche se recompose à la lecture. */
  masques: string[];
};

export type ContenuEntreprise = Commun & {
  type: "ENTREPRISE";
  raisonSociale: string | null;
  autresNoms: string[];
  /** Noms officiels quittés, du plus récent au plus ancien. */
  anciensNoms: { nom: string; jusquAu: Jour | null }[];
  /** L'Insee a inscrit deux fois cette entreprise. */
  autreNumero: Societe | null;
  personnePhysique: boolean;
  identite: {
    siren: string;
    siretSiege: string | null;
    formeJuridique: string | null;
    categorieJuridique: string | null;
    activite: string | null;
    /** L'activité avec les mots de l'entreprise, telle qu'elle l'a déclarée au registre. */
    activiteDeclaree: string | null;
    naf: string | null;
    nomenclature: string | null;
    naf25: string | null;
    commune: string | null;
    codePostal: string | null;
    departement: string | null;
    communeSlug: string | null;
    adresse: string | null;
    adresseMasquee: boolean;
    creeeLe: Jour | null;
    cesseeLe: Jour | null;
    active: boolean;
    etatVuLe: Jour | null;
    effectif: string | null;
    capital: number | null;
    capitalVariable: boolean;
    devise: string | null;
    immatriculation: { registre: string | null; le: Jour } | null;
    tva: string | null;
    greffe: string | null;
  };
  homonymes: Societe[];
  sites: SiteLie[];
  /** Vrai si les contacts affichés sont déjà ceux d'une fiche boutique : la réponse est là-bas. */
  contactsPortesParBoutique: boolean;
  finances: SyntheseFinances | null;
  procedures: ProcedurePublique[];
  chronologie: Etape[];
  successions: { sens: "repris" | "cede"; societe: Societe; objet: string | null; le: Jour | null; preuve: Preuve }[];
  etablissements: { ouverts: number; fermes: number; liste: EtablissementPublic[] };
  qualifications: QualificationPublique[];
  /** Au-delà de ce que la page montre : on dit combien, et où les trouver. */
  qualificationsAutres: number;
  rappels: RappelPublic[];
  rappelsAutres: number;
  decisions: DecisionPublique[];
  sanctions: DecisionPublique[];
};

export type ExploitantBoutique = Societe & { role: string; prouve: boolean; source: string; du: Jour | null; au: Jour | null; vuDu: Jour | null; vuAu: Jour | null; preuve: Preuve | null; commune: string | null };

export type ContenuBoutique = Commun & {
  type: "BOUTIQUE";
  domaine: string;
  adresse: string;
  /** Le vendeur retenu, quand un seul peut l'être. */
  vendeur: ExploitantBoutique | null;
  /** Plusieurs vendeurs possibles : la facture tranche. */
  choix: ExploitantBoutique[];
  precedents: ExploitantBoutique[];
  placeDeMarche: boolean;
  /** Faux pour le site d'une commune, d'un lycée, d'une association sans vente. */
  commerce: boolean;
  conditions: { url: string; versionDu: Jour | null; verifieLe: Jour | null } | null;
  regles: RegleVente[];
  rappels: RappelPublic[];
  rappelsAutres: number;
  derniereActivite: Jour | null;
};

export type ContenuFiche = ContenuEntreprise | ContenuBoutique;

/** Ce que comptait la règle du 30 septembre : on la rejoue à l'identique tant qu'elle reste en vigueur. */
export type Origine = { signalements: number; decisions: number; comptes: number; evenements: number; rattachee: boolean };

/** Une fiche prête à être jugée. */
export type FicheComposee = {
  contenu: ContenuFiche;
  origine: Origine;
  /** Changement de contenu : ni les dates de contrôle, ni l'ordre de collecte n'y entrent. */
  empreinte: string;
  /** Pour un groupe d'essai qui ne montre pas tout : l'empreinte de la fiche complète. */
  empreinteComplete?: string;
  /** Premier jour où le temps seul changera la fiche (contact expiré, délai écoulé). */
  revoirLe: Jour | null;
  retiree: boolean;
  /** Faux dans les groupes d'essai sans liens complémentaires. */
  liee?: boolean;
};
