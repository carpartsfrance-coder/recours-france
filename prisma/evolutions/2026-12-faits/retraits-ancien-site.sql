-- À passer juste avant de remettre l'ancien site en ligne.
--
-- Il ne connaît pas la table des retraits : une personne qui a obtenu le retrait
-- de sa fiche la verrait reparaître. Les retraits sont donc appliqués à sa
-- manière : la fiche est supprimée, l'adresse ou le champ masqué est vidé. Les
-- dossiers des consommateurs restent.
--
-- La table des retraits n'est pas touchée : au retour du nouveau site, chaque
-- décision tient toujours. Un second passage ne change rien de plus.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- La base coupe toute requête à douze secondes : pas celles-ci.
SET LOCAL statement_timeout = 0;

DELETE FROM "Boutique" b USING "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'FICHE' AND r."sujetType" IN ('BOUTIQUE', 'DOMAINE') AND r."sujetCle" = b."domaine";
DELETE FROM "Entreprise" e USING "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'FICHE' AND r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e."siren";
DELETE FROM "Etablissement" t USING "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'FICHE' AND r."sujetType" = 'ETABLISSEMENT' AND r."sujetCle" = t."siret";

UPDATE "Entreprise" e SET "adresseSiege" = NULL, "codePostal" = NULL, "latitude" = NULL, "longitude" = NULL FROM "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'ADRESSE' AND r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e."siren";
UPDATE "Etablissement" t SET "adresse" = NULL, "codePostal" = NULL FROM "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'ADRESSE'
    AND ((r."sujetType" = 'ENTREPRISE' AND t."siret" LIKE r."sujetCle" || '%') OR (r."sujetType" = 'ETABLISSEMENT' AND t."siret" = r."sujetCle"));

-- Les champs masqués un par un (src/lib/faits/retraits.ts, CHAMPS_MASQUABLES).
UPDATE "Entreprise" e SET
  "emailReclamation" = CASE WHEN 'email' = ANY (r.champs) THEN NULL ELSE e."emailReclamation" END,
  "telephoneReclamation" = CASE WHEN 'telephone' = ANY (r.champs) THEN NULL ELSE e."telephoneReclamation" END,
  "urlContactSav" = CASE WHEN 'contact' = ANY (r.champs) THEN NULL ELSE e."urlContactSav" END,
  "enseigne" = CASE WHEN 'enseigne' = ANY (r.champs) THEN NULL ELSE e."enseigne" END,
  "sigle" = CASE WHEN 'enseigne' = ANY (r.champs) THEN NULL ELSE e."sigle" END,
  "naf" = CASE WHEN 'activite' = ANY (r.champs) THEN NULL ELSE e."naf" END,
  "nafLibelle" = CASE WHEN 'activite' = ANY (r.champs) THEN NULL ELSE e."nafLibelle" END,
  "trancheEffectif" = CASE WHEN 'effectif' = ANY (r.champs) THEN NULL ELSE e."trancheEffectif" END,
  "capital" = CASE WHEN 'capital' = ANY (r.champs) THEN NULL ELSE e."capital" END,
  "urlCgv" = CASE WHEN 'conditions' = ANY (r.champs) THEN NULL ELSE e."urlCgv" END
FROM (SELECT "sujetCle" AS siren, array_agg("champ") AS champs FROM "RetraitDiffusion" WHERE "leveLe" IS NULL AND "portee" = 'CHAMP' AND "sujetType" = 'ENTREPRISE' GROUP BY 1) r
WHERE r.siren = e."siren";
DELETE FROM "CompteAnnuel" c USING "Entreprise" e, "RetraitDiffusion" r
  WHERE c."entrepriseId" = e."id" AND r."sujetCle" = e."siren" AND r."leveLe" IS NULL AND r."portee" = 'CHAMP' AND r."champ" = 'comptes' AND r."sujetType" = 'ENTREPRISE';
UPDATE "Etablissement" t SET "enseigne" = NULL FROM "RetraitDiffusion" r
  WHERE r."leveLe" IS NULL AND r."portee" = 'CHAMP' AND r."champ" = 'enseigne' AND r."sujetType" = 'ENTREPRISE' AND t."siret" LIKE r."sujetCle" || '%';

COMMIT;
