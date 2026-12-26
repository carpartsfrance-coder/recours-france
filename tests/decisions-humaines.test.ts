/**
 * Ce qu'une personne décide dans l'administration, et ce que la machine en fait.
 *
 * Deux promesses : la décision se voit sur la fiche, et ni le robot ni l'import
 * suivant ne la défont. Quand la source change vraiment, la question revient.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { servirFauxSites, type ServeurFaux } from "../scripts/essais/faux-sites";
import { page, rcs, sirenExemple, sitePneus, siteSimple } from "../scripts/essais/sites-exemples";
import { importer } from "../src/lib/collecte/import";
import { dgccrf } from "../src/lib/connecteurs/dgccrf";
import { mediateursOfficiels } from "../src/lib/connecteurs/mediateurs";
import { proposerEnseignes, rappelconso } from "../src/lib/connecteurs/rappelconso";
import { uniteLegales } from "../src/lib/connecteurs/sirene";
import { versJour } from "../src/lib/dates";
import { champCorrigeable, correctionsDe, leverCorrection, poserCorrection, relireDecisions } from "../src/lib/faits/corrections";
import { controlerContact, DecisionImpossible, PLUSIEURS, preparerQuestions, trancher, type Demande } from "../src/lib/faits/decisions";
import { retirer } from "../src/lib/faits/retraits";
import { lireFiche } from "../src/lib/publication/lire";
import { passer, traiterDomaine } from "../src/lib/robot/file";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { COLONNES_UNITES, csv, dossier, jsonl, siren, unite } from "./aide/fichiers";

const [A, B, C, HEBERGEUR] = [sirenExemple(11), sirenExemple(22), sirenExemple(33), sirenExemple(900001)];
const J = (n: number) => new Date(Date.parse("2026-11-02T08:00:00Z") + n * 86_400_000);
const d = dossier();
let n = 0;
let base: BaseEssai;
let s: ServeurFaux;
const p = () => base.prisma;
const passage = (domaine: string, jour = 0) => traiterDomaine(p(), domaine, { reseau: s.reseau, attendre: async () => undefined, maintenant: J(jour) });
const question = (type: string) => p().verification.findFirstOrThrow({ where: { type } });
const regler = (type: string, plus: Partial<Demande> = {}, jour = 1) => question(type).then((q) => trancher(p(), { id: q.id, decision: "valider", auteur: "Camille", motif: "vérifié sur le site", maintenant: J(jour), ...plus }));
const ouvertes = async () => (await p().verification.findMany({ where: { etat: "OUVERTE" }, orderBy: { type: "asc" } })).map((q) => q.type);
const vendeurDe = async (domaine: string, jour = 1) => (await lireFiche(p(), "BOUTIQUE", domaine, J(jour)))!.contenu;
const refuse = (message: RegExp) => (e: unknown) => e instanceof DecisionImpossible && message.test(e.message);

before(async () => {
  base = await baseNeuve();
  s = await servirFauxSites({ ...sitePneus({ domaine: "pneus-exemple.fr", nom: "PNEUS EXEMPLE", siren: A }), "duo.fr": {}, "maison.fr": {}, "autre.fr": {} });
});
after(async () => { await s.fermer(); await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Entreprise", "Boutique", "DomaineWeb", "DocumentPublic", "CanalContact", "VersionCgv", "DesignationMediateur", "RelationActeur", "Fait", "Verification", "FicheTouchee", "Mediateur", "Lot", "ErreurCollecte", "DecisionAdministrative", "RappelProduit", "RappelLien", "RetraitDiffusion", "ExerciceComptable", "FichePublique", "VersionFiche" CASCADE`);
  await p().entreprise.createMany({ data: [A, B, C].map((x, i) => ({ siren: x, slug: `essai-${i}-${x}`, denomination: `ESSAI ${"ABC"[i]}`, secteur: "vente-distance", commune: "LILLE", departement: "59", codePostal: "59000", naf: "47.91B", categorieJuridique: "5710" })) });
  await p().mediateur.create({ data: { slug: "fevad", nom: "Médiateur du e-commerce de la Fevad", siteWeb: "https://www.mediateur-exemple.fr", cecmcVerifieLe: new Date("2026-09-01"), alias: ["Fevad"] } });
  const pneus = sitePneus({ domaine: "pneus-exemple.fr", nom: "PNEUS EXEMPLE", siren: A });
  Object.assign(s.sites, { "pneus-exemple.fr": pneus["pneus-exemple.fr"], "cdn.pneus-exemple.fr": pneus["cdn.pneus-exemple.fr"] });
  s.sites["duo.fr"] = siteSimple("duo.fr", `<p>Votre magasin de Lille est exploité par notre franchisé ${rcs("Duo Lille", A)}.</p><p>Votre magasin de Lyon est exploité par notre franchisé ${rcs("Duo Lyon", B, "Lyon")}.</p>`, "<p>Conditions applicables aux consommateurs.</p>", {
    "/contact": page("Contact", `<p>Service client : service.client@duo.fr</p><p>${"Écrivez-nous. ".repeat(30)}</p>`),
  })["duo.fr"];
});

describe("à qui appartient un site", () => {
  const reprendre = () => { const x = sitePneus({ domaine: "pneus-exemple.fr", nom: "REPRENEUR EXEMPLE", siren: B }); Object.assign(s.sites, { "pneus-exemple.fr": x["pneus-exemple.fr"], "cdn.pneus-exemple.fr": x["cdn.pneus-exemple.fr"] }); };

  test("changement confirmé à la main : le nouveau vendeur répond, l’ancien garde ses dates, le robot n’y revient pas", async () => {
    await passage("pneus-exemple.fr");
    reprendre();
    await passage("pneus-exemple.fr", 30);
    const r = await regler("CHANGEMENT_EXPLOITANT", { choix: B }, 31);
    assert.deepEqual(r.fiches.map((f) => `${f.type}:${f.cle}`), ["BOUTIQUE:pneus-exemple.fr", `ENTREPRISE:${B}`, `ENTREPRISE:${A}`]);
    assert.match(r.question.decision!, /^SIREN .* · vérifié sur le site$/);
    const c = await vendeurDe("pneus-exemple.fr", 31);
    assert.deepEqual([c.vendeur?.siren, c.vendeur?.prouve, c.vendeur?.preuve?.source, c.precedents.map((x) => [x.siren, x.au])], [B, true, "Vérifié par Recours France", [[A, "2026-11-02"]]]);
    assert.ok(c.mediateur && c.contacts.length > 3, "les contacts et le médiateur lus sur le site restent proposés");
    for (const jour of [38, 45, 60]) await passage("pneus-exemple.fr", jour);
    assert.deepEqual([(await vendeurDe("pneus-exemple.fr", 60)).vendeur?.siren, await ouvertes()], [B, []]);
    const b = (await lireFiche(p(), "ENTREPRISE", B, J(60)))!.contenu;
    assert.ok(b.contacts.length > 3 && b.mediateur, "la fiche de la société a les mêmes contacts que sa boutique");
  });

  test("changement refusé : rien ne bouge, et la même société n’est plus proposée", async () => {
    await passage("pneus-exemple.fr");
    reprendre();
    await passage("pneus-exemple.fr", 30);
    await regler("CHANGEMENT_EXPLOITANT", { decision: "refuser", motif: "erreur du site, corrigée" }, 31);
    for (const jour of [38, 60, 90]) await passage("pneus-exemple.fr", jour);
    const c = await vendeurDe("pneus-exemple.fr", 90);
    assert.deepEqual([c.vendeur?.siren, c.precedents, c.evenement, await ouvertes()], [A, [], null, []], "elle n’a jamais cessé de tenir le site");
    assert.ok((await p().relationActeur.findMany({ where: { versCle: B } })).every((x) => x.etat === "REFUSEE"));
    assert.equal((await lireFiche(p(), "ENTREPRISE", B, J(90)))!.contenu.sites.length, 0);
  });

  test("deux franchisés : l’hébergeur n’est pas proposé, et le choix écarte l’autre pour de bon", async () => {
    await passage("duo.fr");
    const { questions } = await preparerQuestions(p(), [await question("RATTACHEMENT_SITE")]);
    assert.deepEqual(questions[0].choix.map((x) => x.valeur), [A, B, PLUSIEURS]);
    assert.equal(questions[0].choix[0].libelle, "ESSAI A");
    await regler("RATTACHEMENT_SITE", { choix: ` ${A.slice(0, 3)} ${A.slice(3)} ` });
    for (const jour of [30, 60]) await passage("duo.fr", jour);
    const c = await vendeurDe("duo.fr", 60);
    assert.deepEqual([c.vendeur?.siren, c.choix, await ouvertes()], [A, [], []]);
    assert.deepEqual((await p().canalContact.findMany({ where: { remplaceLe: null } })).map((x) => x.siren).filter((x) => x !== A), []);
    assert.equal((await lireFiche(p(), "ENTREPRISE", B, J(60)))!.contenu.sites.length, 0, "la société écartée ne revendique plus le site");
  });

  test("« plusieurs vendent sous ce nom » : la page laisse le client choisir, sans reposer la question", async () => {
    await passage("duo.fr");
    await regler("RATTACHEMENT_SITE", { choix: PLUSIEURS });
    await passage("duo.fr", 30);
    const c = await vendeurDe("duo.fr", 30);
    assert.deepEqual([c.vendeur, c.choix.map((x) => x.siren), await ouvertes(), c.enControle], [null, [A, B], [], []]);
  });

  test("« aucune de celles-ci » : le site n’est rattaché à personne, jusqu’à ce qu’il nomme quelqu’un d’autre", async () => {
    await p().boutique.create({ data: { domaine: "duo.fr", nom: "Duo", slug: "duo-fr" } });
    await passage("duo.fr");
    await regler("RATTACHEMENT_SITE", { decision: "refuser", motif: "ce sont deux prestataires" });
    await passage("duo.fr", 30);
    assert.deepEqual([(await vendeurDe("duo.fr", 30)).choix, await ouvertes()], [[], []]);
    s.sites["duo.fr"] = siteSimple("duo.fr", `<p>Site édité par ${rcs("Tierce", C)}.</p>`, "<p>Conditions applicables aux consommateurs.</p>")["duo.fr"];
    await passage("duo.fr", 60);
    assert.equal((await vendeurDe("duo.fr", 60)).vendeur?.siren, C, "un vendeur enfin clair est retenu sans question");
  });

  test("un numéro mal écrit, absent du catalogue ou retiré du site ne passe pas", async () => {
    await passage("duo.fr");
    await assert.rejects(regler("RATTACHEMENT_SITE", { choix: "" }), refuse(/Choisissez une société/));
    await assert.rejects(regler("RATTACHEMENT_SITE", { choix: "12345" }), refuse(/neuf chiffres/));
    await assert.rejects(regler("RATTACHEMENT_SITE", { choix: HEBERGEUR }), refuse(/pas encore dans le catalogue/));
    await retirer(p(), { type: "ENTREPRISE", cle: C, origine: "MODERATION", motif: "essai" });
    await assert.rejects(regler("RATTACHEMENT_SITE", { choix: C }), refuse(/retirée du site/));
    assert.deepEqual(await ouvertes(), ["RATTACHEMENT_SITE"], "la question attend toujours");
  });
});

describe("quel médiateur", () => {
  const MAISON = (nom: string, e = B) => siteSimple("maison.fr", `<p>Site édité par ${rcs("Maison", e)}.</p>`, `<h2>Médiation</h2><p>Le médiateur de la consommation est : ${nom}, 3 rue du Test, 75001 Paris</p>`)["maison.fr"];

  test("un nom reconnu à la main vaut pour tous les sites qui l’emploient, et survit à la liste officielle", async () => {
    s.sites["maison.fr"] = MAISON("Médiation Imaginaire");
    s.sites["autre.fr"] = siteSimple("autre.fr", `<p>Site édité par ${rcs("Autre", C)}.</p>`, "<h2>Médiation</h2><p>Le médiateur de la consommation est : Médiation Imaginaire, 3 rue du Test, 75001 Paris</p>")["autre.fr"];
    await passage("maison.fr");
    await passage("autre.fr");
    const m = await p().mediateur.create({ data: { slug: "mediateur-du-test", nom: "Médiateur du test", siteWeb: "https://mediateur-test.exemple.fr", cecmcVerifieLe: new Date("2026-09-01") } });
    const q = await p().verification.findFirstOrThrow({ where: { type: "MEDIATEUR_INCONNU", sujetCle: "maison.fr" } });
    await trancher(p(), { id: q.id, decision: "valider", choix: m.id, auteur: "Camille", maintenant: J(1) });
    assert.deepEqual([(await vendeurDe("maison.fr")).mediateur?.nom, (await vendeurDe("autre.fr")).mediateur?.nom, await ouvertes()], ["Médiateur du test", "Médiateur du test", []]);
    // La liste officielle arrive, puis le robot repasse.
    await importer(p(), mediateursOfficiels, jsonl(path.join(d, `m${++n}.jsonl`), [...Array.from({ length: 20 }, (_, i) => ({ mediateur: `Médiateur d’essai ${i}`, url: `https://m${i}.exemple.fr`, libelle_secteur: "Autres", categorie: "Services" })), { mediateur: "Médiateur du test", url: "https://mediateur-test.exemple.fr", libelle_secteur: "Autres", categorie: "Services" }]), { millesime: "2026-12-01" });
    await passage("maison.fr", 30);
    assert.equal((await vendeurDe("maison.fr", 30)).mediateur?.nom, "Médiateur du test");
    assert.deepEqual((await p().mediateur.findUniqueOrThrow({ where: { id: m.id } })).alias, ["Médiation Imaginaire"]);
  });

  test("refusé, il n’est plus demandé ; un autre nom, si", async () => {
    s.sites["maison.fr"] = MAISON("Médiation Imaginaire");
    await passage("maison.fr");
    await regler("MEDIATEUR_INCONNU", { decision: "refuser", motif: "ce n’est pas un médiateur" });
    await passage("maison.fr", 30);
    assert.deepEqual([(await vendeurDe("maison.fr", 30)).mediateur, await ouvertes()], [null, []]);
    s.sites["maison.fr"] = MAISON("Conciliateurs Réunis");
    await passage("maison.fr", 60);
    assert.deepEqual(await ouvertes(), ["MEDIATEUR_INCONNU"]);
  });

  test("deux médiateurs sur le même site : on garde celui des conditions en vigueur, même si le site change de mains", async () => {
    s.sites["maison.fr"] = { ...MAISON("Médiation Imaginaire"), "/contact": page("Contact", `<h2>Médiation</h2><p>Vous pouvez saisir le médiateur : FEVAD, https://www.mediateur-exemple.fr</p><p>${"Écrivez-nous. ".repeat(30)}</p>`) };
    await passage("maison.fr");
    assert.deepEqual([(await vendeurDe("maison.fr")).mediateurContradictoire, await ouvertes()], [true, ["MEDIATEUR_CONTRADICTOIRE"]]);
    const { questions } = await preparerQuestions(p(), [await question("MEDIATEUR_CONTRADICTOIRE")]);
    const fevad = questions[0].choix.find((x) => /fevad/i.test(x.libelle))!;
    assert.equal(fevad.detail, "sur la liste officielle");
    await regler("MEDIATEUR_CONTRADICTOIRE", { choix: fevad.valeur });
    assert.deepEqual([(await vendeurDe("maison.fr")).mediateur?.nom, await ouvertes()], ["Médiateur du e-commerce de la Fevad", []]);
    await passage("maison.fr", 30);
    assert.equal((await vendeurDe("maison.fr", 30)).mediateur?.nom, "Médiateur du e-commerce de la Fevad");
    // Repris par une autre société : le texte du site n'a pas bougé, la décision non plus.
    await p().relationActeur.create({ data: { deType: "ENTREPRISE", deCle: C, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: B, etat: "CONFIRMEE", source: "BODACC", sourceRef: "A20261215-1", du: J(43), extracteur: "essai" } });
    s.sites["maison.fr"] = { ...s.sites["maison.fr"], "/mentions-legales": MAISON("Médiation Imaginaire", C)["/mentions-legales"] };
    await passage("maison.fr", 60);
    const c = await vendeurDe("maison.fr", 60);
    assert.deepEqual([c.vendeur?.siren, c.mediateurContradictoire, await ouvertes()], [C, false, []]);
  });
});

describe("décisions officielles, enseignes et bilans", () => {
  const decision = (plus: object = {}) => ({ reference: "2026-14", type: "Injonction", entite: "ESSAI A", siren: A, objet: "Affichage des prix", date_publication: "2026-11-20", url: "https://www.economie.gouv.fr/dgccrf/essai", suites: "", ...plus });
  const publier = (l: object[], millesime: string) => importer(p(), dgccrf, jsonl(path.join(d, `d${++n}.jsonl`), l), { millesime });
  const sanctions = async (x: string, jour = 40) => (await lireFiche(p(), "ENTREPRISE", x, J(jour)))!.contenu.sanctions.length;

  test("rien avant lecture ; validée, elle paraît et tient ; modifiée à la source, elle se relit", async () => {
    await publier([decision()], "2026-11-25");
    assert.equal(await sanctions(A), 0);
    await regler("DECISION_ADMINISTRATIVE", { choix: A }, 30);
    assert.equal(await sanctions(A), 1);
    await publier([decision(), decision({ reference: "2026-15", entite: "INCONNUE", siren: "" })], "2026-11-26");
    assert.equal(await sanctions(A), 1, "le fichier suivant ne défait rien");
    await publier([decision({ suites: "Mise en conformité constatée" })], "2026-11-27");
    assert.deepEqual([await sanctions(A), await ouvertes()], [0, ["DECISION_ADMINISTRATIVE"]]);
  });

  test("refusée, elle ne revient pas ; une personne physique n’en porte jamais", async () => {
    await publier([decision()], "2026-11-25");
    await p().entreprise.update({ where: { siren: A }, data: { categorieJuridique: "1000" } });
    await assert.rejects(regler("DECISION_ADMINISTRATIVE", { choix: A }), refuse(/personne physique/));
    await regler("DECISION_ADMINISTRATIVE", { decision: "refuser", motif: "homonyme" });
    await publier([decision(), decision({ reference: "2026-16", entite: "ESSAI C", siren: C })], "2026-11-28");
    assert.deepEqual([await sanctions(A), await p().verification.count({ where: { etat: "OUVERTE", sujetCle: "dgccrf:2026-14" } })], [0, 0]);
  });

  test("une enseigne confirmée reçoit ses rappels, passés et à venir", async () => {
    const rappel = (i: number) => ({ numero_fiche: `2026-11-${String(i).padStart(4, "0")}`, numero_version: 1, libelle: `Produit ${i}`, motif_rappel: "Défaut", distributeurs: "Grand Panier", date_publication: "2026-11-10", lien_vers_la_fiche_rappel: `https://rappel.conso.gouv.fr/fiche-rappel/${i}/Interne` });
    const rappels = (k: number, millesime: string) => importer(p(), rappelconso, jsonl(path.join(d, `r${++n}.jsonl`), Array.from({ length: k }, (_, i) => rappel(i + 1))), { millesime });
    await p().entreprise.update({ where: { siren: C }, data: { denomination: "GRAND PANIER" } });
    await rappels(6, "2026-11-20");
    await proposerEnseignes(p());
    const { questions } = await preparerQuestions(p(), [await question("ENSEIGNE_SANS_SOCIETE")]);
    assert.deepEqual(questions[0].choix.map((x) => x.valeur), [C]);
    await regler("ENSEIGNE_SANS_SOCIETE", { choix: C });
    assert.equal(await p().rappelLien.count({ where: { sujetCle: C, etat: "CONFIRMEE" } }), 6);
    await rappels(8, "2026-11-21");
    assert.equal(await p().rappelLien.count({ where: { sujetCle: C, etat: "CONFIRMEE" } }), 8);
  });
});

describe("corriger une information", () => {
  const corriger = (champ: string, saisie: string, plus: object = {}) => poserCorrection(p(), { siren: siren(1), champ, saisie, motif: "vu sur le registre", auteur: "Camille", maintenant: J(0), ...plus });
  const sirene = (plus: Record<string, unknown>, millesime: string) => importer(p(), uniteLegales, csv(path.join(d, `u${++n}.csv`), COLONNES_UNITES, [unite(1, plus)]), { millesime });
  const nom = async (jour = 1) => (await lireFiche(p(), "ENTREPRISE", siren(1), J(jour)))!.contenu.nom;
  beforeEach(async () => { await sirene({ denominationUniteLegale: "MAISON DU TEST" }, "2026-10-01"); });

  test("la correction passe devant l’import, et l’import suivant ne l’efface pas", async () => {
    const avant = await nom();
    const r = await corriger("denomination", "Maison des Tests");
    assert.ok("fiches" in r && r.avant === "MAISON DU TEST");
    assert.notEqual(await nom(), avant);
    assert.match(await nom(), /tests/i);
    await sirene({ denominationUniteLegale: "MAISON DU TEST", trancheEffectifsUniteLegale: "11" }, "2026-11-01");
    assert.match(await nom(), /tests/i, "l’import a relu la société, la correction tient");
    assert.deepEqual(await relireDecisions(p(), J(2)), { relues: 1, sansObjet: 0, aRevoir: 0, expirees: 0 }, "la source n’a pas bougé : rien à demander");
  });

  test("la source finit par dire la même chose : la correction s’efface d’elle-même", async () => {
    await corriger("denomination", "Maison des Tests");
    await sirene({ denominationUniteLegale: "MAISON DES TESTS" }, "2026-11-01");
    assert.equal((await relireDecisions(p(), J(2))).sansObjet, 1);
    assert.equal((await correctionsDe(p(), siren(1))).length, 0);
    assert.match(await nom(), /tests/i);
  });

  test("la source dit autre chose : une personne relit, et sa réponse tient", async () => {
    await corriger("denomination", "Maison des Tests");
    await sirene({ denominationUniteLegale: "NOUVELLE MAISON" }, "2026-11-01");
    assert.equal((await relireDecisions(p(), J(2))).aRevoir, 1);
    assert.equal((await relireDecisions(p(), J(3))).aRevoir, 0, "la question ne se pose qu’une fois");
    const q = await question("CORRECTION_A_REVOIR");
    assert.deepEqual([q.valeurActuelle, q.valeurProposee, (q.sources as { valeur: string }[]).map((x) => x.valeur)], ["Maison des Tests", "NOUVELLE MAISON", ["NOUVELLE MAISON", "MAISON DU TEST", "Maison des Tests"]]);
    await regler("CORRECTION_A_REVOIR", { decision: "refuser", motif: "le nom commercial n’a pas changé" }, 4);
    assert.match(await nom(5), /tests/i);
    assert.equal((await relireDecisions(p(), J(5))).aRevoir, 0, "gardée en connaissance de cause");
    await sirene({ denominationUniteLegale: "TROISIEME NOM" }, "2026-12-01");
    assert.equal((await relireDecisions(p(), J(40))).aRevoir, 1, "un autre changement rouvre la question");
    await regler("CORRECTION_A_REVOIR", {}, 41);
    assert.match(await nom(42), /troisi/i, "la source reprend la main");
  });

  test("sans rien de neuf, une correction se relit tout de même au bout d’un an", async () => {
    await corriger("denomination", "Maison des Tests");
    assert.equal((await relireDecisions(p(), J(300))).aRevoir, 0);
    assert.equal((await relireDecisions(p(), J(366))).aRevoir, 1);
    assert.match((await question("CORRECTION_A_REVOIR")).cause, /est à relire/);
  });

  test("une saisie fausse est refusée avec son explication", async () => {
    for (const [champ, saisie, dit] of [["capital", "dix mille", /Valeur illisible/], ["dateCessation", "31/02/2026", /Valeur illisible/], ["siteWeb", "pas un site", /Valeur illisible/], ["etatAdministratif", "peut-être", /Valeur illisible/], ["denomination", "Maison du test", /rien à corriger/], ["representantLegal", "X", /ne se corrige pas ici/]] as const) {
      const r = await corriger(champ, saisie);
      assert.ok("erreur" in r && dit.test(r.erreur), `${champ} : ${JSON.stringify(r)}`);
    }
    assert.deepEqual([champCorrigeable("capital")!.lire("1 234 567,50 €"), champCorrigeable("siteWeb")!.lire("www.Exemple.fr/accueil"), champCorrigeable("dateCessation")!.lire("31 décembre 2025"), champCorrigeable("etatAdministratif")!.lire("Fermée")], [1234567.5, "https://exemple.fr", "2025-12-31", "CESSEE"]);
  });

  test("retirer une correction rend la main à la source, sans effacer la trace", async () => {
    await corriger("denomination", "Maison des Tests");
    const [c] = await correctionsDe(p(), siren(1));
    await leverCorrection(p(), c.id, "posée par erreur", "Camille", J(3));
    assert.match(await nom(4), /du test/i);
    const f = await p().fait.findUniqueOrThrow({ where: { id: c.id } });
    assert.deepEqual([f.controle, f.motif, f.controlePar, versJour(f.remplaceLe)], ["EXPIRE", "posée par erreur", "Camille", versJour(J(3))]);
    assert.ok("fiches" in (await corriger("denomination", "Maison des Tests")), "on peut la reposer");
  });
});

describe("contacts", () => {
  const telephone = () => p().canalContact.findFirstOrThrow({ where: { domaine: "pneus-exemple.fr", type: "TELEPHONE" } });
  const montre = async (jour: number) => (await vendeurDe("pneus-exemple.fr", jour)).contacts.some((c) => c.type === "TELEPHONE");

  test("caché, il ne revient pas avec le robot ; remontré, si", async () => {
    await passage("pneus-exemple.fr");
    await controlerContact(p(), { id: (await telephone()).id, decision: "cacher", maintenant: J(1) });
    await passage("pneus-exemple.fr", 30);
    assert.equal(await montre(30), false);
    await controlerContact(p(), { id: (await telephone()).id, decision: "montrer", maintenant: J(31) });
    assert.equal(await montre(31), true);
  });

  test("vérifié à la main, il tient six mois ; quinze jours avant la fin, on demande", async () => {
    await passage("pneus-exemple.fr");
    await controlerContact(p(), { id: (await telephone()).id, decision: "confirmer", maintenant: J(0) });
    await passage("pneus-exemple.fr", 10);
    assert.equal(versJour((await telephone()).echeanceLe), versJour(J(180)), "le passage du robot ne raccourcit pas la vérification humaine");
    assert.equal((await relireDecisions(p(), J(150))).aRevoir, 0);
    assert.equal((await relireDecisions(p(), J(170))).aRevoir, 1);
    await regler("CONTACT_A_REVOIR", {}, 171);
    assert.deepEqual([await montre(200), versJour((await telephone()).echeanceLe)], [true, versJour(J(351))]);
    assert.equal((await relireDecisions(p(), J(340))).aRevoir, 1, "la question revient à l’échéance suivante");
    await regler("CONTACT_A_REVOIR", { decision: "refuser", motif: "numéro coupé" }, 341);
    assert.equal(await montre(341), false);
  });
});

describe("la file", () => {
  test("deux personnes sur la même question : la seconde est prévenue, rien n’est écrit deux fois", async () => {
    await passage("duo.fr");
    const q = await question("RATTACHEMENT_SITE");
    const essais = await Promise.allSettled([A, B].map((choix, i) => trancher(p(), { id: q.id, decision: "valider", choix, auteur: ["Camille", "Dominique"][i], maintenant: J(1) })));
    assert.deepEqual(essais.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
    const perdu = essais.find((x) => x.status === "rejected") as PromiseRejectedResult;
    assert.ok(refuse(/^Déjà réglée par (Camille|Dominique)/)(perdu.reason));
    const gagnant = essais[0].status === "fulfilled" ? A : B;
    assert.equal((await vendeurDe("duo.fr")).vendeur?.siren, gagnant);
  });

  test("refuser ou fermer demande un motif ; reporter met de côté, sauf si la source change d’avis", async () => {
    await passage("duo.fr");
    await assert.rejects(regler("RATTACHEMENT_SITE", { decision: "refuser", motif: "" }), refuse(/Dites pourquoi/));
    await regler("RATTACHEMENT_SITE", { decision: "reporter", motif: "" });
    await passage("duo.fr", 10);
    const q = await question("RATTACHEMENT_SITE");
    assert.deepEqual([q.etat, versJour(q.reporteeJusquau), q.decision], ["OUVERTE", versJour(J(31)), "Reportée par Camille"]);
    s.sites["duo.fr"] = siteSimple("duo.fr", `<p>Votre magasin de Lille est exploité par notre franchisé ${rcs("Duo Lille", A)}.</p><p>Votre magasin de Lyon est exploité par notre franchisé ${rcs("Duo Nice", C, "Nice")}.</p>`, "<p>Conditions applicables aux consommateurs.</p>")["duo.fr"];
    await passage("duo.fr", 20);
    assert.equal((await question("RATTACHEMENT_SITE")).reporteeJusquau, null, "la proposition a changé : la question revient tout de suite");
  });

  test("une question que le site ne pose plus finit par se fermer seule", async () => {
    await passage("duo.fr");
    await p().verification.updateMany({ data: { reexamenLe: J(30) } });
    assert.equal((await relireDecisions(p(), J(80))).expirees, 0);
    assert.equal((await relireDecisions(p(), J(95))).expirees, 1);
  });

  test("la fiche refaite part aussi dans la file de nuit : un arrêt du site au mauvais moment ne perd rien", async () => {
    await passage("duo.fr");
    await p().ficheTouchee.deleteMany();
    await regler("RATTACHEMENT_SITE", { choix: A });
    assert.deepEqual((await p().ficheTouchee.findMany({ orderBy: [{ type: "asc" }, { cle: "asc" }] })).map((t) => `${t.type}:${t.cle}`), [`ENTREPRISE:${A}`, `ENTREPRISE:${B}`, "BOUTIQUE:duo.fr"]);
    await passer(p(), { limite: 1, reseau: s.reseau, attendre: async () => undefined });
  });
});
