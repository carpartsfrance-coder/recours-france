/** Un jour d'affluence : peu de pages à la fois, et personne ne perd sa place ni n'en garde une pour rien. */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer, get, type ClientRequest, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { guichet, porte, reglerLesEntrees } from "../src/lib/affluence";

const attendre = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
/** Ce que le site est en train de préparer, dans l'ordre d'arrivée. */
const enCours = new Map<string, ServerResponse>();
const vues: string[] = [];
const contexte = new AsyncLocalStorage<string>();
const contextes: (string | undefined)[] = [];
/** Combien de visiteurs étaient entrés quand chaque page a commencé. */
let entres = 0;
const entresAlors: number[] = [];
const serveur = createServer((q, r) => {
  contextes.push(contexte.getStore());
  contexte.enterWith(q.url!);
  vues.push(q.url!); enCours.set(q.url!, r); entresAlors.push(entres);
  r.on("close", () => enCours.delete(q.url!));
  // Comme une vraie page : elle finit d'elle-même, dans son propre contexte.
  if (q.url!.startsWith("/seule")) setTimeout(() => r.end("ok"), 20);
  // Une page qui se calcule : tant qu'elle travaille, Node ne fait rien d'autre.
  if (q.url!.startsWith("/lourde")) { const fin = performance.now() + 15; while (performance.now() < fin); r.end("ok"); }
}).on("connection", () => { entres++; });
const finir = (chemin: string) => { enCours.get(chemin)!.end("ok"); };
let port = 0;
const demander = (chemin: string, agent?: string) => {
  let q!: ClientRequest;
  const reponse = new Promise<{ statut: number | "partie"; revenir?: string; texte: string }>((rendre) => {
    q = get({ port, host: "127.0.0.1", path: chemin, agent: false, headers: agent ? { "user-agent": agent } : {} }, (r) => { let texte = ""; r.setEncoding("utf8").on("data", (x) => { texte += x; }).on("end", () => rendre({ statut: r.statusCode!, revenir: r.headers["retry-after"], texte })); });
    q.on("error", () => rendre({ statut: "partie", texte: "" }));
  });
  return { reponse, partir: () => q.destroy() };
};
/** Attend que le serveur ait vu passer `n` demandes, ou renonce. */
const jusqua = async (vrai: () => boolean) => { for (let i = 0; i < 100 && !vrai(); i++) await attendre(5); };

before(async () => {
  Object.assign(globalThis, { __pagePrete: (c: string) => c.startsWith("/prete") });
  reglerLesEntrees(2, { occupationMs: 300, attenteMs: 900, longueur: 4 }, 1);
  await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
  port = (serveur.address() as AddressInfo).port;
});
beforeEach(() => { vues.length = 0; contextes.length = 0; entres = 0; entresAlors.length = 0; });
after(() => serveur.close());

test("deux pages à la fois, les autres dans l'ordre", async () => {
  const d = [];
  for (const c of ["/a", "/b", "/c", "/d"]) { d.push(demander(c)); await attendre(15); }
  assert.deepEqual(vues, ["/a", "/b"]);
  finir("/b"); await jusqua(() => vues.length === 3);
  assert.deepEqual(vues, ["/a", "/b", "/c"]);
  finir("/a"); finir("/c"); await jusqua(() => vues.length === 4);
  finir("/d");
  assert.deepEqual((await Promise.all(d.map((x) => x.reponse))).map((x) => x.statut), [200, 200, 200, 200]);
});

test("la page servie à son tour n'hérite de rien de celle qui lui laisse la place", async () => {
  const r = await Promise.all(Array.from({ length: 6 }, (_, i) => demander(`/seule-${i}`).reponse));
  assert.deepEqual(r.map((x) => x.statut), Array(6).fill(200));
  assert.deepEqual(contextes, Array(6).fill(undefined));
});

test("une page déjà prête, la sonde et un retrait ne font pas la queue derrière les pages à préparer", async () => {
  const longues = ["/a", "/b"].map((c) => demander(c)); await jusqua(() => vues.length === 2);
  const derriere = demander("/c"); await attendre(15);
  const passe = ["/prete?utm_source=x", "/api/vivant", "/api/interne/purger", "/_next/static/x.js"].map((c) => demander(c));
  await jusqua(() => vues.length === 6);
  assert.deepEqual([...vues].sort(), ["/_next/static/x.js", "/a", "/api/interne/purger", "/api/vivant", "/b", "/prete?utm_source=x"]);
  for (const c of [...enCours.keys()]) finir(c);
  await jusqua(() => vues.includes("/c")); finir("/c");
  for (const x of [...longues, ...passe, derriere]) assert.equal((await x.reponse).statut, 200);
});

test("celui qui s'en va libère la file, et sa page n'est jamais préparée", async () => {
  const [a, b] = ["/a", "/b"].map((c) => demander(c)); await jusqua(() => vues.length === 2);
  const parti = demander("/parti"); await attendre(15);
  const reste = demander("/reste"); await attendre(15);
  parti.partir(); await parti.reponse;
  finir("/a"); await jusqua(() => vues.length === 3);
  assert.deepEqual(vues, ["/a", "/b", "/reste"]);
  // Celui qui s'en va pendant la préparation rend sa place aussi.
  b.partir(); await b.reponse;
  const suivant = demander("/suivant"); await jusqua(() => vues.includes("/suivant"));
  finir("/reste"); finir("/suivant");
  assert.deepEqual([(await a.reponse).statut, (await reste.reponse).statut, (await suivant.reponse).statut], [200, 200, 200]);
});

test("une page qui n'en finit pas rend sa place : une base en panne ne ferme pas le site", async () => {
  const bloquees = ["/x", "/y"].map((c) => demander(c)); await jusqua(() => vues.length === 2);
  const c = demander("/c"); await attendre(100);
  assert.equal(vues.length, 2);
  await jusqua(() => vues.length === 3); finir("/c");
  assert.equal((await c.reponse).statut, 200);
  // Finies plus tard, elles ne rendent pas leur place deux fois.
  finir("/x"); finir("/y"); await Promise.all(bloquees.map((x) => x.reponse));
  const d = ["/1", "/2", "/3"].map((c) => demander(c)); await jusqua(() => vues.length === 5); await attendre(30);
  assert.equal(vues.length, 5);
  for (const n of ["/1", "/2"]) if (enCours.has(n)) finir(n);
  await jusqua(() => vues.length === 6); for (const n of [...enCours.keys()]) finir(n);
  for (const x of d) assert.equal((await x.reponse).statut, 200);
});

test("file pleine, ou attente trop longue : on dit quand repasser", async () => {
  const devant = ["/a", "/b"].map((c) => demander(c)); await jusqua(() => vues.length === 2);
  const file = ["/1", "/2", "/3", "/4"].map((c) => demander(c)); await attendre(30);
  const trop = await demander("/5").reponse;
  assert.deepEqual([trop.statut, trop.revenir], [503, "120"]);
  assert.match(trop.texte, /Réessayez dans une minute/);
  for (const c of ["/a", "/b"]) finir(c);
  await Promise.all(devant.map((x) => x.reponse));
  const finisseur = setInterval(() => { for (const c of [...enCours.keys()]) finir(c); }, 5);
  for (const x of file) assert.equal((await x.reponse).statut, 200);
  clearInterval(finisseur);

  // Seul au guichet, sans personne qui finisse : le délai est tenu.
  const g = guichet({ places: 1, occupationMs: 1_000, attenteMs: 60, longueur: 9 });
  const reponse = () => ({ once() { return this; }, off() { return this; } }) as unknown as ServerResponse;
  const suite: string[] = [];
  g.entrer(reponse(), () => suite.push("servie"), () => suite.push("refusée"));
  g.entrer(reponse(), () => suite.push("servie aussi"), () => suite.push("refusée"));
  assert.deepEqual(g.etat(), { occupees: 1, attendent: 1 });
  await attendre(120);
  assert.deepEqual(suite, ["servie", "refusée"]);
  assert.deepEqual(g.etat(), { occupees: 1, attendent: 0 });
});

test("les robots attendent entre eux : une personne et Google passent devant", async () => {
  const robot = "Mozilla/5.0 (compatible; PerplexityBot/1.0)";
  const robots = [];
  for (const c of ["/r1", "/r2", "/r3", "/r4", "/r5"]) { robots.push(demander(c, robot)); await attendre(15); }
  assert.deepEqual(vues, ["/r1"]);
  const personne = demander("/personne"); const google = demander("/google", "Googlebot/2.1");
  const consignes = demander("/robots.txt", robot);
  await jusqua(() => vues.length === 4);
  assert.deepEqual([...vues].sort(), ["/google", "/personne", "/r1", "/robots.txt"]);
  // Le robot de trop apprend qu'il doit ralentir ; une page déjà prête, elle, part tout de suite.
  const trop = await demander("/r6", robot).reponse;
  assert.deepEqual([trop.statut, trop.revenir], [429, "120"]);
  const prete = demander("/prete", robot); await jusqua(() => vues.includes("/prete"));
  for (const c of ["/personne", "/google", "/robots.txt", "/prete"]) finir(c);
  for (const x of [personne, google, consignes, prete]) assert.equal((await x.reponse).statut, 200);
  const finisseur = setInterval(() => { for (const c of [...enCours.keys()]) finir(c); }, 5);
  for (const x of robots) assert.equal((await x.reponse).statut, 200);
  clearInterval(finisseur);
  assert.deepEqual(vues.filter((c) => c.startsWith("/r") && c !== "/robots.txt"), ["/r1", "/r2", "/r3", "/r4", "/r5"]);
});

test("la foule entre avant que la première page commence : personne n'attend dehors", async () => {
  // Quatre servis ou en file au plus : les autres apprennent tout de suite qu'il faut repasser.
  const r = await Promise.all(Array.from({ length: 40 }, (_, i) => demander(`/lourde-${i}`).reponse));
  assert.equal(entresAlors[0], 40);
  assert.deepEqual([r.filter((x) => x.statut === 200).length, r.filter((x) => x.statut === 503).length], [6, 34]);
});

test("une foule qui ne tarit pas ne retient pas les pages plus que de raison", async () => {
  const p = porte(60);
  const arrivees = setInterval(() => p.entrer(), 0);
  let encore = true;
  const sansFin = () => { p.entrer(); if (encore) setImmediate(sansFin); };
  sansFin();
  const debut = performance.now();
  const ordre: string[] = [];
  await new Promise<void>((fait) => { p.puis(() => ordre.push("a")); p.puis(() => { ordre.push("b"); fait(); }); });
  const attendu = performance.now() - debut;
  encore = false; clearInterval(arrivees);
  assert.deepEqual(ordre, ["a", "b"]);
  assert.ok(attendu >= 55 && attendu < 400, `${attendu} ms`);
  // La foule passée, la page suivante part aussitôt.
  await attendre(5);
  const calme = performance.now();
  await new Promise<void>((fait) => p.puis(fait));
  assert.ok(performance.now() - calme < 40);
});
