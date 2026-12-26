/**
 * La démonstration de bout en bout, jouée à chaque passage des essais.
 *
 * `npm run demo` raconte la même chose à l'écran. Ici, un seul contrôle en échec
 * suffit à faire échouer la suite : une journée de nouveautés ne doit toucher que
 * ce qu'elle concerne, se rejouer sans effet, et s'annuler.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { dossier } from "./aide/fichiers";

let base: BaseEssai;
before(async () => {
  base = await baseNeuve();
  // `src/lib/db.ts` lit l'adresse à son premier chargement : elle se choisit avant.
  process.env.DATABASE_URL = base.url;
  process.env.REGLE_INDEXATION = "services";
  delete process.env.SECRET_INTERNE;
});
after(async () => {
  delete process.env.REGLE_INDEXATION;
  await (await import("../src/lib/db")).prisma.$disconnect();
  await base.fermer();
});

test("de la source au plan de site : seul le nécessaire change, le rejeu ne fait rien, le retour arrière tient", { timeout: 180_000 }, async () => {
  const { demontrer } = await import("../scripts/essais/bout-en-bout");
  const sortie = path.join(dossier(), "demonstration");
  const controles = await demontrer(base.prisma, { sortie });
  assert.deepEqual(controles.filter((c) => !c.ok), []);
  assert.ok(controles.length >= 25, `${controles.length} contrôles seulement`);

  // Les pages gardées se relisent : avant, après, plan de site.
  for (const quand of ["avant", "apres"]) {
    assert.match(readFileSync(path.join(sortie, quand, "boutiques_lilas-exemple-fr.html"), "utf8"), quand === "avant" ? /MAISON DES LILAS EXEMPLE/ : /LILAS REPRISE EXEMPLE/);
    assert.ok(readdirSync(path.join(sortie, quand, "plan")).includes("sitemap-index.xml"));
  }
  assert.ok(!existsSync(path.join(sortie, "avant", "entreprises_lilas-reprise-exemple-000001305.html")));
  rmSync(sortie, { recursive: true, force: true });
});
