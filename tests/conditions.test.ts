/**
 * Les conditions de vente, telles que la fiche les montre.
 *
 * Un site en publie souvent quatre : un sommaire, un PDF pour les particuliers,
 * un autre pour les professionnels, une page « Livraison ». Citer le mauvais, ou
 * changer d'avis selon l'ordre de lecture, renverrait quelqu'un vers une règle
 * qui n'est pas la sienne.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { VersionCgv } from "@prisma/client";
import { ajouterJours, versDate } from "../src/lib/dates";
import { composerBoutique } from "../src/lib/publication/composer-boutique";
import { conditionsDe, reglesDe } from "../src/lib/publication/commun";
import type { ContenuBoutique } from "../src/lib/publication/types";
import { VALIDITE } from "../src/lib/robot/validite";
import { MAINTENANT, boutique, canal, conditions, fait, j, regle, relation, SIREN, societe } from "./aide/fiches";

const SITE = "https://atelier-du-port.fr";
const sommaire = conditions(`${SITE}/conditions-generales-de-vente`);
const particuliers = conditions(`${SITE}/cgv/particuliers-20261017.pdf`, { destinataires: "PARTICULIERS", versionDu: j("2026-10-17"), regles: { "retractation.delai": regle(30, "jours"), "retour.frais": regle("client") } });
const ancienne = conditions(`${SITE}/cgv/particuliers-20240101.pdf`, { destinataires: "PARTICULIERS", versionDu: j("2024-01-01"), regles: { "retractation.delai": regle(14, "jours"), "remboursement.delai": regle(14, "jours") } });
const professionnels = conditions(`${SITE}/cgv/professionnels-20261101.pdf`, { destinataires: "PROFESSIONNELS", versionDu: j("2026-11-01"), regles: { "retractation.delai": regle(7, "jours"), "resiliation.preavis": regle(3, "mois") } });
const livraison = conditions(`${SITE}/livraison`, { type: "LIVRAISON", regles: { "livraison.delai": regle("2 à 5", "jours ouvrés"), "retour.frais": regle("vendeur") } });
const garantie = conditions(`${SITE}/garantie`, { type: "GARANTIE", regles: { "garantie.commerciale": regle(2, "ans") } });
const prochaine = conditions(`${SITE}/cgv/particuliers-20270110.pdf`, { destinataires: "PARTICULIERS", versionDu: j("2027-01-10"), regles: { "retractation.delai": regle(60, "jours") } });

const vend = { relations: [relation("atelier-du-port.fr", SIREN)], societes: new Map([[SIREN, societe(SIREN)]]), canaux: [canal("atelier-du-port.fr", { echeanceLe: j("2030-01-01") })] };
const page = (documents: VersionCgv[], le = MAINTENANT, plus: object = {}) => composerBoutique(boutique({ ...vend, conditions: documents, ...plus }), le);
const contenu = (documents: VersionCgv[], le = MAINTENANT) => page(documents, le).contenu as ContenuBoutique;
const lues = (c: ContenuBoutique) => c.regles.map((r) => `${r.libelle} : ${r.valeur}`);

function* ordres<T>(l: T[]): Generator<T[]> {
  if (l.length < 2) { yield l; return; }
  for (let i = 0; i < l.length; i++) for (const reste of ordres([...l.slice(0, i), ...l.slice(i + 1)])) yield [l[i], ...reste];
}

describe("le bon document", () => {
  test("les conditions des particuliers, en vigueur, quel que soit l’ordre de lecture", () => {
    const tous = [sommaire, particuliers, ancienne, professionnels, livraison, garantie];
    const attendu = page(tous);
    const c = attendu.contenu as ContenuBoutique;
    assert.deepEqual([c.conditions?.url, c.conditions?.versionDu], [particuliers.url, "2026-10-17"]);
    assert.deepEqual(lues(c), ["Délai de rétractation annoncé : 30 jours", "Frais de retour : à votre charge", "Délai de livraison annoncé : 2 à 5 jours ouvrés", "Garantie commerciale : 2 ans"]);
    // Ce que les conditions ne disent pas vient d'une autre page, qui se nomme ; jamais d'une version remplacée.
    assert.deepEqual(c.regles.map((r) => r.url), [particuliers.url, particuliers.url, livraison.url, garantie.url]);
    let n = 0;
    for (const l of ordres(tous)) { assert.deepEqual(page(l).contenu, attendu.contenu); n++; }
    assert.equal(n, 720);
  });

  test("une page « Livraison » n’est pas des conditions de vente", () => {
    const c = contenu([livraison]);
    assert.equal(c.conditions, null, "le lien « Conditions de vente » n’y mène jamais");
    assert.deepEqual(lues(c), ["Frais de retour : pris en charge par le vendeur", "Délai de livraison annoncé : 2 à 5 jours ouvrés"]);
  });

  test("rien pour les particuliers dans un document réservé aux professionnels, refusé ou douteux", () => {
    for (const d of [professionnels, { ...particuliers, controle: "REFUSE" as const }, { ...particuliers, etat: "CONTRADICTOIRE" as const }]) {
      const c = contenu([d]);
      assert.deepEqual([c.conditions, c.regles], [null, []]);
    }
  });

  test("une version annoncée prend la suite le jour dit, sans nouvelle visite", () => {
    const avant = page([particuliers, prochaine]);
    assert.equal((avant.contenu as ContenuBoutique).conditions?.url, particuliers.url);
    assert.equal(avant.revoirLe, "2027-01-10", "la fiche demande à être refaite ce jour-là");
    const apres = contenu([particuliers, prochaine], new Date("2027-01-10T02:30:00Z"));
    assert.equal(apres.conditions?.url, prochaine.url);
    assert.equal(lues(apres)[0], "Délai de rétractation annoncé : 60 jours");
  });
});

describe("des règles lisibles", () => {
  test("chaque valeur se lit comme on la dirait", () => {
    const dire = (cle: string, r: unknown) => reglesDe([conditions("x", { regles: { [cle]: r } as never })])[0]?.valeur ?? null;
    assert.equal(dire("garantie.commerciale", regle(2, "ans")), "2 ans");
    assert.equal(dire("garantie.commerciale", regle(1, "ans")), "1 an");
    assert.equal(dire("resiliation.preavis", regle(1, "mois")), "1 mois");
    assert.equal(dire("reclamation.delai", regle(1, "jours ouvrés")), "1 jour ouvré");
    assert.equal(dire("livraison.delai", regle("48 à 72", "heures")), "48 à 72 heures");
    // Ce que l'on ne sait pas lire ne s'affiche pas.
    for (const r of [null, 30, "30 jours", {}, regle(30), regle("", "jours"), { valeur: { n: 3 }, unite: "jours" }]) assert.equal(dire("retractation.delai", r), null);
    assert.equal(dire("retour.frais", regle("inconnu")), null);
    assert.deepEqual(reglesDe([conditions("x", { regles: null as never })]), []);
    assert.deepEqual(reglesDe([conditions("x", { regles: { "autre.chose": regle(3, "jours") } as never })]), []);
  });

  test("la première réponse dit le délai et qui paie le retour", () => {
    const phrase = (d: VersionCgv[], plus: object = {}) => page(d, MAINTENANT, plus).contenu.reponse.find((x) => x.cle === "regle");
    const p = phrase([particuliers])!;
    assert.equal(p.texte, "Pour changer d’avis, le site annonce 30 jours ; les frais de retour sont à votre charge.");
    assert.deepEqual([p.preuve?.url, p.preuve?.le], [particuliers.url, "2026-10-17"]);
    assert.equal(phrase([livraison])?.texte, "D’après le site, les frais de retour sont pris en charge par le vendeur.");
    assert.equal(phrase([sommaire]), undefined);
  });
});

describe("trop ancien pour être suivi", () => {
  const VU = "2026-12-10";
  test("sans nouvelle lecture, les règles et la consigne « facturé par un partenaire » se taisent le jour annoncé", () => {
    const fin = ajouterJours(VU, VALIDITE.conditions);
    const montage = { ...fait("atelier-du-port.fr", "service.montage", { facturePar: "partenaire", versionDu: "2026-10-17" }), prochaineVerificationLe: versDate(fin) };
    const le = (jour: string, heure: string) => page([particuliers], new Date(`${jour}T${heure}Z`), { faits: [montage] });
    const etat = (f: ReturnType<typeof page>) => { const c = f.contenu as ContenuBoutique; return [c.conditions !== null, c.regles.length, c.services.length]; };
    assert.equal(le(VU, "08:00:00").revoirLe, fin);
    assert.deepEqual(etat(le(ajouterJours(fin, -1), "23:59:00")), [true, 2, 1]);
    // À trois heures du matin comme à midi : la page refaite dans la nuit ne revient pas dessus.
    for (const h of ["00:01:00", "03:00:00", "14:00:00"]) assert.deepEqual(etat(le(fin, h)), [false, 0, 0], h);
  });

  test("un document relu garde sa place, même daté d’il y a des années", () => {
    assert.equal(conditionsDe([ancienne], MAINTENANT).cgv?.url, ancienne.url);
    assert.deepEqual(conditionsDe([{ ...ancienne, verifieLe: j("2026-01-10") }], MAINTENANT).documents, []);
  });
});
