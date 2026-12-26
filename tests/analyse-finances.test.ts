import assert from "node:assert/strict";
import { test } from "node:test";
import { analyserComptes, etatExercice, evolution, margeNette, nomExercice, type Exercice } from "../src/lib/analyse/finances";
import { groupeDe, preparerGroupe, quartilesSans, situer } from "../src/lib/analyse/comparaison";

const ex = (cloture: string, valeurs: Exercice["valeurs"], plus: Partial<Exercice> = {}): Exercice => ({
  cloture, valeurs, perimetre: "SOCIAL", typeBilan: "COMPLET", dureeMois: 12, devise: "EUR", confidentialite: "PUBLIC",
  depotLe: null, publicationLe: null, depotReference: null, depotUrl: null, sourceMontants: "INPI", montantsLe: null, ...plus,
});

test("zéro est un montant, l'absence n'en est pas un", () => {
  assert.equal(margeNette(ex("2025-12-31", { chiffreAffaires: 0, resultatNet: -5 })), null);
  assert.equal(margeNette(ex("2025-12-31", { chiffreAffaires: 100, resultatNet: 0 })), 0);
  assert.equal(margeNette(ex("2025-12-31", { chiffreAffaires: 100 })), null);
  const s = analyserComptes("X", [ex("2025-12-31", { chiffreAffaires: 0, resultatNet: 0 })])!;
  assert.match(s.phrases[0], /vendu pour 0 €.*équilibre/);
});

test("une perte suivie d'un bénéfice se dit en euros, pas en pourcentage", () => {
  const serie = [ex("2025-12-31", { chiffreAffaires: 200, resultatNet: 30 }), ex("2024-12-31", { chiffreAffaires: 100, resultatNet: -20 })];
  assert.deepEqual(evolution(serie, "chiffreAffaires", 1)!.pourcent, 100);
  const rn = evolution(serie, "resultatNet", 1)!;
  assert.equal(rn.pourcent, null);
  assert.equal(rn.ecart, 50);
  assert.ok(analyserComptes("X", serie)!.phrases.some((p) => /redevenue bénéficiaire/.test(p)));
});

test("un exercice de 18 mois ne se compare pas à une année pour les ventes, mais bien pour la trésorerie", () => {
  const serie = [
    ex("2025-12-31", { chiffreAffaires: 100, tresorerie: 10 }),
    ex("2024-12-31", { chiffreAffaires: 300, tresorerie: 5 }, { dureeMois: 18 }),
  ];
  assert.equal(evolution(serie, "chiffreAffaires", 1), null);
  assert.equal(evolution(serie, "tresorerie", 1)!.pourcent, 100);
  assert.match(nomExercice(serie[1]), /2024, 18 mois/);
});

test("un exercice manquant n'est pas comblé", () => {
  const serie = [ex("2025-12-31", { chiffreAffaires: 100 }), ex("2023-12-31", { chiffreAffaires: 80 })];
  assert.equal(evolution(serie, "chiffreAffaires", 1), null);
  assert.equal(analyserComptes("X", serie)!.exercices.length, 2);
});

test("comptes sociaux et consolidés de la même année restent séparés", () => {
  const s = analyserComptes("GROUPE", [
    ex("2025-12-31", { chiffreAffaires: 9_000_000_000 }, { perimetre: "CONSOLIDE", typeBilan: "CONSOLIDE" }),
    ex("2025-12-31", { chiffreAffaires: 40_000_000 }),
    ex("2024-12-31", { chiffreAffaires: 38_000_000 }),
  ])!;
  assert.equal(s.perimetre, "SOCIAL");
  assert.equal(s.dernierChiffre!.valeurs.chiffreAffaires, 40_000_000);
  assert.equal(s.consolide.length, 1);
  assert.ok(s.evolutions.chiffreAffaires![1]!.pourcent! < 6);
});

test("un dépôt sans montants se dit tel quel ; « confidentiel » demande une preuve", () => {
  const depot = ex("2025-12-31", {}, { confidentialite: "INCONNUE", publicationLe: "2026-07-08", sourceMontants: null });
  assert.equal(etatExercice(depot), "Dépôt confirmé pour l’exercice 2025, montants indisponibles");
  assert.match(etatExercice({ ...depot, confidentialite: "CONFIDENTIEL" })!, /confidentiels/);
  assert.match(etatExercice(ex("2025-12-31", { totalBilan: 10 }, { confidentialite: "RESULTAT_CONFIDENTIEL" }))!, /Bilan public/);
  const s = analyserComptes("X", [depot, ex("2024-12-31", { chiffreAffaires: 1000, resultatNet: 10 })])!;
  assert.equal(s.dernierChiffre!.cloture, "2024-12-31");
  assert.ok(s.phrases.some((p) => /montants indisponibles \(annonce parue le 8 juillet 2026\)/.test(p)));
});

/** Définition de référence : on retire la société, on trie, on interpole. */
function reference(valeurs: number[], soi: number): number[] {
  const reste = [...valeurs];
  reste.splice(reste.indexOf(soi), 1);
  reste.sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((q) => {
    const p = (reste.length - 1) * q;
    const b = Math.floor(p);
    return reste[b] + ((reste[Math.min(b + 1, reste.length - 1)] - reste[b]) * (p - b));
  });
}

test("les quartiles excluent exactement la société comparée, doublons compris", () => {
  let graine = 7;
  const alea = () => (graine = (graine * 48271) % 2147483647) / 2147483647;
  for (let essai = 0; essai < 400; essai++) {
    const n = 11 + Math.floor(alea() * 60);
    const valeurs = Array.from({ length: n }, () => Math.round(alea() * (essai % 2 ? 12 : 1000)));
    const soi = valeurs[Math.floor(alea() * n)];
    const obtenu = quartilesSans(n, preparerGroupe(valeurs), soi);
    reference(valeurs, soi).forEach((v, i) => assert.ok(Math.abs(v - obtenu[i]) < 1e-9, `n=${n} soi=${soi} q${i}`));
  }
});

test("aucune comparaison sous trente autres sociétés", () => {
  const e = ex("2025-12-31", { chiffreAffaires: 500_000, resultatNet: 10_000 });
  const groupe = groupeDe("45.32Z", e)!;
  assert.equal(groupe, "45.32|2025|SOCIAL|t1");
  const valeurs = Array.from({ length: 31 }, (_, i) => i);
  const de = (n: number) => [{ groupe, indicateur: "margeNette", effectif: n, voisines: preparerGroupe([...valeurs.slice(0, n - 1), 2]), libelle: "groupe" }];
  assert.equal(situer("45.32Z", [e], e, de(30)).length, 0);
  const p = situer("45.32Z", [e], e, de(31));
  assert.equal(p.length, 1);
  assert.equal(p[0].comparables, 30);
  assert.equal(groupeDe("45.32Z", { ...e, dureeMois: 18 }), null);
});
