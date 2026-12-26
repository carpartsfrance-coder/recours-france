-- Retour arrière complet de l'évolution de décembre 2026.
--
-- À n'utiliser que pour revenir au code d'avant. Pour couper une fonction, il
-- suffit d'un réglage (voir docs/seo/MISE-EN-SERVICE.md) : c'est toujours le
-- premier choix.
--
-- Avant d'effacer quoi que ce soit, deux précautions :
--
--  1. les retraits sont appliqués à la manière de l'ancien site, qui n'en connaît
--     pas la table : voir retraits-ancien-site.sql, lancé d'abord ;
--  2. les retraits et les corrections humaines sont archivés hors du schéma que
--     Prisma gère, pour pouvoir être repris.
\ir retraits-ancien-site.sql

BEGIN;
SET LOCAL lock_timeout = '5s';
-- La base coupe toute requête à douze secondes : pas celles-ci.
SET LOCAL statement_timeout = 0;

CREATE SCHEMA IF NOT EXISTS archives;
DROP TABLE IF EXISTS archives.retraits_2026_12, archives.faits_valides_2026_12;
-- En JSON, pour ne dépendre d'aucun type que ce retour arrière efface.
CREATE TABLE archives.retraits_2026_12 AS SELECT to_jsonb(r) AS ligne, now() AS archive_le FROM "RetraitDiffusion" r;
CREATE TABLE archives.faits_valides_2026_12 AS SELECT to_jsonb(f) AS ligne, now() AS archive_le FROM "Fait" f WHERE f."controle" = 'VALIDE';

-- ▼ engendré, ne pas modifier à la main

-- DropForeignKey
ALTER TABLE "PartieAnnonce" DROP CONSTRAINT "PartieAnnonce_annonceId_fkey";

-- DropForeignKey
ALTER TABLE "RappelLien" DROP CONSTRAINT "RappelLien_rappelRef_fkey";

-- DropForeignKey
ALTER TABLE "FichierPlan" DROP CONSTRAINT "FichierPlan_jeuId_fkey";

-- DropForeignKey
ALTER TABLE "AffectationEssai" DROP CONSTRAINT "AffectationEssai_essai_fkey";

-- DropIndex
DROP INDEX "SuiviEntreprise_email_idx";

-- DropIndex
DROP INDEX "SuiviEntreprise_jeton_idx";

-- DropIndex
DROP INDEX "Boutique_domaine_trgm_idx";

-- DropIndex
DROP INDEX "Boutique_nom_trgm_idx";

-- AlterTable
ALTER TABLE "Entreprise" DROP COLUMN "anneeEffectif",
DROP COLUMN "famille",
DROP COLUMN "lotSireneId",
DROP COLUMN "naf25",
DROP COLUMN "naf25Depuis",
DROP COLUMN "nafNomenclature",
DROP COLUMN "sireneMillesime",
DROP COLUMN "sireneTraiteLe",
DROP COLUMN "statutDiffusion";

-- AlterTable
ALTER TABLE "Etablissement" DROP COLUMN "enseignes",
DROP COLUMN "lotId",
DROP COLUMN "naf25",
DROP COLUMN "sireneTraiteLe",
DROP COLUMN "statutDiffusion";

-- AlterTable
ALTER TABLE "Mediateur" DROP COLUMN "alias",
DROP COLUMN "cecmcUrl",
DROP COLUMN "cecmcVerifieLe",
DROP COLUMN "retireLe";

-- AlterTable
ALTER TABLE "SuiviEntreprise" DROP COLUMN "annoncesEnvoyees",
DROP COLUMN "dernierEssaiLe",
DROP COLUMN "jeton";

-- DropTable
DROP TABLE "CorrectionBoutique";

-- DropTable
DROP TABLE "Lot";

-- DropTable
DROP TABLE "VerrouTache";

-- DropTable
DROP TABLE "ErreurCollecte";

-- DropTable
DROP TABLE "FicheTouchee";

-- DropTable
DROP TABLE "Fait";

-- DropTable
DROP TABLE "RelationActeur";

-- DropTable
DROP TABLE "RetraitDiffusion";

-- DropTable
DROP TABLE "AnnonceLegale";

-- DropTable
DROP TABLE "PartieAnnonce";

-- DropTable
DROP TABLE "ProcedureCollective";

-- DropTable
DROP TABLE "ExerciceComptable";

-- DropTable
DROP TABLE "ComparaisonSecteur";

-- DropTable
DROP TABLE "DomaineWeb";

-- DropTable
DROP TABLE "DocumentPublic";

-- DropTable
DROP TABLE "CanalContact";

-- DropTable
DROP TABLE "VersionCgv";

-- DropTable
DROP TABLE "DesignationMediateur";

-- DropTable
DROP TABLE "Qualification";

-- DropTable
DROP TABLE "RappelProduit";

-- DropTable
DROP TABLE "RappelLien";

-- DropTable
DROP TABLE "DecisionAdministrative";

-- DropTable
DROP TABLE "IndicateurAgrege";

-- DropTable
DROP TABLE "CorrespondanceNaf";

-- DropTable
DROP TABLE "SuccessionEtablissement";

-- DropTable
DROP TABLE "FichePublique";

-- DropTable
DROP TABLE "VersionFiche";

-- DropTable
DROP TABLE "PurgeAttente";

-- DropTable
DROP TABLE "Publication";

-- DropTable
DROP TABLE "SelectionFiches";

-- DropTable
DROP TABLE "ConsultationJour";

-- DropTable
DROP TABLE "JeuPlan";

-- DropTable
DROP TABLE "FichierPlan";

-- DropTable
DROP TABLE "Verification";

-- DropTable
DROP TABLE "Essai";

-- DropTable
DROP TABLE "AffectationEssai";

-- DropTable
DROP TABLE "MesureIndexation";

-- DropTable
DROP TABLE "MesureRecherche";

-- DropTable
DROP TABLE "EvenementAgrege";

-- DropTable
DROP TABLE "PassageRobot";

-- DropEnum
DROP TYPE "EtatFait";

-- DropEnum
DROP TYPE "ControleFait";

-- DropEnum
DROP TYPE "TypeSujet";

-- DropEnum
DROP TYPE "Destinataires";

-- DropEnum
DROP TYPE "EtatLot";

-- DropEnum
DROP TYPE "RoleRelation";

-- DropEnum
DROP TYPE "EtatRelation";

-- DropEnum
DROP TYPE "PorteeRetrait";

-- DropEnum
DROP TYPE "OrigineRetrait";

-- DropEnum
DROP TYPE "TypeAvisLegal";

-- DropEnum
DROP TYPE "EtatAnnonce";

-- DropEnum
DROP TYPE "PerimetreComptes";

-- DropEnum
DROP TYPE "TypeBilan";

-- DropEnum
DROP TYPE "ConfidentialiteComptes";

-- DropEnum
DROP TYPE "TypeDocument";

-- DropEnum
DROP TYPE "TypeCanal";

-- DropEnum
DROP TYPE "TypeFiche";

-- DropEnum
DROP TYPE "EtatPublication";

-- DropEnum
DROP TYPE "EtatPublicationLot";

-- DropEnum
DROP TYPE "EtatJeuPlan";

-- DropEnum
DROP TYPE "EtatVerification";


COMMIT;
