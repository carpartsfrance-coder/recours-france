-- Retour arrière complet de l'évolution de décembre 2026.
--
-- À n'utiliser que pour revenir au code d'avant. Pour couper une fonction, il
-- suffit d'un réglage (voir docs/seo/MISE-EN-SERVICE.md) : c'est toujours le
-- premier choix.
--
-- Avant d'effacer quoi que ce soit, deux précautions :
--
--  1. l'ancien site ne connaît pas la table des retraits. Une personne qui a
--     obtenu le retrait de sa fiche la verrait donc reparaître. Les retraits
--     sont appliqués ici à la manière de l'ancien code : la fiche est supprimée,
--     l'adresse masquée est vidée ;
--  2. les retraits et les corrections humaines sont archivés hors du schéma que
--     Prisma gère, pour pouvoir être repris.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS archives;
DROP TABLE IF EXISTS archives.retraits_2026_12, archives.faits_valides_2026_12;
-- En JSON, pour ne dépendre d'aucun type que ce retour arrière efface.
CREATE TABLE archives.retraits_2026_12 AS SELECT to_jsonb(r) AS ligne, now() AS archive_le FROM "RetraitDiffusion" r;
CREATE TABLE archives.faits_valides_2026_12 AS SELECT to_jsonb(f) AS ligne, now() AS archive_le FROM "Fait" f WHERE f."controle" = 'VALIDE';

DELETE FROM "Boutique" b USING "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'FICHE' AND r."sujetType" IN ('BOUTIQUE', 'DOMAINE') AND r."sujetCle" = b."domaine";
DELETE FROM "Entreprise" e USING "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'FICHE' AND r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e."siren";
UPDATE "Entreprise" e SET "adresseSiege" = NULL, "latitude" = NULL, "longitude" = NULL FROM "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'ADRESSE' AND r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e."siren";
UPDATE "Etablissement" t SET "adresse" = NULL FROM "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'ADRESSE'
    AND ((r."sujetType" = 'ENTREPRISE' AND t."siret" LIKE r."sujetCle" || '%') OR (r."sujetType" = 'ETABLISSEMENT' AND t."siret" = r."sujetCle"));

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
