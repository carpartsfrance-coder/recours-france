import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { baseNeuve, pousserSchema, psql, psqlFichier, RACINE, type BaseEssai } from "./aide/base";

const DOSSIER = path.join(RACINE, "prisma/evolutions/2026-12-faits");
const AVANT = path.join(DOSSIER, "schema-avant.prisma");
const APRES = path.join(RACINE, "prisma/schema.prisma");

/** Une demande de suivi d'avant : elle doit traverser chaque changement de schéma. */
const SUIVI = `INSERT INTO "SuiviEntreprise" (id, "entrepriseId", email) VALUES ('f', 'a', 'lea@exemple.invalid');`;

let base: BaseEssai;
before(async () => {
  base = await baseNeuve(AVANT);
  // Un catalogue d'avant les travaux, avec de quoi vérifier que rien ne bouge.
  psql(base.nom, `
    INSERT INTO "Entreprise" (id, slug, siren, denomination, "adresseSiege", enseigne, "emailReclamation", "telephoneReclamation", "majLe") VALUES
      ('a', 'alpha-055800001', '055800001', 'ALPHA', '1 rue A', 'ALPHA SHOP', 'client@alpha.invalid', '0100000001', now()),
      ('b', 'beta-000000002', '000000002', 'BETA', '2 rue B', NULL, NULL, NULL, now()),
      ('c', 'gamma-000000003', '000000003', 'GAMMA', '3 rue C', 'CHEZ GAMMA', 'patron@gamma.invalid', '0100000003', now());
    INSERT INTO "Signalement" (id, reference, "entrepriseId", categorie, "sousCategorie", "dateFaits", email, "majLe") VALUES ('s', 'RF-1', 'b', 'LIVRAISON', 'Retard', '2026-08-01', 'personne@dossier.invalid', now());
    INSERT INTO "CompteAnnuel" (id, "entrepriseId", exercice, confidentiel, "chiffreAffaires") VALUES ('k', 'a', 2024, false, 1234.50);
    INSERT INTO "Boutique" (id, domaine, nom, slug, "entrepriseId", "majLe") VALUES ('o', 'alpha.example', 'Alpha', 'alpha-example', 'a', now());
    ${SUIVI}`);
});
after(() => base.fermer());

const compter = () => psql(base.nom, `SELECT (SELECT count(*) FROM "Entreprise") || '/' || (SELECT count(*) FROM "CompteAnnuel") || '/' || (SELECT count(*) FROM "Boutique")`);

test("la migration n'ajoute que des objets, sans réécrire ni bloquer les grandes tables", () => {
  const sql = readFileSync(path.join(DOSSIER, "monter.sql"), "utf8").replace(/^--.*$/gm, "");
  assert.doesNotMatch(sql, /\bDROP\b/i);
  assert.doesNotMatch(sql, /ALTER COLUMN/i);
  assert.doesNotMatch(sql, /CREATE (UNIQUE )?INDEX[^;]*ON "(Entreprise|Etablissement|Boutique|Signalement|Evenement|DecisionJustice)"/i);
  const index = readFileSync(path.join(DOSSIER, "monter-index.sql"), "utf8").replace(/^--.*$/gm, "");
  assert.equal(index.match(/CREATE INDEX/g)?.length, index.match(/CREATE INDEX CONCURRENTLY IF NOT EXISTS/g)?.length, "un index sur une table pleine se pose sans bloquer");
  for (const m of sql.matchAll(/ALTER TABLE "(Entreprise|Etablissement|Mediateur)"([^;]+);/g)) {
    assert.doesNotMatch(m[2], /NOT NULL|DEFAULT/i, `colonne obligatoire ajoutée à ${m[1]}`);
  }
});

test("aller, retour : le schéma concorde à chaque étape et aucune donnée d'origine ne change", () => {
  const depart = compter();
  // Deux fois : une première tentative interrompue se reprend.
  psqlFichier(base.nom, path.join(DOSSIER, "monter-index.sql"));
  psqlFichier(base.nom, path.join(DOSSIER, "monter-index.sql"));
  psqlFichier(base.nom, path.join(DOSSIER, "monter.sql"));
  assert.match(pousserSchema(base.nom, APRES), /already in sync/, "monter.sql ne donne pas exactement le schéma actuel");
  assert.equal(compter(), depart);
  assert.equal(psql(base.nom, `SELECT email FROM "SuiviEntreprise"`), "lea@exemple.invalid");

  // Des retraits prononcés avec le nouveau site, dont un levé depuis.
  psql(base.nom, `
    INSERT INTO "RetraitDiffusion" (id, "sujetType", "sujetCle", portee, champ, origine, motif, "leveLe") VALUES
      ('r1', 'ENTREPRISE', '000000002', 'FICHE', '', 'MODERATION', 'demande validée', NULL),
      ('r2', 'ENTREPRISE', '000000003', 'ADRESSE', '', 'SIRENE', 'diffusion partielle', NULL),
      ('r3', 'ENTREPRISE', '000000003', 'CHAMP', 'email', 'OPPOSITION', 'adresse personnelle', NULL),
      ('r4', 'ENTREPRISE', '000000003', 'CHAMP', 'enseigne', 'RECTIFICATION', 'nom abandonné', NULL),
      ('r5', 'ENTREPRISE', '055800001', 'FICHE', '', 'MODERATION', 'posé par erreur', now()),
      ('r6', 'ENTREPRISE', '055800001', 'CHAMP', 'telephone', 'OPPOSITION', 'levé', now());`);
  const champs = (id: string) => psql(base.nom, `SELECT concat_ws(' | ', coalesce("adresseSiege", '–'), coalesce(enseigne, '–'), coalesce("emailReclamation", '–'), coalesce("telephoneReclamation", '–')) FROM "Entreprise" WHERE id = '${id}'`);
  const verifier = (quand: string) => {
    assert.equal(psql(base.nom, `SELECT count(*) FROM "Entreprise" WHERE siren = '000000002'`), "0", `${quand} : une fiche retirée reparaît`);
    assert.equal(psql(base.nom, `SELECT count(*) FROM "Signalement" WHERE reference = 'RF-1'`), "1", `${quand} : le dossier du consommateur a disparu`);
    assert.equal(champs("c"), "– | – | – | 0100000003", `${quand} : un champ masqué reparaît, ou un autre a disparu`);
    assert.equal(champs("a"), "1 rue A | ALPHA SHOP | client@alpha.invalid | 0100000001", `${quand} : un retrait levé s’applique encore`);
  };

  // Remettre l'ancien site sans toucher au schéma : les retraits d'abord, deux fois sans dommage.
  psqlFichier(base.nom, path.join(DOSSIER, "retraits-ancien-site.sql"));
  psqlFichier(base.nom, path.join(DOSSIER, "retraits-ancien-site.sql"));
  verifier("ancien site, schéma gardé");
  assert.match(pousserSchema(base.nom, APRES), /already in sync/);
  assert.equal(psql(base.nom, `SELECT count(*) FROM "RetraitDiffusion"`), "6", "les décisions doivent tenir au retour du nouveau site");

  psqlFichier(base.nom, path.join(DOSSIER, "descendre.sql"));
  assert.match(pousserSchema(base.nom, AVANT), /already in sync/, "descendre.sql ne rend pas exactement le schéma d'avant");

  verifier("retour complet");
  assert.equal(psql(base.nom, `SELECT denomination || ' ' || siren FROM "Entreprise" WHERE id = 'a'`), "ALPHA 055800001");
  assert.equal(psql(base.nom, `SELECT "chiffreAffaires" FROM "CompteAnnuel" WHERE id = 'k'`), "1234.50");
  assert.equal(psql(base.nom, `SELECT email FROM "SuiviEntreprise"`), "lea@exemple.invalid", "une demande de suivi s’est perdue au retour");
  assert.equal(psql(base.nom, `SELECT count(*) FROM archives.retraits_2026_12`), "6", "les retraits ne sont pas archivés");
});

test("posé d'un trait, comme le fait l'hébergeur, le schéma garde les suivis déjà demandés", async () => {
  const b = await baseNeuve(AVANT);
  try {
    psql(b.nom, `INSERT INTO "Entreprise" (id, slug, siren, denomination, "majLe") VALUES ('a', 'alpha-055800001', '055800001', 'ALPHA', now()); ${SUIVI}`);
    // Sans --accept-data-loss : au moindre risque de perte, la commande refuse.
    pousserSchema(b.nom, APRES);
    assert.equal(psql(b.nom, `SELECT email || ', ' || cardinality("annoncesEnvoyees") || ' annonce envoyée' FROM "SuiviEntreprise" WHERE jeton IS NULL`), "lea@exemple.invalid, 0 annonce envoyée");
  } finally { await b.fermer(); }
});
