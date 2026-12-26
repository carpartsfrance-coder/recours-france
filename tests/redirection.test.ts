/** Une ancienne adresse renvoie à la nouvelle, et à elle seule. */
import assert from "node:assert/strict";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { uneSeuleDestination } from "../src/lib/redirection";

test("une destination écrite deux fois ne part qu'une fois, le reste ne bouge pas", async () => {
  uneSeuleDestination();
  const serveur = createServer((q, r) => {
    r.appendHeader("Set-Cookie", "a=1"); r.appendHeader("Set-Cookie", "b=2");
    if (q.url === "/ancienne") { r.statusCode = 308; r.setHeader("location", "/nouvelle"); r.appendHeader("location", "/nouvelle"); }
    r.end();
  });
  await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
  const { port } = serveur.address() as AddressInfo;
  const lire = (path: string) => new Promise<{ statut?: number; de: (nom: string) => string[] }>((ok, non) => get({ host: "127.0.0.1", port, path, agent: false }, (r) => {
    r.resume();
    ok({ statut: r.statusCode, de: (nom) => r.rawHeaders.filter((_, i) => i % 2 && r.rawHeaders[i - 1].toLowerCase() === nom) });
  }).on("error", non));
  const ancienne = await lire("/ancienne"), autre = await lire("/autre");
  serveur.close();
  assert.equal(ancienne.statut, 308);
  assert.deepEqual(ancienne.de("location"), ["/nouvelle"]);
  assert.deepEqual(ancienne.de("set-cookie"), ["a=1", "b=2"]);
  assert.deepEqual([autre.statut, autre.de("location")], [200, []]);
});
