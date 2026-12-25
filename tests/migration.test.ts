import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { baseNeuve, pousserSchema, psql, psqlFichier, RACINE, type BaseEssai } from "./aide/base";

const DOSSIER = path.join(RACINE, "prisma/evolutions/2026-12-faits");
const AVANT = path.join(DOSSIER, "schema-avant.prisma");
const APRES = path.join(RACINE, "prisma/schema.prisma");

let base: BaseEssai;
before(async () => {
  base = await baseNeuve(AVANT);
  // Un catalogue d'avant les travaux, avec de quoi vérifier que rien ne bouge.
  psql(base.nom, `
    INSERT INTO "Entreprise" (id, slug, siren, denomination, "adresseSiege", "majLe") VALUES
      ('a', 'alpha-055800001', '055800001', 'ALPHA', '1 rue A', now()),
      ('b', 'beta-000000002', '000000002', 'BETA', '2 rue B', now()),
      ('c', 'gamma-000000003', '000000003', 'GAMMA', '3 rue C', now());
    INSERT INTO "CompteAnnuel" (id, "entrepriseId", exercice, confidentiel, "chiffreAffaires") VALUES ('k', 'a', 2024, false, 1234.50);
    INSERT INTO "Boutique" (id, domaine, nom, slug, "entrepriseId", "majLe") VALUES ('o', 'alpha.example', 'Alpha', 'alpha-example', 'a', now());`);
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

  // Trois retraits prononcés avec le nouveau site.
  psql(base.nom, `
    INSERT INTO "RetraitDiffusion" (id, "sujetType", "sujetCle", portee, origine, motif) VALUES
      ('r1', 'ENTREPRISE', '000000002', 'FICHE', 'OPPOSITION', 'demande validée'),
      ('r2', 'ENTREPRISE', '000000003', 'ADRESSE', 'SIRENE', 'diffusion partielle');`);

  psqlFichier(base.nom, path.join(DOSSIER, "descendre.sql"));
  assert.match(pousserSchema(base.nom, AVANT), /already in sync/, "descendre.sql ne rend pas exactement le schéma d'avant");

  assert.equal(psql(base.nom, `SELECT count(*) FROM "Entreprise" WHERE siren = '000000002'`), "0", "une fiche retirée reparaît");
  assert.equal(psql(base.nom, `SELECT coalesce("adresseSiege", 'vide') FROM "Entreprise" WHERE siren = '000000003'`), "vide", "une adresse masquée reparaît");
  assert.equal(psql(base.nom, `SELECT denomination || ' ' || siren FROM "Entreprise" WHERE id = 'a'`), "ALPHA 055800001");
  assert.equal(psql(base.nom, `SELECT "chiffreAffaires" FROM "CompteAnnuel" WHERE id = 'k'`), "1234.50");
  assert.equal(psql(base.nom, `SELECT count(*) FROM archives.retraits_2026_12`), "2", "les retraits ne sont pas archivés");
});
