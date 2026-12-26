import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import { REESSAYER_APRES_S, borner, estPanneBase, installerReponse503, oublierPanne, signalerPanne } from "../src/lib/indisponibilite";
import { jsonPourBalise } from "../src/lib/json-balise";
import { aSonTour, lireSaisie } from "../src/lib/recherche";
import { famillesPour } from "../src/lib/tunnel-refonte";
import { familleActeur } from "../src/lib/referentiels/familles";

async function repondre(statut: number): Promise<{ statut: number; reessayer: string | null }> {
  const serveur: Server = createServer((_, r) => { r.writeHead(statut, { "content-type": "text/html" }); r.end("…"); });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  const { port } = serveur.address() as { port: number };
  const r = await fetch(`http://127.0.0.1:${port}/`);
  await r.text();
  await new Promise((ok) => serveur.close(ok));
  return { statut: r.status, reessayer: r.headers.get("retry-after") };
}

test("une base en panne répond 503 avec un délai ; une page fautive reste en 500", async () => {
  installerReponse503();
  oublierPanne();
  assert.deepEqual(await repondre(500), { statut: 500, reessayer: null });
  signalerPanne();
  assert.deepEqual(await repondre(500), { statut: 503, reessayer: String(REESSAYER_APRES_S) });
  assert.deepEqual(await repondre(404), { statut: 404, reessayer: null }, "une panne ne transforme pas un 404");
  oublierPanne();
  assert.equal((await repondre(500)).statut, 500);
});

test("seules les erreurs de connexion et de délai comptent comme une panne", () => {
  assert.ok(estPanneBase({ code: "P1001" }));
  assert.ok(estPanneBase({ code: "P2010", meta: { code: "57014" } }));
  assert.ok(estPanneBase({ name: "PrismaClientInitializationError" }));
  assert.ok(estPanneBase({ code: "P2010", meta: { code: "N/A", message: "Timed out during query execution." } }), "une base muette");
  assert.ok(!estPanneBase({ code: "P2010", meta: { code: "N/A", message: "Failed to deserialize column" } }));
  assert.ok(!estPanneBase({ code: "P2002" }), "un doublon n'est pas une panne");
  assert.ok(!estPanneBase({ code: "P2010", meta: { code: "42P01" } }), "une table absente est un défaut de code");
  assert.ok(!estPanneBase(null));
});

test("une requête du site est bornée des deux côtés, sans écraser un réglage voulu", () => {
  const u = new URL(borner("postgresql://u:p@h:5432/b?schema=public", 10_000)!);
  assert.equal(u.searchParams.get("options"), "-c statement_timeout=10000");
  assert.equal(u.searchParams.get("socket_timeout"), "15", "une base qui se tait rend la connexion");
  assert.equal(u.searchParams.get("schema"), "public");
  assert.equal(new URL(borner("postgresql://h/b?socket_timeout=60", 10_000)!).searchParams.get("socket_timeout"), "60");
  const tache = new URL(borner("postgresql://h/b", 0)!);
  assert.deepEqual([...tache.searchParams], [["options", "-c statement_timeout=0"], ["pool_timeout", "60"]], "une tâche de fond lève la limite de la base, et attend son tour une minute");
  assert.equal(new URL(borner("postgresql://h/b?pool_timeout=5", 0)!).searchParams.get("pool_timeout"), "5");
  assert.equal(borner("illisible", 10_000), "illisible");
});

test("un nom d'entreprise ne peut pas fermer la balise des données structurées", () => {
  const s = jsonPourBalise({ nom: "</script><script>alert(1)</script>", t: "A & B" });
  assert.doesNotMatch(s, /[<>&]/);
  assert.equal(JSON.parse(s).nom, "</script><script>alert(1)</script>");
});

test("la saisie désigne un SIREN, un SIRET, un site ou un nom", () => {
  assert.deepEqual(lireSaisie("055 800 296"), { siren: "055800296" });
  assert.deepEqual(lireSaisie("05580029600017"), { siren: "055800296" });
  for (const v of ["", "ab", "   ", "...", "&&& !"]) assert.equal(lireSaisie(v), null, v);
  assert.deepEqual(lireSaisie("www.allopneus.com"), { nom: "www.allopneus.com", domaine: "allopneus.com" });
  assert.deepEqual(lireSaisie("7night"), { nom: "7night", domaine: null });
});

test("trois recherches larges à la fois : les autres attendent leur tour, sans attendre sans fin", async () => {
  let [ensemble, maximum] = [0, 0];
  const large = async () => { maximum = Math.max(maximum, ++ensemble); await new Promise((r) => setTimeout(r, 30)); ensemble--; return "fait"; };
  assert.deepEqual(await Promise.all(Array.from({ length: 10 }, () => aSonTour(large))), Array(10).fill("fait"));
  assert.equal(maximum, 3);
  // Une recherche en échec rend sa place ; celle qui a trop attendu renonce sans la prendre.
  const longue = () => new Promise<string>((r) => setTimeout(() => r("fait"), 120));
  const [a, b, c, d, e] = await Promise.all([aSonTour(longue), aSonTour(longue), aSonTour(async () => { await longue(); throw new Error("panne"); }).catch(() => "échec"), aSonTour(large, 20), aSonTour(large, 1_000)]);
  assert.deepEqual([a, b, c, d, e], ["fait", "fait", "échec", null, "fait"]);
  maximum = 0;
  await Promise.all(Array.from({ length: 6 }, () => aSonTour(large)));
  assert.equal(maximum, 3, "aucune place perdue, aucune en trop");
});

test("un vendeur de pneus ouvre sur un achat, un garage sur une prestation", () => {
  assert.equal(famillesPour(familleActeur({ naf: "45.32Z" }))[0].cle, "achat");
  assert.equal(famillesPour(familleActeur({ naf: "45.20A" }))[0].cle, "prestation");
  assert.equal(famillesPour(familleActeur({ naf: "61.20Z" }))[0].cle, "contrat");
});
