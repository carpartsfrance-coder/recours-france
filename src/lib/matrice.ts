/**
 * La matrice des champs : ce que l'on demande à chaque source, où cela se voit,
 * et comment compter combien de fiches l'ont vraiment.
 *
 * Une seule liste pour le document (`docs/seo/MATRICE-CHAMPS.md`) et pour la
 * mesure (`npm run mesure:champs`) : un champ ajouté ici se compte aussitôt, et
 * un champ oublié se voit.
 */

export type Flux = "Sirene" | "Registre national" | "BODACC" | "Comptes" | "Site du professionnel" | "Médiation" | "Sources sectorielles" | "Recours France";

/**
 * affiché : une phrase, une ligne ou un bouton le montre.
 * utilisé : il décide d'une règle sans être montré tel quel.
 * stocké  : gardé pour plus tard, la note dit pourquoi il ne paraît pas.
 * écarté  : volontairement ni gardé ni montré.
 */
export type EtatChamp = "affiché" | "utilisé" | "stocké" | "écarté";

/** Où chercher : une vue nommée ci-dessous, et la condition qui dit « ce champ est rempli ». */
export type Mesure = { vue: keyof typeof VUES; si: string };

export type Champ = { flux: Flux; nom: string; etat: EtatChamp; ecran: string; note?: string; mesure?: Mesure };

/**
 * Chaque vue relie un échantillon de clés à une table. `$1` est la liste des
 * SIREN ou des domaines, `cle` ce que l'on compte une seule fois.
 */
export const VUES = {
  entreprise: { sujet: "ENTREPRISE", de: `"Entreprise" t WHERE t.siren = ANY($1)`, cle: "t.siren" },
  etablissement: { sujet: "ENTREPRISE", de: `"Entreprise" e JOIN "Etablissement" t ON t."entrepriseId" = e.id WHERE e.siren = ANY($1)`, cle: "e.siren" },
  succession: {
    sujet: "ENTREPRISE",
    de: `unnest($1::text[]) AS s(siren) JOIN LATERAL (
           SELECT x."transfertSiege", x.continuite, left(x."siretSuivant", 9) AS autre FROM "SuccessionEtablissement" x WHERE x."siretPrecedent" BETWEEN s.siren || '00000' AND s.siren || '99999'
           UNION ALL
           SELECT x."transfertSiege", x.continuite, left(x."siretPrecedent", 9) FROM "SuccessionEtablissement" x WHERE x."siretSuivant" BETWEEN s.siren || '00000' AND s.siren || '99999') t ON true WHERE true`,
    cle: "s.siren",
  },
  fait: { sujet: "ENTREPRISE", de: `"Fait" t WHERE t."sujetType" = 'ENTREPRISE' AND t."sujetCle" = ANY($1) AND t."remplaceLe" IS NULL`, cle: `t."sujetCle"` },
  annonce: { sujet: "ENTREPRISE", de: `"PartieAnnonce" p JOIN "AnnonceLegale" t ON t.id = p."annonceId" WHERE p.siren = ANY($1) AND t.etat = 'ACTIVE'`, cle: "p.siren" },
  procedure: { sujet: "ENTREPRISE", de: `"ProcedureCollective" t WHERE t.siren = ANY($1)`, cle: "t.siren" },
  exercice: { sujet: "ENTREPRISE", de: `"ExerciceComptable" t WHERE t.siren = ANY($1) AND NOT t."depotAnnule"`, cle: "t.siren" },
  qualification: { sujet: "ENTREPRISE", de: `"Qualification" t WHERE t.siren = ANY($1)`, cle: "t.siren" },
  rappelSociete: { sujet: "ENTREPRISE", de: `"RappelLien" l JOIN "RappelProduit" t ON t.reference = l."rappelRef" WHERE l."sujetType" = 'ENTREPRISE' AND l."sujetCle" = ANY($1) AND l.etat = 'CONFIRMEE'`, cle: `l."sujetCle"` },
  sanction: { sujet: "ENTREPRISE", de: `"DecisionAdministrative" t WHERE t.siren = ANY($1) AND t.controle = 'VALIDE'`, cle: "t.siren" },
  decision: { sujet: "ENTREPRISE", de: `"Entreprise" e JOIN "DecisionJustice" t ON t."entrepriseId" = e.id WHERE e.siren = ANY($1)`, cle: "e.siren" },
  dossier: { sujet: "ENTREPRISE", de: `"Entreprise" e JOIN "Signalement" t ON t."entrepriseId" = e.id WHERE e.siren = ANY($1) AND t.moderation = 'PUBLIE'`, cle: "e.siren" },
  siteDe: { sujet: "ENTREPRISE", de: `"RelationActeur" t WHERE t."versType" = 'ENTREPRISE' AND t."versCle" = ANY($1) AND t."deType" = 'DOMAINE' AND t.etat = 'CONFIRMEE'`, cle: `t."versCle"` },

  boutique: { sujet: "BOUTIQUE", de: `"Boutique" t WHERE t.domaine = ANY($1)`, cle: "t.domaine" },
  visite: { sujet: "BOUTIQUE", de: `"DomaineWeb" t WHERE t.domaine = ANY($1)`, cle: "t.domaine" },
  exploitant: { sujet: "BOUTIQUE", de: `"RelationActeur" t WHERE t."deType" = 'DOMAINE' AND t."deCle" = ANY($1) AND t."versType" = 'ENTREPRISE' AND t.etat = 'CONFIRMEE'`, cle: `t."deCle"` },
  canal: { sujet: "BOUTIQUE", de: `"CanalContact" t WHERE t.domaine = ANY($1) AND t."remplaceLe" IS NULL AND t.destinataires = 'PARTICULIERS'`, cle: "t.domaine" },
  conditions: { sujet: "BOUTIQUE", de: `"VersionCgv" t WHERE t.domaine = ANY($1) AND t."remplaceLe" IS NULL AND t.destinataires <> 'PROFESSIONNELS'`, cle: "t.domaine" },
  mediateur: { sujet: "BOUTIQUE", de: `"DesignationMediateur" t WHERE t.domaine = ANY($1) AND t."remplaceLe" IS NULL`, cle: "t.domaine" },
  faitDuSite: { sujet: "BOUTIQUE", de: `"Fait" t WHERE t."sujetType" = 'DOMAINE' AND t."sujetCle" = ANY($1) AND t."remplaceLe" IS NULL`, cle: `t."sujetCle"` },
  rappelSite: { sujet: "BOUTIQUE", de: `"RappelLien" l JOIN "RappelProduit" t ON t.reference = l."rappelRef" WHERE l."sujetType" = 'DOMAINE' AND l."sujetCle" = ANY($1) AND l.etat = 'CONFIRMEE'`, cle: `l."sujetCle"` },
  dossierBoutique: { sujet: "BOUTIQUE", de: `"Boutique" b JOIN "Signalement" t ON t."boutiqueId" = b.id WHERE b.domaine = ANY($1) AND t.moderation = 'PUBLIE'`, cle: "b.domaine" },
} as const satisfies Record<string, { sujet: "ENTREPRISE" | "BOUTIQUE"; de: string; cle: string }>;

const champ = (flux: Flux) => (nom: string, etat: EtatChamp, ecran: string, mesure?: [Mesure["vue"], string] | null, note?: string): Champ =>
  ({ flux, nom, etat, ecran, ...(mesure ? { mesure: { vue: mesure[0], si: mesure[1] } } : {}), ...(note ? { note } : {}) });

const sirene = champ("Sirene");
const registre = champ("Registre national");
const bodacc = champ("BODACC");
const comptes = champ("Comptes");
const site = champ("Site du professionnel");
const mediation = champ("Médiation");
const sectoriel = champ("Sources sectorielles");
const dossiers = champ("Recours France");

const montant = (nom: string, colonne: string, etat: EtatChamp, ecran: string, note?: string) => comptes(nom, etat, ecran, ["exercice", `t."${colonne}" IS NOT NULL`], note);
const annonce = (nom: string, famille: string, ecran: string, note?: string) => bodacc(nom, "affiché", ecran, ["annonce", `t.famille = '${famille}'`], note);
const TETE = "en-tête de la fiche";
const IDENTITE = "partie « Identité »";
const HISTOIRE = "partie « Annonces et décisions »";
const COMPTES = "partie « Comptes »";
const AGIR = "partie « Que faire en cas de problème »";
const VENDEUR = "partie « Est-ce bien votre vendeur ? »";
const CONDITIONS = "boutique, partie « Retours, délais et conditions »";

export const CHAMPS: Champ[] = [
  // ── Insee, Sirene ──────────────────────────────────────────────────────────
  sirene("SIREN", "affiché", `${TETE}, ${IDENTITE}`, ["entreprise", "t.siren <> ''"]),
  sirene("Raison sociale", "affiché", `titre de la page, ${IDENTITE}`, ["entreprise", "t.denomination <> ''"]),
  sirene("Sigle", "affiché", `${IDENTITE}, ligne « Autres noms »`, ["entreprise", "t.sigle IS NOT NULL"]),
  sirene("Enseignes", "affiché", `${IDENTITE}, ligne « Autres noms » et tableau des établissements`, ["entreprise", "t.enseigne IS NOT NULL"]),
  sirene("Anciens noms", "affiché", `première phrase, titre, ${IDENTITE}, recherche`, ["fait", "t.champ = 'ancien_nom'"], "gardés dix ans ; ils ouvrent une fiche pendant cinq ans"),
  sirene("SIRET du siège", "affiché", IDENTITE, ["entreprise", `t."siretSiege" IS NOT NULL`]),
  sirene("Adresse du siège, si diffusable", "affiché", `encadré de contact, ${IDENTITE}`, ["entreprise", `t."adresseSiege" IS NOT NULL`], "jamais reconstituée quand l’Insee la masque"),
  sirene("Commune et département", "affiché", `${TETE}, annuaire`, ["entreprise", "t.commune IS NOT NULL"]),
  sirene("Forme juridique", "affiché", IDENTITE, ["entreprise", `t."formeJuridique" IS NOT NULL`]),
  sirene("Date de création", "affiché", IDENTITE, ["entreprise", `t."dateImmatriculation" IS NOT NULL`]),
  sirene("Date de cessation", "affiché", `${TETE}, ${IDENTITE}`, ["entreprise", `t."dateCessation" IS NOT NULL`], "ne concerne que les sociétés fermées"),
  sirene("État administratif daté", "affiché", TETE, ["entreprise", `t."syncSirene" IS NOT NULL`]),
  sirene("Activité et code APE 2008", "affiché", `${TETE}, ${IDENTITE}`, ["entreprise", "t.naf IS NOT NULL"], "décide du rayon, de la démarche et du groupe de comparaison"),
  sirene("Code APE 2025", "affiché", `${IDENTITE}, à côté de l’ancien code`, ["entreprise", "t.naf25 IS NOT NULL"]),
  sirene("Tranche et année d’effectif", "affiché", IDENTITE, ["entreprise", `t."trancheEffectif" IS NOT NULL AND t."trancheEffectif" <> 'NN'`]),
  sirene("Établissements ouverts et fermés", "affiché", `${IDENTITE}, tableau`, ["etablissement", "true"]),
  sirene("Successions entre sociétés", "affiché", `${VENDEUR}, questions`, ["succession", "t.autre <> s.siren"], "un déménagement dans la même société n’est pas une reprise"),
  sirene("Numéros en double", "affiché", `${IDENTITE}, ligne « Autre SIREN »`, ["fait", "t.champ = 'numero_double'"]),
  sirene("Statut de diffusion", "utilisé", "masque l’adresse, ou retire la fiche", ["entreprise", `t."statutDiffusion" IS NOT NULL`], "traité avant tout le reste"),
  sirene("Nom d’un entrepreneur individuel", "écarté", "jamais affiché sans enseigne", null, "une personne n’est pas une marque"),

  // ── Registre national des entreprises ──────────────────────────────────────
  registre("Immatriculation, registre et date", "affiché", IDENTITE, ["fait", "t.champ = 'immatriculation'"]),
  registre("Capital et devise", "affiché", IDENTITE, ["entreprise", "t.capital IS NOT NULL"]),
  registre("Capital variable", "affiché", `${IDENTITE}, note du capital`, ["fait", "t.champ = 'capital_variable'"]),
  registre("Nom commercial déclaré", "affiché", `${IDENTITE}, ligne « Autres noms »`, ["fait", "t.champ = 'nom_commercial'"]),
  registre("Activité déclarée", "affiché", IDENTITE, ["fait", "t.champ = 'activite_declaree'"]),
  registre("Actes et changements de statuts", "affiché", HISTOIRE, ["fait", "t.champ = 'actes'"], "l’intitulé et la date ; le document reste au registre"),
  registre("Domaines internet déclarés", "utilisé", "piste donnée au robot, qui la vérifie", null, "une adresse déclarée ne prouve pas que le site est tenu par la société"),
  registre("Numéro de TVA", "affiché", IDENTITE, ["entreprise", `t."numeroTva" IS NOT NULL`], "seulement quand l’annuaire officiel le donne ; jamais calculé, car toutes les sociétés n’en ont pas"),
  registre("Dirigeants", "écarté", "effacés dès la lecture", null, "aucun dossier sur des personnes"),

  // ── BODACC ─────────────────────────────────────────────────────────────────
  annonce("Dépôts de comptes", "dpc", `${COMPTES}, ${HISTOIRE}`),
  bodacc("Immatriculations", "affiché", HISTOIRE, ["annonce", "t.famille IN ('immatriculation', 'creation')"]),
  annonce("Modifications", "modification", HISTOIRE, "le changement est résumé, sans nom de dirigeant"),
  annonce("Radiations", "radiation", `${HISTOIRE}, état de la société`),
  annonce("Ventes et cessions", "vente", `${VENDEUR}, ${HISTOIRE}`, "le rôle de chaque société est dit : qui vend, qui achète"),
  bodacc("Procédures collectives, dans l’ordre", "affiché", `événement en tête, ${HISTOIRE}`, ["procedure", "true"], "sauvegarde, redressement, liquidation, plan, conversion, clôture"),
  bodacc("Tribunal", "affiché", HISTOIRE, ["procedure", "t.tribunal IS NOT NULL"]),
  bodacc("Professionnel désigné et son adresse", "affiché", "encadré « Écrire au liquidateur »", ["procedure", "jsonb_typeof(t.professionnels) = 'array' AND jsonb_array_length(t.professionnels) > 0"]),
  bodacc("Date limite pour déclarer une somme due", "affiché", "événement en tête", ["procedure", `t."declarationAvant" IS NOT NULL`]),
  bodacc("Référence et lien de l’annonce", "affiché", "à côté de chaque annonce", ["annonce", "t.url IS NOT NULL"]),
  bodacc("Rectificatifs et annulations", "utilisé", "l’annonce visée est corrigée ou retirée", ["annonce", `t."typeAvis" <> 'INITIAL'`]),

  // ── Comptes ────────────────────────────────────────────────────────────────
  comptes("Date de clôture", "affiché", COMPTES, ["exercice", "true"]),
  comptes("Date de dépôt au registre", "affiché", COMPTES, ["exercice", `t."depotLe" IS NOT NULL`], "distincte de la parution au BODACC"),
  comptes("Date de parution au BODACC", "affiché", COMPTES, ["exercice", `t."publicationLe" IS NOT NULL`]),
  comptes("Durée de l’exercice", "affiché", COMPTES, ["exercice", `t."dureeMois" IS NOT NULL`], "sans elle, un exercice douteux n’est pas comparé"),
  comptes("Devise", "utilisé", "deux devises ne se comparent pas", ["exercice", "t.devise IS NOT NULL"]),
  comptes("Confidentialité", "affiché", `${COMPTES}, « comptes confidentiels »`, ["exercice", "t.confidentialite IN ('CONFIDENTIEL', 'RESULTAT_CONFIDENTIEL')"], "dit seulement avec une preuve du registre"),
  comptes("Type de bilan et périmètre", "affiché", `${COMPTES}, comptes du groupe à part`, ["exercice", `t."typeBilan" <> 'INCONNU'`]),
  montant("Chiffre d’affaires", "chiffreAffaires", "affiché", `${COMPTES}, phrase, graphique, tableau`),
  montant("Résultat net", "resultatNet", "affiché", `${COMPTES}, phrase, graphique, tableau`),
  montant("Trésorerie", "tresorerie", "affiché", `${COMPTES}, tableau`),
  montant("Dettes financières", "dettesFinancieres", "affiché", `${COMPTES}, tableau`),
  montant("Capitaux propres", "capitauxPropres", "affiché", `${COMPTES}, tableau`),
  montant("Marge brute", "margeBrute", "affiché", `${COMPTES}, tableau replié`),
  montant("Excédent brut d’exploitation", "ebe", "affiché", `${COMPTES}, tableau replié`),
  montant("Résultat d’exploitation", "resultatExploitation", "affiché", `${COMPTES}, tableau replié`),
  montant("Total du bilan", "totalBilan", "affiché", `${COMPTES}, tableau replié`),
  montant("Stocks", "stocks", "affiché", `${COMPTES}, tableau replié`),
  montant("Créances clients", "creancesClients", "affiché", `${COMPTES}, tableau replié`),
  montant("Dettes fournisseurs", "dettesFournisseurs", "affiché", `${COMPTES}, tableau replié`),
  montant("Besoin en fonds de roulement", "bfr", "affiché", `${COMPTES}, tableau replié`),
  montant("Capacité d’autofinancement", "caf", "affiché", `${COMPTES}, tableau replié`),
  comptes("Délais de paiement", "affiché", `${COMPTES}, tableau replié`, ["exercice", "t.ratios ? 'creditFournisseursJours' OR t.ratios ? 'creditClientsJours'"]),
  comptes("Ratio d’endettement", "stocké", "nulle part", ["exercice", "t.ratios ? 'tauxEndettement'"], "sa définition reste à confirmer chez l’éditeur, et il se lit trop vite comme une note de confiance"),
  comptes("Part des fonds propres", "affiché", `${COMPTES}, comparaison`, ["exercice", `t.ratios ? 'autonomieFinanciere' OR (t."capitauxPropres" IS NOT NULL AND t."totalBilan" > 0)`]),

  // ── Site du professionnel ──────────────────────────────────────────────────
  site("Site relié à la société, avec preuve", "affiché", `${VENDEUR}, lien vers la boutique`, ["siteDe", "true"]),
  site("Domaine final après redirection", "utilisé", "les visites suivantes, l’annuaire des boutiques", ["visite", `t."urlFinale" IS NOT NULL`]),
  site("Réponse HTTP", "utilisé", "un site éteint cesse d’être proposé à Google", ["visite", `t."statutHttp" IS NOT NULL`]),
  site("Dernière activité connue du site", "affiché", "boutique, en-tête", ["boutique", `t."derniereActivite" IS NOT NULL`], "montrée seulement quand le site semble abandonné"),
  site("HTTPS", "stocké", "nulle part", ["visite", "t.https IS NOT NULL"], "un cadenas ne prouve pas qu’un vendeur est sérieux"),
  site("Exploitant et SIREN déclarés", "affiché", "boutique, partie « Qui vend sur… »", ["exploitant", "true"]),
  site("Formulaire de contact", "affiché", `encadré de contact, ${AGIR}`, ["canal", "t.type = 'FORMULAIRE'"]),
  site("Courriel du service client", "affiché", `encadré de contact, ${AGIR}`, ["canal", "t.type = 'EMAIL'"], "jamais l’adresse d’une personne"),
  site("Téléphone du service client", "affiché", `encadré de contact, ${AGIR}`, ["canal", "t.type = 'TELEPHONE'"]),
  site("Adresse pour réclamer", "affiché", AGIR, ["canal", "t.type = 'ADRESSE_RECLAMATION'"]),
  site("Adresse de retour", "affiché", CONDITIONS, ["canal", "t.type = 'ADRESSE_RETOUR'"]),
  site("Suivi de commande", "affiché", CONDITIONS, ["canal", "t.type IN ('SUIVI', 'ESPACE_CLIENT')"]),
  site("Résiliation", "affiché", CONDITIONS, ["canal", "t.type = 'RESILIATION'"]),
  site("Conditions de vente et leur version", "affiché", CONDITIONS, ["conditions", "t.type = 'CGV'"], "celles des particuliers d’abord, dans leur dernière version"),
  site("Délai de rétractation", "affiché", CONDITIONS, ["conditions", `t.regles ? 'retractation.delai'`]),
  site("Frais de retour", "affiché", CONDITIONS, ["conditions", `t.regles ? 'retour.frais'`]),
  site("Délai de livraison", "affiché", CONDITIONS, ["conditions", `t.regles ? 'livraison.delai'`]),
  site("Délai de remboursement", "affiché", CONDITIONS, ["conditions", `t.regles ? 'remboursement.delai'`]),
  site("Garantie commerciale", "affiché", CONDITIONS, ["conditions", `t.regles ? 'garantie.commerciale'`]),
  site("Préavis de résiliation", "affiché", CONDITIONS, ["conditions", `t.regles ? 'resiliation.preavis'`]),
  site("Délai de réponse à une réclamation", "affiché", CONDITIONS, ["conditions", `t.regles ? 'reclamation.delai'`]),
  site("Service facturé par un partenaire", "affiché", `${AGIR}, qui a facturé`, ["faitDuSite", "t.champ LIKE 'service.%'"]),
  site("Place de marché", "affiché", "boutique, « demandez le vendeur écrit sur la facture »", ["faitDuSite", "t.champ = 'place-de-marche'"]),
  site("Moyens de paiement", "écarté", "ni lus ni montrés", null, "ils ne disent pas à qui réclamer ; le motif « prélèvement » suit la loi, pas le site"),

  // ── Médiation ──────────────────────────────────────────────────────────────
  mediation("Médiateur désigné par le professionnel", "affiché", `${AGIR}, bloc « Médiateur »`, ["mediateur", "t.etat = 'CONFIRMEE'"], "jamais déduit du secteur"),
  mediation("Présence sur la liste officielle", "affiché", "même bloc, date du contrôle", ["mediateur", `t."referenceLe" IS NOT NULL`]),
  mediation("Lien de saisine", "affiché", "même bloc", ["mediateur", `t."mediateurId" IS NOT NULL`], "celui de la liste officielle, pas celui du site"),
  mediation("Document et version qui le désignent", "affiché", "même bloc, source", ["mediateur", `t."urlSource" IS NOT NULL`]),

  // ── Sources sectorielles ───────────────────────────────────────────────────
  sectoriel("Qualification RGE en cours", "affiché", "première réponse, tableau des qualifications", ["qualification", "t.au >= current_date AND t.etat = 'CONNU'"], "par établissement, travaux et dates"),
  sectoriel("Qualifications RGE passées", "affiché", "tableau replié", ["qualification", "t.au < current_date"], "c’est la date du devis qui compte"),
  sectoriel("Rappel de produit, société citée", "affiché", "« Produits rappelés »", ["rappelSociete", "true"], "seulement si la fiche officielle la cite"),
  sectoriel("Rappel de produit, site cité", "affiché", "boutique, « Produits rappelés »", ["rappelSite", "true"]),
  sectoriel("Décisions de la DGCCRF", "affiché", HISTOIRE, ["sanction", "true"], "bloquées tant qu’une personne n’a pas validé le rôle, l’objet et la durée"),
  sectoriel("Décisions de justice", "affiché", HISTOIRE, ["decision", "true"], "résumées et liées, jamais recopiées"),
  sectoriel("Tendances SignalConso", "affiché", "annuaire, page du secteur", null, "par secteur et département, jamais rattachées à une société"),

  // ── Recours France ─────────────────────────────────────────────────────────
  dossiers("Dossiers publics", "affiché", "partie « Dossiers publics »", ["dossier", "true"]),
  dossiers("Dossiers publics d’une boutique", "affiché", "boutique, partie « Dossiers publics »", ["dossierBoutique", "true"]),
  dossiers("Transmission au professionnel", "utilisé", "dénominateur du taux de réponse", ["dossier", `t."contactPrealable" IS NOT NULL AND t."contactPrealable" <> 'AUCUN'`]),
  dossiers("Réponse, solution, délais", "affiché", "partie « Dossiers publics »", ["dossier", `t."reponseDeclaree" OR t."resolutionConfirmee"`], "un taux paraît à partir de vingt dossiers"),
  dossiers("Récit, pièces, factures, identité du client", "écarté", "jamais dans une fiche, un lien ou un plan de site", null),
];

/** Les champs que presque toute fiche devrait avoir : pour eux seuls, compter ce qui manque a un sens. */
export const POUR_TOUTES = new Set([
  "Raison sociale", "SIRET du siège", "Adresse du siège, si diffusable", "Commune et département", "Forme juridique", "Date de création", "État administratif daté", "Activité et code APE 2008",
  "Établissements ouverts et fermés", "Immatriculation, registre et date", "Activité déclarée", "Exploitant et SIREN déclarés", "Conditions de vente et leur version", "Médiateur désigné par le professionnel",
]);

/** Ce que l'on savait de la vraie base avant ces travaux : relevé par le propriétaire, repris de l'historique du code. */
export const CONNUS: Record<string, string> = {
  "SIREN": "12 997 993 sociétés",
  "Date de cessation": "≈ 4 080 672 sociétés fermées",
  "Adresse du siège, si diffusable": "0 dans le fichier des unités ; chargée ensuite à part",
  "Dépôts de comptes": "≈ 260 sociétés, toutes annonces confondues",
  "Chiffre d’affaires": "191 sociétés",
  "Décisions de justice": "20 sociétés le 30 septembre, plus de 10 000 le 26 décembre",
  "Dossiers publics": "6 sociétés",
  "Site relié à la société, avec preuve": "≈ 90 000 adresses connues, la plupart sans preuve",
  "Dernière activité connue du site": "117 954 boutiques sur 185 058",
  "Exploitant et SIREN déclarés": "69 149 boutiques sur 185 058, la plupart sans preuve",
};

/**
 * Ce qu'il reste à aller chercher, rangé par service rendu au consommateur.
 * Les nombres viennent de sources publiques ou des débits mesurés sur les bases
 * d'essai ; chaque calcul est écrit pour pouvoir être refait.
 */
export type Gisement = { source: string; commande: string; gain: string; fiches: string; calcul: string; cout: string };
export const GISEMENTS: Gisement[] = [
  {
    source: "BODACC, procédures collectives", commande: "npm run collecte:importer -- bodacc",
    gain: "Dire à qui écrire quand le vendeur est en liquidation, et jusqu’à quel jour. L’argent du client en dépend.",
    fiches: "≈ 71 000 sociétés par an",
    calcul: "[plus de 71 000 défaillances sur douze mois à fin septembre 2026](https://www.optionfinance.fr/actualites/nouvelle-hausse-des-defaillances-dentreprise-a-fin-septembre.html) (Banque de France)",
    cout: "gratuit ; une année d’annonces, [3,4 millions en 2021](https://www.echodumardi.com/juridique/bodacc-et-boamp-vers-un-acces-simplifie-aux-donnees-economiques/?print=pdf), se charge en 40 min à 1 h 35 aux débits mesurés, selon la distance de la base",
  },
  {
    source: "Sites des professionnels", commande: "npm run robot",
    gain: "Donner le service client, l’adresse de retour, les conditions et le médiateur, avec le lien de la page qui le dit.",
    fiches: "jusqu’à 185 058 boutiques, et ≈ 90 000 sociétés dont une adresse de site est connue",
    calcul: "nombres relevés en production ; une partie des sites est éteinte ou refuse les robots, et ne donnera rien",
    cout: "gratuit ; ≈ 8 pages par site, à 3 s d’intervalle ; avec 12 sites à la fois, 2 500 sites par nuit de 90 min, donc ≈ 74 nuits pour un premier tour des boutiques. Ce rythme garde ensuite leurs contacts à jour",
  },
  {
    source: "Sirene, stock complet", commande: "npm run collecte:importer -- sirene-unites, puis sirene-etablissements et sirene-successions",
    gain: "Adresse du siège, établissements, état daté, reprises : vérifier que c’est bien le vendeur.",
    fiches: "≈ 8,9 millions de sociétés actives",
    calcul: "12 997 993 fiches moins 4 080 672 sociétés fermées",
    cout: "gratuit ; depuis un ordinateur, ≈ 45 min pour les sociétés et ≈ 1 h 40 pour ≈ 36 millions d’établissements, aux débits mesurés",
  },
  {
    source: "Comptes publics (dépôts BODACC, montants INPI et Banque de France)", commande: "npm run collecte:importer -- comptes-inpi",
    gain: "Dire si les comptes sont publics et ce qu’ils montrent. C’est ce qui rend une fiche différente de toutes les autres.",
    fiches: "au plus ≈ 820 000 sociétés par an",
    calcul: "[820 000 comptes déposés en 2024](https://www.assemblee-nationale.fr/dyn/17/questions/QANR5L17QE4448.pdf) ; la part tenue confidentielle n’est chiffrée par aucune source trouvée",
    cout: "gratuit ; un seul fichier, quelques minutes",
  },
  {
    source: "Anciens noms Sirene", commande: "npm run collecte:importer -- sirene-historique",
    gain: "Retrouver une société dont la facture porte l’ancien nom.",
    fiches: "non chiffré : à lire dans cette mesure après le premier import",
    calcul: "aucune source publique trouvée ne donne le nombre de changements de nom par an",
    cout: "gratuit ; un gros fichier par trimestre",
  },
  {
    source: "Qualifications RGE", commande: "npm run collecte:importer -- rge",
    gain: "Savoir si l’artisan était qualifié, pour ces travaux, à la date du devis. Une aide peut en dépendre.",
    fiches: "≈ 53 000 sociétés",
    calcul: "[53 101 entreprises fin mai 2026](https://www.capeb.fr/www/capeb/media//herault/document/RGE.pdf)",
    cout: "gratuit ; quelques minutes par semaine",
  },
  {
    source: "Liste officielle des médiateurs", commande: "npm run collecte:importer -- mediateurs-cecmc",
    gain: "Confirmer le médiateur cité par un site, et donner son lien de saisine.",
    fiches: "suit le robot : une fiche par médiateur désigné",
    calcul: "[77 médiateurs référencés](https://www.economie.gouv.fr/node/3239550)",
    cout: "gratuit ; quelques secondes",
  },
  {
    source: "RappelConso", commande: "npm run collecte:importer -- rappelconso",
    gain: "Prévenir d’un produit dangereux et dire quoi en faire.",
    fiches: "les sites et enseignes cités par une fiche officielle ; à lire dans cette mesure après l’import",
    calcul: "aucun total public trouvé",
    cout: "gratuit ; ≈ 47 Mo par jour (estimation)",
  },
  {
    source: "Registre national des entreprises (INPI)", commande: "npm run collecte:importer -- rne",
    gain: "Capital, activité dans les mots de l’entreprise, actes, comptes absents du fichier.",
    fiches: "≈ 1,1 million de sociétés par an, au réglage de départ",
    calcul: "3 000 sociétés par nuit, deux appels chacune, pour 10 000 appels permis par jour",
    cout: "compte INPI gratuit à ouvrir ; ≈ 50 min par nuit",
  },
  {
    source: "SignalConso et décisions de la DGCCRF", commande: "npm run collecte:importer -- signalconso, ou dgccrf <fichier>",
    gain: "Situer les problèmes d’un secteur ; prévenir d’une sanction publique.",
    fiches: "16 pages de secteur ; une fiche par décision validée",
    calcul: "les 16 secteurs de l’annuaire",
    cout: "gratuit ; la liste de la DGCCRF se tient à la main, et chaque décision se valide",
  },
];

/** Tables lues en entier : elles ne décrivent pas une fiche, mais tout le site. */
export const TOTAUX: { nom: string; sql: string }[] = [
  { nom: "Médiateurs référencés", sql: `SELECT count(*) FROM "Mediateur" WHERE "cecmcVerifieLe" IS NOT NULL AND "retireLe" IS NULL` },
  { nom: "Fiches de rappel suivies", sql: `SELECT count(*) FROM "RappelProduit"` },
  { nom: "Tendances par secteur", sql: `SELECT count(DISTINCT cle) FROM "IndicateurAgrege" WHERE source = 'signalconso'` },
  { nom: "Correspondances entre l’ancien et le nouveau code APE", sql: `SELECT count(*) FROM "CorrespondanceNaf"` },
  { nom: "Groupes de comparaison", sql: `SELECT count(DISTINCT groupe) FROM "ComparaisonSecteur"` },
];
