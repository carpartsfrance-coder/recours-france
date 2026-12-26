-- Base de faits vérifiables — évolution de décembre 2026.
--
-- En production, « prisma db push » applique la même chose tout seul à la mise
-- en ligne. Ce fichier sert à relire ce qui change, et à l'appliquer à la main
-- si l'on préfère. Il est engendré par :
--
--   npx prisma migrate diff --from-schema-datamodel prisma/evolutions/2026-12-faits/schema-avant.prisma \
--     --to-schema-datamodel prisma/schema.prisma --script
--
-- Rien d'existant n'est modifié : des types, des tables et des colonnes
-- facultatives s'ajoutent. Aucun index n'est posé sur « Entreprise » : sur treize
-- millions de lignes, il bloquerait les écritures pendant de longues minutes. Les
-- deux index ajoutés à « Boutique » sont dans monter-index.sql, à passer d'abord.

BEGIN;
SET LOCAL lock_timeout = '5s';
-- La base coupe toute requête à douze secondes : pas celles-ci.
SET LOCAL statement_timeout = 0;

-- ▼ engendré, ne pas modifier à la main

-- CreateEnum
CREATE TYPE "EtatFait" AS ENUM ('CONNU', 'NON_APPLICABLE', 'NON_TROUVE', 'CONFIDENTIEL', 'SOURCE_INDISPONIBLE', 'ANCIEN', 'CONTRADICTOIRE', 'A_CONTROLER', 'RETIRE');

-- CreateEnum
CREATE TYPE "ControleFait" AS ENUM ('AUTOMATIQUE', 'EN_ATTENTE', 'VALIDE', 'REFUSE', 'EXPIRE');

-- CreateEnum
CREATE TYPE "TypeSujet" AS ENUM ('ENTREPRISE', 'ETABLISSEMENT', 'BOUTIQUE', 'DOMAINE', 'ENSEIGNE', 'MARQUE', 'PLATEFORME', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "Destinataires" AS ENUM ('PARTICULIERS', 'PROFESSIONNELS', 'TOUS', 'INCONNU');

-- CreateEnum
CREATE TYPE "EtatLot" AS ENUM ('EN_COURS', 'INTERROMPU', 'VALIDE', 'APPLIQUE', 'REFUSE', 'ECHEC');

-- CreateEnum
CREATE TYPE "RoleRelation" AS ENUM ('EDITEUR', 'EXPLOITANT', 'VENDEUR', 'VENDEUR_TIERS', 'PLATEFORME', 'HEBERGEUR', 'PAIEMENT', 'PRESTATAIRE', 'FRANCHISEUR', 'FRANCHISE', 'ENSEIGNE', 'MARQUE', 'SUCCESSEUR');

-- CreateEnum
CREATE TYPE "EtatRelation" AS ENUM ('CONFIRMEE', 'PROBABLE', 'A_CONTROLER', 'CONTRADICTOIRE', 'REFUSEE', 'RETIREE');

-- CreateEnum
CREATE TYPE "PorteeRetrait" AS ENUM ('FICHE', 'ADRESSE', 'CHAMP');

-- CreateEnum
CREATE TYPE "OrigineRetrait" AS ENUM ('SIRENE', 'OPPOSITION', 'RECTIFICATION', 'MODERATION');

-- CreateEnum
CREATE TYPE "TypeAvisLegal" AS ENUM ('INITIAL', 'RECTIFICATIF', 'ANNULATION');

-- CreateEnum
CREATE TYPE "EtatAnnonce" AS ENUM ('ACTIVE', 'RECTIFIEE', 'ANNULEE', 'A_CONTROLER');

-- CreateEnum
CREATE TYPE "PerimetreComptes" AS ENUM ('SOCIAL', 'CONSOLIDE');

-- CreateEnum
CREATE TYPE "TypeBilan" AS ENUM ('COMPLET', 'SIMPLIFIE', 'CONSOLIDE', 'BANQUE', 'ASSURANCE', 'INCONNU');

-- CreateEnum
CREATE TYPE "ConfidentialiteComptes" AS ENUM ('PUBLIC', 'RESULTAT_CONFIDENTIEL', 'CONFIDENTIEL', 'INCONNUE');

-- CreateEnum
CREATE TYPE "TypeDocument" AS ENUM ('ACCUEIL', 'MENTIONS_LEGALES', 'CONTACT', 'CGV', 'LIVRAISON', 'RETOURS', 'GARANTIE', 'RESILIATION', 'PAIEMENT', 'MEDIATION', 'AIDE', 'AUTRE');

-- CreateEnum
CREATE TYPE "TypeCanal" AS ENUM ('FORMULAIRE', 'EMAIL', 'TELEPHONE', 'ADRESSE_RECLAMATION', 'ADRESSE_RETOUR', 'ESPACE_CLIENT', 'SUIVI', 'RESILIATION', 'PAGE_AIDE');

-- CreateEnum
CREATE TYPE "TypeFiche" AS ENUM ('ENTREPRISE', 'BOUTIQUE', 'ANNUAIRE');

-- CreateEnum
CREATE TYPE "EtatPublication" AS ENUM ('INDEXABLE', 'CONSULTABLE', 'RETIREE');

-- CreateEnum
CREATE TYPE "EtatPublicationLot" AS ENUM ('PREPAREE', 'BLOQUEE', 'ACTIVE', 'ANNULEE');

-- CreateEnum
CREATE TYPE "EtatJeuPlan" AS ENUM ('PREPARE', 'ACTIF', 'ARCHIVE', 'REFUSE');

-- CreateEnum
CREATE TYPE "EtatVerification" AS ENUM ('OUVERTE', 'VALIDEE', 'REFUSEE', 'CORRIGEE', 'EXPIREE');

-- AlterTable
ALTER TABLE "Entreprise" ADD COLUMN     "anneeEffectif" INTEGER,
ADD COLUMN     "famille" TEXT,
ADD COLUMN     "lotSireneId" TEXT,
ADD COLUMN     "naf25" TEXT,
ADD COLUMN     "naf25Depuis" DATE,
ADD COLUMN     "nafNomenclature" TEXT,
ADD COLUMN     "sireneMillesime" TEXT,
ADD COLUMN     "sireneTraiteLe" TIMESTAMP(3),
ADD COLUMN     "statutDiffusion" TEXT;

-- AlterTable
ALTER TABLE "Etablissement" ADD COLUMN     "enseignes" TEXT[],
ADD COLUMN     "lotId" TEXT,
ADD COLUMN     "naf25" TEXT,
ADD COLUMN     "sireneTraiteLe" TIMESTAMP(3),
ADD COLUMN     "statutDiffusion" TEXT;

-- AlterTable
ALTER TABLE "Mediateur" ADD COLUMN     "alias" TEXT[],
ADD COLUMN     "cecmcUrl" TEXT,
ADD COLUMN     "cecmcVerifieLe" TIMESTAMP(3),
ADD COLUMN     "retireLe" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SuiviEntreprise" ADD COLUMN     "annoncesEnvoyees" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dernierEssaiLe" TIMESTAMP(3),
ADD COLUMN     "jeton" TEXT;

-- CreateTable
CREATE TABLE "CorrectionBoutique" (
    "id" TEXT NOT NULL,
    "domaine" TEXT NOT NULL,
    "champ" TEXT NOT NULL,
    "valeurActuelle" TEXT,
    "valeurProposee" TEXT,
    "explication" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "qualite" TEXT,
    "etat" "EtatDemande" NOT NULL DEFAULT 'EN_ATTENTE',
    "reponse" TEXT,
    "traiteLe" TIMESTAMP(3),
    "traitePar" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorrectionBoutique_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lot" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "cle" TEXT NOT NULL,
    "millesime" TEXT,
    "fenetreDebut" TIMESTAMP(3),
    "fenetreFin" TIMESTAMP(3),
    "url" TEXT,
    "empreinte" TEXT,
    "taille" BIGINT,
    "simulation" BOOLEAN NOT NULL DEFAULT false,
    "etat" "EtatLot" NOT NULL DEFAULT 'EN_COURS',
    "motif" TEXT,
    "curseur" INTEGER NOT NULL DEFAULT 0,
    "attendues" INTEGER,
    "lues" INTEGER NOT NULL DEFAULT 0,
    "rejetees" INTEGER NOT NULL DEFAULT 0,
    "rapprochees" INTEGER NOT NULL DEFAULT 0,
    "creees" INTEGER NOT NULL DEFAULT 0,
    "modifiees" INTEGER NOT NULL DEFAULT 0,
    "inchangees" INTEGER NOT NULL DEFAULT 0,
    "controles" JSONB,
    "debutLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "battementLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finLe" TIMESTAMP(3),
    "dureeMs" INTEGER,
    "octetsRecus" BIGINT,

    CONSTRAINT "Lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerrouTache" (
    "nom" TEXT NOT NULL,
    "jeton" TEXT NOT NULL,
    "prisLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expireLe" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerrouTache_pkey" PRIMARY KEY ("nom")
);

-- CreateTable
CREATE TABLE "ErreurCollecte" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "cle" TEXT NOT NULL,
    "ligne" INTEGER,
    "donnees" JSONB,
    "motif" TEXT NOT NULL,
    "rejouable" BOOLEAN NOT NULL DEFAULT true,
    "tentatives" INTEGER NOT NULL DEFAULT 0,
    "prochaineTentativeLe" TIMESTAMP(3),
    "resolueLe" TIMESTAMP(3),
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErreurCollecte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FicheTouchee" (
    "type" "TypeFiche" NOT NULL,
    "cle" TEXT NOT NULL,
    "raison" TEXT NOT NULL,
    "priorite" INTEGER NOT NULL DEFAULT 50,
    "lotId" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prisLe" TIMESTAMP(3),

    CONSTRAINT "FicheTouchee_pkey" PRIMARY KEY ("type","cle")
);

-- CreateTable
CREATE TABLE "Fait" (
    "id" TEXT NOT NULL,
    "sujetType" "TypeSujet" NOT NULL,
    "sujetCle" TEXT NOT NULL,
    "champ" TEXT NOT NULL,
    "perimetre" TEXT NOT NULL DEFAULT '',
    "valeur" JSONB,
    "unite" TEXT,
    "etat" "EtatFait" NOT NULL DEFAULT 'CONNU',
    "effetDu" TIMESTAMP(3),
    "effetAu" TIMESTAMP(3),
    "publieLe" TIMESTAMP(3),
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3),
    "prochaineVerificationLe" TIMESTAMP(3),
    "source" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "urlSource" TEXT,
    "preuve" TEXT,
    "empreintePreuve" TEXT,
    "extracteur" TEXT NOT NULL,
    "controle" "ControleFait" NOT NULL DEFAULT 'AUTOMATIQUE',
    "controleLe" TIMESTAMP(3),
    "controlePar" TEXT,
    "motif" TEXT,
    "avant" JSONB,
    "lotId" TEXT,
    "remplaceLe" TIMESTAMP(3),

    CONSTRAINT "Fait_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RelationActeur" (
    "id" TEXT NOT NULL,
    "deType" "TypeSujet" NOT NULL,
    "deCle" TEXT NOT NULL,
    "role" "RoleRelation" NOT NULL,
    "versType" "TypeSujet" NOT NULL,
    "versCle" TEXT NOT NULL,
    "perimetre" TEXT NOT NULL DEFAULT '',
    "du" TIMESTAMP(3),
    "au" TIMESTAMP(3),
    "etat" "EtatRelation" NOT NULL DEFAULT 'A_CONTROLER',
    "source" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "urlSource" TEXT,
    "preuve" TEXT,
    "extracteur" TEXT NOT NULL,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3),
    "lotId" TEXT,

    CONSTRAINT "RelationActeur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetraitDiffusion" (
    "id" TEXT NOT NULL,
    "sujetType" "TypeSujet" NOT NULL,
    "sujetCle" TEXT NOT NULL,
    "portee" "PorteeRetrait" NOT NULL,
    "champ" TEXT NOT NULL DEFAULT '',
    "origine" "OrigineRetrait" NOT NULL,
    "motif" TEXT NOT NULL,
    "effetLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "poseLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leveLe" TIMESTAMP(3),
    "leveMotif" TEXT,
    "auteur" TEXT,

    CONSTRAINT "RetraitDiffusion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnonceLegale" (
    "id" TEXT NOT NULL,
    "bulletin" TEXT NOT NULL,
    "parution" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "datePublication" DATE NOT NULL,
    "typeAvis" "TypeAvisLegal" NOT NULL DEFAULT 'INITIAL',
    "famille" TEXT NOT NULL,
    "nature" TEXT,
    "dateEffet" DATE,
    "tribunal" TEXT,
    "viseId" TEXT,
    "contenu" JSONB NOT NULL,
    "etat" "EtatAnnonce" NOT NULL DEFAULT 'ACTIVE',
    "empreinte" TEXT NOT NULL,
    "url" TEXT,
    "lotId" TEXT,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnonceLegale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartieAnnonce" (
    "id" TEXT NOT NULL,
    "annonceId" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "denomination" TEXT,

    CONSTRAINT "PartieAnnonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcedureCollective" (
    "id" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "ouverture" TEXT NOT NULL,
    "ouverteLe" DATE,
    "phase" TEXT NOT NULL,
    "derniereEtapeLe" DATE NOT NULL,
    "derniereAnnonce" TEXT NOT NULL,
    "tribunal" TEXT,
    "enCours" BOOLEAN NOT NULL,
    "suiviComplet" BOOLEAN NOT NULL DEFAULT true,
    "declarationAvant" DATE,
    "etapes" JSONB NOT NULL,
    "professionnels" JSONB,
    "calculeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcedureCollective_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExerciceComptable" (
    "id" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "dateCloture" DATE NOT NULL,
    "perimetre" "PerimetreComptes" NOT NULL,
    "typeBilan" "TypeBilan" NOT NULL DEFAULT 'INCONNU',
    "dureeMois" INTEGER,
    "devise" TEXT NOT NULL DEFAULT 'EUR',
    "confidentialite" "ConfidentialiteComptes" NOT NULL DEFAULT 'INCONNUE',
    "depotLe" DATE,
    "publicationLe" DATE,
    "depotReference" TEXT,
    "depotUrl" TEXT,
    "depotAnnule" BOOLEAN NOT NULL DEFAULT false,
    "chiffreAffaires" DECIMAL(20,2),
    "margeBrute" DECIMAL(20,2),
    "ebe" DECIMAL(20,2),
    "resultatExploitation" DECIMAL(20,2),
    "resultatNet" DECIMAL(20,2),
    "totalBilan" DECIMAL(20,2),
    "capitauxPropres" DECIMAL(20,2),
    "tresorerie" DECIMAL(20,2),
    "stocks" DECIMAL(20,2),
    "creancesClients" DECIMAL(20,2),
    "dettesFinancieres" DECIMAL(20,2),
    "dettesFournisseurs" DECIMAL(20,2),
    "bfr" DECIMAL(20,2),
    "caf" DECIMAL(20,2),
    "ratios" JSONB,
    "sourceMontants" TEXT,
    "montantsRef" TEXT,
    "montantsLe" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "lotDepotId" TEXT,
    "lotMontantsId" TEXT,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciceComptable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComparaisonSecteur" (
    "groupe" TEXT NOT NULL,
    "indicateur" TEXT NOT NULL,
    "effectif" INTEGER NOT NULL,
    "voisines" JSONB NOT NULL,
    "libelle" TEXT NOT NULL,
    "filtres" JSONB NOT NULL,
    "calculeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComparaisonSecteur_pkey" PRIMARY KEY ("groupe","indicateur")
);

-- CreateTable
CREATE TABLE "DomaineWeb" (
    "domaine" TEXT NOT NULL,
    "origine" TEXT NOT NULL,
    "verifie" BOOLEAN NOT NULL DEFAULT false,
    "urlFinale" TEXT,
    "statutHttp" INTEGER,
    "https" BOOLEAN,
    "robotsEtat" TEXT,
    "delaiMs" INTEGER NOT NULL DEFAULT 3000,
    "maxDocuments" INTEGER NOT NULL DEFAULT 12,
    "profondeur" INTEGER NOT NULL DEFAULT 2,
    "dernierPassageLe" TIMESTAMP(3),
    "prochainPassageLe" TIMESTAMP(3),
    "priorite" INTEGER NOT NULL DEFAULT 50,
    "echecs" INTEGER NOT NULL DEFAULT 0,
    "suspenduJusquau" TIMESTAMP(3),
    "motifSuspension" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomaineWeb_pkey" PRIMARY KEY ("domaine")
);

-- CreateTable
CREATE TABLE "DocumentPublic" (
    "id" TEXT NOT NULL,
    "domaine" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "type" "TypeDocument" NOT NULL,
    "destinataires" "Destinataires" NOT NULL DEFAULT 'INCONNU',
    "format" TEXT NOT NULL DEFAULT 'html',
    "titre" TEXT,
    "versionDu" DATE,
    "empreinte" TEXT NOT NULL,
    "octets" INTEGER NOT NULL DEFAULT 0,
    "etag" TEXT,
    "modifieLeHttp" TEXT,
    "statutHttp" INTEGER NOT NULL DEFAULT 200,
    "lisible" BOOLEAN NOT NULL DEFAULT true,
    "motif" TEXT,
    "premierVuLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remplaceLe" TIMESTAMP(3),
    "lotId" TEXT,

    CONSTRAINT "DocumentPublic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanalContact" (
    "id" TEXT NOT NULL,
    "domaine" TEXT NOT NULL,
    "siren" TEXT,
    "service" TEXT NOT NULL DEFAULT 'vente',
    "destinataires" "Destinataires" NOT NULL DEFAULT 'PARTICULIERS',
    "type" "TypeCanal" NOT NULL,
    "motifs" TEXT[],
    "valeur" TEXT NOT NULL,
    "libelle" TEXT,
    "horaires" TEXT,
    "cout" TEXT,
    "justificatifs" TEXT[],
    "piecesJointes" TEXT,
    "etapes" TEXT[],
    "delaiAnnonce" TEXT,
    "documentId" TEXT,
    "urlSource" TEXT NOT NULL,
    "preuve" TEXT NOT NULL,
    "versionDu" DATE,
    "extracteur" TEXT NOT NULL,
    "etat" "EtatFait" NOT NULL DEFAULT 'CONNU',
    "controle" "ControleFait" NOT NULL DEFAULT 'AUTOMATIQUE',
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "echeanceLe" TIMESTAMP(3) NOT NULL,
    "remplaceLe" TIMESTAMP(3),
    "lotId" TEXT,

    CONSTRAINT "CanalContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VersionCgv" (
    "id" TEXT NOT NULL,
    "domaine" TEXT NOT NULL,
    "siren" TEXT,
    "destinataires" "Destinataires" NOT NULL,
    "type" "TypeDocument" NOT NULL DEFAULT 'CGV',
    "versionDu" DATE,
    "documentId" TEXT,
    "url" TEXT NOT NULL,
    "empreinte" TEXT NOT NULL,
    "regles" JSONB NOT NULL,
    "extracteur" TEXT NOT NULL,
    "etat" "EtatFait" NOT NULL DEFAULT 'CONNU',
    "controle" "ControleFait" NOT NULL DEFAULT 'AUTOMATIQUE',
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remplaceLe" TIMESTAMP(3),
    "lotId" TEXT,

    CONSTRAINT "VersionCgv_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesignationMediateur" (
    "id" TEXT NOT NULL,
    "domaine" TEXT NOT NULL DEFAULT '',
    "siren" TEXT NOT NULL DEFAULT '',
    "destinataires" "Destinataires" NOT NULL DEFAULT 'PARTICULIERS',
    "nomCite" TEXT NOT NULL,
    "urlCitee" TEXT,
    "adresseCitee" TEXT,
    "mediateurId" TEXT,
    "referenceLe" TIMESTAMP(3),
    "etat" "EtatRelation" NOT NULL DEFAULT 'A_CONTROLER',
    "documentId" TEXT,
    "urlSource" TEXT,
    "preuve" TEXT,
    "versionDu" DATE,
    "extracteur" TEXT NOT NULL,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remplaceLe" TIMESTAMP(3),
    "lotId" TEXT,

    CONSTRAINT "DesignationMediateur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Qualification" (
    "id" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "siret" TEXT NOT NULL,
    "organisme" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "domaine" TEXT NOT NULL,
    "du" DATE NOT NULL,
    "au" DATE NOT NULL,
    "url" TEXT,
    "etat" "EtatFait" NOT NULL DEFAULT 'CONNU',
    "ligneLe" DATE,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lotId" TEXT,

    CONSTRAINT "Qualification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RappelProduit" (
    "reference" TEXT NOT NULL,
    "versionFiche" INTEGER NOT NULL DEFAULT 1,
    "libelle" TEXT NOT NULL,
    "marque" TEXT,
    "modeles" TEXT,
    "categorie" TEXT,
    "gtins" TEXT[],
    "lots" TEXT[],
    "distributeurs" TEXT,
    "cites" TEXT[],
    "motif" TEXT,
    "risques" TEXT,
    "consigne" TEXT,
    "publieLe" DATE,
    "finLe" DATE,
    "url" TEXT,
    "etat" "EtatFait" NOT NULL DEFAULT 'CONNU',
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lotId" TEXT,

    CONSTRAINT "RappelProduit_pkey" PRIMARY KEY ("reference")
);

-- CreateTable
CREATE TABLE "RappelLien" (
    "rappelRef" TEXT NOT NULL,
    "sujetType" "TypeSujet" NOT NULL,
    "sujetCle" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "etat" "EtatRelation" NOT NULL DEFAULT 'A_CONTROLER',
    "controle" "ControleFait" NOT NULL DEFAULT 'AUTOMATIQUE',
    "preuve" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RappelLien_pkey" PRIMARY KEY ("rappelRef","sujetType","sujetCle","role")
);

-- CreateTable
CREATE TABLE "DecisionAdministrative" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "entiteCitee" TEXT NOT NULL,
    "siren" TEXT,
    "rapprochement" "EtatRelation" NOT NULL DEFAULT 'A_CONTROLER',
    "objet" TEXT NOT NULL,
    "portee" TEXT,
    "dateDecision" DATE,
    "publieeLe" DATE,
    "finLe" DATE,
    "suites" TEXT,
    "url" TEXT NOT NULL,
    "controle" "ControleFait" NOT NULL DEFAULT 'EN_ATTENTE',
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifieLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lotId" TEXT,

    CONSTRAINT "DecisionAdministrative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IndicateurAgrege" (
    "source" TEXT NOT NULL,
    "cle" TEXT NOT NULL,
    "periode" TEXT NOT NULL,
    "valeur" DECIMAL(20,4) NOT NULL,
    "effectif" INTEGER,
    "unite" TEXT NOT NULL,
    "lotId" TEXT,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IndicateurAgrege_pkey" PRIMARY KEY ("source","cle","periode")
);

-- CreateTable
CREATE TABLE "CorrespondanceNaf" (
    "ancien" TEXT NOT NULL,
    "nouveau" TEXT NOT NULL,
    "effectif" INTEGER NOT NULL,
    "millesime" TEXT NOT NULL,
    "calculeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorrespondanceNaf_pkey" PRIMARY KEY ("ancien","nouveau")
);

-- CreateTable
CREATE TABLE "SuccessionEtablissement" (
    "siretPrecedent" TEXT NOT NULL,
    "siretSuivant" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "transfertSiege" BOOLEAN NOT NULL DEFAULT false,
    "continuite" BOOLEAN NOT NULL DEFAULT false,
    "lotId" TEXT,
    "collecteLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuccessionEtablissement_pkey" PRIMARY KEY ("siretPrecedent","siretSuivant","date")
);

-- CreateTable
CREATE TABLE "FichePublique" (
    "type" "TypeFiche" NOT NULL,
    "cle" TEXT NOT NULL,
    "chemin" TEXT NOT NULL,
    "etat" "EtatPublication" NOT NULL,
    "indexable" BOOLEAN NOT NULL DEFAULT false,
    "dansAnnuaire" BOOLEAN NOT NULL DEFAULT false,
    "dansPlan" BOOLEAN NOT NULL DEFAULT false,
    "motifs" TEXT[],
    "services" TEXT[],
    "sourcesDecisives" TEXT[],
    "sursisJusquau" TIMESTAMP(3),
    "libelle" TEXT NOT NULL,
    "libelleTri" TEXT NOT NULL,
    "commune" TEXT,
    "secteur" TEXT NOT NULL DEFAULT 'autre',
    "departement" TEXT NOT NULL DEFAULT '',
    "communeSlug" TEXT NOT NULL DEFAULT '',
    "famille" TEXT NOT NULL DEFAULT '',
    "resume" TEXT,
    "anneau" INTEGER NOT NULL,
    "partition" INTEGER NOT NULL,
    "demarche" BOOLEAN NOT NULL DEFAULT false,
    "demarcheVerifieeLe" TIMESTAMP(3),
    "liee" BOOLEAN NOT NULL DEFAULT true,
    "recensees" INTEGER,
    "proposees" INTEGER,
    "versionId" TEXT,
    "numero" INTEGER NOT NULL DEFAULT 1,
    "empreinte" TEXT NOT NULL,
    "empreinteComplete" TEXT,
    "modifieeLe" TIMESTAMP(3) NOT NULL,
    "premiereEligibiliteLe" TIMESTAMP(3),
    "decideeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoirLe" TIMESTAMP(3),
    "politique" TEXT NOT NULL DEFAULT 'services',

    CONSTRAINT "FichePublique_pkey" PRIMARY KEY ("type","cle")
);

-- CreateTable
CREATE TABLE "VersionFiche" (
    "id" TEXT NOT NULL,
    "type" "TypeFiche" NOT NULL,
    "cle" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "contenu" JSONB NOT NULL,
    "empreinte" TEXT NOT NULL,
    "decision" JSONB NOT NULL,
    "publicationId" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VersionFiche_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurgeAttente" (
    "chemin" TEXT NOT NULL,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "essais" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PurgeAttente_pkey" PRIMARY KEY ("chemin")
);

-- CreateTable
CREATE TABLE "Publication" (
    "id" TEXT NOT NULL,
    "etat" "EtatPublicationLot" NOT NULL DEFAULT 'PREPAREE',
    "raison" TEXT NOT NULL,
    "politique" TEXT NOT NULL,
    "fiches" INTEGER NOT NULL DEFAULT 0,
    "modifiees" INTEGER NOT NULL DEFAULT 0,
    "entrees" INTEGER NOT NULL DEFAULT 0,
    "sorties" INTEGER NOT NULL DEFAULT 0,
    "retraits" INTEGER NOT NULL DEFAULT 0,
    "motifs" JSONB,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeeLe" TIMESTAMP(3),
    "annuleeLe" TIMESTAMP(3),

    CONSTRAINT "Publication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelectionFiches" (
    "nom" TEXT NOT NULL,
    "rang" INTEGER NOT NULL,
    "chemin" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "detail" TEXT,
    "valeur" INTEGER,
    "calculeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelectionFiches_pkey" PRIMARY KEY ("nom","rang")
);

-- CreateTable
CREATE TABLE "ConsultationJour" (
    "type" "TypeFiche" NOT NULL,
    "cle" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "nombre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ConsultationJour_pkey" PRIMARY KEY ("type","cle","jour")
);

-- CreateTable
CREATE TABLE "JeuPlan" (
    "id" TEXT NOT NULL,
    "etat" "EtatJeuPlan" NOT NULL DEFAULT 'PREPARE',
    "fichiers" INTEGER NOT NULL DEFAULT 0,
    "adresses" INTEGER NOT NULL DEFAULT 0,
    "octets" BIGINT NOT NULL DEFAULT 0,
    "controles" JSONB,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeLe" TIMESTAMP(3),

    CONSTRAINT "JeuPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FichierPlan" (
    "jeuId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "adresses" INTEGER NOT NULL,
    "octets" INTEGER NOT NULL,
    "modifieLe" TIMESTAMP(3),
    "empreinte" TEXT NOT NULL,
    "contenu" BYTEA NOT NULL,

    CONSTRAINT "FichierPlan_pkey" PRIMARY KEY ("jeuId","nom")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "sujetType" "TypeSujet" NOT NULL,
    "sujetCle" TEXT NOT NULL,
    "champ" TEXT NOT NULL DEFAULT '',
    "cause" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "valeurActuelle" JSONB,
    "valeurProposee" JSONB,
    "cible" TEXT,
    "cibleId" TEXT,
    "etat" "EtatVerification" NOT NULL DEFAULT 'OUVERTE',
    "priorite" INTEGER NOT NULL DEFAULT 50,
    "reexamenLe" TIMESTAMP(3),
    "reporteeJusquau" TIMESTAMP(3),
    "decision" TEXT,
    "traiteLe" TIMESTAMP(3),
    "traitePar" TEXT,
    "creeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Essai" (
    "nom" TEXT NOT NULL,
    "graine" TEXT NOT NULL,
    "figeLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "departLe" TIMESTAMP(3),
    "arreteLe" TIMESTAMP(3),
    "motifArret" TEXT,
    "reglages" JSONB NOT NULL,
    "initial" JSONB,

    CONSTRAINT "Essai_pkey" PRIMARY KEY ("nom")
);

-- CreateTable
CREATE TABLE "AffectationEssai" (
    "essai" TEXT NOT NULL,
    "type" "TypeFiche" NOT NULL,
    "cle" TEXT NOT NULL,
    "groupe" TEXT NOT NULL,
    "grappe" TEXT NOT NULL,
    "strate" TEXT NOT NULL,
    "panel" BOOLEAN NOT NULL DEFAULT false,
    "premierPassageLe" TIMESTAMP(3),

    CONSTRAINT "AffectationEssai_pkey" PRIMARY KEY ("essai","type","cle")
);

-- CreateTable
CREATE TABLE "MesureIndexation" (
    "id" TEXT NOT NULL,
    "chemin" TEXT NOT NULL,
    "mesureeLe" TIMESTAMP(3) NOT NULL,
    "origine" TEXT NOT NULL,
    "verdict" TEXT,
    "couverture" TEXT,
    "googleCanonical" TEXT,
    "userCanonical" TEXT,
    "lastCrawlTime" TIMESTAMP(3),
    "pageFetchState" TEXT,
    "robotsTxtState" TEXT,
    "indexingState" TEXT,
    "changementLe" TIMESTAMP(3),

    CONSTRAINT "MesureIndexation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MesureRecherche" (
    "chemin" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "jours" INTEGER NOT NULL DEFAULT 1,
    "impressions" INTEGER NOT NULL,
    "clics" INTEGER NOT NULL,
    "position" DOUBLE PRECISION,

    CONSTRAINT "MesureRecherche_pkey" PRIMARY KEY ("chemin","jour","jours")
);

-- CreateTable
CREATE TABLE "EvenementAgrege" (
    "jour" DATE NOT NULL,
    "nom" TEXT NOT NULL,
    "famille" TEXT NOT NULL DEFAULT '',
    "detail" TEXT NOT NULL DEFAULT '',
    "groupe" TEXT NOT NULL DEFAULT '',
    "nombre" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "EvenementAgrege_pkey" PRIMARY KEY ("jour","nom","famille","detail","groupe")
);

-- CreateTable
CREATE TABLE "PassageRobot" (
    "chemin" TEXT NOT NULL,
    "premierLe" TIMESTAMP(3) NOT NULL,
    "dernierLe" TIMESTAMP(3) NOT NULL,
    "nombre" INTEGER NOT NULL DEFAULT 1,
    "statut" INTEGER NOT NULL,

    CONSTRAINT "PassageRobot_pkey" PRIMARY KEY ("chemin")
);

-- CreateIndex
CREATE INDEX "CorrectionBoutique_etat_creeLe_idx" ON "CorrectionBoutique"("etat", "creeLe");

-- CreateIndex
CREATE INDEX "CorrectionBoutique_domaine_idx" ON "CorrectionBoutique"("domaine");

-- CreateIndex
CREATE UNIQUE INDEX "Lot_cle_key" ON "Lot"("cle");

-- CreateIndex
CREATE INDEX "Lot_source_etat_debutLe_idx" ON "Lot"("source", "etat", "debutLe");

-- CreateIndex
CREATE INDEX "ErreurCollecte_source_resolueLe_prochaineTentativeLe_idx" ON "ErreurCollecte"("source", "resolueLe", "prochaineTentativeLe");

-- CreateIndex
CREATE UNIQUE INDEX "ErreurCollecte_lotId_cle_key" ON "ErreurCollecte"("lotId", "cle");

-- CreateIndex
CREATE INDEX "FicheTouchee_priorite_creeLe_idx" ON "FicheTouchee"("priorite", "creeLe");

-- CreateIndex
CREATE INDEX "FicheTouchee_creeLe_idx" ON "FicheTouchee"("creeLe");

-- CreateIndex
CREATE INDEX "Fait_source_etat_idx" ON "Fait"("source", "etat");

-- CreateIndex
CREATE INDEX "Fait_prochaineVerificationLe_idx" ON "Fait"("prochaineVerificationLe");

-- CreateIndex
CREATE INDEX "Fait_controle_idx" ON "Fait"("controle");

-- CreateIndex
CREATE INDEX "Fait_lotId_idx" ON "Fait"("lotId");

-- CreateIndex
CREATE INDEX "Fait_champ_sourceRef_idx" ON "Fait"("champ", "sourceRef");

-- CreateIndex
CREATE UNIQUE INDEX "Fait_sujetType_sujetCle_champ_perimetre_source_sourceRef_key" ON "Fait"("sujetType", "sujetCle", "champ", "perimetre", "source", "sourceRef");

-- CreateIndex
CREATE INDEX "RelationActeur_versType_versCle_idx" ON "RelationActeur"("versType", "versCle");

-- CreateIndex
CREATE INDEX "RelationActeur_lotId_idx" ON "RelationActeur"("lotId");

-- CreateIndex
CREATE UNIQUE INDEX "RelationActeur_deType_deCle_role_versType_versCle_perimetre_key" ON "RelationActeur"("deType", "deCle", "role", "versType", "versCle", "perimetre", "source", "sourceRef");

-- CreateIndex
CREATE INDEX "RetraitDiffusion_poseLe_idx" ON "RetraitDiffusion"("poseLe");

-- CreateIndex
CREATE UNIQUE INDEX "RetraitDiffusion_sujetType_sujetCle_portee_champ_origine_key" ON "RetraitDiffusion"("sujetType", "sujetCle", "portee", "champ", "origine");

-- CreateIndex
CREATE INDEX "AnnonceLegale_viseId_idx" ON "AnnonceLegale"("viseId");

-- CreateIndex
CREATE INDEX "AnnonceLegale_famille_datePublication_idx" ON "AnnonceLegale"("famille", "datePublication");

-- CreateIndex
CREATE INDEX "AnnonceLegale_lotId_idx" ON "AnnonceLegale"("lotId");

-- CreateIndex
CREATE INDEX "PartieAnnonce_siren_idx" ON "PartieAnnonce"("siren");

-- CreateIndex
CREATE UNIQUE INDEX "PartieAnnonce_annonceId_siren_role_key" ON "PartieAnnonce"("annonceId", "siren", "role");

-- CreateIndex
CREATE INDEX "ProcedureCollective_siren_idx" ON "ProcedureCollective"("siren");

-- CreateIndex
CREATE UNIQUE INDEX "ProcedureCollective_siren_ouverture_key" ON "ProcedureCollective"("siren", "ouverture");

-- CreateIndex
CREATE INDEX "ExerciceComptable_depotReference_idx" ON "ExerciceComptable"("depotReference");

-- CreateIndex
CREATE INDEX "ExerciceComptable_perimetre_dateCloture_idx" ON "ExerciceComptable"("perimetre", "dateCloture");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciceComptable_siren_dateCloture_perimetre_key" ON "ExerciceComptable"("siren", "dateCloture", "perimetre");

-- CreateIndex
CREATE INDEX "DomaineWeb_prochainPassageLe_priorite_idx" ON "DomaineWeb"("prochainPassageLe", "priorite");

-- CreateIndex
CREATE INDEX "DomaineWeb_dernierPassageLe_idx" ON "DomaineWeb"("dernierPassageLe");

-- CreateIndex
CREATE INDEX "DocumentPublic_domaine_type_idx" ON "DocumentPublic"("domaine", "type");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPublic_url_empreinte_key" ON "DocumentPublic"("url", "empreinte");

-- CreateIndex
CREATE INDEX "CanalContact_siren_idx" ON "CanalContact"("siren");

-- CreateIndex
CREATE INDEX "CanalContact_echeanceLe_idx" ON "CanalContact"("echeanceLe");

-- CreateIndex
CREATE UNIQUE INDEX "CanalContact_domaine_service_destinataires_type_valeur_key" ON "CanalContact"("domaine", "service", "destinataires", "type", "valeur");

-- CreateIndex
CREATE INDEX "VersionCgv_siren_idx" ON "VersionCgv"("siren");

-- CreateIndex
CREATE UNIQUE INDEX "VersionCgv_domaine_destinataires_empreinte_key" ON "VersionCgv"("domaine", "destinataires", "empreinte");

-- CreateIndex
CREATE INDEX "DesignationMediateur_siren_idx" ON "DesignationMediateur"("siren");

-- CreateIndex
CREATE UNIQUE INDEX "DesignationMediateur_domaine_siren_destinataires_nomCite_key" ON "DesignationMediateur"("domaine", "siren", "destinataires", "nomCite");

-- CreateIndex
CREATE INDEX "Qualification_siren_idx" ON "Qualification"("siren");

-- CreateIndex
CREATE UNIQUE INDEX "Qualification_siret_organisme_code_domaine_du_key" ON "Qualification"("siret", "organisme", "code", "domaine", "du");

-- CreateIndex
CREATE INDEX "RappelProduit_cites_idx" ON "RappelProduit" USING GIN ("cites");

-- CreateIndex
CREATE INDEX "RappelLien_sujetType_sujetCle_idx" ON "RappelLien"("sujetType", "sujetCle");

-- CreateIndex
CREATE INDEX "DecisionAdministrative_siren_idx" ON "DecisionAdministrative"("siren");

-- CreateIndex
CREATE INDEX "DecisionAdministrative_controle_idx" ON "DecisionAdministrative"("controle");

-- CreateIndex
CREATE INDEX "CorrespondanceNaf_nouveau_idx" ON "CorrespondanceNaf"("nouveau");

-- CreateIndex
CREATE INDEX "SuccessionEtablissement_siretSuivant_idx" ON "SuccessionEtablissement"("siretSuivant");

-- CreateIndex
CREATE UNIQUE INDEX "FichePublique_chemin_key" ON "FichePublique"("chemin");

-- CreateIndex
CREATE INDEX "FichePublique_type_indexable_secteur_departement_communeSlu_idx" ON "FichePublique"("type", "indexable", "secteur", "departement", "communeSlug", "libelleTri", "cle");

-- CreateIndex
CREATE INDEX "FichePublique_type_indexable_secteur_departement_anneau_idx" ON "FichePublique"("type", "indexable", "secteur", "departement", "anneau");

-- CreateIndex
CREATE INDEX "FichePublique_type_demarche_secteur_anneau_idx" ON "FichePublique"("type", "demarche", "secteur", "anneau");

-- CreateIndex
CREATE INDEX "FichePublique_type_dansPlan_partition_cle_idx" ON "FichePublique"("type", "dansPlan", "partition", "cle");

-- CreateIndex
CREATE INDEX "FichePublique_demarcheVerifieeLe_idx" ON "FichePublique"("demarcheVerifieeLe");

-- CreateIndex
CREATE INDEX "FichePublique_versionId_idx" ON "FichePublique"("versionId");

-- CreateIndex
CREATE INDEX "FichePublique_revoirLe_idx" ON "FichePublique"("revoirLe");

-- CreateIndex
CREATE INDEX "VersionFiche_publicationId_idx" ON "VersionFiche"("publicationId");

-- CreateIndex
CREATE UNIQUE INDEX "VersionFiche_type_cle_numero_key" ON "VersionFiche"("type", "cle", "numero");

-- CreateIndex
CREATE INDEX "PurgeAttente_creeLe_idx" ON "PurgeAttente"("creeLe");

-- CreateIndex
CREATE INDEX "Publication_etat_creeLe_idx" ON "Publication"("etat", "creeLe");

-- CreateIndex
CREATE INDEX "ConsultationJour_jour_idx" ON "ConsultationJour"("jour");

-- CreateIndex
CREATE INDEX "Verification_etat_priorite_creeLe_idx" ON "Verification"("etat", "priorite", "creeLe");

-- CreateIndex
CREATE INDEX "Verification_sujetType_sujetCle_idx" ON "Verification"("sujetType", "sujetCle");

-- CreateIndex
CREATE UNIQUE INDEX "Verification_type_sujetType_sujetCle_champ_cibleId_key" ON "Verification"("type", "sujetType", "sujetCle", "champ", "cibleId");

-- CreateIndex
CREATE INDEX "AffectationEssai_essai_groupe_idx" ON "AffectationEssai"("essai", "groupe");

-- CreateIndex
CREATE INDEX "MesureIndexation_mesureeLe_idx" ON "MesureIndexation"("mesureeLe");

-- CreateIndex
CREATE UNIQUE INDEX "MesureIndexation_chemin_mesureeLe_origine_key" ON "MesureIndexation"("chemin", "mesureeLe", "origine");

-- CreateIndex
CREATE INDEX "MesureRecherche_jour_idx" ON "MesureRecherche"("jour");

-- CreateIndex
CREATE INDEX "PassageRobot_dernierLe_idx" ON "PassageRobot"("dernierLe");

-- CreateIndex
CREATE INDEX "SuiviEntreprise_email_idx" ON "SuiviEntreprise"("email");

-- CreateIndex
CREATE INDEX "SuiviEntreprise_jeton_idx" ON "SuiviEntreprise"("jeton");

-- AddForeignKey
ALTER TABLE "PartieAnnonce" ADD CONSTRAINT "PartieAnnonce_annonceId_fkey" FOREIGN KEY ("annonceId") REFERENCES "AnnonceLegale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RappelLien" ADD CONSTRAINT "RappelLien_rappelRef_fkey" FOREIGN KEY ("rappelRef") REFERENCES "RappelProduit"("reference") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FichierPlan" ADD CONSTRAINT "FichierPlan_jeuId_fkey" FOREIGN KEY ("jeuId") REFERENCES "JeuPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffectationEssai" ADD CONSTRAINT "AffectationEssai_essai_fkey" FOREIGN KEY ("essai") REFERENCES "Essai"("nom") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
