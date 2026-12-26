/**
 * Contenus éditoriaux opposables : méthodologie, statuts, limites de service.
 * Source unique, réutilisée par la fiche entreprise, la page méthodologie et
 * les emails, pour qu'aucune formulation ne diverge d'un écran à l'autre.
 */

export const VERSION_METHODOLOGIE = "2.0";
export const DATE_METHODOLOGIE = "décembre 2026";

export const STATUTS_EXPLIQUES: { libelle: string; description: string; ton: string }[] = [
  { libelle: "Déclaré", description: "Signalement enregistré, sans contrôle de justificatif.", ton: "var(--rf-texte-desactive)" },
  {
    libelle: "Justificatif déposé",
    description:
      "Pièce déposée par le consommateur, horodatée et scellée. Elle n’est examinée qu’en cas de contestation par l’entreprise.",
    ton: "var(--rf-cobalt)",
  },
  {
    libelle: "Réponse déclarée",
    description: "Le consommateur indique avoir reçu une réponse du professionnel.",
    ton: "var(--rf-cobalt)",
  },
  {
    libelle: "Solution proposée",
    description: "Le consommateur déclare une proposition écrite du professionnel.",
    ton: "var(--rf-cobalt)",
  },
  { libelle: "Résolution partielle", description: "Geste commercial ou remboursement incomplet.", ton: "var(--rf-alerte)" },
  {
    libelle: "Résolution complète confirmée",
    description: "Confirmée par le consommateur après clôture du signalement.",
    ton: "var(--rf-succes)",
  },
  { libelle: "Non résolu", description: "Aucune solution après épuisement des délais.", ton: "var(--rf-erreur)" },
  { libelle: "Abandonné", description: "Signalement laissé sans suite par le consommateur.", ton: "var(--rf-texte-desactive)" },
  { libelle: "En cours", description: "Délai de réponse ou d’instruction non expiré.", ton: "var(--rf-alerte)" },
];

export const CE_QUE_LA_PLATEFORME_NE_FAIT_PAS: string[] = [
  "Recours France ne transmet pas votre réclamation au professionnel et n’envoie aucun courrier à votre place.",
  "La plateforme ne recueille pas la réponse du professionnel : les réponses affichées sont déclarées par les consommateurs.",
  "Les professionnels ne peuvent pas encore répondre aux signalements dans la plateforme.",
  "Recours France ne négocie pas votre litige et ne vous représente pas.",
  "La plateforme ne délivre pas de conseil juridique personnalisé et ne garantit aucun résultat.",
  "Aucune position dans l’annuaire, aucune note et aucun retrait de signalement ne peuvent être achetés.",
  "La plateforme ne se substitue ni au médiateur de la consommation, ni aux autorités publiques, ni au juge.",
];

export const APRES_SIGNALEMENT: string[] = [
  "Les démarches à effectuer, dans le bon ordre",
  "Les justificatifs et preuves à conserver",
  "Les coordonnées utiles du professionnel",
  "Les coordonnées du service réclamation lorsqu’elles sont identifiées",
  "Le médiateur compétent lorsqu’il est identifié",
  "Les recours officiels disponibles, et SignalConso lorsque cette démarche est pertinente",
];

/** Chaque chiffre d'une fiche : ce qu'il compte, sur quoi, et quand il se tait. */
export const INDICATEURS: { nom: string; regle: string }[] = [
  { nom: "Nombre de dossiers", regle: "Les dossiers publiés sur trente jours, douze mois, et depuis le début. La même personne, pour le même motif et la même date, compte une seule fois. Les dossiers retirés et les essais ne comptent pas." },
  { nom: "Réponse en trente jours", regle: "La part des clients qui déclarent une réponse du professionnel dans les trente jours. Ne comptent que les dossiers où il a été contacté, et qui ont plus de trente jours : un dossier d’hier n’est pas un silence." },
  { nom: "Solution trouvée", regle: "La part des dossiers dont le client a confirmé la solution, parmi ceux dont il a donné l’issue. Un dossier sans nouvelle n’est compté ni comme une réussite, ni comme un échec." },
  { nom: "Délais", regle: "Le délai du milieu : la moitié des réponses sont arrivées avant, l’autre moitié après. Jamais une moyenne, qu’un seul cas extrême suffit à fausser." },
];

export const DROITS_ET_RECTIFICATION = [
  {
    title: "Rectification sous 15 jours",
    desc: "Une donnée inexacte est corrigée sous 15 jours après examen des pièces fournies, avec information du consommateur concerné.",
  },
  {
    title: "Contestation d’un signalement",
    desc: "Une entreprise peut contester la réalité d’un signalement en produisant des éléments contraires. Le signalement est réexaminé et, le cas échéant, déclassé ou retiré.",
  },
  {
    title: "Aucun retrait sur simple demande",
    desc: "Un signalement avec justificatif n’est pas retiré à la demande de l’entreprise ni contre paiement. Seule une erreur établie justifie un retrait.",
  },
  {
    title: "Droit de réponse publique",
    desc: "Le droit de réponse publique des professionnels n’est pas encore ouvert dans cette version de la plateforme. Une entreprise peut revendiquer sa fiche et signaler une erreur ; sa réponse aux signalements n’est pas publiée à ce stade.",
  },
];

export const SOURCES_PUBLIQUES: { nom: string; role: string; producteur: string }[] = [
  { nom: "Répertoire Sirene", role: "Nom, SIREN, activité, adresse, établissements, et si l’entreprise est ouverte ou fermée.", producteur: "Insee" },
  { nom: "Comptes annuels", role: "Chiffre d’affaires, résultat, dettes, quand l’entreprise ne les a pas déclarés confidentiels.", producteur: "INPI et Banque de France" },
  { nom: "BODACC", role: "Annonces légales : dépôts de comptes, ventes d’activité, procédures devant le tribunal.", producteur: "DILA" },
  { nom: "Qualifications RGE", role: "Travaux couverts, établissement et dates de validité.", producteur: "ADEME" },
  { nom: "RappelConso", role: "Produits rappelés, quand le nom de l’entreprise est écrit dans l’avis.", producteur: "DGCCRF" },
  { nom: "Liste des médiateurs", role: "Pour vérifier que le médiateur cité par un site existe bien.", producteur: "CECMC" },
  { nom: "Site du professionnel", role: "Contacts, conditions de vente, retours, médiateur désigné.", producteur: "L’entreprise elle-même" },
];

export const PIECES_UTILES = [
  "Facture, bon de commande ou confirmation de paiement",
  "Échanges écrits avec le service client",
  "Photographies du produit ou du défaut",
  "Preuve d’envoi d’un retour ou d’une réclamation",
];
