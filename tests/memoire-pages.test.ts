/** La mémoire des pages : ce qu'on y range revient intact, la place est tenue, et effacer supprime vraiment. */
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

process.env.MEMOIRE_PAGES_MO = "1";
// Chargée après le réglage de sa place, comme le fait le serveur.
const MemoirePages = require("../src/lib/publication/memoire-pages.js") as typeof import("../src/lib/publication/memoire-pages.js");
const memoire = new MemoirePages();

const cle = (chemin: string) => `/route-cache/APP_PAGE/${"a".repeat(64)}/$${chemin}`;
const page = (chemin: string, html: string, status?: number) => ({
  kind: "APP_PAGE",
  html,
  rscData: Buffer.from(`rsc ${html}`),
  segmentData: new Map([["/_tree", Buffer.from("arbre")], ["/_index", Buffer.from("é œ ’ 🙂")]]),
  headers: { "x-next-cache-tags": `_N_T_/layout,_N_T_/entreprises/[slug]/page,_N_T_${chemin}`, vary: "rsc" },
  postponed: undefined,
  status,
});
const DUREE = { cacheControl: { revalidate: 21_600, expire: 86_400 } };
/** Un texte qui ne se comprime pas, pour remplir la place. */
const bruit = (n: number) => Array.from({ length: n }, () => Math.random().toString(36).slice(2)).join("");
const lire = async (chemin: string) => (await memoire.get(cle(chemin))) as { value: ReturnType<typeof page>; lastModified: number; cacheControl: unknown } | null;

/** Les effacements d'un essai ne doivent pas gêner le suivant : chacun se place une minute plus tard. */
let heure = Date.now();
const plusTard = (ms = 60_000) => {
  heure += ms;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: heure });
};

afterEach(async () => {
  mock.timers.reset();
  await memoire.revalidateTag(["_N_T_/layout"]);
  const { pages, octets } = MemoirePages.etat();
  assert.deepEqual({ pages, octets }, { pages: 0, octets: 0 }, "tout effacer rend toute la place");
});

test("une page revient telle qu’elle a été rangée, accents et morceaux compris", async () => {
  plusTard();
  const p = page("/entreprises/lilas", "<html>Société « Lilas » : l’été, 12 € 🙂</html>");
  await memoire.set(cle("/entreprises/lilas"), p, DUREE);
  const lue = await lire("/entreprises/lilas");
  assert.ok(lue);
  assert.equal(lue.value.html, p.html);
  assert.ok(Buffer.isBuffer(lue.value.rscData) && lue.value.rscData.equals(p.rscData));
  assert.deepEqual([...lue.value.segmentData].map(([k, b]) => [k, b.toString()]), [["/_tree", "arbre"], ["/_index", "é œ ’ 🙂"]]);
  assert.deepEqual(lue.value.headers, p.headers);
  assert.deepEqual(lue.cacheControl, DUREE.cacheControl);
  assert.equal(lue.lastModified, heure, "l’âge de la page sert à savoir quand la refaire");
  assert.equal(await lire("/entreprises/inconnue"), null);
});

test("la place est tenue : la page lue le moins récemment s’en va la première", async () => {
  plusTard();
  const chemins = Array.from({ length: 12 }, (_, i) => `/entreprises/s${i}`);
  for (const c of chemins) {
    await memoire.set(cle(c), page(c, bruit(20_000)), DUREE);
    await lire(chemins[0]);
    assert.ok(MemoirePages.etat().octets <= MemoirePages.etat().place, "jamais plus que la place prévue");
  }
  const { pages } = MemoirePages.etat();
  assert.ok(pages > 2 && pages < chemins.length, `${pages} pages gardées sur ${chemins.length}`);
  assert.ok(await lire(chemins[0]), "la plus lue est restée, bien qu’elle soit la plus ancienne");
  assert.equal(await lire(chemins[1]), null);
  assert.ok(await lire(chemins[11]));
});

test("effacer une fiche la supprime aussitôt, sans toucher aux autres", async () => {
  plusTard();
  for (const c of ["/entreprises/a", "/entreprises/b", "/boutiques/a"]) await memoire.set(cle(c), page(c, c), DUREE);
  await memoire.revalidateTag(["_N_T_/entreprises/a", "_N_T_/entreprises/jamais-vue"]);
  assert.equal(await lire("/entreprises/a"), null);
  assert.ok(await lire("/entreprises/b"));
  assert.ok(await lire("/boutiques/a"));
  assert.equal(MemoirePages.etat().pages, 2);
});

test("une page en préparation quand on l’efface n’est pas gardée ; préparée ensuite, elle l’est", async () => {
  plusTard();
  await memoire.revalidateTag("_N_T_/entreprises/a");
  plusTard(2_000);
  await memoire.set(cle("/entreprises/a"), page("/entreprises/a", "ancien contenu"), DUREE);
  assert.equal(await lire("/entreprises/a"), null);
  await memoire.set(cle("/entreprises/b"), page("/entreprises/b", "sa voisine"), DUREE);
  assert.ok(await lire("/entreprises/b"), "les autres pages ne sont pas concernées");
  plusTard(31_000);
  await memoire.set(cle("/entreprises/a"), page("/entreprises/a", "nouveau contenu"), DUREE);
  assert.equal((await lire("/entreprises/a"))?.value.html, "nouveau contenu");
});

test("effacée pendant qu’elle se range, la page n’est pas gardée non plus", async () => {
  plusTard();
  const rangement = memoire.set(cle("/entreprises/a"), page("/entreprises/a", bruit(20_000)), DUREE);
  await memoire.revalidateTag(["_N_T_/entreprises/a"]);
  await rangement;
  assert.equal(await lire("/entreprises/a"), null);
});

test("une adresse introuvable ne prend aucune place, et chasse la page qu’elle remplace", async () => {
  plusTard();
  await memoire.set(cle("/entreprises/a"), page("/entreprises/a", "ouverte"), DUREE);
  await memoire.set(cle("/entreprises/a"), page("/entreprises/a", "introuvable", 404), DUREE);
  assert.equal(await lire("/entreprises/a"), null);
  assert.equal(MemoirePages.etat().pages, 0);
  await memoire.set(cle("/_not-found"), page("/_not-found", "page générale", 404), DUREE);
  assert.ok(await lire("/_not-found"), "la page « introuvable » du site, elle, est unique et souvent demandée");
  await memoire.set(cle("/entreprises/a"), null, DUREE);
  await memoire.set("reponse", { kind: "FETCH", data: {} }, {});
  assert.equal(MemoirePages.etat().pages, 1);
});

test("Next garde toujours ses durées là où nous les vidons", () => {
  const { SharedCacheControls } = require("next/dist/server/lib/incremental-cache/shared-cache-controls.external");
  assert.ok(SharedCacheControls.cacheControls instanceof Map, "sans quoi la mémoire du serveur grossirait de 23 Mo pour cent mille adresses");
});
