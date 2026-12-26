/**
 * D'une visite à la base, puis d'une visite à la suivante.
 *
 * Ce qui n'a pas changé ne doit rien réveiller, ce qui a disparu ne doit plus
 * être proposé, et ce qu'une personne a tranché ne doit pas être défait.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { servirFauxSites, type ServeurFaux } from "../scripts/essais/faux-sites";
import { page, rcs, sirenExemple, sitePneus, siteSimple } from "../scripts/essais/sites-exemples";
import { VerrouPerdu } from "../src/lib/collecte/verrou";
import { versJour } from "../src/lib/dates";
import { lireFiche } from "../src/lib/publication/lire";
import { SANS_CHANGEMENT } from "../src/lib/robot/enregistrer";
import { alimenter, bientotPerimes, passer, prendre, sitePartage, traiterDomaine } from "../src/lib/robot/file";
import { baseNeuve, type BaseEssai } from "./aide/base";

const [A, B, C, INCONNUE] = [sirenExemple(11), sirenExemple(22), sirenExemple(33), sirenExemple(44)];
const PNEUS = { domaine: "pneus-exemple.fr", nom: "PNEUS EXEMPLE", siren: A };
const J = (n: number) => new Date(Date.parse("2026-11-02T08:00:00Z") + n * 86_400_000);

let base: BaseEssai;
let s: ServeurFaux;
const p = () => base.prisma;
const passage = (domaine: string, jour = 0) => traiterDomaine(p(), domaine, { reseau: s.reseau, attendre: async () => undefined, maintenant: J(jour) });

before(async () => {
  base = await baseNeuve();
  s = await servirFauxSites({
    ...sitePneus(PNEUS), "maison.fr": {}, "marche.fr": {}, "panne.fr": {}, "duo.fr": {}, "lent.fr": {},
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`petit-${i}.fr`, siteSimple(`petit-${i}.fr`, `<p>Édité par ${rcs(`Petit ${i}`, B)}.</p>`)[`petit-${i}.fr`]])),
  });
});
after(async () => { await s.fermer(); await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Entreprise", "Boutique", "DomaineWeb", "DocumentPublic", "CanalContact", "VersionCgv", "DesignationMediateur", "RelationActeur", "Fait", "Verification", "FicheTouchee", "Mediateur", "SiteConnu", "Signalement" CASCADE`);
  await p().entreprise.createMany({ data: [A, B, C].map((siren, i) => ({ siren, slug: `essai-${siren}`, denomination: `ESSAI ${i}`, secteur: "commerce-de-detail" })) });
  await p().mediateur.create({ data: { slug: "fevad", nom: "Médiateur du e-commerce de la Fevad", siteWeb: "https://www.mediateur-exemple.fr", cecmcVerifieLe: new Date("2026-09-01"), alias: ["Fevad"] } });
  s.sites["pneus-exemple.fr"] = sitePneus(PNEUS)["pneus-exemple.fr"];
  s.sites["cdn.pneus-exemple.fr"] = sitePneus(PNEUS)["cdn.pneus-exemple.fr"];
});
const fiches = { boutique: async (domaine: string, jour: number) => (await lireFiche(p(), "BOUTIQUE", domaine, J(jour)))!.contenu, societe: async (siren: string, jour: number) => (await lireFiche(p(), "ENTREPRISE", siren, J(jour)))!.contenu };
const touchees = async () => (await p().ficheTouchee.findMany({ orderBy: [{ type: "asc" }, { cle: "asc" }] })).map((t) => `${t.type}:${t.cle}`);

describe("première visite", () => {
  test("du site à la base : exploitant, contacts, conditions, médiateur", async () => {
    const { bilan } = await passage("pneus-exemple.fr");
    assert.equal(bilan?.rattachement?.exploitant, A);
    const boutique = await p().boutique.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" }, include: { entreprise: true } });
    assert.deepEqual([boutique.entreprise?.siren, boutique.rattachementSource], [A, "mentions-legales"]);
    const canaux = await p().canalContact.findMany({ where: { domaine: "pneus-exemple.fr" }, orderBy: [{ type: "asc" }, { valeur: "asc" }] });
    assert.deepEqual(canaux.map((c) => c.type), ["FORMULAIRE", "EMAIL", "TELEPHONE", "ADRESSE_RECLAMATION", "ESPACE_CLIENT", "SUIVI"]);
    assert.ok(canaux.every((c) => c.siren === A && c.preuve && c.extracteur && c.echeanceLe), "chaque contact porte sa preuve et sa date limite");
    const cgv = await p().versionCgv.findMany({ where: { domaine: "pneus-exemple.fr" }, orderBy: { destinataires: "asc" } });
    assert.deepEqual(cgv.filter((c) => c.versionDu).map((c) => [c.destinataires, versJour(c.versionDu)]), [["PARTICULIERS", "2026-10-17"], ["PROFESSIONNELS", "2026-01-01"]]);
    const [m] = await p().designationMediateur.findMany();
    assert.deepEqual([m.etat, m.siren, versJour(m.referenceLe), m.mediateurId !== null], ["CONFIRMEE", A, "2026-09-01", true]);
    const faits = await p().fait.findMany({ orderBy: { champ: "asc" } });
    assert.deepEqual(faits.map((f) => [f.champ, f.valeur]), [["offre", "pneus"], ["service.montage", { facturePar: "partenaire", versionDu: "2026-10-17" }]]);
    assert.deepEqual(await touchees(), [`ENTREPRISE:${A}`, "BOUTIQUE:pneus-exemple.fr"]);
    const documents = await p().documentPublic.findMany();
    assert.ok(documents.length >= 8 && documents.every((d) => !("texte" in d)), "on garde l’adresse et l’empreinte, pas le contenu");
  });

  test("une page de contact de deux lignes se lit aussi", async () => {
    s.sites["maison.fr"] = siteSimple("maison.fr", `<p>Site édité par ${rcs("Maison", B)}.</p>`, "", { "/contact": "<!doctype html><title>Contact</title><h1>Contact</h1><p>service.client@maison.fr</p><p>03 20 00 00 05</p>" })["maison.fr"];
    await passage("maison.fr");
    assert.deepEqual((await p().canalContact.findMany({ where: { domaine: "maison.fr", type: { in: ["EMAIL", "TELEPHONE"] } }, orderBy: { type: "asc" } })).map((c) => c.valeur), ["service.client@maison.fr", "03 20 00 00 05"]);
  });

  test("une simulation n’écrit rien", async () => {
    const r = await traiterDomaine(p(), "pneus-exemple.fr", { reseau: s.reseau, attendre: async () => undefined, simulation: true });
    assert.ok(r.extraction!.canaux.length > 3);
    assert.deepEqual([await p().domaineWeb.count(), await p().canalContact.count(), await p().boutique.count()], [0, 0, 0]);
  });

  test("un site sans conditions de vente ne devient pas une boutique", async () => {
    s.sites["maison.fr"] = siteSimple("maison.fr", `<p>Site édité par ${rcs("Commune Essai", B)}.</p>`)["maison.fr"];
    await passage("maison.fr");
    assert.equal(await p().boutique.count(), 0);
    assert.equal((await p().relationActeur.findFirstOrThrow({ where: { deCle: "maison.fr" } })).versCle, B);
  });

  test("un numéro absent du catalogue n’est pas rattaché : la question est posée", async () => {
    s.sites["maison.fr"] = siteSimple("maison.fr", `<p>Site édité par ${rcs("Société nouvelle", INCONNUE)}.</p>`, "<p>Conditions applicables aux consommateurs.</p>")["maison.fr"];
    const { bilan } = await passage("maison.fr");
    assert.equal(bilan?.rattachement?.exploitant, null);
    const [q] = await p().verification.findMany();
    assert.deepEqual([q.type, q.etat, q.sujetCle], ["RATTACHEMENT_SITE", "OUVERTE", "maison.fr"]);
    assert.match(q.cause, /n’est pas dans le catalogue/);
  });

  test("une place de marché reste une place de marché", async () => {
    s.sites["marche.fr"] = siteSimple("marche.fr", `<p>Site édité par ${rcs("Marché Exemple", A)}.</p>`, `<h2>Vendeurs</h2><p>Marché Exemple exploite une place de marché : certains produits sont vendus par des vendeurs tiers, nommés sur la fiche du produit et sur la facture.</p>`)["marche.fr"];
    await passage("marche.fr");
    assert.equal((await p().fait.findFirstOrThrow({ where: { champ: "place-de-marche" } })).valeur, true);
  });

  test("deux franchisés sous le même nom : aucun rattachement automatique", async () => {
    s.sites["duo.fr"] = siteSimple("duo.fr", `<p>Votre magasin de Lille est exploité par notre franchisé ${rcs("Duo Lille", A)}.</p><p>Votre magasin de Lyon est exploité par notre franchisé ${rcs("Duo Lyon", B, "Lyon")}.</p>`, "<p>Conditions applicables aux consommateurs.</p>")["duo.fr"];
    const { bilan } = await passage("duo.fr");
    assert.deepEqual([bilan?.rattachement?.exploitant, bilan?.rattachement?.choix], [null, [A, B]]);
    assert.equal((await p().boutique.findUnique({ where: { domaine: "duo.fr" } }))?.entrepriseId ?? null, null);
    assert.deepEqual((await touchees()).sort(), ["BOUTIQUE:duo.fr", `ENTREPRISE:${A}`, `ENTREPRISE:${B}`]);
  });
});

describe("visites suivantes", () => {
  const etat = async () => JSON.stringify([
    await p().canalContact.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true, echeanceLe: true } }), await p().versionCgv.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true } }),
    await p().designationMediateur.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true } }), await p().relationActeur.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true } }),
    await p().fait.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true, prochaineVerificationLe: true } }), await p().boutique.findMany({ omit: { majLe: true } }), await p().documentPublic.findMany({ orderBy: { id: "asc" }, omit: { verifieLe: true } }),
  ]);

  test("rien n’a changé : seules les dates de contrôle avancent", async () => {
    await passage("pneus-exemple.fr");
    const avant = await etat();
    await p().ficheTouchee.deleteMany();
    await passage("pneus-exemple.fr", 30);
    assert.equal(await etat(), avant);
    assert.deepEqual([...new Set((await p().ficheTouchee.findMany()).map((t) => t.raison))], [SANS_CHANGEMENT], "la fiche n’est revue que pour ses dates");
    assert.equal(versJour((await p().canalContact.findFirstOrThrow({ where: { type: "TELEPHONE" } })).verifieLe), versJour(J(30)));
  });

  test("un contact disparu n’est plus proposé, le nouveau le remplace", async () => {
    await passage("pneus-exemple.fr");
    const site = s.sites["pneus-exemple.fr"];
    s.sites["pneus-exemple.fr"] = { ...site, "/contact": (site["/contact"] as string).replace("04 42 00 00 02", "04 42 00 00 99") };
    await passage("pneus-exemple.fr", 30);
    const tel = await p().canalContact.findMany({ where: { type: "TELEPHONE" }, orderBy: { valeur: "asc" } });
    assert.deepEqual(tel.map((t) => [t.valeur, versJour(t.remplaceLe)]), [["04 42 00 00 02", versJour(J(30))], ["04 42 00 00 99", null]]);
  });

  test("une nouvelle version des conditions garde l’ancienne, avec sa date de fin", async () => {
    await passage("pneus-exemple.fr");
    const suite = sitePneus({ ...PNEUS, version: { jour: "1er décembre 2026", fichier: "20261201" }, montage: "vendeur", retour: 14 });
    Object.assign(s.sites, { "pneus-exemple.fr": suite["pneus-exemple.fr"], "cdn.pneus-exemple.fr": suite["cdn.pneus-exemple.fr"] });
    await passage("pneus-exemple.fr", 32);
    const versions = await p().versionCgv.findMany({ where: { destinataires: "PARTICULIERS" }, orderBy: { versionDu: "asc" } });
    assert.deepEqual(versions.map((v) => [versJour(v.versionDu), (v.regles as Record<string, { valeur: number }>)["retractation.delai"].valeur]), [["2026-10-17", 30], ["2026-12-01", 14]]);
    assert.deepEqual((await p().fait.findFirstOrThrow({ where: { champ: "service.montage" } })).valeur, { facturePar: "vendeur", versionDu: "2026-12-01" });
  });

  test("site en panne : on garde ce que l’on sait, on espace les essais", async () => {
    await passage("pneus-exemple.fr");
    const avant = await p().canalContact.count({ where: { remplaceLe: null } });
    s.sites["pneus-exemple.fr"] = { "/robots.txt": { statut: 500 } };
    const reprises: number[] = [];
    for (let i = 0; i < 6; i++) {
      await passage("pneus-exemple.fr", 40);
      const d = await p().domaineWeb.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" } });
      reprises.push(Math.round((d.suspenduJusquau!.getTime() - J(40).getTime()) / 86_400_000));
    }
    assert.deepEqual(reprises, [1, 3, 7, 14, 30, 30]);
    assert.equal(await p().canalContact.count({ where: { remplaceLe: null } }), avant);
  });

  test("site occupé : il choisit la date du retour", async () => {
    s.sites["lent.fr"] = { "/robots.txt": { statut: 429, entetes: { "retry-after": "172800" } } };
    await passage("lent.fr");
    const d = await p().domaineWeb.findUniqueOrThrow({ where: { domaine: "lent.fr" } });
    assert.equal(versJour(d.suspenduJusquau), versJour(J(2)));
    assert.equal(d.echecs, 0);
  });

  test("ce qu’une personne a refusé ou validé tient", async () => {
    await passage("pneus-exemple.fr");
    const canal = (type: "EMAIL" | "TELEPHONE") => p().canalContact.findFirstOrThrow({ where: { type } });
    await p().canalContact.update({ where: { id: (await canal("EMAIL")).id }, data: { controle: "REFUSE", etat: "RETIRE" } });
    await p().canalContact.update({ where: { id: (await canal("TELEPHONE")).id }, data: { controle: "VALIDE", horaires: "horaires corrigés à la main" } });
    const m = await p().designationMediateur.findFirstOrThrow();
    await p().designationMediateur.update({ where: { id: m.id }, data: { etat: "REFUSEE" } });
    await passage("pneus-exemple.fr", 30);
    assert.deepEqual([(await canal("EMAIL")).etat, (await canal("EMAIL")).controle], ["RETIRE", "REFUSE"]);
    assert.equal((await canal("TELEPHONE")).horaires, "horaires corrigés à la main");
    assert.equal((await p().designationMediateur.findFirstOrThrow()).etat, "REFUSEE");
  });
});

describe("changement d’exploitant", () => {
  const reprendre = () => { const n = sitePneus({ ...PNEUS, nom: "REPRENEUR EXEMPLE", siren: B }); Object.assign(s.sites, { "pneus-exemple.fr": n["pneus-exemple.fr"], "cdn.pneus-exemple.fr": n["cdn.pneus-exemple.fr"] }); };
  const exploitant = async () => (await p().boutique.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" }, include: { entreprise: true } })).entreprise?.siren;

  test("un premier constat ne suffit pas ; une semaine de constance, si", async () => {
    await passage("pneus-exemple.fr");
    reprendre();
    await passage("pneus-exemple.fr", 30);
    assert.equal(await exploitant(), A, "le rattachement attend une confirmation");
    const [q] = await p().verification.findMany({ where: { type: "CHANGEMENT_EXPLOITANT" } });
    assert.deepEqual([q.etat, q.valeurActuelle, q.valeurProposee], ["OUVERTE", A, B]);
    await passage("pneus-exemple.fr", 33);
    assert.equal(await exploitant(), A);
    await passage("pneus-exemple.fr", 38);
    assert.equal(await exploitant(), B);
    assert.equal((await p().verification.findFirstOrThrow({ where: { type: "CHANGEMENT_EXPLOITANT" } })).etat, "EXPIREE");
    const anciennes = await p().relationActeur.findMany({ where: { deCle: "pneus-exemple.fr", versCle: A } });
    assert.ok(anciennes.length === 2 && anciennes.every((a) => versJour(a.au) === versJour(J(0))), "l’ancien exploitant garde sa période");
  });

  test("tant que rien ne tranche, ni l’ancienne société ni la nouvelle n’est donnée pour le vendeur", async () => {
    const lien = async () => (await p().boutique.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" } })).rattachementSource;
    await passage("pneus-exemple.fr");
    reprendre();
    await passage("pneus-exemple.fr", 30);
    assert.equal(await lien(), "en-doute");
    const attente = await fiches.boutique("pneus-exemple.fr", 30);
    assert.deepEqual([attente.vendeur, attente.choix, attente.precedents.map((x) => [x.siren, x.au]), attente.evenement], [null, [], [[A, "2026-11-02"]], null]);
    assert.match(attente.enControle.join(" "), /déclare depuis peu une autre société/);
    assert.ok(!JSON.stringify(attente).includes(B), "la nouvelle société n’est pas nommée tant qu’elle n’est pas confirmée");
    const [a, b] = [await fiches.societe(A, 30), await fiches.societe(B, 30)];
    assert.deepEqual([a.contacts, a.evenement?.titre, a.evenement?.texte], [[], "Un site ne cite plus cette société", "Les mentions de pneus-exemple.fr ne nomment plus ESSAI 0. Ce nom y figurait encore le 2 novembre 2026."]);
    assert.deepEqual([b.contacts, b.mediateur, b.services, b.sites.map((x) => x.prouve)], [[], null, [], [false]], "les contacts du site ne sont pas encore les siens");

    // Une erreur de mise en ligne : le site revient à la première société.
    Object.assign(s.sites, sitePneus(PNEUS));
    await passage("pneus-exemple.fr", 33);
    assert.equal(await lien(), "mentions-legales");
    const revenue = await fiches.boutique("pneus-exemple.fr", 33);
    assert.deepEqual([revenue.vendeur?.siren, revenue.vendeur?.prouve, revenue.precedents, revenue.evenement, revenue.enControle], [A, true, [], null, []]);
    assert.ok((await fiches.societe(A, 33)).contacts.length > 3);
    assert.deepEqual((await fiches.societe(B, 33)).sites, [], "citée une fois par erreur, elle n’a jamais tenu ce site");
  });

  test("la société que seule la boutique connaissait garde sa période", async () => {
    const a = await p().entreprise.findUniqueOrThrow({ where: { siren: A } });
    await p().boutique.create({ data: { domaine: "pneus-exemple.fr", nom: "Pneus", slug: "pneus-exemple-fr", entrepriseId: a.id, rattachementSource: "mentions-legales", rattachementLe: J(-200) } });
    reprendre();
    await passage("pneus-exemple.fr");
    const vue = versJour(J(-200));
    assert.deepEqual((await fiches.boutique("pneus-exemple.fr", 0)).precedents.map((x) => [x.siren, x.au]), [[A, vue]]);
    await passage("pneus-exemple.fr", 8);
    const c = await fiches.boutique("pneus-exemple.fr", 8);
    assert.deepEqual([c.vendeur?.siren, c.precedents.map((x) => [x.siren, x.au]), c.evenement?.cle], [B, [[A, vue]], "exploitant"]);
    // La vente paraît ensuite au BODACC : la période finit à la date de l'acte.
    await p().relationActeur.create({ data: { deType: "ENTREPRISE", deCle: C, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: B, etat: "CONFIRMEE", source: "BODACC", sourceRef: "A20261115-2", du: J(12), extracteur: "essai" } });
    const n = sitePneus({ ...PNEUS, nom: "TROISIEME EXEMPLE", siren: C });
    Object.assign(s.sites, { "pneus-exemple.fr": n["pneus-exemple.fr"], "cdn.pneus-exemple.fr": n["cdn.pneus-exemple.fr"] });
    await passage("pneus-exemple.fr", 20);
    const d = await fiches.boutique("pneus-exemple.fr", 20);
    assert.deepEqual([d.vendeur?.siren, d.vendeur?.du, d.precedents.map((x) => [x.siren, x.au])], [C, versJour(J(12)), [[B, versJour(J(12))], [A, vue]]]);
  });

  test("les contacts d’un site seulement supposé ne sont pas donnés pour ceux de la société", async () => {
    const b = await p().entreprise.findUniqueOrThrow({ where: { siren: B } });
    await p().boutique.create({ data: { domaine: "maison.fr", nom: "Maison", slug: "maison-fr", entrepriseId: b.id, rattachementSource: "wikidata" } });
    s.sites["maison.fr"] = siteSimple("maison.fr", "<p>Site édité par nos soins.</p>", "<p>Conditions applicables aux consommateurs.</p>")["maison.fr"];
    await passage("maison.fr");
    assert.ok((await fiches.boutique("maison.fr", 0)).contacts.length > 0, "la page du site, elle, les propose");
    const c = await fiches.societe(B, 0);
    assert.deepEqual([c.contacts, c.sites.map((x) => [x.domaine, x.prouve])], [[], [["maison.fr", false]]]);
  });

  test("une cession publiée confirme aussitôt, à sa date, sans déplacer les dossiers", async () => {
    await passage("pneus-exemple.fr");
    const boutique = await p().boutique.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" } });
    const depot = await p().signalement.create({ data: { reference: "RF-2026-10-00001", boutiqueId: boutique.id, entrepriseId: boutique.entrepriseId, categorie: "LIVRAISON", dateFaits: new Date("2026-10-01"), email: "essai@exemple.test" } });
    await p().relationActeur.create({ data: { deType: "ENTREPRISE", deCle: B, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: A, etat: "CONFIRMEE", source: "BODACC", sourceRef: "A20261115-1", du: new Date("2026-11-10"), extracteur: "essai" } });
    reprendre();
    await passage("pneus-exemple.fr", 30);
    assert.equal(await exploitant(), B);
    const r = await p().relationActeur.findMany({ where: { deType: "DOMAINE", role: "VENDEUR" }, orderBy: { versCle: "asc" } });
    assert.deepEqual(r.map((x) => [x.versCle, versJour(x.du), versJour(x.au)]), [[A, null, "2026-11-10"], [B, "2026-11-10", null]]);
    assert.equal((await p().signalement.findUniqueOrThrow({ where: { id: depot.id } })).entrepriseId, depot.entrepriseId, "un dossier reste chez celui qu’il vise");
  });

  test("une piste que le site confirme devient une preuve : la reprise suivante sera datée", async () => {
    const a = await p().entreprise.findUniqueOrThrow({ where: { siren: A } });
    await p().boutique.create({ data: { domaine: "pneus-exemple.fr", nom: "Pneus", slug: "pneus-exemple-fr", entrepriseId: a.id, rattachementSource: "import" } });
    await passage("pneus-exemple.fr");
    assert.equal((await p().boutique.findUniqueOrThrow({ where: { domaine: "pneus-exemple.fr" } })).rattachementSource, "mentions-legales");
    await p().relationActeur.create({ data: { deType: "ENTREPRISE", deCle: B, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: A, etat: "CONFIRMEE", source: "BODACC", sourceRef: "A20261115-1", du: new Date("2026-11-10"), extracteur: "essai" } });
    reprendre();
    await passage("pneus-exemple.fr", 30);
    const r = await p().relationActeur.findMany({ where: { deType: "DOMAINE", role: "VENDEUR" }, orderBy: { versCle: "asc" } });
    assert.deepEqual(r.map((x) => [x.versCle, versJour(x.du), versJour(x.au)]), [[A, null, "2026-11-10"], [B, "2026-11-10", null]]);
  });

  test("un rattachement posé par une personne n’est jamais défait par le robot", async () => {
    await passage("pneus-exemple.fr");
    await p().boutique.update({ where: { domaine: "pneus-exemple.fr" }, data: { rattachementSource: "manuel" } });
    reprendre();
    for (const j of [30, 45, 60]) await passage("pneus-exemple.fr", j);
    assert.equal(await exploitant(), A);
    assert.equal(await p().verification.count({ where: { type: "CHANGEMENT_EXPLOITANT", etat: "OUVERTE" } }), 1, "une seule question, pas trois");
  });
});

describe("médiateur", () => {
  test("inconnu de la liste officielle, ou contradictoire : à contrôler", async () => {
    s.sites["maison.fr"] = siteSimple("maison.fr", `<p>Site édité par ${rcs("Maison", B)}.</p>`, `<h2>Médiation</h2><p>Le médiateur de la consommation est : Médiation Imaginaire, 3 rue du Test, 75001 Paris</p>`)["maison.fr"];
    await passage("maison.fr");
    assert.equal((await p().designationMediateur.findFirstOrThrow()).etat, "A_CONTROLER");
    assert.equal((await p().verification.findFirstOrThrow()).type, "MEDIATEUR_INCONNU");
    s.sites["maison.fr"] = { ...s.sites["maison.fr"], "/contact": page("Contact", `<h2>Médiation</h2><p>Vous pouvez saisir le médiateur : FEVAD, https://www.mediateur-exemple.fr</p><p>${"Écrivez-nous. ".repeat(30)}</p>`) };
    await passage("maison.fr", 30);
    const d = await p().designationMediateur.findMany();
    assert.deepEqual(d.map((x) => x.etat), ["CONTRADICTOIRE", "CONTRADICTOIRE"]);
    assert.equal(await p().verification.count({ where: { type: "MEDIATEUR_CONTRADICTOIRE", etat: "OUVERTE" } }), 1);
  });
});

describe("file d’attente", () => {
  test("les sites partagés n’y entrent pas, et rien n’est ajouté deux fois", async () => {
    for (const d of ["facebook.com", "fr-fr.facebook.com", "etsy.com", "linktr.ee"]) assert.equal(sitePartage(d), true, d);
    for (const d of ["ma-boutique.fr", "monetsy.com"]) assert.equal(sitePartage(d), false, d);
    await p().siteConnu.createMany({ data: [{ siren: A, site: "https://www.Exemple-a.fr/contact", origine: "wikidata" }, { siren: B, site: "https://www.facebook.com/exemple", origine: "osm" }, { siren: C, site: "exemple-c.fr", origine: "osm" }] });
    await p().boutique.create({ data: { domaine: "exemple-c.fr", nom: "C", slug: "c", vues: 4 } });
    assert.equal(await alimenter(p()), 2);
    assert.equal(await alimenter(p()), 0);
    assert.deepEqual((await p().domaineWeb.findMany({ orderBy: { domaine: "asc" } })).map((d) => [d.domaine, d.priorite]), [["exemple-a.fr", 50], ["exemple-c.fr", 25]]);
  });

  test("deux machines ne prennent pas le même site ; une place sur cinq va aux oubliés", async () => {
    await p().domaineWeb.createMany({ data: Array.from({ length: 40 }, (_, i) => ({ domaine: `site-${i}.fr`, origine: "essai", priorite: i < 30 ? 10 : 90 })) });
    const [x, y] = await Promise.all([prendre(p(), 10), prendre(p(), 10)]);
    const tous = [...x, ...y].map((d) => d.domaine);
    assert.equal(new Set(tous).size, 20);
    assert.ok(tous.some((d) => Number(d.match(/\d+/)![0]) >= 30), "une entreprise peu visitée passe aussi");
  });

  test("un contact près de sa péremption passe devant les sites jamais lus", async () => {
    const il = (jours: number) => new Date(Date.now() - jours * 86_400_000);
    const lu = (domaine: string, jours: number, priorite = 70) => ({ domaine, origine: "essai", priorite, dernierPassageLe: il(jours), prochainPassageLe: il(jours - 30) });
    await p().domaineWeb.createMany({ data: [
      ...Array.from({ length: 40 }, (_, i) => ({ domaine: `jamais-lu-${i}.fr`, origine: "essai", priorite: 25 })),
      lu("bientot-perime.fr", 90), lu("lu-le-mois-dernier.fr", 35), lu("rien-a-perdre.fr", 90), lu("pas-encore-du.fr", 20), { domaine: "urgent.fr", origine: "signalement", priorite: 10 },
    ] });
    const contact = (domaine: string, jours: number, plus = {}) => ({ domaine, type: "EMAIL" as const, valeur: `sav@${domaine}`, urlSource: `https://${domaine}/contact`, preuve: "essai", extracteur: "essai", verifieLe: il(jours), echeanceLe: il(jours - 120), ...plus });
    await p().canalContact.createMany({ data: [contact("bientot-perime.fr", 90), contact("lu-le-mois-dernier.fr", 35), contact("rien-a-perdre.fr", 90, { remplaceLe: il(60) }), contact("pas-encore-du.fr", 20)] });
    assert.equal(await bientotPerimes(p()), 1);
    const pris = (await prendre(p(), 5)).map((d) => d.domaine);
    assert.ok(pris.includes("urgent.fr") && pris.includes("bientot-perime.fr"), pris.join(", "));
    assert.equal(pris.filter((d) => d.startsWith("jamais-lu-")).length, 3, "les autres places vont aux nouveaux");
    assert.equal(await bientotPerimes(p()), 0, "le robot suit");
  });

  test("un passage complet, avec un site en panne au milieu", async () => {
    await p().domaineWeb.createMany({ data: [...Array.from({ length: 12 }, (_, i) => `petit-${i}.fr`), "absent.fr"].map((domaine) => ({ domaine, origine: "essai" })) });
    const b = await passer(p(), { limite: 20, parallele: 5, reseau: s.reseau, attendre: async () => undefined });
    assert.deepEqual([b.visites, b.lues, b.injoignables, b.erreurs], [13, 12, 1, 0]);
    assert.equal(await p().domaineWeb.count({ where: { dernierPassageLe: null } }), 0);
    const encore = await passer(p(), { limite: 20, reseau: s.reseau, attendre: async () => undefined });
    assert.equal(encore.visites, 0, "rien n’est dû avant un mois");
  });

  test("la base débordée un instant n’arrête pas la tournée ; une autre machine qui la reprend, si", async (t) => {
    // Les attentes du robot font avancer l'horloge au lieu de durer.
    const horloge = Date.now;
    t.after(() => { Date.now = horloge; });
    let avance = 0;
    Date.now = () => horloge() + avance;
    const attendre = async (ms: number) => { avance += ms; };
    const surveiller = (prolonger: () => Promise<number>) => new Proxy(p(), {
      get: (c, cle) => cle === "$executeRawUnsafe" ? (sql: string, ...v: unknown[]) => (sql.startsWith("UPDATE \"VerrouTache\"") ? prolonger() : c.$executeRawUnsafe(sql, ...v)) : Reflect.get(c, cle),
    });

    await p().domaineWeb.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ domaine: `petit-${i}.fr`, origine: "essai" })) });
    let refus = 0;
    const b = await passer(surveiller(async () => { refus++; throw Object.assign(new Error("Timed out fetching a new connection"), { code: "P2024" }); }), { limite: 20, parallele: 2, reseau: s.reseau, attendre });
    assert.deepEqual([b.visites, b.erreurs], [12, 0]);
    assert.ok(refus >= 2 && refus < 12, `${refus} prolongations tentées, une par minute au plus`);

    await p().domaineWeb.updateMany({ data: { prochainPassageLe: null, dernierPassageLe: null } });
    await assert.rejects(passer(surveiller(async () => 0), { limite: 20, parallele: 1, reseau: s.reseau, attendre }), VerrouPerdu);
    const lus = await p().domaineWeb.count({ where: { dernierPassageLe: { not: null } } });
    assert.ok(lus > 0 && lus < 12, `${lus} sites lus avant de s’arrêter`);
  });
});
