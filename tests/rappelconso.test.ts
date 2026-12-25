/**
 * Les rappels de produits : seulement chez ceux que la fiche officielle cite.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { importer } from "../src/lib/collecte/import";
import { domainesCites, enseignesCitees, gtinValide, identifiants, rappelconso, relierEnseigne } from "../src/lib/connecteurs/rappelconso";
import { versJour } from "../src/lib/dates";
import { lireFiche } from "../src/lib/publication/lire";
import type { ContenuBoutique, ContenuEntreprise } from "../src/lib/publication/types";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { j, MAINTENANT } from "./aide/fiches";
import { dossier, jsonl, siren } from "./aide/fichiers";

let base: BaseEssai;
const p = () => base.prisma;
const d = dossier();
let n = 0;

const fiche = (numero: string, plus: Record<string, unknown> = {}) => ({
  numero_fiche: numero, numero_version: 1, libelle: "Siège auto d’essai", marque_produit: "Marque d’essai", modeles_ou_references: "Modèle A1", categorie_produit: "bébés-enfants (hors alimentaire)", sous_categorie_produit: "Articles pour enfants",
  identification_produits: ["4006381333931$LOT A12$2026-01-15"], motif_rappel: "Boucle qui peut s’ouvrir", risques_encourus: "Blessures", conduites_a_tenir_par_le_consommateur: "Ne plus utiliser le produit|Contacter le point de vente",
  distributeurs: "Revendeurs divers", date_publication: "2026-11-10", date_de_fin_de_la_procedure_de_rappel: "2027-02-10", lien_vers_la_fiche_rappel: `https://rappel.conso.gouv.fr/fiche-rappel/${numero}/Interne`, informations_complementaires_publiques: null, ...plus,
});
const fond = Array.from({ length: 40 }, (_, i) => fiche(`2020-01-${String(i).padStart(4, "0")}`, { date_publication: "2020-01-10", distributeurs: "Grossistes" }));
const passer = (lignes: object[], millesime: string) => importer(p(), rappelconso, jsonl(path.join(d, `c${++n}.jsonl`), [...lignes, ...fond]), { millesime });
const liens = async () => (await p().rappelLien.findMany({ orderBy: [{ rappelRef: "asc" }, { sujetType: "asc" }, { sujetCle: "asc" }] })).map((l) => [l.rappelRef, l.sujetType, l.sujetCle, l.etat, l.preuve]);
const touchees = async () => (await p().ficheTouchee.findMany({ orderBy: [{ type: "asc" }, { cle: "asc" }] })).map((t) => `${t.type} ${t.cle}`);
const vendeur = (domaine: string, s: string, plus: object = {}) => p().relationActeur.create({ data: { deType: "DOMAINE", deCle: domaine, role: "VENDEUR", versType: "ENTREPRISE", versCle: s, etat: "CONFIRMEE", source: "SITE", sourceRef: `${domaine}-${s}`, extracteur: "essai", collecteLe: j("2026-06-01"), ...plus } });

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "RappelProduit", "RappelLien", "RelationActeur", "Boutique", "Verification", "FicheTouchee", "Lot", "ErreurCollecte", "Entreprise", "RetraitDiffusion" CASCADE`);
  await p().entreprise.createMany({ data: [1, 2, 3].map((k) => ({ siren: siren(k), slug: `essai-${siren(k)}`, denomination: k === 3 ? "GRAND PANIER" : `ESSAI ${k}`, nombreEtablissementsOuverts: k })) });
  await p().boutique.create({ data: { domaine: "sieges-essai.fr", nom: "Sieges Essai", slug: "sieges-essai-fr" } });
});

describe("lire une fiche de rappel", () => {
  test("un code-barres se distingue d’un lot par sa clé de contrôle", () => {
    assert.equal(gtinValide("4006381333931"), true);
    assert.equal(gtinValide("4006381333932"), false);
    assert.deepEqual(identifiants("4006381333931 96385074", '["4006381333931$LOT A12$2026-01-15$date limite"]'), { gtins: ["4006381333931", "96385074"], lots: ["A12"] });
  });

  test("un site est cité par son adresse, une enseigne par son nom, et l’une n’est pas l’autre", () => {
    assert.deepEqual(domainesCites("Vendu sur www.sieges-essai.fr/promo, Amazon.fr et https://shop.exemple.com ; contact sav@fabricant-essai.fr ; voir rappel.conso.gouv.fr"), ["sieges-essai.fr", "amazon.fr", "shop.exemple.com"]);
    assert.deepEqual(domainesCites("Magasins E.Leclerc et Intermarché"), [], "« E.Leclerc » est une enseigne, pas le site e.leclerc");
    assert.deepEqual(domainesCites("www.e.leclerc"), ["e.leclerc"]);
    assert.deepEqual(enseignesCitees("Magasins E.Leclerc, Grand Panier (rayon frais) et GMS ; www.sieges-essai.fr/promo").map((x) => x.nom), ["E.Leclerc", "Grand Panier"]);
    assert.equal(enseignesCitees("E. Leclerc")[0].cle, enseignesCitees("Hypermarchés E.LECLERC")[0].cle);
    assert.deepEqual(enseignesCitees("Toute la France - Pharmacies / Internet"), []);
  });
});

describe("à qui rattacher un rappel", () => {
  test("le site cité, et la société qui le tenait certainement ce jour-là", async () => {
    await vendeur("sieges-essai.fr", siren(1), { au: j("2026-10-01"), du: j("2024-01-01") });
    await vendeur("sieges-essai.fr", siren(2), { du: j("2026-10-02"), sourceRef: "b" });
    await passer([
      fiche("2025-05-0001", { date_publication: "2025-05-02", distributeurs: "sieges-essai.fr" }),
      fiche("2026-11-0002", { distributeurs: "www.sieges-essai.fr, Grand Panier" }),
      fiche("2026-11-0003", { marque_produit: "ESSAI 1", distributeurs: "Grand Panier" }),
    ], "2026-12-01");
    assert.deepEqual((await liens()).map((l) => l.slice(0, 4)), [
      ["2025-05-0001", "ENTREPRISE", siren(1), "CONFIRMEE"], ["2025-05-0001", "DOMAINE", "sieges-essai.fr", "CONFIRMEE"],
      ["2026-11-0002", "ENTREPRISE", siren(2), "CONFIRMEE"], ["2026-11-0002", "DOMAINE", "sieges-essai.fr", "CONFIRMEE"],
    ], "ni la marque qui porte le nom d’une société, ni l’enseigne non vérifiée ne rattachent quoi que ce soit");
    assert.deepEqual(await touchees(), [`ENTREPRISE ${siren(1)}`, `ENTREPRISE ${siren(2)}`, "BOUTIQUE sieges-essai.fr"]);
  });

  test("un vendeur découvert après la publication du rappel n’en hérite pas", async () => {
    await vendeur("sieges-essai.fr", siren(1), { collecteLe: j("2026-11-20") });
    await passer([fiche("2026-11-0002", { distributeurs: "sieges-essai.fr" })], "2026-12-01");
    assert.deepEqual((await liens()).map((l) => l[1]), ["DOMAINE"], "le site est cité ; rien ne prouve qui le tenait le 10 novembre");
  });

  test("une enseigne attend qu’une personne nomme la société, puis tous ses rappels suivent", async () => {
    await passer(Array.from({ length: 5 }, (_, i) => fiche(`2026-11-001${i}`, { distributeurs: "Magasins Grand Panier" })), "2026-12-01");
    const v = await p().verification.findFirstOrThrow({ where: { type: "ENSEIGNE_SANS_SOCIETE" } });
    assert.deepEqual([v.sujetCle, v.etat, (v.valeurProposee as { candidates: { siren: string }[] }).candidates.map((c) => c.siren)], ["grandpanier", "OUVERTE", [siren(3)]]);
    assert.deepEqual(await liens(), []);
    await p().relationActeur.create({ data: { deType: "ENSEIGNE", deCle: "grandpanier", role: "ENSEIGNE", versType: "ENTREPRISE", versCle: siren(3), etat: "CONFIRMEE", source: "RECOURS_FRANCE", sourceRef: "verification", extracteur: "personne" } });
    assert.equal(await p().$transaction((tx) => relierEnseigne(tx, "grandpanier")), 5);
    assert.equal((await liens()).filter((l) => l[2] === siren(3)).length, 5);
    assert.deepEqual(await touchees(), [`ENTREPRISE ${siren(3)}`]);
  });

  test("un lien refusé par une personne ne revient pas à l’import suivant", async () => {
    await passer([fiche("2026-11-0002", { distributeurs: "sieges-essai.fr" })], "2026-12-01");
    await p().rappelLien.updateMany({ where: { sujetType: "DOMAINE" }, data: { etat: "REFUSEE", controle: "REFUSE" } });
    await passer([fiche("2026-11-0002", { distributeurs: "sieges-essai.fr", motif_rappel: "Motif précisé" })], "2026-12-02");
    assert.deepEqual((await liens()).map((l) => l[3]), ["REFUSEE"]);
  });
});

describe("suivre la source", () => {
  test("rejouer n’écrit rien ; la dernière version d’une fiche vaut, même relue dans le désordre", async () => {
    const [v1, v2] = [fiche("2026-11-0002", { distributeurs: "sieges-essai.fr" }), fiche("2026-11-0002", { numero_version: 2, distributeurs: "Grossistes", motif_rappel: "Motif corrigé" })];
    await passer([v1], "2026-12-01");
    assert.equal((await liens()).length, 1);
    await p().ficheTouchee.deleteMany();
    const { lot } = await passer([v1, fiche("2026-11-0009")], "2026-12-02");
    assert.deepEqual([lot.creees, lot.modifiees], [1, 0]);
    assert.deepEqual(await touchees(), []);
    await passer([v2, v1], "2026-12-03");
    const r = await p().rappelProduit.findUniqueOrThrow({ where: { reference: "2026-11-0002" } });
    assert.deepEqual([r.versionFiche, r.motif, versJour(r.finLe)], [2, "Motif corrigé", "2027-02-10"]);
    assert.deepEqual(await liens(), [], "la fiche corrigée ne cite plus ce site");
    assert.deepEqual(await touchees(), ["BOUTIQUE sieges-essai.fr"]);
  });

  test("une fiche que la source retire ne paraît plus, et la page est refaite", async () => {
    await passer([fiche("2026-11-0002", { distributeurs: "sieges-essai.fr" })], "2026-12-01");
    const avant = await lireFiche(p(), "BOUTIQUE", "sieges-essai.fr", MAINTENANT);
    const c = avant!.contenu as ContenuBoutique;
    assert.deepEqual([c.rappels.map((r) => r.reference), c.rappels[0].marque, c.rappels[0].consigne], [["2026-11-0002"], "Marque d’essai", "Ne plus utiliser le produit. Contacter le point de vente."]);
    assert.ok(avant!.decision.services.includes("rappel_securite"));
    assert.equal(c.sources.find((x) => x.nom === "RappelConso")!.vuLe, versJour(new Date()), "la page dit quand les rappels ont été relus");
    await p().ficheTouchee.deleteMany();
    await passer([], "2026-12-02");
    assert.equal((await p().rappelProduit.findUniqueOrThrow({ where: { reference: "2026-11-0002" } })).etat, "ANCIEN");
    assert.deepEqual(await touchees(), ["BOUTIQUE sieges-essai.fr"]);
    assert.deepEqual((await lireFiche(p(), "BOUTIQUE", "sieges-essai.fr", MAINTENANT))!.contenu.rappels, []);
  });

  test("une grande enseigne citée partout n’en fait pas l’événement du jour", async () => {
    await vendeur("sieges-essai.fr", siren(1));
    await passer([fiche("2026-11-0002", { distributeurs: "sieges-essai.fr" })], "2026-12-01");
    const un = (await lireFiche(p(), "ENTREPRISE", siren(1), MAINTENANT))!.contenu as ContenuEntreprise;
    assert.equal(un.evenement?.cle, "rappel");
    await passer(Array.from({ length: 12 }, (_, i) => fiche(`2026-11-01${String(i).padStart(2, "0")}`, { distributeurs: "sieges-essai.fr" })), "2026-12-02");
    const douze = (await lireFiche(p(), "ENTREPRISE", siren(1), MAINTENANT))!.contenu as ContenuEntreprise;
    assert.deepEqual([douze.evenement, douze.rappels.length, douze.rappelsAutres], [null, 8, 4]);
  });
});
