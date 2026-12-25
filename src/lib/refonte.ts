/**
 * Contenu éditorial de la refonte d'août 2026.
 *
 * La copie française du handoff est validée et reprise au mot près. Elle est
 * seulement paramétrée par le nom de l'entreprise : les prototypes parlent de
 * JK AUTO, la page en sert treize millions.
 *
 * ── L'incohérence de modération, tranchée ──────────────────────────────────
 * Le handoff signale lui-même sa contradiction : la fiche annonçait « après
 * modération », le tunnel une publication immédiate. Le choix retenu est la
 * publication immédiate assortie d'une modération réactive — retrait sur
 * signalement ou sur contestation, jamais d'examen préalable.
 *
 * Ce n'est pas un compromis mais le seul régime tenable. Un examen préalable
 * ferait de Recours France l'éditeur de chaque déclaration, donc responsable
 * de son contenu ; en s'abstenant de trier avant publication et en retirant
 * promptement ce qui lui est signalé, la plateforme reste hébergeur au sens de
 * l'article 6 de la loi pour la confiance dans l'économie numérique. C'est le
 * régime des plateformes d'avis, et c'est celui que décrit déjà la charte de
 * modération du site.
 *
 * Les mentions « après modération » sont donc retirées partout.
 */

export type Motif = {
  cle: string;
  libelle: string;
  desc: string;
  icone: "remboursement" | "colis" | "bulle" | "alerte" | "carte" | "question";
};

/**
 * Les six portes d'entrée de la fiche.
 *
 * Aucun délai légal n'est affiché ici — ni « 14 jours », ni « 2 ans ». Hors
 * contexte le chiffre est ambigu : il dépend du fondement invoqué, et un
 * consommateur qui lit « 14 jours » sur une carte de SAV en conclut qu'il est
 * hors délai alors qu'il ne l'est pas. Le délai apparaît une fois la situation
 * précisée, dans le plan d'action.
 */
export const MOTIFS_FICHE: Motif[] = [
  {
    cle: "REMBOURSEMENT",
    libelle: "Remboursement non reçu",
    desc: "Rétractation, retour ou annulation : la somme n’a pas été recréditée.",
    icone: "remboursement",
  },
  {
    cle: "LIVRAISON",
    libelle: "Commande non reçue",
    desc: "Colis jamais livré, livraison annoncée mais absente, retard important.",
    icone: "colis",
  },
  {
    cle: "SAV",
    libelle: "SAV ou service après-vente",
    desc: "Aucune réponse, prise en charge refusée ou intervention sans suite.",
    icone: "bulle",
  },
  {
    cle: "GARANTIE",
    libelle: "Produit défectueux ou garantie",
    desc: "Panne, défaut de conformité ou refus d’appliquer la garantie légale.",
    icone: "alerte",
  },
  {
    cle: "RESILIATION",
    libelle: "Résiliation ou prélèvement",
    desc: "Résiliation non prise en compte ou prélèvement que vous contestez.",
    icone: "carte",
  },
  {
    cle: "AUTRE",
    libelle: "Autre problème",
    desc: "Votre situation ne correspond à aucune de ces catégories.",
    icone: "question",
  },
];

export const BENEFICES = (nom: string) => [
  {
    icone: "oeil" as const,
    titre: "Votre litige visible publiquement",
    desc: `Consultable sur la fiche de ${nom}, par les consommateurs recherchant cette entreprise.`,
  },
  {
    icone: "document" as const,
    titre: "Une réclamation prête à envoyer",
    desc: "Rédigée selon votre situation. Vous la relisez et restez l’expéditeur.",
  },
  {
    icone: "horloge" as const,
    titre: "Les prochaines étapes et échéances",
    desc: "Les démarches sont présentées dans l’ordre selon votre situation.",
  },
];

/** Les trois réponses à « Où en êtes-vous dans vos démarches ? ». */
export const SITUATIONS_PLAN = [
  {
    cle: "pas-encore",
    libelle: "Non, pas encore",
    action: "Préparer ma première réclamation",
    note: "Commencez par l’étape 1 : une demande écrite au service client, dont vous conservez une copie.",
  },
  {
    cle: "sans-reponse",
    libelle: "Oui, mais sans réponse satisfaisante",
    action: "Préparer une mise en demeure",
    note: "Passez à l’étape 3 : la mise en demeure rappelle le fondement légal, le montant réclamé et le délai laissé à l’entreprise.",
  },
  {
    cle: "refus",
    libelle: "Oui, ma réclamation a été refusée",
    action: "Vérifier le médiateur et les recours possibles",
    note: "Passez à l’étape 4 : conservez le refus écrit et sa motivation, ils seront utiles en médiation.",
  },
] as const;
