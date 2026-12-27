/** Une personne et Google passent devant les robots qui ramassent des pages, et robots.txt ferme les formulaires à ces derniers seulement. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import robots from "../src/app/robots";
import { MOTEURS, allure, demandeUnePage, reconnaitre } from "../src/lib/lecteurs";
import { AGENT, lireRobots } from "../src/lib/robot/robots-txt";

const FICHE = "/entreprises/pneus-exemple-327125878";
const demande = (agent: string | undefined, adresse = "203.0.113.7", url = FICHE) => ({ method: "GET", url, headers: { "user-agent": agent, "x-forwarded-for": adresse } });
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

test("chacun est reconnu à son nom", () => {
  const de = reconnaitre();
  for (const [agent, attendu] of [
    [CHROME, "visiteur"],
    ["Mozilla/5.0 (Linux; Android 13; CUBOT X70) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36", "visiteur"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "visiteur"],
    ["Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)", "visiteur"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot", "visiteur"],
    [undefined, "visiteur"],
    ["AdsBot-Google (+http://www.google.com/adsbot.html)", "moteur"],
    ["Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) Chrome/158.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "moteur"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0 Safari/537.36", "moteur"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)", "moteur"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", "robot"],
    ["Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", "robot"],
    ["Mozilla/5.0 (Macintosh) Chrome/159.0 Safari/537.36 (compatible; meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))", "robot"],
    ["Mozilla/5.0 (Linux; Android 7.0;) Mobile Safari/537.36 (compatible; PetalBot;+https://webmaster.petalsearch.com/site/petalbot)", "robot"],
    ["Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com) Chrome/70.0.0.0 Safari/537.36", "robot"],
    ["python-requests/2.32", "robot"],
  ] as const) assert.equal(de(demande(agent)), attendu, agent);
});

test("un robot qui ne se présente pas est reconnu à son allure, et retrouve sa place quand il se calme", () => {
  let maintenant = 0;
  const de = reconnaitre(allure(60, () => maintenant));
  const lire = (n: number, adresse: string, agent = CHROME, url = FICHE) => Array.from({ length: n }, () => de(demande(agent, adresse, url)));
  assert.deepEqual(new Set(lire(60, "203.0.113.7")), new Set(["visiteur"]));
  assert.deepEqual(lire(1, "203.0.113.7"), ["presse"]);
  // Les autres adresses n'en savent rien, et ce que le navigateur va chercher tout seul ne compte pas.
  assert.deepEqual(lire(1, "203.0.113.8"), ["visiteur"]);
  assert.deepEqual(new Set(lire(200, "203.0.113.9", CHROME, "/_next/image?url=x")), new Set(["visiteur"]));
  assert.equal(de({ ...demande(CHROME, "203.0.113.9"), headers: { ...demande(CHROME, "203.0.113.9").headers, rsc: "1" } }), "visiteur");
  // Google garde son rang, même pressé.
  assert.deepEqual(new Set(lire(200, "66.249.66.10", "Googlebot/2.1")), new Set(["moteur"]));
  maintenant = 60_000;
  assert.deepEqual(lire(1, "203.0.113.7"), ["presse"]);
  maintenant = 120_000;
  assert.deepEqual(lire(1, "203.0.113.7"), ["visiteur"]);
  // Une adresse interne ou absente ne désigne personne : tout le monde s'y retrouverait.
  assert.deepEqual(new Set([...lire(200, "10.0.0.1"), ...lire(200, "")]), new Set(["visiteur"]));
});

test("un relais de l'hébergeur, partagé par tout le monde, n'est jamais pris pour un robot", () => {
  const de = reconnaitre(allure(5, () => 0));
  const par = (n: number, entetes: Record<string, string>) => de({ method: "GET", url: FICHE, headers: { "user-agent": CHROME, "x-forwarded-for": `203.0.113.${n}, 172.71.0.1, 198.51.100.1, 198.51.100.2, 10.0.0.1`, ...entetes } });
  assert.deepEqual(new Set(Array.from({ length: 200 }, (_, n) => par(n, {}))), new Set(["visiteur"]));
  // L'adresse garantie par l'hébergeur l'emporte sur ce que le demandeur écrit.
  assert.deepEqual(Array.from({ length: 7 }, (_, n) => par(n, { "cf-connecting-ip": "192.0.2.9" })).slice(-2), ["presse", "presse"]);
});

test("une foule d'adresses ne remplit pas la mémoire", () => {
  const pressee = allure(1, () => 0, 3);
  for (const a of ["a", "b", "c", "d", "e"]) assert.equal(pressee(a), false);
  assert.deepEqual(["a", "d", "d"].map(pressee), [true, false, false]);
});

test("une page n'est ni un fichier, ni un appel de l'application", () => {
  const page = (url: string, method = "GET") => demandeUnePage({ method, url, headers: {} });
  assert.deepEqual(["/", FICHE, `${FICHE}?page=2`, "/signaler/autre?q=a.fr"].map((u) => page(u)), [true, true, true, true]);
  assert.deepEqual(["/api/vue", "/_next/static/x.js", "/logo.png", "/sitemap-index.xml"].map((u) => page(u)), [false, false, false, false]);
  assert.equal(page(FICHE, "POST"), false);
});

/** Les règles qui s'appliquent au robot de ce nom, lues comme lui les lit. */
const pour = (nom: string) => lireRobots(resolveRobots(robots()).replace(new RegExp(`^(User-Agent: )${nom.replace("*", "\\*")}$`, "im"), `$1${AGENT}`));
const PUBLIQUES = ["/", FICHE, `${FICHE}/dossiers`, `${FICHE}/avis`, "/boutiques/exemple-fr", "/boutiques", "/annuaire/travaux/69-rhone/lyon", "/aide/livraison", "/signaler", "/sitemap-index.xml"];
const PRIVEES = ["/admin", "/mon-espace/dossier/x", "/signaler/confirmation/x", "/api/justificatifs/x"];
const FORMULAIRES = ["/signaler/pneus-exemple-327125878?motif=SAV", "/signaler/autre", "/boutiques/exemple-fr/signaler", "/boutiques/exemple-fr/signaler?motif=SAV", "/boutiques/exemple-fr/signaler-une-erreur", ...["signaler-une-erreur", "suivre", "contester", "revendiquer"].map((x) => `${FICHE}/${x}`)];

test("robots.txt : rien ne change pour les moteurs de recherche", () => {
  for (const m of MOTEURS) {
    const r = pour(m);
    for (const c of [...PUBLIQUES, ...FORMULAIRES]) assert.equal(r.autorise(c), true, `${m} ${c}`);
    for (const c of PRIVEES) assert.equal(r.autorise(c), false, `${m} ${c}`);
    assert.equal(r.delaiMs, null, m);
  }
});

test("robots.txt : les autres robots lisent les fiches sans se presser, pas les formulaires", () => {
  const r = pour("*");
  for (const c of PUBLIQUES) assert.equal(r.autorise(c), true, c);
  for (const c of [...PRIVEES, ...FORMULAIRES]) assert.equal(r.autorise(c), false, c);
  assert.equal(r.delaiMs, 2_000);
});
