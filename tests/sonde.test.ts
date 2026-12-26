/** La sonde que lit l'hébergeur : elle ne fait redémarrer le site que si cela peut servir à quelque chose. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ouvrirRelais, type Relais } from "../scripts/mesure/relais";
import { baseNeuve, type BaseEssai } from "./aide/base";

let base: BaseEssai;
let relais: Relais;
before(async () => { base = await baseNeuve(); relais = await ouvrirRelais(new URL(base.url)); });
after(async () => { await relais.fermer(); await base.fermer(); });

test("une base tombée ne fait pas redémarrer un site qui a encore des pages à servir", async () => {
  Object.assign(process.env, { BASE_ESSAI_URL: base.url, DATABASE_URL: relais.url, NEXT_RUNTIME: "nodejs", DELAI_REQUETE_MS: "4000" });
  const { GET } = await import("../src/app/api/vivant/route");
  const { prisma } = await import("../src/lib/db");
  const sonder = async () => {
    const debut = performance.now();
    const r = await GET();
    const ms = performance.now() - debut;
    assert.ok(ms < 4_500, `l’hébergeur n’attend que cinq secondes : ${Math.round(ms)} ms`);
    return { statut: r.status, ...((await r.json()) as { etat: string; schema?: string; tables?: number; secondes?: number | null }) };
  };

  await relais.passer("coupée");
  assert.deepEqual(await sonder(), { statut: 503, etat: "base injoignable", secondes: null }, "une mise en ligne qui vise la mauvaise base ne remplace pas la bonne");

  await relais.passer("normale");
  const vive = await sonder();
  assert.deepEqual([vive.statut, vive.etat, vive.schema], [200, "vivant", "présent"]);
  assert.ok(vive.tables! > 40);

  await relais.passer("muette");
  const entendueIlYA = (secondes: number) => Object.assign(globalThis, { __baseEntendueLe: performance.now() - secondes * 1000 });
  assert.equal((await sonder()).etat, "vivant", "elle vient de répondre : on ne refait pas la queue");
  entendueIlYA(20);
  assert.deepEqual(await sonder(), { statut: 200, etat: "base injoignable", secondes: 20 }, "un redémarrage ne ramène pas la base, et fait perdre les pages gardées");
  entendueIlYA(31 * 60);
  assert.equal((await sonder()).statut, 503, "au bout d’une demi-heure, le dernier remède");

  await relais.passer("normale");
  for (let i = 0; i < 40 && (await sonder()).etat !== "vivant"; i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal((await sonder()).etat, "vivant", "elle repart seule");
  await prisma.$disconnect();
});
