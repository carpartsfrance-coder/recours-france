/**
 * BODACC et comptes annuels : ce que l'on a le droit d'en conclure.
 *
 * Les annonces arrivent dans le désordre, se corrigent et s'annulent. Le
 * résultat doit être le même quel que soit l'ordre, et ne jamais dire plus que
 * la source : un dépôt n'est pas un montant, une publication n'est pas une date
 * de dépôt, un zéro n'est pas un vide.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { importer, type Controles } from "../src/lib/collecte/import";
import { bodacc, etatsFinaux, lireConfidentialite, resumerModification } from "../src/lib/connecteurs/bodacc";
import { comptesPublies, lireNombre, recalculerGroupes } from "../src/lib/connecteurs/comptes";
import { lireJugement, reconstituer, suiteAttendue, type AnnonceJugement } from "../src/lib/connecteurs/procedures";
import { uniteLegales } from "../src/lib/connecteurs/sirene";
import { versJour } from "../src/lib/dates";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { COLONNES_UNITES, annonce, csv, dossier, jsonl, siren, unite } from "./aide/fichiers";

let base: BaseEssai;
const d = dossier();
let compteur = 0;
const fichier = (ext: string) => path.join(d, `b${++compteur}.${ext}`);
const lot = async (lignes: unknown[]) => importer(base.prisma, bodacc, jsonl(fichier("jsonl"), lignes));

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Lot", "ErreurCollecte", "FicheTouchee", "AnnonceLegale", "PartieAnnonce", "ExerciceComptable", "ProcedureCollective", "RelationActeur", "ComparaisonSecteur" CASCADE`);
  await importer(base.prisma, uniteLegales, csv(fichier("csv"), COLONNES_UNITES, Array.from({ length: 60 }, (_, i) => unite(i + 1))));
});

const depot = (cloture: string, plus: Record<string, unknown> = {}) => ({ depot: JSON.stringify({ dateCloture: cloture, typeDepot: "Comptes annuels et rapports", ...plus }) });
const jugement = (nature: string, date: string, complementJugement = "") => ({ jugement: JSON.stringify({ famille: "Jugement", nature, date, complementJugement }) });
const exercices = (n: number) => base.prisma.exerciceComptable.findMany({ where: { siren: siren(n) }, orderBy: { dateCloture: "asc" } });

describe("dépôts de comptes", () => {
  test("un dépôt annoncé donne une date de publication, pas un montant ni une date de dépôt", async () => {
    await lot([annonce(801, "dpc", { n: 1, publicationavis: "C", ...depot("2025-12-31") })]);
    const [x] = await exercices(1);
    assert.equal(x.depotReference, "C-20260121-801");
    assert.equal(versJour(x.publicationLe), "2026-01-21");
    assert.equal(x.depotLe, null, "le BODACC ne donne pas la date du dépôt au greffe");
    assert.deepEqual([x.chiffreAffaires, x.resultatNet, x.confidentialite], [null, null, "INCONNUE"]);
  });

  test("social et consolidé d’une même année sont deux exercices", async () => {
    await lot([
      annonce(1, "dpc", { n: 1, publicationavis: "C", ...depot("2025-12-31") }),
      annonce(2, "dpc", { n: 1, publicationavis: "C", ...depot("2025-12-31", { typeDepot: "Comptes consolidés et rapports" }) }),
    ]);
    assert.deepEqual((await exercices(1)).map((x) => x.perimetre).sort(), ["CONSOLIDE", "SOCIAL"]);
  });

  test("la confidentialité ne se déclare que sur preuve, et seulement pour ce qu’elle couvre", () => {
    assert.equal(lireConfidentialite("Les comptes annuels sont accompagnés d'une déclaration de confidentialité en application du premier alinéa de l'article L. 232-25"), "CONFIDENTIEL");
    assert.equal(lireConfidentialite("déclaration de confidentialité en application du deuxième alinéa de l'article L. 232-25"), "RESULTAT_CONFIDENTIEL");
    assert.equal(lireConfidentialite("déclaration de confidentialité du compte de résultat"), "RESULTAT_CONFIDENTIEL");
    assert.equal(lireConfidentialite("Comptes annuels et rapports"), "INCONNUE");
    assert.equal(lireConfidentialite(null), "INCONNUE");
  });

  test("un rectificatif reçu avant l’annonce qu’il corrige donne le même résultat", async () => {
    const initiale = annonce(10, "dpc", { n: 1, publicationavis: "C", ...depot("2024-12-31") });
    const corrige = annonce(5, "dpc", { n: 1, publicationavis: "C", parution: "20260201", dateparution: "2026-02-01", typeavis: "rectificatif", typeavis_lib: "Avis rectificatif", ...depot("2025-12-31"),
      parutionavisprecedent: JSON.stringify({ nomPublication: "BODACC C", numeroParution: "20260121", dateParution: "21 janvier 2026", numeroAnnonce: "10" }) });
    for (const ordre of [[initiale, corrige], [corrige, initiale]]) {
      await base.prisma.$executeRawUnsafe(`TRUNCATE "Lot", "AnnonceLegale", "PartieAnnonce", "ExerciceComptable" CASCADE`);
      for (const a of ordre) await lot([a]);
      const x = (await exercices(1)).filter((e) => !e.depotAnnule);
      assert.deepEqual(x.map((e) => [versJour(e.dateCloture), e.depotReference]), [["2025-12-31", "C-20260201-5"]]);
    }
  });

  test("une annonce annulée retire le dépôt, un rejeu ne le ramène pas", async () => {
    const a = annonce(10, "dpc", { n: 1, publicationavis: "C", ...depot("2025-12-31") });
    await lot([a]);
    await lot([annonce(6, "dpc", { n: 1, publicationavis: "C", parution: "20260301", dateparution: "2026-03-01", typeavis: "annulation", typeavis_lib: "Avis d'annulation",
      parutionavisprecedent: JSON.stringify({ nomPublication: "BODACC C", numeroParution: "20260121", numeroAnnonce: 10 }) })]);
    assert.equal((await exercices(1))[0].depotAnnule, true);
    await importer(base.prisma, bodacc, jsonl(fichier("jsonl"), [a, annonce(11, "dpc", { n: 2, ...depot("2025-12-31") })]));
    assert.equal((await exercices(1))[0].depotAnnule, true);
  });

  test("états en chaîne : annuler un rectificatif rend sa valeur à l’original", () => {
    const e = etatsFinaux([
      { id: "a", viseId: null, typeAvis: "INITIAL" }, { id: "b", viseId: "a", typeAvis: "RECTIFICATIF" }, { id: "c", viseId: "b", typeAvis: "ANNULATION" },
      { id: "x", viseId: "y", typeAvis: "RECTIFICATIF" }, { id: "y", viseId: "x", typeAvis: "RECTIFICATIF" },
    ]);
    assert.deepEqual([e.get("a"), e.get("b"), e.get("c")], ["ACTIVE", "ANNULEE", "ACTIVE"]);
    assert.ok(e.has("x") && e.has("y"), "deux annonces qui se visent l’une l’autre ne bloquent rien");
  });

  test("aucun nom de personne physique n’est gardé", async () => {
    await lot([
      annonce(20, "vente", { n: 1, registre: [siren(1), siren(2)], acte: JSON.stringify({ vente: { categorieVente: "Achat d'un établissement principal" }, dateCommencementActivite: "2026-01-02" }),
        listeprecedentproprietaire: JSON.stringify({ personne: { "@typePersonne": "pp", nom: "DUPONTEL", prenom: "Camille", numeroImmatriculation: { numeroIdentification: siren(2) } } }) }),
      annonce(21, "modification", { n: 3, modificationsgenerales: JSON.stringify({ descriptif: "Nomination de Mme DUPONTEL Camille en qualité de gérant ; transfert du siège social" }) }),
    ]);
    const tout = JSON.stringify([await base.prisma.annonceLegale.findMany(), await base.prisma.partieAnnonce.findMany(), await base.prisma.relationActeur.findMany()], (_, v) => (typeof v === "bigint" ? String(v) : v));
    assert.doesNotMatch(tout, /dupontel|camille/i);
    assert.equal(resumerModification("Nomination de X en qualité de gérant ; transfert du siège social"), "transfert du siège, changement de dirigeants");
  });
});

describe("fichier BODACC abîmé", () => {
  test("coupé au milieu de la dernière ligne, il est refusé même si presque tout est lisible", async () => {
    const f = jsonl(fichier("jsonl"), Array.from({ length: 200 }, (_, i) => annonce(i + 1, "dpc", { n: 1 + (i % 50), ...depot("2025-12-31") })));
    writeFileSync(f, readFileSync(f).subarray(0, -40));
    await assert.rejects(importer(base.prisma, bodacc, f), /tronqué/);
    assert.equal(await base.prisma.annonceLegale.count(), 0);
  });
});

describe("changement d’exploitant", () => {
  test("la reprise est datée, orientée, et annulée avec son annonce", async () => {
    await lot([annonce(30, "vente", { n: 1, dateparution: "2026-04-10", parution: "20260410", acte: JSON.stringify({ vente: { categorieVente: "Achat" }, dateCommencementActivite: "1er avril 2026" }),
      listeetablissements: JSON.stringify({ etablissement: { origineFonds: "Achat d'un fonds", enseigne: "PNEUS DU PORT", adresse: { ville: "Calais" } } }),
      listeprecedentproprietaire: JSON.stringify({ personne: { "@typePersonne": "pm", denomination: "Société Essai 2", numeroImmatriculation: { numeroIdentification: siren(2) } } }) })]);
    const r = await base.prisma.relationActeur.findFirstOrThrow();
    assert.deepEqual([r.role, r.deCle, r.versCle, r.perimetre, versJour(r.du), r.etat], ["SUCCESSEUR", siren(1), siren(2), "PNEUS DU PORT, Calais", "2026-04-01", "CONFIRMEE"]);
    const touchees = (await base.prisma.ficheTouchee.findMany({ where: { priorite: 10 } })).map((t) => t.cle).sort();
    assert.deepEqual(touchees, [siren(1), siren(2)], "les deux sociétés sont à recomposer");
    await lot([annonce(31, "vente", { n: 1, dateparution: "2026-05-10", parution: "20260510", typeavis: "annulation", parutionavisprecedent: JSON.stringify({ nomPublication: "BODACC A", numeroParution: "20260410", numeroAnnonce: "30" }) })]);
    assert.equal((await base.prisma.relationActeur.findFirstOrThrow()).etat, "RETIREE");
  });
});

describe("procédures collectives", () => {
  const j = (id: string, nature: string, jugementLe: string, publieeLe = jugementLe, complement: string | null = null): AnnonceJugement => ({ id, nature, jugementLe, publieeLe, tribunal: "TC Lille", complement, url: null });

  test("ouverture, plan, clôture : le même état dans tous les ordres d’arrivée", () => {
    const a = [
      j("1", "Jugement d'ouverture d'une procédure de redressement judiciaire", "2019-03-04", "2019-03-12"),
      j("2", "Jugement arrêtant le plan de redressement", "2020-02-10"),
      j("3", "Jugement de clôture de la procédure pour extinction du passif", "2024-06-01"),
    ];
    for (const ordre of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
      const [p, ...reste] = reconstituer(ordre.map((i) => a[i]));
      assert.equal(reste.length, 0);
      assert.deepEqual([p.phase, p.enCours, p.ouverteLe, p.derniereEtapeLe, p.suiviComplet, p.declarationAvant], ["CLOTURE_PASSIF_APURE", false, "2019-03-04", "2024-06-01", true, "2019-05-12"]);
      assert.deepEqual(p.etapes.map((e) => e.annonce), ["1", "2", "3"]);
    }
  });

  test("deux procédures successives ne se mélangent pas", () => {
    const p = reconstituer([
      j("1", "Jugement d'ouverture d'une procédure de sauvegarde", "2015-01-05"), j("2", "Jugement mettant fin à la procédure de sauvegarde", "2016-01-05"),
      j("3", "Jugement d'ouverture de liquidation judiciaire", "2026-01-12", "2026-01-20", "Liquidateur : SELARL Exemple, 1 rue des Essais. Les créances sont à déclarer"), j("4", "Dépôt de l'état des créances", "2026-06-12"),
    ]);
    assert.deepEqual(p.map((x) => [x.phase, x.enCours]), [["CLOTURE", false], ["LIQUIDATION", true]]);
    assert.deepEqual(p[1].professionnels, [{ role: "liquidateur", nom: "SELARL Exemple", annonce: "3" }]);
    assert.equal(p[1].etapes.length, 2);
  });

  test("on ne déduit rien d’une étape isolée, et un suivi sans ouverture est dit incomplet", () => {
    assert.deepEqual(reconstituer([j("1", "Dépôt de l'état des créances", "2020-01-01")]), []);
    const [p] = reconstituer([j("1", "Jugement arrêtant le plan de sauvegarde", "2020-01-01")]);
    assert.deepEqual([p.phase, p.suiviComplet, p.ouverteLe, p.declarationAvant], ["PLAN_SAUVEGARDE", false, null, null]);
  });

  test("les sanctions contre une personne ne sont pas celles de l’entreprise ; une ouverture infirmée est close", () => {
    assert.equal(lireJugement("Jugement prononçant l'interdiction de gérer").personnelle, true);
    assert.deepEqual(reconstituer([j("1", "Jugement prononçant la faillite personnelle", "2020-01-01")]), []);
    const [p] = reconstituer([j("1", "Jugement d'ouverture de liquidation judiciaire", "2020-01-01"), j("2", "Arrêt de la cour d'appel infirmant une décision soumise à publicité", "2020-05-01")]);
    assert.deepEqual([p.phase, p.enCours], ["INFIRMEE", false]);
  });

  test("les intitulés réels du bulletin", () => {
    const cas: [string, string | null][] = [
      ["Jugement d'ouverture de liquidation judiciaire simplifiée", "LIQUIDATION"], ["Jugement de conversion en liquidation judiciaire de la procédure de redressement judiciaire", "LIQUIDATION"],
      ["Jugement prononçant la liquidation judiciaire", "LIQUIDATION"], ["Jugement de clôture pour insuffisance d'actif", "CLOTURE_INSUFFISANCE"], ["Jugement prononçant la résolution du plan de redressement et la liquidation judiciaire", "LIQUIDATION"],
      ["Jugement modifiant le plan de sauvegarde", null], ["Jugement prolongeant la période d'observation", null], ["Jugement arrêtant le plan de cession", "PLAN_CESSION"], ["Dépôt du projet de répartition", null],
    ];
    for (const [n, phase] of cas) assert.equal(lireJugement(n).phase, phase, n);
  });

  test("sans nouvelle depuis trop longtemps, on ne l’affirme plus en cours", () => {
    assert.equal(suiteAttendue({ phase: "REDRESSEMENT", derniereEtapeLe: "2022-01-01" }, "2026-12-25"), true);
    assert.equal(suiteAttendue({ phase: "REDRESSEMENT", derniereEtapeLe: "2026-06-01" }, "2026-12-25"), false);
    assert.equal(suiteAttendue({ phase: "CLOTURE", derniereEtapeLe: "2012-01-01" }, "2026-12-25"), false);
  });

  test("en base : une clôture publiée ferme la procédure de la fiche", async () => {
    const f = (n: number, x: object, parution: string) => annonce(n, "collective", { n: 5, parution: parution.replaceAll("-", ""), dateparution: parution, ...x });
    await lot([f(50, jugement("Jugement de clôture pour extinction du passif", "2024-06-01"), "2024-06-10")]);
    await lot([f(40, jugement("Jugement d'ouverture d'une procédure de redressement judiciaire", "2019-03-04"), "2019-03-12")]);
    const p = await base.prisma.procedureCollective.findMany({ where: { siren: siren(5) } });
    assert.deepEqual(p.map((x) => [x.phase, x.enCours, versJour(x.ouverteLe)]), [["CLOTURE_PASSIF_APURE", false, "2019-03-04"]]);
  });
});

describe("comptes publiés", () => {
  const COLS = ["siren", "date_cloture_exercice", "chiffre_d_affaires", "marge_brute", "ebe", "ebit", "resultat_net", "taux_d_endettement", "ratio_de_liquidite", "autonomie_financiere", "type_bilan", "confidentiality"];
  const compte = (n: number, plus: Record<string, unknown> = {}) => ({ siren: siren(n), date_cloture_exercice: "2024-12-31", chiffre_d_affaires: "500000", resultat_net: "20000", type_bilan: "C", confidentiality: "Public", ...plus });
  const charger = (lignes: Record<string, unknown>[], cols = COLS) => importer(base.prisma, comptesPublies, csv(fichier("csv"), cols, lignes));

  test("un vrai zéro reste zéro, un vide reste vide, un zéro douteux est écarté", async () => {
    assert.deepEqual([lireNombre("0"), lireNombre(""), lireNombre("1 234,5"), lireNombre("n.c.")], [0, null, 1234.5, null]);
    await charger([
      compte(1, { chiffre_d_affaires: "0", resultat_net: "-1500" }), compte(2, { chiffre_d_affaires: "", resultat_net: "-1500" }),
      compte(3, { chiffre_d_affaires: "0", resultat_net: "", confidentiality: "Partiellement confidentiel" }), compte(4, { chiffre_d_affaires: "0", marge_brute: "84000" }),
    ]);
    const ca = async (n: number) => (await exercices(n))[0].chiffreAffaires?.toNumber() ?? null;
    assert.deepEqual([await ca(1), await ca(2), await ca(3), await ca(4)], [0, null, null, null]);
    assert.equal((await exercices(3))[0].confidentialite, "RESULTAT_CONFIDENTIEL");
  });

  test("les montants complètent le dépôt sans effacer sa preuve, et des comptes rectifiés se voient", async () => {
    await lot([annonce(801, "dpc", { n: 1, publicationavis: "C", ...depot("2024-12-31") })]);
    await charger([compte(1), compte(1, { type_bilan: "K", chiffre_d_affaires: "9000000" })]);
    const x = await exercices(1);
    const social = x.find((e) => e.perimetre === "SOCIAL")!;
    assert.deepEqual([x.length, social.depotReference, social.chiffreAffaires?.toNumber(), social.typeBilan], [2, "C-20260121-801", 500_000, "COMPLET"]);
    await new Promise((r) => setTimeout(r, 1100));
    const { lot: l2 } = await charger([compte(1, { chiffre_d_affaires: "510000" }), compte(1, { type_bilan: "K", chiffre_d_affaires: "9000000" })]);
    assert.deepEqual([l2.modifiees, l2.inchangees], [1, 1]);
    assert.equal((await exercices(1)).find((e) => e.perimetre === "SOCIAL")!.version, 2);
  });

  test("les groupes : rien sous trente, une société n’est pas comparée à elle-même", async () => {
    await charger(Array.from({ length: 30 }, (_, i) => compte(i + 1, { resultat_net: String((i + 1) * 1000) })));
    assert.equal(await base.prisma.comparaisonSecteur.count(), 0, "trente sociétés, donc vingt-neuf autres : insuffisant");
    await charger(Array.from({ length: 33 }, (_, i) => compte(i + 1, { resultat_net: String((i + 1) * 1000) })));
    const g = await base.prisma.comparaisonSecteur.findFirstOrThrow({ where: { indicateur: "margeNette" } });
    assert.equal(g.groupe, "47.91|2024|SOCIAL|t1");
    assert.equal(g.effectif, 33);
    assert.match(g.libelle, /exercice 2024/);
    await base.prisma.ficheTouchee.deleteMany();
    assert.deepEqual(await recalculerGroupes(base.prisma), { groupes: 1, touchees: 0 }, "un recalcul à l’identique ne touche aucune fiche");
  });

  test("un numéro de bilan inconnu, un SIREN abîmé ou une clôture future sont rejetés", async () => {
    const lignes = [...Array.from({ length: 200 }, (_, i) => compte(i + 1)), compte(1, { siren: "123" }), compte(2, { type_bilan: "Z" }), compte(3, { date_cloture_exercice: "2099-12-31" })];
    const { lot: l } = await charger(lignes);
    assert.equal(Object.values((l.controles as Controles).rejets).reduce((a, b) => a + b, 0), 3);
    await assert.rejects(charger(lignes, COLS.map((c) => (c === "resultat_net" ? "resultat" : c))), /resultat_net/);
  });
});
