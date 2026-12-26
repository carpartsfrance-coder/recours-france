/** Éteindre le site : la réponse en cours part entière, puis plus personne ne retient le serveur. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { test } from "node:test";
import { eteindreSansTrainer } from "../src/lib/extinction";

test("une connexion que l'hébergeur garde ouverte ne retient pas une version remplacée", async () => {
  eteindreSansTrainer();
  let commencee!: () => void;
  const enCours = new Promise<void>((r) => { commencee = r; });
  const serveur = createServer((_, r) => { commencee(); setTimeout(() => r.end("page entière"), 80); });
  serveur.keepAliveTimeout = 120_000;
  await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
  const { port } = serveur.address() as AddressInfo;
  // L'hébergeur : il demande, lit, et laisse la connexion ouverte pour la fois d'après.
  let recu = "";
  const hebergeur = connect(port, "127.0.0.1", () => hebergeur.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n"));
  hebergeur.setEncoding("utf8").on("data", (x) => { recu += x; });
  const ferme = new Promise<void>((r) => { hebergeur.once("close", () => r()); });
  await enCours;
  const debut = performance.now();
  await new Promise<void>((r, non) => { serveur.close((e) => (e ? non(e) : r())); });
  await ferme;
  assert.match(recu, /^HTTP\/1\.1 200[^]*page entière/);
  assert.ok(performance.now() - debut < 1_000, "le serveur a attendu que la connexion expire");
});

test("« npm start » garde ses connexions plus longtemps que l'hébergeur, qui les réutilise", () => {
  const { start } = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  const duree = Number(/--keepAliveTimeout (\d+)/.exec(start)?.[1]);
  assert.ok(duree >= 120_000, start);
});
