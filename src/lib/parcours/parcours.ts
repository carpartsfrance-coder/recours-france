/**
 * « J'ai un problème, à qui dois-je écrire, et avec quoi ? »
 *
 * Les motifs dépendent du métier, et le bon interlocuteur dépend du motif : le
 * vendeur répond de la livraison, mais celui qui a facturé la pose répond de la
 * pose. Rien ici ne connaît une enseigne. Ce qui est propre à une entreprise
 * vient des faits relevés chez elle — ses contacts, ses conditions datées, qui
 * facture quoi — et porte leur preuve.
 */
import { de } from "../accords";
import { type Jour, jourLong } from "../dates";
import { vendAuxParticuliers, type Famille } from "../referentiels/familles";
import { offreParCle } from "./offres";

export type MotifTunnel = "REMBOURSEMENT" | "LIVRAISON" | "GARANTIE" | "SAV" | "RESILIATION" | "AUTRE";
export type Repondant = "vendeur" | "facture" | "contrat" | "vendeur-tiers" | "expediteur";

export type Modele = {
  cle: string;
  libelle: string;
  service: string;
  tunnel: MotifTunnel;
  repond: Repondant;
  reunir: string[];
  /** Ce que l'on demande, en une phrase. */
  demander: string;
  guide: string | null;
};

export type Canal = {
  type: string;
  service: string;
  valeur: string;
  libelle: string | null;
  horaires: string | null;
  cout: string | null;
  motifs: string[];
  justificatifs: string[];
  piecesJointes: string | null;
  etapes: string[];
  delaiAnnonce: string | null;
  domaine: string;
  urlSource: string;
  preuve: string;
  versionDu: Jour | null;
  verifieLe: Jour;
  echeanceLe: Jour;
};

/** Qui facture un service, d'après les conditions publiées par le site. */
export type ServiceConstate = {
  service: string;
  facturePar: "vendeur" | "partenaire" | null;
  preuve: string;
  url: string;
  versionDu: Jour | null;
  domaine: string;
};

export type MotifResolu = Omit<Modele, "repond" | "demander"> & {
  interlocuteur: string;
  precision: string | null;
  source: { url: string; texte: string } | null;
  /** Ce que le site demande lui-même de joindre, en plus. */
  exige: string[];
  /** Le geste utile : écrire à l'entreprise, chercher celle de la facture, lire l'annonce du tribunal, ou garder ses preuves. */
  geste: "reclamer" | "facture" | "annonce" | "preuves";
  etapes: string[];
  canal: Canal | null;
  autres: Canal[];
};

const FACTURE = "la facture ou la confirmation de commande";
const ECHANGES = "vos échanges avec le professionnel";
const m = (cle: string, libelle: string, service: string, tunnel: MotifTunnel, repond: Repondant, reunir: string[], demander: string, guide: string | null = null): Modele => ({
  cle, libelle, service, tunnel, repond, reunir, demander, guide,
});

/** {mien} et {Le} sont remplacés par le produit relevé sur le site, sinon par une formule générale. */
const VENTE: Modele[] = [
  m("non-recu", "Je n’ai pas reçu {mien}", "vente", "LIVRAISON", "vendeur", [FACTURE, "la date de livraison annoncée", "le numéro de suivi, s’il existe"], "la livraison dans un délai précis, ou l’annulation et le remboursement", "/aide/commande-non-recue"),
  m("defaut", "{Le} {a} un défaut ou ne correspond{ent} pas", "vente", "GARANTIE", "vendeur", [FACTURE, "des photos du défaut ou de la référence reçue", ECHANGES], "la réparation, le remplacement ou le remboursement", "/aide/garantie-refusee"),
  m("rembourse", "Je n’ai pas été remboursé", "vente", "REMBOURSEMENT", "vendeur", ["la preuve du retour ou de l’annulation", "la date et le montant du paiement", ECHANGES], "le remboursement du montant exact, avec une date", "/aide/remboursement-refuse"),
];
const MONTAGE = m("pose", "Le montage pose problème", "montage", "SAV", "facture", ["la facture du montage", "des photos ou un second avis écrit", "la date de l’intervention"], "la reprise du travail, ou la prise en charge des dégâts constatés");
const INSTALLATION = m("installation", "L’installation pose problème", "installation", "SAV", "facture", ["la facture de l’installation", "des photos datées", "la date de l’intervention"], "la reprise de l’installation, ou la prise en charge des dégâts constatés");

const PRESTATION: Modele[] = [
  m("mal-fait", "Le travail est mal fait", "prestation", "SAV", "facture", ["le devis accepté", "la facture", "des photos ou un second avis écrit"], "la reprise du travail, avec une date", "/aide/garantie-refusee"),
  m("non-fait", "La prestation n’a pas eu lieu", "prestation", "SAV", "facture", ["la réservation ou le devis", "la preuve du paiement", ECHANGES], "une nouvelle date ou le remboursement"),
  m("facture", "La facture ne correspond pas", "prestation", "REMBOURSEMENT", "facture", ["le devis ou le tarif annoncé", "la facture", "la preuve du paiement"], "la correction de la facture", "/aide/remboursement-refuse"),
];

const ABONNEMENT: Modele[] = [
  m("resiliation", "Ma résiliation n’est pas prise en compte", "abonnement", "RESILIATION", "contrat", ["la demande de résiliation et sa date", "l’accusé de réception", "le contrat ou l’offre souscrite"], "la confirmation écrite de la date de fin du contrat", "/aide/resiliation-prelevement"),
  m("prelevement", "Je conteste une facture ou un prélèvement", "abonnement", "REMBOURSEMENT", "contrat", ["la facture contestée", "le relevé bancaire où figure le prélèvement", "l’offre souscrite"], "la correction de la facture et le remboursement du trop-perçu", "/aide/resiliation-prelevement"),
  m("panne", "Le service ne fonctionne pas", "abonnement", "SAV", "contrat", ["les dates de la panne", "les numéros de vos demandes d’assistance", "le contrat"], "le rétablissement du service et un dédommagement pour la période"),
];

const PAR_FAMILLE: Partial<Record<Famille, Modele[]>> = {
  "vente-vehicule": [
    m("vice", "Le véhicule a un défaut caché", "vente", "GARANTIE", "vendeur", ["le certificat de cession ou la facture", "le contrôle technique remis à la vente", "un diagnostic écrit d’un garage"], "la réparation, une baisse de prix ou l’annulation de la vente", "/aide/garantie-refusee"),
    m("non-livre", "Le véhicule n’est pas livré", "vente", "LIVRAISON", "vendeur", ["le bon de commande", "la date de livraison écrite", "la preuve de l’acompte"], "la livraison à une date ferme, ou la restitution de l’acompte", "/aide/commande-non-recue"),
    m("papiers", "Il manque la carte grise ou des documents", "vente", "SAV", "vendeur", ["le bon de commande", "la liste des documents attendus", ECHANGES], "la remise des documents à une date précise"),
  ],
  garage: [
    m("panne-revenue", "La panne est revenue après la réparation", "reparation", "SAV", "facture", ["la facture et l’ordre de réparation", "le kilométrage à chaque passage", "un second avis écrit, si vous en avez un"], "une reprise sans frais de la réparation", "/aide/garantie-refusee"),
    m("devis-depasse", "La facture dépasse ce que j’avais accepté", "reparation", "REMBOURSEMENT", "facture", ["le devis ou l’ordre de réparation signé", "la facture", "les messages où vous avez donné ou refusé un accord"], "le retour au montant accepté", "/aide/remboursement-refuse"),
    m("non-rendu", "Mon véhicule ne m’est pas rendu", "reparation", "SAV", "facture", ["l’ordre de réparation et sa date", "les dates promises", ECHANGES], "une date écrite de restitution"),
  ],
  batiment: [
    m("mal-fait", "Les travaux sont mal faits", "travaux", "SAV", "facture", ["le devis signé et la facture", "des photos datées", "l’attestation d’assurance de l’entreprise"], "la reprise des travaux, avec une date", "/aide/garantie-refusee"),
    m("arret", "Le chantier n’avance plus", "travaux", "SAV", "facture", ["le devis signé et le planning", "les acomptes versés", "des photos de l’état du chantier"], "une date écrite de reprise et de fin de chantier"),
    m("facture", "La facture dépasse le devis", "travaux", "REMBOURSEMENT", "facture", ["le devis signé", "la facture", "tout avenant accepté par écrit"], "l’application du devis accepté", "/aide/remboursement-refuse"),
  ],
  telecom: [...ABONNEMENT.slice(0, 2), m("materiel", "On me réclame du matériel déjà rendu", "abonnement", "REMBOURSEMENT", "contrat", ["la preuve de dépôt du colis", "le numéro de suivi", "la facture des frais réclamés"], "l’annulation des frais de non-restitution", "/aide/resiliation-prelevement"), ABONNEMENT[2]],
  energie: [ABONNEMENT[1], m("releve", "Ma consommation facturée est fausse", "abonnement", "REMBOURSEMENT", "contrat", ["la photo datée du compteur", "les factures concernées", "le numéro du point de livraison"], "une facture corrigée sur le relevé réel"), ABONNEMENT[0]],
  eau: [ABONNEMENT[1], ABONNEMENT[2]],
  numerique: ABONNEMENT,
  banque: [
    m("operation", "Je ne reconnais pas une opération", "compte", "REMBOURSEMENT", "contrat", ["le relevé où figure l’opération", "la date à laquelle vous l’avez signalée", "le dépôt de plainte, s’il y en a un"], "le remboursement de l’opération contestée"),
    m("frais", "Je conteste des frais", "compte", "REMBOURSEMENT", "contrat", ["le relevé", "la plaquette tarifaire en vigueur", ECHANGES], "le remboursement des frais injustifiés"),
    m("credit", "Mon crédit pose problème", "credit", "AUTRE", "contrat", ["l’offre de crédit signée", "le tableau d’échéances", ECHANGES], "une réponse écrite et motivée"),
  ],
  assurance: [
    m("sinistre", "Mon sinistre est refusé ou mal indemnisé", "contrat", "REMBOURSEMENT", "contrat", ["la déclaration de sinistre", "les conditions du contrat", "la lettre de refus ou la proposition"], "un nouvel examen, avec les motifs écrits"),
    m("resiliation", "Ma résiliation n’est pas prise en compte", "contrat", "RESILIATION", "contrat", ["la demande de résiliation et sa date", "l’échéance du contrat"], "la confirmation écrite de la date de fin", "/aide/resiliation-prelevement"),
    m("cotisation", "Je conteste une cotisation", "contrat", "REMBOURSEMENT", "contrat", ["l’avis d’échéance", "le relevé bancaire", "le contrat"], "le calcul détaillé et le remboursement du trop-perçu"),
  ],
  voyage: [
    m("annule", "Mon séjour a été annulé ou modifié", "sejour", "REMBOURSEMENT", "contrat", ["la confirmation de réservation", "le message d’annulation ou de modification", "la preuve du paiement"], "le remboursement ou une solution équivalente que vous acceptez", "/aide/remboursement-refuse"),
    m("non-conforme", "La prestation n’était pas celle annoncée", "sejour", "GARANTIE", "contrat", ["la description au moment de la réservation", "des photos datées", "la réclamation faite sur place"], "une réduction de prix"),
    m("frais", "On me réclame des frais non annoncés", "sejour", "REMBOURSEMENT", "contrat", ["la réservation et son prix", "la facture", "le relevé bancaire"], "le remboursement des frais"),
  ],
  "transport-voyageurs": [
    m("retard", "Mon trajet a été annulé ou retardé", "trajet", "REMBOURSEMENT", "contrat", ["le billet", "l’heure réelle d’arrivée", "l’annonce de l’annulation ou du retard"], "le remboursement ou l’indemnisation prévue"),
    m("bagage", "Mon bagage est perdu ou abîmé", "trajet", "LIVRAISON", "contrat", ["la déclaration faite à l’arrivée", "l’étiquette du bagage", "la liste et la valeur du contenu"], "l’indemnisation du bagage"),
    m("remboursement", "Je n’ai pas été remboursé d’un billet", "trajet", "REMBOURSEMENT", "contrat", ["le billet et son tarif", "la demande d’annulation et sa date"], "le remboursement du billet", "/aide/remboursement-refuse"),
  ],
  livraison: [
    m("colis", "Mon colis est perdu ou abîmé", "livraison", "LIVRAISON", "expediteur", ["le numéro de suivi", "les photos du colis à l’arrivée", "la facture du vendeur ou de l’envoi"], "l’ouverture d’une enquête et une réponse écrite", "/aide/commande-non-recue"),
    m("non-livre", "Le livreur n’est jamais passé", "livraison", "LIVRAISON", "expediteur", ["le suivi du colis", "l’avis de passage, s’il y en a un"], "une nouvelle présentation", "/aide/commande-non-recue"),
  ],
  "agence-immobiliere": [
    m("honoraires", "Je conteste des honoraires", "agence", "REMBOURSEMENT", "contrat", ["le mandat ou le bail", "la facture", "le barème affiché par l’agence"], "la correction des honoraires"),
    m("depot", "Mon dépôt de garantie n’est pas rendu", "agence", "REMBOURSEMENT", "contrat", ["les deux états des lieux", "la date de remise des clés", "le bail"], "la restitution, ou le détail justifié des retenues", "/aide/remboursement-refuse"),
    m("gestion", "L’agence ne répond pas à une demande", "agence", "SAV", "contrat", ["le bail ou le mandat", "vos demandes datées"], "une réponse écrite à une date précise"),
  ],
  "location-vehicule": [
    m("degats", "On me réclame des dégâts après la restitution", "location", "REMBOURSEMENT", "contrat", ["les états du véhicule au départ et au retour", "des photos datées", "le contrat"], "l’annulation des frais non justifiés"),
    m("caution", "Ma caution n’est pas rendue", "location", "REMBOURSEMENT", "contrat", ["le contrat", "l’état de retour", "le relevé bancaire"], "la restitution de la caution"),
    m("vehicule", "Le véhicule n’était pas celui réservé", "location", "GARANTIE", "contrat", ["la réservation", "le contrat signé au comptoir"], "la différence de prix"),
  ],
  formation: [
    m("contenu", "La formation ne correspond pas à l’annonce", "formation", "GARANTIE", "contrat", ["le programme et le contrat", "la publicité ou l’annonce", ECHANGES], "le remboursement de la partie non fournie"),
    m("arret", "Je veux arrêter la formation", "formation", "RESILIATION", "contrat", ["le contrat signé et sa date", "les échéances payées", "votre motif d’arrêt"], "la fin du contrat et le calcul de ce qui reste dû", "/aide/resiliation-prelevement"),
    m("non-commence", "La formation n’a pas eu lieu", "formation", "REMBOURSEMENT", "contrat", ["la convocation ou les accès promis", "la preuve du paiement"], "le remboursement", "/aide/remboursement-refuse"),
  ],
  "place-de-marche": VENTE.map((v) => ({ ...v, repond: "vendeur-tiers" as const })),
  "pieces-auto": [VENTE[0], MONTAGE, VENTE[1], VENTE[2]],
};

/**
 * Quand l'entreprise ne peut plus répondre elle-même.
 *
 * Lui écrire ferait perdre du temps, et parfois un délai. Il reste deux voies :
 * se faire rembourser par qui tient les comptes, et faire jouer une garantie
 * donnée par quelqu'un d'autre.
 */
export type Relais = { qui: string; precision: string; source: { url: string; texte: string } | null };
const FIN: Modele[] = [
  m("creance", "J’ai payé et je n’ai rien reçu", "vente", "REMBOURSEMENT", "contrat", [FACTURE, "la preuve du paiement", "le montant exact que vous réclamez"], ""),
  m("defaut", "Mon achat ou mes travaux ont un défaut", "vente", "GARANTIE", "contrat", [FACTURE, "des photos datées du défaut", "la garantie du fabricant ou l’attestation d’assurance"], "", "/aide/garantie-refusee"),
];
const BANQUE = "Vous avez payé par carte ? Demandez aussi à votre banque si l’opération peut être contestée.";

function parcoursDeFin(relais: Relais | null): MotifResolu[] {
  return FIN.map((modele) => {
    const { repond: _repond, demander: _demander, ...reste } = modele;
    const commun = { ...reste, exige: [], canal: null, autres: [], geste: modele.cle === "defaut" ? ("preuves" as const) : relais?.source ? ("annonce" as const) : ("facture" as const) };
    if (modele.cle === "defaut") {
      return {
        ...commun, interlocuteur: "Le fabricant ou l’assureur", source: null,
        precision: "Une garantie donnée par le fabricant reste valable quand le vendeur disparaît. Pour des travaux, le nom de l’assureur figure en général sur le devis ou la facture.",
        etapes: [`Réunissez ${modele.reunir.join(", ")}.`, "Écrivez au service client du fabricant, ou à l’assureur, avec ces documents.", relais ? `Si personne ne prend en charge, signalez la somme ${relais.qui.startsWith("Le ") ? `au ${relais.qui.slice(3)}` : `à ${relais.qui}`}.` : "Si personne ne prend en charge, demandez conseil à une association de consommateurs."],
      };
    }
    return relais
      ? { ...commun, interlocuteur: relais.qui, precision: relais.precision, source: relais.source, etapes: [`Réunissez ${modele.reunir.join(", ")}.`, "Envoyez-lui une déclaration de créance en recommandé : votre nom, la somme et les preuves.", BANQUE] }
      : {
          ...commun, interlocuteur: "Le repreneur, s’il y en a un", source: null, precision: "Cherchez le SIREN de votre facture : une autre société a peut-être vendu, ou repris l’activité.",
          etapes: [`Réunissez ${modele.reunir.join(", ")}.`, "Écrivez à la société que désigne ce numéro. Si c’est bien celle-ci, elle ne peut plus répondre.", BANQUE],
        };
  });
}

const VENDEURS = new Set<Famille>(["commerce", "vente-en-ligne", "vente-domicile", "grossiste", "production"]);

function modeles(famille: Famille, services: ServiceConstate[]): Modele[] {
  if (!vendAuxParticuliers(famille)) return [];
  const base = PAR_FAMILLE[famille] ?? (VENDEURS.has(famille) ? VENTE : PRESTATION);
  const ajouts = [MONTAGE, INSTALLATION].filter((x) => services.some((s) => s.service === x.service) && !base.some((b) => b.service === x.service));
  return ajouts.length ? [base[0], ...ajouts, ...base.slice(1)] : base;
}

const PRIORITE = ["FORMULAIRE", "ESPACE_CLIENT", "EMAIL", "TELEPHONE", "PAGE_AIDE", "ADRESSE_RECLAMATION"];

/** Les contacts utiles pour un motif : d'abord ceux prévus pour lui, puis ceux du service. */
function canauxPour(modele: Modele, canaux: Canal[]): Canal[] {
  // Une adresse de retour n'est pas une adresse de réclamation : on la montre à part.
  const utiles = canaux.filter((c) => (c.service === modele.service || c.service === "tous") && PRIORITE.includes(c.type));
  const rang = (c: Canal) => (c.motifs.includes(modele.tunnel) ? 0 : c.motifs.length === 0 ? 10 : 100) + PRIORITE.indexOf(c.type);
  return utiles.filter((c) => c.motifs.length === 0 || c.motifs.includes(modele.tunnel)).sort((a, b) => rang(a) - rang(b) || a.valeur.localeCompare(b.valeur));
}

function repondant(modele: Modele, nom: string, constat: ServiceConstate | undefined): Pick<MotifResolu, "interlocuteur" | "precision" | "source"> {
  const source = constat ? { url: constat.url, texte: constat.versionDu ? `conditions du ${jourLong(constat.versionDu)}` : "conditions publiées sur le site" } : null;
  switch (modele.repond) {
    case "facture":
      if (constat?.facturePar === "partenaire") {
        return {
          interlocuteur: "Celui qui a facturé la prestation",
          precision: `Selon les conditions ${de(constat.domaine)}, ce service est facturé par le partenaire qui le réalise. Le nom et le SIREN écrits sur la facture de ce service disent à qui écrire.`,
          source,
        };
      }
      if (constat?.facturePar === "vendeur") {
        return { interlocuteur: nom, precision: `Selon les conditions ${de(constat.domaine)}, ce service est facturé par le vendeur.`, source };
      }
      return {
        interlocuteur: modele.service === "montage" || modele.service === "installation" ? "Celui qui a facturé la prestation" : nom,
        precision:
          modele.service === "montage" || modele.service === "installation"
            ? "Le vendeur et le monteur sont souvent deux entreprises différentes. Le nom écrit sur la facture de la prestation désigne la bonne."
            : "Vérifiez que son SIREN est bien celui de votre facture.",
        source: null,
      };
    case "vendeur-tiers":
      return {
        interlocuteur: "Le vendeur indiqué sur votre facture",
        precision: `${nom} met en relation des acheteurs et des vendeurs. Si la facture porte un autre nom, c’est ce vendeur qui doit répondre ; la plateforme peut aider à le joindre.`,
        source: null,
      };
    case "expediteur":
      return {
        interlocuteur: "Celui à qui vous avez payé la livraison",
        precision: "Si vous avez acheté à un marchand, c’est lui qui doit vous livrer : écrivez-lui en premier. Si vous avez payé l’envoi vous-même, écrivez au transporteur.",
        source: null,
      };
    case "contrat":
      return { interlocuteur: nom, precision: "Vérifiez que c’est bien le nom écrit sur votre contrat ou votre facture.", source: null };
    default:
      return { interlocuteur: nom, precision: "C’est le vendeur de la commande qui répond, même si le colis est confié à un transporteur. Vérifiez que son SIREN est celui de votre facture.", source: null };
  }
}

function nommer(libelle: string, offre: string | null): string {
  const o = offreParCle(offre);
  const le = o?.le ?? "le produit";
  return libelle
    .replace("{mien}", o?.mien ?? "ma commande")
    .replace("{Le}", le.charAt(0).toUpperCase() + le.slice(1))
    .replace("{a}", o?.pluriel ? "ont" : "a")
    .replace("{ent}", o?.pluriel ? "ent" : "");
}

export function construireParcours(e: {
  nom: string;
  famille: Famille;
  offre: string | null;
  services: ServiceConstate[];
  canaux: Canal[];
  /** Un liquidateur a pris la main. */
  relais?: Relais | null;
  /** L'entreprise n'existe plus. */
  fermee?: boolean;
  /** Plusieurs sociétés vendent sous ce nom : seule la facture dit laquelle. */
  vendeurs?: number;
}): MotifResolu[] {
  if ((e.relais || e.fermee) && vendAuxParticuliers(e.famille)) return parcoursDeFin(e.relais ?? null);
  return modeles(e.famille, e.services).map((modele) => {
    const constat = e.services.find((s) => s.service === modele.service);
    const seul = repondant(modele, e.nom, constat);
    // Le contact du vendeur ne doit pas être proposé pour un service qu'il ne facture pas.
    const chezLui = seul.interlocuteur === e.nom;
    const partage = chezLui && (e.vendeurs ?? 1) > 1;
    const qui = partage ? { ...seul, interlocuteur: "La société écrite sur votre facture", precision: `${e.vendeurs} sociétés vendent sous le nom ${e.nom}. Seule celle qui vous a facturé doit répondre : rappelez son nom et son SIREN dans votre message.` } : seul;
    const aQui = partage ? e.nom : qui.interlocuteur;
    const [canal, ...autres] = chezLui ? canauxPour(modele, e.canaux) : [];
    const { repond: _repond, demander, ...reste } = modele;
    return {
      ...reste,
      libelle: nommer(modele.libelle, e.offre),
      ...qui,
      exige: canal?.justificatifs ?? [],
      geste: chezLui ? "reclamer" : "facture",
      etapes: [
        `Réunissez ${modele.reunir.join(", ")}.`,
        canal?.type === "TELEPHONE"
          ? `Appelez ${aQui}, puis confirmez par écrit : demandez ${demander}.`
          : canal
            ? `Écrivez à ${aQui} par ${LIBELLES_CANAL[canal.type] ?? "le contact indiqué"} et demandez ${demander}.`
            : `Écrivez à ${chezLui ? e.nom : "ce professionnel"} et demandez ${demander}. Gardez une copie datée.`,
        "Sans réponse satisfaisante, envoyez un courrier recommandé, puis saisissez le médiateur que le professionnel a désigné.",
      ],
      canal: canal ?? null,
      autres: autres.slice(0, 3),
    };
  });
}

export const LIBELLES_CANAL: Record<string, string> = {
  FORMULAIRE: "le formulaire de contact",
  EMAIL: "courriel",
  TELEPHONE: "téléphone",
  ADRESSE_RECLAMATION: "courrier",
  ADRESSE_RETOUR: "l’adresse de retour",
  ESPACE_CLIENT: "votre espace client",
  SUIVI: "la page de suivi",
  RESILIATION: "la page de résiliation",
  PAGE_AIDE: "la page d’aide",
};

/** Ce que l'on dit avant toute action : ce qui reste privé, ce qui devient public. */
export const PRIVE_PUBLIC = {
  prive: "Votre récit, votre adresse électronique et vos justificatifs restent privés.",
  public: "Le type de problème, la date, la solution demandée et l’état du litige deviennent publics, seulement si vous validez la publication.",
};

/** Pour ceux qui ne vendent pas à des consommateurs : une autre porte, et une seule. */
export type Orientation = { titre: string; texte: string; lien: { libelle: string; url: string } };
const SERVICE_PUBLIC: Orientation = {
  titre: "Ce n’est pas un commerce",
  texte: "Un désaccord avec un service public ne passe ni par un signalement de consommation, ni par un médiateur de la consommation. Écrivez d’abord au service concerné et gardez une copie. Sans réponse, le Défenseur des droits peut vous aider gratuitement.",
  lien: { libelle: "Contacter le Défenseur des droits", url: "https://www.defenseurdesdroits.fr/" },
};
const ORIENTATIONS: Partial<Record<Famille, Orientation>> = {
  collectivite: SERVICE_PUBLIC,
  administration: SERVICE_PUBLIC,
  "enseignement-public": SERVICE_PUBLIC,
  "protection-sociale": SERVICE_PUBLIC,
  association: {
    titre: "Une association n’est pas une boutique",
    texte: "Pour une adhésion, un don ou une cotisation, écrivez au bureau de l’association et joignez votre bulletin d’adhésion et la preuve du paiement. Si elle vous a vendu un produit ou une prestation payante, vous pouvez préparer une réclamation comme pour un commerce.",
    lien: { libelle: "Comprendre les démarches officielles", url: "/demarches-officielles" },
  },
  copropriete: {
    titre: "Un syndicat de copropriétaires",
    texte: "Il réunit les propriétaires d’un immeuble. Pour des charges ou des travaux, écrivez au syndic : son nom figure sur vos appels de fonds.",
    lien: { libelle: "Comprendre les démarches officielles", url: "/demarches-officielles" },
  },
  "societe-civile-immobiliere": {
    titre: "Une société civile immobilière",
    texte: "Elle possède un ou plusieurs biens et n’a pas de clients au sens du droit de la consommation. Pour un logement loué, regardez votre bail : l’agence ou le bailleur qui y figure est votre interlocuteur.",
    lien: { libelle: "Comprendre les démarches officielles", url: "/demarches-officielles" },
  },
  holding: {
    titre: "Une société qui en détient ou en dirige d’autres",
    texte: "Une holding ou un siège de groupe ne vend en général pas lui-même. Pour une commande ou un contrat, cherchez le nom et le SIREN écrits sur votre facture : c’est cette société qui doit vous répondre.",
    lien: { libelle: "Chercher l’entreprise de votre facture", url: "/entreprises" },
  },
  "organisation-professionnelle": {
    titre: "Une organisation professionnelle ou syndicale",
    texte: "Elle représente ses membres et ne vend pas à des particuliers. Pour un problème avec un professionnel, cherchez le nom écrit sur votre facture.",
    lien: { libelle: "Chercher une entreprise", url: "/entreprises" },
  },
};
export const orientation = (famille: Famille): Orientation | null => ORIENTATIONS[famille] ?? null;
