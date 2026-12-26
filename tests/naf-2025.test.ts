/** La bascule du 5 janvier 2027 : rien ne déménage, sauf ce qui a vraiment changé. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import type * as Import from "../src/lib/collecte/import";
import type * as Sirene from "../src/lib/connecteurs/sirene";
import type * as Lire from "../src/lib/publication/lire";
import type { ContenuEntreprise } from "../src/lib/publication/types";
import NAF_2025 from "../src/lib/referentiels/naf-2025.json";
import { familleActeur } from "../src/lib/referentiels/familles";
import { libelleActivite, libelleNaf, nomenclatureDe, rangerActivite, secteurDepuisNaf } from "../src/lib/referentiels/naf";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { COLONNES_UNITES, csv, dossier, siren, unite } from "./aide/fichiers";

describe("lire un code sans se tromper de table", () => {
  test("la dernière lettre dit la nomenclature, même quand la source ne le dit pas", () => {
    assert.deepEqual(["47.91A", "4781Z", "47.81Y", "43.34G", "47", null].map((c) => nomenclatureDe(c)), ["NAFRev2", "NAFRev2", "NAF25", "NAF25", null, null]);
    assert.equal(nomenclatureDe("74.1J", "NAFRev1"), "NAFRev1", "une nomenclature plus ancienne garde son nom");
    assert.deepEqual(rangerActivite("47.81Y"), { naf: null, nafNomenclature: null, naf25: "47.81Y" });
    assert.deepEqual(rangerActivite("47.81Z", "NAFRev2", "47.21Y"), { naf: "47.81Z", nafNomenclature: "NAFRev2", naf25: "47.21Y" });
    assert.deepEqual(rangerActivite(null), { naf: null, nafNomenclature: null, naf25: null });
  });

  test("un numéro qui a changé de sens change de libellé, de rayon et de famille", () => {
    assert.match(libelleNaf("47.81Z")!, /éventaires|marchés/);
    assert.equal(libelleNaf("47.81Y", "NAF25"), "Commerce de détail de véhicules automobiles");
    assert.deepEqual([secteurDepuisNaf("47.81Z"), secteurDepuisNaf("47.81Y", "NAF25")], ["commerce-detail", "automobile"]);
    assert.deepEqual([familleActeur({ naf: "47.81Y" }), familleActeur({ naf: "56.40Y" }), familleActeur({ naf: "43.41G" })], ["vente-vehicule", "services", "batiment"]);
    assert.equal(libelleNaf("47.71Y", "NAF25"), "Commerce de détail d’habillement", "la NAF 2025 ne distingue plus le magasin du site");
    assert.equal(libelleActivite({ naf: "47.91B", naf25: "47.71Y" }), libelleNaf("47.91B"), "l’ancien libellé, plus précis, tant qu’il vaut");
    assert.equal(libelleActivite({ naf: null, naf25: "96.21Y" }), "Coiffure");
    for (const l of Object.values(NAF_2025.classes)) assert.doesNotMatch(l, /'/);
  });
});

describe("la bascule", () => {
  let base: BaseEssai;
  let i: typeof Import;
  let s: typeof Sirene;
  let lire: typeof Lire;
  const d = dossier();
  let n = 0;
  before(async () => {
    base = await baseNeuve();
    [i, s, lire] = await Promise.all([import("../src/lib/collecte/import"), import("../src/lib/connecteurs/sirene"), import("../src/lib/publication/lire")]);
  });
  after(async () => { await base.fermer(); });
  beforeEach(async () => { await base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Lot", "ErreurCollecte", "FicheTouchee", "CorrespondanceNaf", "Fait" CASCADE`); });

  /** Trois anciens codes ; 47.91B se partage entre trois nouveaux, et 47.71Y rassemble deux anciens. */
  const activite = (k: number): [string, string] => (k <= 30 ? ["47.71Z", "47.71Y"] : k <= 40 ? ["47.91B", "47.71Y"] : k <= 45 ? ["47.91B", "47.55Y"] : k === 46 ? ["47.91B", "47.27Y"] : ["45.20A", "95.31Y"]);
  const TOTAL = 60;
  const double = () => Array.from({ length: TOTAL }, (_, x) => { const [a, b] = activite(x + 1); return unite(x + 1, { activitePrincipaleUniteLegale: a, activitePrincipaleNAF25UniteLegale: b }); });
  const apres = (k: number, code = activite(k)[1], plus: object = {}) => unite(k, {
    activitePrincipaleUniteLegale: code, nomenclatureActivitePrincipaleUniteLegale: "NAF25", activitePrincipaleNAF25UniteLegale: "", dateDernierTraitementUniteLegale: "2027-01-05T00:00:00", ...plus,
  });
  const passer = (lignes: object[], millesime: string, o: object = {}) => i.importer(base.prisma, s.uniteLegales, csv(path.join(d, `u${++n}.csv`), COLONNES_UNITES, lignes as Record<string, unknown>[]), { millesime, ...o });
  const e = (k: number) => base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(k) } });
  const rayons = async () => (await base.prisma.entreprise.findMany({ orderBy: { siren: "asc" }, select: { siren: true, naf: true, secteur: true, famille: true, slug: true } })).slice(0, TOTAL);

  test("un code éclaté en plusieurs, ou plusieurs réunis : aucun déménagement", async () => {
    await passer(double(), "2027-01-01");
    const avant = await rayons();
    assert.deepEqual(new Set(avant.map((x) => x.secteur)), new Set(["commerce-detail", "vente-distance", "automobile"]));
    const { lot } = await passer(Array.from({ length: TOTAL }, (_, x) => apres(x + 1)), "2027-01-06");
    assert.equal(lot.modifiees, 0, "treize millions de lignes ne se réécrivent pas pour un changement de table");
    assert.deepEqual(await rayons(), avant);
    assert.equal(await base.prisma.ficheTouchee.count(), 0);
  });

  test("une société qui change de métier change de code, de rayon, et garde sa trace", async () => {
    await passer(double(), "2027-01-01");
    // 7 vendait des vêtements en boutique, elle répare maintenant des voitures.
    await passer(Array.from({ length: TOTAL }, (_, x) => (x + 1 === 7 ? apres(7, "95.31Y", { dateDebut: "2027-03-01", dateDernierTraitementUniteLegale: "2027-03-04T00:00:00" }) : apres(x + 1))), "2027-04-01");
    const sept = await e(7);
    assert.deepEqual([sept.naf, sept.naf25, sept.secteur, sept.famille, sept.naf25Depuis?.toISOString().slice(0, 10)], [null, "95.31Y", "automobile", "garage", "2027-03-01"]);
    const trace = await base.prisma.fait.findFirstOrThrow({ where: { sujetCle: siren(7) } });
    assert.deepEqual([trace.champ, trace.valeur, trace.etat], ["activite_precedente", "47.71Z", "ANCIEN"]);
    const c = (await lire.lireFiche(base.prisma, "ENTREPRISE", siren(7)))!.contenu as ContenuEntreprise;
    assert.deepEqual([c.identite.activite, c.identite.naf, c.identite.naf25, c.secteur, c.famille], ["Entretien et réparation de véhicules automobiles", null, "95.31Y", "automobile", "garage"]);
    assert.equal((await e(8)).naf, "47.71Z", "les autres ne bougent pas");

    // Le vieux fichier double, rejoué par erreur, ne la ramène pas en arrière.
    await passer(double(), "2027-01-01", { forcer: true });
    assert.deepEqual([(await e(7)).naf25, (await e(7)).secteur], ["95.31Y", "automobile"]);
    // Et un second passage du même contenu ne change rien.
    assert.equal((await passer(Array.from({ length: TOTAL }, (_, x) => (x + 1 === 7 ? apres(7, "95.31Y", { dateDebut: "2027-03-01", dateDernierTraitementUniteLegale: "2027-03-04T00:00:00" }) : apres(x + 1))), "2027-05-01", { forcer: true })).lot.modifiees, 0);
  });

  test("une société créée après n’a jamais eu d’ancien code : rayon de l’activité la plus proche", async () => {
    await passer(double(), "2027-01-01");
    await passer([...Array.from({ length: TOTAL }, (_, x) => apres(x + 1)), apres(61, "47.71Y"), apres(62, "95.31Y"), apres(63, "47.81Y"), apres(64, "96.21Y")], "2027-02-01");
    assert.deepEqual(await Promise.all([61, 62, 63, 64].map(async (k) => { const x = await e(k); return [x.naf, x.secteur, x.famille]; })),
      [[null, "commerce-detail", "commerce"], [null, "automobile", "garage"], [null, "automobile", "vente-vehicule"], [null, "sante-bienetre", "beaute"]]);
  });

  test("sans double codification apprise, l’ancien code est gardé plutôt que deviné", async () => {
    await base.prisma.entreprise.create({ data: { siren: siren(1), slug: `essai-${siren(1)}`, denomination: "ESSAI", naf: "47.91B", secteur: "vente-distance" } });
    await passer([apres(1, "47.55Y"), apres(2, "47.55Y")], "2027-01-06");
    const un = await e(1);
    assert.deepEqual([un.naf, un.naf25, un.secteur, un.famille], ["47.91B", "47.55Y", "vente-distance", "vente-en-ligne"]);
  });
});
