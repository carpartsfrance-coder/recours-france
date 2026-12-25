import assert from "node:assert/strict";
import { test } from "node:test";
import { libelleNaf, normaliserNaf, secteurDepuisNaf } from "../src/lib/referentiels/naf";
import { estCommerce, familleActeur, LIBELLES_FAMILLE } from "../src/lib/referentiels/familles";
import { libelleJuridique, NATURES_JURIDIQUES } from "../src/lib/referentiels/natures-juridiques";

test("un code s'écrit de plusieurs façons et se lit d'une seule", () => {
  assert.equal(normaliserNaf("4532z"), "45.32Z");
  assert.equal(normaliserNaf(" 45.32 Z "), "45.32Z");
  assert.equal(normaliserNaf("45"), "45");
  assert.equal(normaliserNaf("??"), null);
  assert.equal(normaliserNaf(null), null);
});

test("la NAF rév. 2 est complète : toute sous-classe donne son propre libellé", () => {
  assert.match(libelleNaf("45.32Z")!, /détail d’équipements automobiles/);
  assert.match(libelleNaf("9499Z")!, /organisations fonctionnant par adhésion volontaire/);
  // Ces codes retombaient sur un libellé de division trop large.
  assert.notEqual(libelleNaf("43.34Z"), libelleNaf("43"));
  assert.notEqual(libelleNaf("47.76Z"), libelleNaf("47"));
});

test("un même numéro ne se lit pas pareil dans les deux nomenclatures", () => {
  assert.match(libelleNaf("43.91A", "NAFRev2")!, /charpente/);
  assert.match(libelleNaf("43.91Y", "NAF25")!, /maçonnerie/);
  assert.equal(familleActeur({ naf: "47.91A" }), "vente-en-ligne");
  assert.equal(familleActeur({ naf: "47.91Y", nomenclature: "NAF25" }), "place-de-marche");
  assert.equal(libelleNaf("45.32Z", "NAF25"), null, "la division 45 n'existe plus en NAF 2025");
});

test("la bascule de janvier 2027 ne déplace pas une entreprise dans l'annuaire", () => {
  // Un vendeur de pneus : 45.32Z devient 47.82Y.
  assert.equal(secteurDepuisNaf("45.32Z"), "automobile");
  assert.equal(secteurDepuisNaf("47.82Y", "NAF25"), "automobile");
  // Un garage : 45.20A devient 95.31Y, et non « réparation ».
  assert.equal(secteurDepuisNaf("95.31Y", "NAF25"), "automobile");
  assert.equal(familleActeur({ naf: "45.20A", naf25: "95.31Y" }), "garage");
  assert.equal(familleActeur({ naf: "95.31Y", nomenclature: "NAF25" }), "garage");
  assert.equal(secteurDepuisNaf("95.22Z"), "reparation");
});

test("les catégories juridiques affichent leur vrai libellé", () => {
  assert.equal(libelleJuridique("7210"), "Commune et commune nouvelle");
  assert.equal(libelleJuridique("7220"), "Département");
  assert.equal(libelleJuridique("7331"), "Établissement public local d’enseignement");
  assert.match(libelleJuridique("5485")!, /exercice libéral/);
  assert.match(libelleJuridique("5599")!, /conseil d’administration/);
  assert.match(libelleJuridique("5699")!, /directoire/);
  assert.match(libelleJuridique("6540")!, /immobilière/);
  assert.equal(libelleJuridique("9999"), "Groupement de droit privé");
  for (const code of Object.keys(NATURES_JURIDIQUES)) assert.match(code, /^\d{4}$/);
});

test("une commune, un lycée ou une association ne sont pas des boutiques", () => {
  const commune = familleActeur({ categorieJuridique: "7210", naf: "84.11Z" });
  const lycee = familleActeur({ categorieJuridique: "7331", naf: "85.31Z" });
  const asso = familleActeur({ categorieJuridique: "9220", naf: "47.79Z" });
  assert.deepEqual([commune, lycee, asso], ["collectivite", "enseignement-public", "association"]);
  for (const f of [commune, lycee, asso]) assert.equal(estCommerce(f), false);
  assert.equal(estCommerce(familleActeur({ naf: "47.91B", categorieJuridique: "5710" })), true);
  assert.ok(LIBELLES_FAMILLE[commune]);
});

test("un vendeur de pneus n'est pas un garage", () => {
  assert.equal(familleActeur({ naf: "45.31Z", categorieJuridique: "5710" }), "pieces-auto");
  assert.equal(familleActeur({ naf: "45.20A", categorieJuridique: "5710" }), "garage");
  assert.equal(familleActeur({ naf: "43.22A", categorieJuridique: "5499" }), "batiment");
});
