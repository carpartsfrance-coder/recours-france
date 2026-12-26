/**
 * L'administration, sur la base de démonstration : les questions qu'on lui pose,
 * ce qu'elle montre des sources, et ce qui disparaît quand on masque.
 *
 * Un masque n'a de sens que s'il vaut partout : la fiche, la page du site, la
 * recherche, les suggestions et le courrier du consommateur.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as Question from "../src/components/admin/question";
import type * as Etat from "../src/lib/collecte/etat";
import type * as Contacts from "../src/lib/contacts";
import type * as Decisions from "../src/lib/faits/decisions";
import type * as Retraits from "../src/lib/faits/retraits";
import type * as Lire from "../src/lib/publication/lire";
import type * as Reconstruire from "../src/lib/publication/reconstruire";
import type * as Recherche from "../src/lib/recherche";
import type * as Vitrine from "../scripts/essais/vitrine";
import { differences } from "../src/lib/publication/differences";
import { baseNeuve, type BaseEssai } from "./aide/base";

const DEMAIN = 86_400_000;

describe("les différences entre deux versions", () => {
  const avant = { type: "ENTREPRISE", nom: "Essai", chronologie: [{ le: "2025-03-02", titre: "Comptes 2024", preuve: { source: "BODACC" } }], contacts: [{ type: "EMAIL", valeur: "a@essai.fr", echeanceLe: "2027-01-01", verifieLe: "2026-12-01" }], capital: 10_000 };

  test("une annonce de plus fait une ligne de plus, pas un historique entier", () => {
    const apres = { ...avant, chronologie: [{ le: "2026-06-16", titre: "Comptes 2025", preuve: { source: "BODACC" } }, ...avant.chronologie] };
    assert.deepEqual(differences(avant, apres), [{ bloc: "Historique", moins: [], plus: ["16 juin 2026 · Comptes 2025"] }]);
  });
  test("une date de contrôle qui avance ne se raconte pas", () => {
    assert.deepEqual(differences(avant, { ...avant, contacts: [{ ...avant.contacts[0], echeanceLe: "2027-02-01", verifieLe: "2027-01-02" }] }), []);
  });
  test("une valeur remplacée montre les deux, une première version montre tout", () => {
    assert.deepEqual(differences(avant, { ...avant, nom: "Essai Nouveau" }), [{ bloc: "Nom", moins: ["Essai"], plus: ["Essai Nouveau"] }]);
    assert.ok(differences(null, avant).every((d) => d.moins.length === 0 && d.plus.length > 0));
  });
});

describe("l’administration, sur la démonstration", () => {
  let base: BaseEssai;
  let v: typeof Vitrine, d: typeof Decisions, r: typeof Retraits, lire: typeof Lire, q: typeof Recherche, c: typeof Contacts, etat: typeof Etat, carte: typeof Question, refaire: typeof Reconstruire;
  const p = () => base.prisma;
  const societe = async (siren: string) => (await lire.lireFiche(p(), "ENTREPRISE", siren))!;
  const site = async (domaine: string) => (await lire.lireFiche(p(), "BOUTIQUE", domaine))!;
  const courriels = (l: { contenu: { contacts: { type: string }[] } }) => l.contenu.contacts.filter((x) => x.type === "EMAIL").length;

  before(async () => {
    base = await baseNeuve();
    process.env.DATABASE_URL = base.url;
    process.env.REGLE_INDEXATION = "services";
    [v, d, r, lire, q, c, etat, carte, refaire] = await Promise.all([
      import("../scripts/essais/vitrine"), import("../src/lib/faits/decisions"), import("../src/lib/faits/retraits"), import("../src/lib/publication/lire"), import("../src/lib/recherche"),
      import("../src/lib/contacts"), import("../src/lib/collecte/etat"), import("../src/components/admin/question"), import("../src/lib/publication/reconstruire"),
    ]);
    await v.poserVitrine(p());
    await refaire.toucherTout(p(), "essai");
    await refaire.reconstruire(p());
  });
  after(async () => {
    const { prisma } = await import("../src/lib/db");
    await prisma.$disconnect();
    await base.fermer();
  });

  test("chaque type de question a son exemple, et une carte lisible", async () => {
    const lignes = await p().verification.findMany({ where: d.questionsAVoir(), orderBy: { priorite: "asc" } });
    assert.deepEqual([...new Set(lignes.map((x) => x.type))].sort(), Object.keys(d.TYPES_QUESTION).sort());
    const { questions, societes, mediateurs } = await d.preparerQuestions(p(), lignes);
    for (const question of questions) {
      const html = renderToStaticMarkup(React.createElement(carte.CarteQuestion, { question, societes, mediateurs }));
      const texte = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");
      // Une référence de rappel (« 2026-07-0777 ») n'est pas une date oubliée.
      assert.equal(/.{0,60}(?:undefined|null|\[object|NaN|\d{4}-\d{2}-\d{2}(?!\d)).{0,60}/.exec(texte)?.[0], undefined, question.v.type);
      assert.match(html, /value="valider"/);
      assert.match(html, /value="expirer"/, "on peut toujours fermer sans suite");
    }
  });

  test("une question remise à plus tard quitte la file, puis y revient à sa date", async () => {
    const x = await p().verification.findFirstOrThrow({ where: { type: "COMPTES_INCOHERENTS" } });
    await d.trancher(p(), { id: x.id, decision: "reporter", auteur: "Camille" });
    const vues = async (quand: Date) => (await p().verification.findMany({ where: d.questionsAVoir(quand) })).some((y) => y.id === x.id);
    assert.deepEqual([await vues(new Date()), await vues(new Date(Date.now() + 40 * DEMAIN))], [false, true]);
  });

  test("l’état des sources distingue à jour, en retard, jamais prise et arrêtée", async () => {
    const etats = new Map((await etat.etatDesSources(p())).map((s) => [s.nom, s]));
    assert.deepEqual([etats.get("bodacc")!.etat, etats.get("sirene-successions")!.etat, etats.get("bodacc")!.arrete], ["a-jour", "jamais", null]);
    const plusTard = new Map((await etat.etatDesSources(p(), new Date(Date.now() + 400 * DEMAIN))).map((s) => [s.nom, s.etat]));
    assert.deepEqual([plusTard.get("bodacc"), plusTard.get("sirene-successions")], ["en-retard", "jamais"]);
    await p().lot.create({ data: { source: "bodacc", cle: "essai-refuse", millesime: "2026-12-24", etat: "REFUSE", motif: "Moitié moins de lignes que la veille", debutLe: new Date(Date.now() + 1000) } });
    assert.equal(new Map((await etat.etatDesSources(p())).map((s) => [s.nom, s])).get("bodacc")!.arrete?.motif, "Moitié moins de lignes que la veille");
  });

  test("« ce qui a changé » se lit : aucun nom de champ, aucun code du programme", async () => {
    const versions = await p().versionFiche.findMany({ select: { cle: true, contenu: true } });
    assert.ok(versions.length > 60);
    for (const { cle, contenu } of versions) for (const d of differences(null, contenu)) {
      assert.match(d.bloc, /^[A-ZÀ-Ý][^A-Z]* ?/, `${cle}, bloc « ${d.bloc} »`);
      for (const ligne of d.plus) assert.doesNotMatch(ligne.replace(/https?:\S+/g, ""), /^[a-z]\w* : |\b[A-Z]{2,}_[A-Z_]+\b|\[object|undefined/, `${cle}, ${d.bloc}`);
    }
  });

  // ── Masquer ────────────────────────────────────────────────────────────────

  test("un courriel masqué sur la société l’est sur son site et dans les courriers, et inversement", async () => {
    const [siren, domaine] = [v.S.pneus, "pneus-exemple.fr"];
    assert.ok(courriels(await societe(siren)) > 0 && courriels(await site(domaine)) > 0);
    for (const sujet of [{ type: "ENTREPRISE" as const, cle: siren }, { type: "BOUTIQUE" as const, cle: domaine }]) {
      const masque = { ...sujet, portee: "CHAMP" as const, champ: "email", origine: "OPPOSITION" as const };
      await r.retirer(p(), { ...masque, motif: "Demande écrite" });
      for (const f of await r.fichesLiees(p(), sujet.type, sujet.cle)) await refaire.rafraichirFiche(p(), f.type, f.cle);
      assert.deepEqual([courriels(await societe(siren)), courriels(await site(domaine))], [0, 0], `masque posé sur ${sujet.cle}`);
      assert.equal((await c.contactsDe(p(), { siren })).filter((x) => x.type === "EMAIL").length, 0, "le courrier non plus");
      assert.ok((await c.contactsDe(p(), { siren })).length > 0, "les autres contacts restent");
      assert.ok(await r.lever(p(), masque, "Accord retrouvé"));
      for (const f of await r.fichesLiees(p(), sujet.type, sujet.cle)) await refaire.rafraichirFiche(p(), f.type, f.cle);
      assert.ok(courriels(await societe(siren)) > 0 && courriels(await site(domaine)) > 0, "le masque levé, ils reviennent");
    }
  });

  test("une adresse masquée ne sort plus nulle part, et ne fait pas recomposer les pages voisines", async () => {
    const siren = v.S.pneus;
    const e = await p().entreprise.findUniqueOrThrow({ where: { siren } });
    assert.ok(await r.adresseMontrable(p(), e));
    await r.retirer(p(), { type: "ENTREPRISE", cle: siren, portee: "ADRESSE", origine: "RECTIFICATION", motif: "Domicile du gérant" });
    const [trouvee] = (await q.chercherEntreprises(siren));
    assert.deepEqual([trouvee.adresseSiege, trouvee.codePostal, await r.adresseMontrable(p(), e), (await societe(siren)).contenu.identite.adresse], [null, null, null, null]);
    assert.equal((await site("pneus-exemple.fr")).origine, "version", "la page du site n’affichait pas cette adresse : elle ne change pas");
    await r.lever(p(), { type: "ENTREPRISE", cle: siren, portee: "ADRESSE", origine: "RECTIFICATION" }, "Fin de l’essai");
  });

  test("une enseigne masquée ne sert plus à retrouver la société", async () => {
    const siren = v.S.petite; // sa correction à la main lui donne une enseigne
    await p().entreprise.update({ where: { siren }, data: { enseigne: "ZIGZAG ESSAI" } });
    assert.deepEqual((await q.chercherEntreprises("zigzag essai")).map((x) => x.siren), [siren]);
    const masque = { type: "ENTREPRISE" as const, cle: siren, portee: "CHAMP" as const, champ: "enseigne", origine: "OPPOSITION" as const };
    await r.retirer(p(), { ...masque, motif: "Demande écrite" });
    assert.deepEqual(await q.chercherEntreprises("zigzag essai"), []);
    assert.deepEqual((await q.chercherEntreprises(siren)).map((x) => x.enseigne), [null], "elle se retrouve toujours par son numéro");
    await r.lever(p(), masque, "Fin de l’essai");
    await p().entreprise.update({ where: { siren }, data: { enseigne: null } });
  });

  test("une société retirée cesse d’être nommée ailleurs ; remise, elle l’est de nouveau", async () => {
    // Deux sociétés portent le nom « PNEUS EXEMPLE » : chacune cite l'autre.
    const [siren, homonyme] = [v.S.pneus, v.S.pneusLille];
    const cite = async () => (await societe(homonyme)).contenu.homonymes.some((h) => h.siren === siren);
    assert.ok(await cite());
    await p().purgeAttente.deleteMany();
    await r.retirer(p(), { type: "ENTREPRISE", cle: siren, origine: "MODERATION", motif: "Essai" });
    const aPurger = async () => { const l = (await p().purgeAttente.findMany()).map((x) => x.chemin); await p().purgeAttente.deleteMany(); return [siren, homonyme, "pneus-exemple-fr"].map((x) => l.some((c) => c.endsWith(x))); };
    assert.deepEqual(await aPurger(), [true, true, true], "sa page, celle de l’homonyme et celle du site quittent le cache, même sans personne devant l’écran");
    assert.deepEqual([await cite(), await lire.lireFiche(p(), "ENTREPRISE", siren)], [false, null]);
    const file = async () => (await p().ficheTouchee.count({ where: { cle: { in: [homonyme, "pneus-exemple.fr"] } } }));
    assert.equal(await file(), 2, "elles seront refaites même si la purge échoue");
    await refaire.reconstruire(p());
    assert.equal((await site("pneus-exemple.fr")).origine, "version");
    await p().purgeAttente.deleteMany();
    await r.lever(p(), { type: "ENTREPRISE", cle: siren, origine: "MODERATION" }, "Erreur de notre part");
    assert.deepEqual([await file(), await aPurger()], [2, [true, true, true]]);
    await refaire.reconstruire(p());
    assert.deepEqual([await cite(), (await site("pneus-exemple.fr")).contenu.vendeur?.siren], [true, siren]);
  });
});
