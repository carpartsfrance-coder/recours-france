/** Un réglage oublié ou mal tapé chez l'hébergeur ne doit rien casser en silence. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { REGLAGES } from "../scripts/essais/reglages";
import { reglage } from "../src/lib/options";
import { ouvertureActive } from "../src/lib/publication/decider";
import { RACINE } from "./aide/base";

const avec = <T>(valeur: string | undefined, faire: () => T): T => {
  if (valeur === undefined) delete process.env.ESSAI_REGLAGE; else process.env.ESSAI_REGLAGE = valeur;
  try { return faire(); } finally { delete process.env.ESSAI_REGLAGE; }
};

test("un réglage vide, illisible ou trop petit vaut sa valeur par défaut, jamais zéro", () => {
  for (const v of [undefined, "", "  ", "abc", "-3"]) assert.equal(avec(v, () => reglage("ESSAI_REGLAGE", 180)), 180, String(v));
  assert.equal(avec("0", () => reglage("ESSAI_REGLAGE", 180)), 0, "zéro écrit exprès reste zéro");
  assert.equal(avec("0", () => reglage("ESSAI_REGLAGE", 10, { min: 1 })), 10);
  assert.equal(avec("2,5", () => reglage("ESSAI_REGLAGE", 10)), 2.5);
  assert.equal(avec("1 200", () => reglage("ESSAI_REGLAGE", 10)), 1200);
  assert.equal(avec("99", () => reglage("ESSAI_REGLAGE", 6, { max: 8 })), 8);
});

test("la part ouverte à Google : absente, tout ; écrite « 5 % », cinq ; illisible, rien", () => {
  const ancienne = process.env.OUVERTURE_FICHES;
  const part = (v: string) => { process.env.OUVERTURE_FICHES = v; return Math.round((ouvertureActive() / 4096) * 100); };
  try {
    assert.deepEqual(["", "5", "5 %", "0", "250", "cinq", "-1"].map(part), [100, 5, 5, 0, 100, 0, 0]);
  } finally { if (ancienne === undefined) delete process.env.OUVERTURE_FICHES; else process.env.OUVERTURE_FICHES = ancienne; }
});

test("nulle part un réglage vide n’est pris pour une valeur", () => {
  // « process.env.X ?? défaut » ne se rabat que sur une variable absente : laissée
  // vide, l'adresse d'alerte ne prévenait personne et rien ne s'effaçait du cache.
  const fichiers = ["src", "scripts/essais", "scripts/mesure", "scripts/publication", "scripts/collecte", "scripts/robot"].flatMap((d) =>
    readdirSync(path.join(RACINE, d), { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|tsx|js)$/.test(f)).map((f) => path.join(d, f)));
  const fautes = fichiers.flatMap((f) => [...readFileSync(path.join(RACINE, f), "utf8").replace(/^\s*(?:\*|\/\/).*$/gm, "").matchAll(/process\.env\.([A-Z_]+) \?\? (?!"")[^\n]*/g)].filter((m) => REGLAGES.includes(m[1])).map((m) => `${f} : ${m[0].slice(0, 80)}`));
  assert.deepEqual(fautes, []);
});

test("les essais ignorent le fichier .env de l’ordinateur", () => {
  for (const nom of ["REGLE_INDEXATION", "MAIL_ENABLED", "SMTP_HOST", "INPI_PASSWORD", "SECRET_INTERNE", "ROBOT_ACTIF"]) {
    assert.ok(REGLAGES.includes(nom), nom);
    assert.notEqual(process.env[nom], undefined, `${nom} : Prisma ou Next iraient le lire dans .env`);
  }
  assert.ok(!REGLAGES.includes("DATABASE_URL"));
});

test("chaque service Render reçoit les réglages communs, et la nuit a le droit d’écrire", () => {
  const texte = readFileSync(path.join(RACINE, "render.yaml"), "utf8").replace(/^\s*#.*$/gm, "");
  const services = texte.split(/^ {2}- type: /m).slice(1);
  assert.equal(services.length, 4);
  // Sans APP_URL, rappels et contestations s'arrêtaient avant d'avoir rien fait.
  for (const s of services) assert.match(s, /- fromGroup: recours-reglages/, s.slice(0, 60));
  assert.match(texte.split("services:")[0], /key: APP_URL\s+value: https:\/\/recours-france\.fr/);
  const nuit = services.find((s) => s.includes("npm run nuit"))!;
  assert.match(nuit, /key: COLLECTE_ECRITURE\s+value: "oui"/);
  assert.doesNotMatch(texte, /key: \w*(PASSWORD|SECRET|_KEY|DATABASE_URL)\s+value:/, "aucun secret dans un fichier versionné");
});
