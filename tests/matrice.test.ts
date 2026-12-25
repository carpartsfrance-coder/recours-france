/** La matrice des champs : chaque mesure doit se lire sur le vrai schéma, compter juste, et ne rien écrire. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Comptes } from "../src/components/fiche/comptes";
import { analyserComptes } from "../src/lib/analyse/finances";
import { SOURCES } from "../src/lib/connecteurs";
import { CHAMPS, CONNUS, GISEMENTS, POUR_TOUTES, VUES } from "../src/lib/matrice";
import { documentChamps, mesurerChamps } from "../src/lib/mesure/champs";
import { baseNeuve, RACINE, type BaseEssai } from "./aide/base";
import { j } from "./aide/fiches";

let base: BaseEssai;
const p = () => base.prisma;
before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });

describe("la matrice", () => {
  test("chaque champ est décrit une fois, et chaque nom cité existe", () => {
    const noms = CHAMPS.map((c) => `${c.flux}|${c.nom}`);
    assert.equal(new Set(noms).size, noms.length);
    for (const n of [...Object.keys(CONNUS), ...POUR_TOUTES]) assert.ok(CHAMPS.some((c) => c.nom === n), n);
    for (const c of CHAMPS) assert.ok(c.mesure || c.note || c.etat === "écarté", `${c.nom} : ni mesure ni explication`);
    // Un champ gardé ou écarté sans être montré doit dire pourquoi.
    for (const c of CHAMPS.filter((x) => x.etat === "stocké")) assert.ok(c.note, c.nom);
  });

  test("les commandes citées visent des sources qui existent", () => {
    const connues = new Set(Object.keys(SOURCES));
    for (const g of GISEMENTS) for (const [, nom] of g.commande.matchAll(/importer -- ([a-z-]+)/g)) assert.ok(connues.has(nom), nom);
  });

  test("chaque mesure compte juste, sans rien écrire", async () => {
    const [a, b] = ["001000016", "001000024"];
    const societe = (siren: string, plus: object = {}) => p().entreprise.create({ data: { siren, denomination: `ESSAI ${siren}`, slug: `essai-${siren}`, ...plus } });
    const { id } = await societe(a, { adresseSiege: "1 rue des Essais", capital: 5000 });
    await societe(b);
    await societe("001000032", { etatAdministratif: "CESSEE" });
    await p().boutique.create({ data: { domaine: "un-exemple.fr", nom: "Un", slug: "un-exemple-fr", entrepriseId: id } });
    await p().boutique.create({ data: { domaine: "deux-exemple.fr", nom: "Deux", slug: "deux-exemple-fr" } });
    await p().successionEtablissement.create({ data: { siretPrecedent: `${a}00011`, siretSuivant: `${b}00011`, date: j("2025-01-01") } });
    await p().successionEtablissement.create({ data: { siretPrecedent: `${b}00011`, siretSuivant: `${b}00029`, date: j("2025-02-01"), transfertSiege: true } });
    const avant = await p().$queryRawUnsafe<{ n: number }[]>(`SELECT sum(n_tup_ins + n_tup_upd + n_tup_del)::int AS n FROM pg_stat_user_tables`);
    const r = await mesurerChamps(p(), { echantillon: 100 });
    assert.deepEqual([r.entreprises.total, r.entreprises.echantillon, r.boutiques.total, r.entreprises.proposees], [2, 2, 2, 0]);
    const voir = (nom: string) => r.lignes.find((l) => l.champ.nom === nom)!;
    assert.deepEqual([voir("Raison sociale").toutes, voir("Adresse du siège, si diffusable").toutes, voir("Capital et devise").toutes, voir("Successions entre sociétés").toutes], [1, 0.5, 0.5, 1]);
    assert.equal(voir("Raison sociale").proposees, null, "aucune fiche proposée : rien à compter, pas zéro");
    // Toutes les vues ont bien été interrogées, donc toutes les conditions se lisent.
    assert.equal(r.lignes.filter((l) => l.champ.mesure && l.toutes === null).length, 0);
    assert.equal(Object.keys(VUES).every((v) => CHAMPS.some((c) => c.mesure?.vue === v)), true, "une vue ne sert à rien");
    const apres = await p().$queryRawUnsafe<{ n: number }[]>(`SELECT sum(n_tup_ins + n_tup_upd + n_tup_del)::int AS n FROM pg_stat_user_tables`);
    assert.equal(apres[0].n, avant[0].n);
    const texte = documentChamps(r, { le: "25 décembre 2026", base: "essai" });
    assert.match(texte, /\| Adresse du siège, si diffusable \| 50 % \| — \| ≈ 1 \| affiché \|/);
  });

  test("le document du dépôt suit la liste", () => {
    const texte = readFileSync(path.join(RACINE, "docs/seo/MATRICE-CHAMPS.md"), "utf8");
    for (const c of CHAMPS) assert.ok(texte.includes(`| ${c.nom} |`), `${c.nom} : relancer npm run mesure:champs`);
    for (const g of GISEMENTS) assert.ok(texte.includes(g.source), g.source);
  });
});

describe("le tableau replié des comptes", () => {
  const ex = (cloture: string, valeurs: object, ratios?: Record<string, number>) => ({
    cloture, perimetre: "SOCIAL" as const, typeBilan: "COMPLET", dureeMois: 12, devise: "EUR", confidentialite: "PUBLIC" as const, depotLe: null, publicationLe: null, depotReference: null, depotUrl: null, sourceMontants: "INPI", montantsLe: "2026-12-01", valeurs, ...(ratios ? { ratios } : {}),
  });
  const rendu = (l: ReturnType<typeof ex>[]) => renderToStaticMarkup(React.createElement(Comptes, { f: analyserComptes("Essai", l as never)!, nom: "Essai" })).replace(/[\u00a0\u202f]/g, " ");

  test("tous les montants publiés, un trou reste un trou, un délai absurde se tait", () => {
    const h = rendu([
      ex("2025-12-31", { chiffreAffaires: 1_000_000, stocks: 0, margeBrute: 400_000 }, { creditFournisseursJours: 45.4, creditClientsJours: -12 }),
      ex("2024-12-31", { chiffreAffaires: 900_000, margeBrute: 380_000 }, { creditFournisseursJours: 5000 }),
    ]);
    assert.match(h, /<details[^>]*><summary>Voir les autres montants publiés/);
    assert.match(h, /Marge brute.*?400 k€.*?380 k€/s);
    assert.match(h, /Stocks<\/th><td>0 €<\/td><td class="rff-manque">non publié/);
    assert.match(h, /Délai pour payer ses fournisseurs<\/th><td>45 jours<\/td><td class="rff-manque">non publié/);
    assert.doesNotMatch(h, /payée par ses clients|Total du bilan/);
  });

  test("le dépôt au registre et l’annonce au BODACC sont deux dates distinctes", () => {
    const h = rendu([{ ...ex("2025-12-31", { chiffreAffaires: 10 }), depotLe: "2026-06-28", publicationLe: "2026-07-05", depotUrl: "https://www.bodacc.fr/x" } as never, { ...ex("2024-12-31", { chiffreAffaires: 9 }), publicationLe: "2025-07-06", depotUrl: "https://www.bodacc.fr/y" } as never]);
    assert.match(h, /exercice 2025, déposé le 28 juin 2026, <a[^>]*x"[^>]*>annonce parue au BODACC le 5 juillet 2026/);
    assert.match(h, /; exercice 2024, <a[^>]*y"[^>]*>annonce parue au BODACC le 6 juillet 2025/);
  });

  test("rien de plus que les ventes et le résultat : pas de tableau vide", () => {
    assert.doesNotMatch(rendu([ex("2025-12-31", { chiffreAffaires: 10, resultatNet: 1 })]), /autres montants/);
  });
});
