import assert from "node:assert/strict";
import { test } from "node:test";
import { eurosCourts, reperes, tracer } from "../src/lib/analyse/graphique";
import type { Exercice } from "../src/lib/analyse/finances";

const ex = (cloture: string, chiffreAffaires?: number, plus: Partial<Exercice> = {}): Exercice => ({
  cloture, perimetre: "SOCIAL", typeBilan: "COMPLET", dureeMois: null, devise: "EUR", confidentialite: "PUBLIC", depotLe: null, publicationLe: null, depotReference: null, depotUrl: null, sourceMontants: "INPI", montantsLe: null,
  valeurs: chiffreAffaires === undefined ? {} : { chiffreAffaires }, ...plus,
});

test("une année sans montant garde sa place, vide", () => {
  const t = tracer([ex("2025-12-31", undefined, { publicationLe: "2026-06-28" }), ex("2024-12-31", 30), ex("2023-12-31", 20)], "chiffreAffaires")!;
  assert.deepEqual(t.barres.map((b) => [b.etiquette, b.valeur]), [["2023", 20], ["2024", 30], ["2025", null]]);
  assert.match(t.barres[2].manque!, /^dépôt confirmé pour l’exercice 2025, montants indisponibles$/);
});

test("un zéro réel est une valeur, pas un trou", () => {
  const t = tracer([ex("2024-12-31", 0), ex("2023-12-31", 20)], "chiffreAffaires")!;
  assert.equal(t.barres[1].valeur, 0);
  assert.equal(t.barres[1].manque, null);
});

test("pas de graphique pour un seul montant, ni pour des zéros", () => {
  assert.equal(tracer([ex("2024-12-31", 30), ex("2023-12-31")], "chiffreAffaires"), null);
  assert.equal(tracer([ex("2024-12-31", 0), ex("2023-12-31", 0)], "chiffreAffaires"), null);
});

test("l'échelle part de zéro et ses repères sont ronds", () => {
  assert.deepEqual(reperes(0, 31_200_000), [0, 10_000_000, 20_000_000, 30_000_000]);
  assert.deepEqual(reperes(0, 28_000_000), [0, 10_000_000, 20_000_000]);
  assert.deepEqual(reperes(-120_000, 940_000), [0, 250_000, 500_000, 750_000]);
  assert.deepEqual(reperes(-400, 400), [-250, 0, 250]);
  for (const [a, b] of [[0, 1], [0, 7], [-3, 90], [-1e9, 1e6], [0, 123456]]) {
    const r = reperes(a, b);
    assert.ok(r.includes(0) && r.length >= 3 && r.length <= 6, `${a} ${b} ${r}`);
    assert.ok(r.every((v) => v >= a && v <= b * 1.000001));
  }
});

test("une clôture en cours d'année et une durée longue sont dites", () => {
  const t = tracer([ex("2025-06-30", 45, { dureeMois: 18 }), ex("2023-12-31", 20)], "chiffreAffaires")!;
  assert.equal(t.barres[1].etiquette, "juin 2025");
  assert.equal(t.barres[1].duree, "exercice de 18 mois");
});

test("montants courts", () => {
  assert.deepEqual([31_200_000, 940_000, -120_000, 8_400, 0, 2_345_000_000].map(eurosCourts).map((s) => s.replace(/[\u202f\u00a0]/g, " ")), ["31,2 M€", "940 k€", "−120 k€", "8 400 €", "0 €", "2,3 Md€"]);
});
