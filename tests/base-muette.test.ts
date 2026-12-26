/** La base se tait sans raccrocher : personne n'attend sans fin, et le site repart seul. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ouvrirRelais, type Relais } from "../scripts/mesure/relais";
import { attendreLaBase, BaseMuette, entendreLaBase, estPanneBase } from "../src/lib/indisponibilite";
import { baseNeuve, type BaseEssai } from "./aide/base";

let base: BaseEssai;
let relais: Relais;
before(async () => { base = await baseNeuve(); relais = await ouvrirRelais(new URL(base.url)); });
after(async () => { await relais.fermer(); await base.fermer(); });

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Ce que devient une demande, et en combien de temps ; « pendue » si elle n'a pas répondu en huit secondes. */
const suivre = async (demande: () => Promise<unknown>) => {
  const debut = performance.now();
  const fin = await Promise.race([demande().then(() => "lue", (e: unknown) => (estPanneBase(e) ? "panne" : `autre erreur : ${String(e)}`)), new Promise<string>((r) => { setTimeout(() => r("pendue"), 8_000).unref(); })]);
  return { fin, ms: performance.now() - debut };
};

test("neuf connexions muettes ne figent pas le site : tous sont prévenus vite, et tout repart au retour de la base", async () => {
  // Le site, avec un délai court : quatre dixièmes de seconde par requête, donc une seconde et demie de silence.
  Object.assign(process.env, { BASE_ESSAI_URL: base.url, DATABASE_URL: relais.url, NEXT_RUNTIME: "nodejs", DELAI_REQUETE_MS: "400" });
  const { prisma } = await import("../src/lib/db");
  await Promise.all(Array.from({ length: 12 }, () => prisma.$queryRawUnsafe("SELECT pg_sleep(0.1)::text")));
  const avant = Reflect.get(globalThis, "__clientDeLaBase");

  // Une transaction déjà ouverte quand la base se tait : même la refermer resterait sans réponse.
  const options = { maxWait: 1_000, timeout: 1_000 };
  let silence!: () => void;
  const muette = new Promise<void>((r) => { silence = r; });
  let ouverte!: () => void;
  const commencee = new Promise<void>((r) => { ouverte = r; });
  const transaction = suivre(() => prisma.$transaction(async (tx) => { await tx.journalAction.count(); ouverte(); await muette; await tx.revendication.count(); }, options));
  await commencee;

  await relais.passer("muette");
  silence();
  const pendant = await Promise.all([
    transaction,
    // Jamais posées sur ces connexions : Prisma n'applique aucun délai à leur préparation.
    ...Array.from({ length: 12 }, () => suivre(() => prisma.entreprise.count())),
    suivre(() => prisma.lot.findMany()),
    suivre(() => prisma.journalAction.create({ data: { acteur: "essai", action: "essai", cible: "essai" } as never })),
    suivre(() => prisma.$transaction(async (tx) => { await tx.lot.count(); }, options)),
    suivre(() => prisma.$transaction([prisma.lot.count(), prisma.boutique.count()])),
  ]);
  assert.deepEqual([...new Set(pendant.map((x) => x.fin))], ["panne"]);
  assert.ok(Math.max(...pendant.map((x) => x.ms)) < 6_000, `au pire ${Math.round(Math.max(...pendant.map((x) => x.ms)))} ms`);
  assert.notEqual(Reflect.get(globalThis, "__clientDeLaBase"), avant, "les connexions muettes ne servent plus");

  await relais.passer("normale");
  const apres = await Promise.all(Array.from({ length: 20 }, () => suivre(() => prisma.entreprise.count())));
  assert.deepEqual([...new Set(apres.map((x) => x.fin))], ["lue"], "aucune connexion n’est restée prise");
  await prisma.$disconnect();
});

test("une longue attente n’est pas un silence tant que la base répond à d’autres", async () => {
  let renonce = 0;
  const options = { silenceMs: 100, auPlusMs: 700, renoncer: () => { renonce++; } };
  const signes = setInterval(entendreLaBase, 30);
  assert.equal(await attendreLaBase(pause(400).then(() => "lue"), options), "lue");
  assert.equal(renonce, 0);
  // Sa connexion est seule à être morte : on ne l'attend pas pour autant toute la journée.
  await assert.rejects(attendreLaBase(new Promise(() => {}), options), BaseMuette);
  assert.equal(renonce, 1);
  clearInterval(signes);
  // Plus un signe : on renonce aussitôt, et une réponse arrivée trop tard ne change rien.
  const debut = performance.now();
  await assert.rejects(attendreLaBase(pause(300).then(() => { throw new Error("trop tard"); }), options), BaseMuette);
  assert.ok(performance.now() - debut < 250);
  await pause(250);
  await assert.rejects(attendreLaBase(Promise.reject(new RangeError("autre chose")), options), RangeError, "une vraie erreur passe telle quelle");
});
