/** Compter sans suivre personne, reconnaître le vrai Googlebot, et ne rien perdre quand la base tombe. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { adressesDe, compter, ecrireComptages, estGooglebot, noterGeste, noterReponse, observerLeServeur, type Dns } from "../src/lib/mesure/comptages";
import { etatTechnique } from "../src/lib/mesure/conduire";
import { baseNeuve, type BaseEssai } from "./aide/base";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());
beforeEach(async () => { await ecrireComptages(base.prisma, muet); await base.prisma.$executeRawUnsafe(`TRUNCATE "EvenementAgrege", "PassageRobot", "FichePublique", "Essai" CASCADE`); });

const LE = new Date("2026-12-20T08:00:00Z");
const VRAIE = "66.249.66.1";
const FAUSSE = "203.0.113.9";
const erreur = (code: string) => Object.assign(new Error(code), { code });
/** Le vrai robot a un nom de Google dans les deux sens. Le faux a écrit ce nom chez lui, mais Google ne le confirme pas. */
const annuaire: Dns = {
  reverse: async (ip) => { if (ip === VRAIE) return ["crawl-66-249-66-1.googlebot.com"]; if (ip === FAUSSE) return ["crawl-203-0-113-9.googlebot.com"]; throw erreur("ENOTFOUND"); },
  adresses: async (nom) => (nom === "crawl-66-249-66-1.googlebot.com" ? [VRAIE] : ["198.51.100.1"]),
};
const muet: Dns = { reverse: async () => { throw erreur("ENOTFOUND"); }, adresses: async () => [] };
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const servir = (url: string, plus: { statut?: number; ms?: number; ip?: string; agent?: string; entetes?: Record<string, string>; methode?: string; le?: Date } = {}) =>
  noterReponse({ methode: plus.methode ?? "GET", url, statut: plus.statut ?? 200, ms: plus.ms ?? 40, le: plus.le ?? LE, entetes: { "user-agent": plus.agent ?? "Mozilla/5.0", ...(plus.ip ? { "x-forwarded-for": plus.ip } : {}), ...plus.entetes } });
/** Tous jours confondus. */
const comptes = async () => {
  const c: Record<string, number> = {};
  for (const e of await base.prisma.evenementAgrege.findMany()) { const k = [e.nom, e.famille, e.detail, e.groupe].filter(Boolean).join(" "); c[k] = (c[k] ?? 0) + Number(e.nombre); }
  return c;
};

test("les pages sont comptées par genre, ni les images, ni la navigation interne, ni les espaces privés", async () => {
  servir("/entreprises/a-327125878"); servir("/entreprises/b-327125879", { statut: 500 }); servir("/entreprises/b-327125879", { statut: 503 }); servir("/boutiques/a-fr", { statut: 404 }); servir("/sitemap-guides.xml"); servir("/");
  for (const u of ["/_next/static/x.js", "/logo.png", "/api/vue", "/admin/mesure", "/mon-espace/dossier/jeton-secret", "/ne-plus-suivre/jeton-secret", "//autre.example/x"]) servir(u);
  servir("/entreprises/a-327125878", { entetes: { rsc: "1" } }); servir("/entreprises/a-327125878", { methode: "POST" });
  await ecrireComptages(base.prisma, muet);
  assert.deepEqual(await comptes(), { "page entreprise 200": 1, "page entreprise 5xx": 2, "page boutique 404": 1, "page plan 200": 1, "page accueil 200": 1, "duree entreprise 50": 1, "duree plan 50": 1, "duree accueil 50": 1 });
});

test("la durée où tombent 95 % des pages, et la part d’erreurs", async () => {
  for (let i = 0; i < 94; i++) servir("/", { ms: 40 });
  for (let i = 0; i < 4; i++) servir("/", { ms: 450 });
  for (let i = 0; i < 2; i++) servir("/", { ms: 9_000 });
  servir("/", { statut: 503 });
  await ecrireComptages(base.prisma, muet);
  assert.deepEqual(await etatTechnique(base.prisma, LE, LE), { pages: 101, erreurs: 1, p95: 500, jours: 1 });
  assert.deepEqual(await etatTechnique(base.prisma, new Date("2026-12-01"), new Date("2026-12-02")), { pages: 0, erreurs: 0, p95: null, jours: 0 });
});

test("se dire Googlebot ne suffit pas", async () => {
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE });
  servir("/entreprises/b-327125879", { agent: GOOGLEBOT, ip: FAUSSE });
  servir("/entreprises/c-327125870", { agent: GOOGLEBOT });
  servir("/entreprises/d-327125871", { ip: VRAIE });
  await ecrireComptages(base.prisma, annuaire);
  const c = await comptes();
  assert.deepEqual([c["googlebot entreprise 200"], c["googlebot-non-verifie entreprise 200"]], [1, 2]);
  assert.deepEqual((await base.prisma.passageRobot.findMany()).map((p) => [p.chemin, p.nombre, p.statut]), [["/entreprises/a-327125878", 1, 200]]);
});

test("une adresse IP écrite par le demandeur ne trompe pas : la dernière est celle de l’hébergeur", async () => {
  assert.deepEqual(adressesDe({ "x-forwarded-for": `${VRAIE}, 1.1.1.1, 2.2.2.2, 3.3.3.3, 10.0.0.4` }), ["2.2.2.2", "3.3.3.3"], "trois au plus, sans les privées");
  assert.deepEqual(adressesDe({ "x-forwarded-for": "::ffff:66.249.66.1, fd00::1, n-importe-quoi" }), [VRAIE]);
  assert.deepEqual(adressesDe({}), []);
});

test("un DNS en panne ne fait pas passer un vrai robot pour un faux", async () => {
  const ip = "66.249.66.77";
  let panne = true;
  const d: Dns = { reverse: async () => { if (panne) throw erreur("ETIMEOUT"); return ["crawl-66-249-66-77.googlebot.com"]; }, adresses: async () => [ip] };
  assert.equal(await estGooglebot(ip, d), false);
  panne = false;
  assert.equal(await estGooglebot(ip, d), true, "on redemande : une panne n’est pas une réponse");
  assert.equal(await estGooglebot(ip, muet), true, "la réponse est gardée");
});

test("aucune adresse, aucun navigateur, aucun texte n’est écrit en base", async () => {
  servir("/entreprises/a-327125878?q=mon+nom+et+mon+dossier", { agent: `${GOOGLEBOT} SIGNATURE-UNIQUE`, ip: VRAIE });
  servir("/signaler?email=camille@dossier.invalid", { ip: "198.51.100.77" });
  await ecrireComptages(base.prisma, annuaire);
  const tout = JSON.stringify([await base.prisma.evenementAgrege.findMany(), await base.prisma.passageRobot.findMany()], (_, v) => (typeof v === "bigint" ? Number(v) : v));
  for (const x of [VRAIE, "198.51.100.77", "SIGNATURE-UNIQUE", "camille", "mon+nom", "?"]) assert.ok(!tout.includes(x), x);
});

// ── Écrire ───────────────────────────────────────────────────────────────────

const essai = (departLe: Date | null) => base.prisma.essai.create({ data: { nom: "essai", graine: "x", reglages: {}, departLe, affectations: { create: [{ type: "ENTREPRISE", cle: "327125878", groupe: "B", grappe: "g", strate: "s", panel: true }] } } });
const publier = () => base.prisma.fichePublique.createMany({ data: ["327125878", "327125879"].map((cle, i) => ({ type: "ENTREPRISE" as const, cle, chemin: `/entreprises/${"ab"[i]}-${cle}`, etat: "INDEXABLE" as const, indexable: true, libelle: "x", libelleTri: "x", anneau: i, partition: i, empreinte: "x", modifieeLe: LE })) });

test("les écritures s’ajoutent, et le premier passage utile de l’essai est retenu", async () => {
  await publier();
  await essai(new Date("2026-12-18T08:00:00Z"));
  const heure = (h: number) => new Date(Date.UTC(2026, 11, 20, h));
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE, le: new Date("2026-12-17T08:00:00Z") });
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE, le: heure(4), statut: 503 });
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE, le: heure(9) });
  assert.equal((await ecrireComptages(base.prisma, annuaire)).passages, 3);
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE, le: heure(12) });
  await ecrireComptages(base.prisma, annuaire);
  const [p] = await base.prisma.passageRobot.findMany();
  assert.deepEqual([p.nombre, p.statut, p.premierLe.toISOString(), p.dernierLe.toISOString()], [4, 200, "2026-12-17T08:00:00.000Z", heure(12).toISOString()]);
  const [a] = await base.prisma.affectationEssai.findMany();
  assert.equal(a.premierPassageLe?.toISOString(), heure(9).toISOString(), "ni celui d’avant le départ, ni celui tombé sur une erreur");
  assert.equal((await comptes())["googlebot entreprise 200"], 3);
});

test("un contact ouvert est compté dans le groupe de la fiche, sans que la page le connaisse", async () => {
  await publier();
  await essai(LE);
  noterGeste("ENTREPRISE", "327125878", "telephone", LE); noterGeste("ENTREPRISE", "327125878", "telephone", LE); noterGeste("ENTREPRISE", "327125879", "formulaire", LE); noterGeste("ENTREPRISE", "999999999", "formulaire", LE);
  await ecrireComptages(base.prisma, muet);
  assert.deepEqual(await comptes(), { "geste entreprise telephone B": 2, "geste entreprise formulaire": 1 }, "une fiche inconnue ne compte pas");
});

test("base en panne : rien n’est perdu, et rien n’est compté deux fois", async () => {
  await publier();
  servir("/entreprises/a-327125878", { agent: GOOGLEBOT, ip: VRAIE });
  noterGeste("ENTREPRISE", "327125878", "telephone", LE);
  // La dernière écriture échoue : les premières de la même minute ne doivent pas rester.
  await base.prisma.$executeRawUnsafe(`ALTER TABLE "PassageRobot" RENAME TO "PassageRobotAbsent"`);
  try { await assert.rejects(ecrireComptages(base.prisma, annuaire)); } finally { await base.prisma.$executeRawUnsafe(`ALTER TABLE "PassageRobotAbsent" RENAME TO "PassageRobot"`); }
  assert.deepEqual(await comptes(), {}, "tout ou rien");
  servir("/entreprises/a-327125878");
  await ecrireComptages(base.prisma, annuaire);
  assert.deepEqual(await comptes(), { "page entreprise 200": 2, "duree entreprise 50": 2, "googlebot entreprise 200": 1, "geste entreprise telephone": 1 });
  assert.equal(await base.prisma.passageRobot.count(), 1);
  assert.deepEqual(await ecrireComptages(base.prisma, annuaire), { comptes: 0, passages: 0 });
});

test("un vrai serveur : la réponse partie est comptée, et une panne du comptage ne touche pas la visite", async () => {
  observerLeServeur(() => { throw new Error("base absente"); }, 20);
  const serveur = createServer((q, r) => { r.statusCode = q.url === "/boutiques/panne" ? 500 : 200; r.end("ok"); });
  await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
  const adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  try {
    for (const c of ["/boutiques/a-fr", "/boutiques/panne", "/logo.svg"]) assert.ok((await fetch(adresse + c)).status > 0);
    await new Promise((r) => setTimeout(r, 80));
    await ecrireComptages(base.prisma, muet);
    const c = await comptes();
    assert.deepEqual([c["page boutique 200"], c["page boutique 5xx"], c["page autre 200"]], [1, 1, undefined]);
  } finally { await new Promise((r) => serveur.close(r)); }
});

test("les compteurs ne débordent pas la mémoire", async () => {
  for (let i = 0; i < 25_000; i++) compter({ nom: "essai", famille: "x", detail: String(i) }, 1, LE);
  const { comptes: n } = await ecrireComptages(base.prisma, muet);
  assert.equal(n, 20_000);
});
