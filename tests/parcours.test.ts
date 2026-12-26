import assert from "node:assert/strict";
import { test } from "node:test";
import { construireParcours, type Canal, type ServiceConstate } from "../src/lib/parcours/parcours";
import { offreDominante } from "../src/lib/parcours/offres";
import { comparerNumero } from "../src/lib/referentiels/siren";
import { typo } from "../src/lib/typographie";
import type { Famille } from "../src/lib/referentiels/familles";

const canal = (plus: Partial<Canal> = {}): Canal => ({
  type: "FORMULAIRE", service: "vente", valeur: "https://boutique.example/contact", libelle: null, horaires: null, cout: null, motifs: [],
  justificatifs: [], piecesJointes: null, etapes: [], delaiAnnonce: null, domaine: "boutique.example", urlSource: "https://boutique.example/cgv",
  preuve: "…", versionDu: null, verifieLe: "2026-12-01", echeanceLe: "2027-04-01", ...plus,
});
const parcours = (famille: Famille, plus: Partial<Parameters<typeof construireParcours>[0]> = {}) =>
  construireParcours({ nom: "BOUTIQUE EXEMPLE", famille, offre: null, services: [], canaux: [], ...plus });

test("vente et montage n'ont pas le même interlocuteur", () => {
  const montage: ServiceConstate = { service: "montage", facturePar: "partenaire", preuve: "…", url: "https://boutique.example/cgv", versionDu: "2026-10-17", domaine: "boutique.example" };
  const p = parcours("pieces-auto", { offre: "pneus", services: [montage], canaux: [canal()] });
  const livraison = p.find((x) => x.cle === "non-recu")!;
  const pose = p.find((x) => x.cle === "pose")!;
  assert.equal(livraison.libelle, "Je n’ai pas reçu mes pneus");
  assert.equal(livraison.interlocuteur, "BOUTIQUE EXEMPLE");
  assert.equal(livraison.canal?.valeur, "https://boutique.example/contact");
  assert.equal(pose.libelle, "Le montage pose problème");
  assert.equal(pose.interlocuteur, "Celui qui a facturé la prestation");
  assert.match(pose.precision!, /facturé par le partenaire/);
  assert.equal(pose.source!.texte, "conditions du 17 octobre 2026");
  assert.equal(pose.canal, null, "le contact du vendeur est proposé pour un service qu'il ne facture pas");
});

test("si le vendeur facture lui-même la pose, c'est à lui qu'on écrit", () => {
  const p = parcours("commerce", {
    services: [{ service: "installation", facturePar: "vendeur", preuve: "…", url: "https://boutique.example/cgv", versionDu: null, domaine: "boutique.example" }],
    canaux: [canal({ service: "tous" })],
  });
  const pose = p.find((x) => x.cle === "installation")!;
  assert.equal(pose.interlocuteur, "BOUTIQUE EXEMPLE");
  assert.ok(pose.canal);
});

test("chaque métier a ses propres motifs, et un marchand n'a pas de chantier", () => {
  const libelles = (f: Famille) => parcours(f).map((x) => x.libelle).join(" | ");
  for (const f of ["pieces-auto", "commerce", "vente-en-ligne", "garage", "telecom", "banque"] as Famille[]) {
    assert.doesNotMatch(libelles(f), /chantier|travaux/i, f);
  }
  assert.match(libelles("batiment"), /chantier/);
  assert.match(libelles("telecom"), /résiliation.*matériel déjà rendu/);
  assert.match(parcours("place-de-marche")[0].interlocuteur, /vendeur indiqué sur votre facture/);
  assert.match(parcours("livraison")[0].precision!, /c’est lui qui doit vous livrer/);
});

test("une commune ou une association n'a pas de parcours de réclamation client", () => {
  for (const f of ["collectivite", "association", "enseignement-public", "copropriete"] as Famille[]) assert.equal(parcours(f).length, 0);
});

test("un contact prévu pour un seul motif n'est pas proposé pour les autres", () => {
  const p = parcours("commerce", { canaux: [canal({ valeur: "retours@boutique.example", type: "EMAIL", motifs: ["REMBOURSEMENT"] }), canal()] });
  assert.equal(p.find((x) => x.tunnel === "REMBOURSEMENT")!.canal!.valeur, "retours@boutique.example");
  assert.equal(p.find((x) => x.tunnel === "LIVRAISON")!.canal!.type, "FORMULAIRE");
});

test("le produit dominant demande une nette avance", () => {
  assert.equal(offreDominante("Pneu été, pneu hiver, pneus 4 saisons, montage de pneus")!.cle, "pneus");
  assert.equal(offreDominante("Livres, pneus, vélos, chaussures, meubles, livres, pneus"), null);
  assert.equal(offreDominante(""), null);
});

test("aucun gabarit n'est resté dans les libellés", () => {
  for (const f of ["commerce", "pieces-auto", "place-de-marche", "production"] as Famille[]) {
    for (const x of parcours(f)) assert.doesNotMatch(JSON.stringify(x), /[{][A-Za-z]+[}]/);
  }
  assert.match(parcours("commerce")[1].libelle, /^Le produit a un défaut ou ne correspond pas$/);
  assert.match(parcours("pieces-auto", { offre: "pneus" }).find((x) => x.cle === "defaut")!.libelle, /^Les pneus ont un défaut ou ne correspondent pas$/);
});

test("le numéro écrit sur la facture désigne ou non cette entreprise", () => {
  const moi = "552100554";
  for (const s of ["552100554", "552 100 554", "552.100.554", "55210055400013", "552 100 554 00013", "FR 27 552100554", "siren : 552 100 554"]) {
    assert.deepEqual(comparerNumero(s, moi), { etat: "meme", siren: moi }, s);
  }
  assert.deepEqual(comparerNumero("055 800 296", moi), { etat: "autre", siren: "055800296" }, "un zéro en tête compte");
  assert.deepEqual(comparerNumero("055800296", moi, [{ siren: "055800296", texte: "L’ancien vendeur" }]), { etat: "connue", siren: "055800296", texte: "L’ancien vendeur" });
});

test("ce que le site demande s'ajoute à ce qu'il faut réunir, sans le remplacer", () => {
  const [recu] = parcours("commerce", { canaux: [canal({ justificatifs: ["des photos du problème"] })] });
  assert.ok(recu.reunir.includes("la date de livraison annoncée"));
  assert.deepEqual(recu.exige, ["des photos du problème"]);
});

test("un nombre ne se sépare pas de son unité en fin de ligne", () => {
  assert.equal(typo("entre 20,8 % et 1,5 M€, soit 12 €"), "entre 20,8\u00a0% et 1,5\u00a0M€, soit 12\u00a0€");
});

test("un numéro écrit par groupes ne se coupe pas en fin de ligne", () => {
  assert.equal(typo("Le vendeur est EXEMPLE, SIREN 552 100 554, à Aix"), "Le vendeur est EXEMPLE, SIREN\u00a0552\u00a0100\u00a0554, à Aix");
  assert.equal(typo("SIRET 552 100 554 00013 ou 04 42 00 00 02."), "SIRET\u00a0552\u00a0100\u00a0554\u00a000013 ou 04\u00a042\u00a000\u00a000\u00a002.");
  assert.equal(typo("En 2024, 12 rue des Essais, 62340 Guînes, 3 dossiers"), "En 2024, 12 rue des Essais, 62340 Guînes, 3 dossiers", "le reste garde ses espaces");
});

test("une faute de frappe n'accuse pas un autre vendeur", () => {
  assert.equal(comparerNumero("552100545", "552100554").etat, "invalide", "deux chiffres inversés");
  assert.equal(comparerNumero("55210055400014", "552100554").etat, "invalide", "SIRET dont la clé est fausse");
  assert.equal(comparerNumero("5521005", "552100554").etat, "incomplet");
  assert.equal(comparerNumero("FR2755210055", "552100554").etat, "incomplet");
  assert.equal(comparerNumero("  ", "552100554").etat, "vide");
  assert.equal(comparerNumero("facture 12", "552100554").etat, "invalide");
  assert.equal(comparerNumero("35600000000048", "552100554").etat, "autre", "La Poste suit sa propre règle");
});

test("en liquidation, on n'envoie plus le client au service client", () => {
  const relais = { qui: "Le liquidateur, SELARL Exemple", precision: "Il reçoit les demandes.", source: { url: "https://www.bodacc.fr/annonce", texte: "BODACC" } };
  const [paye, defaut] = parcours("commerce", { relais, canaux: [canal({})] });
  assert.equal(paye.interlocuteur, relais.qui);
  assert.equal(paye.geste, "annonce");
  assert.equal(paye.canal, null);
  assert.match(paye.etapes[1], /déclaration de créance/);
  assert.equal(defaut.interlocuteur, "Le fabricant ou l’assureur");
  assert.match(defaut.etapes[2], /au liquidateur, SELARL Exemple/);
});

test("une entreprise fermée renvoie au numéro de la facture, pas à elle-même", () => {
  const [paye] = parcours("batiment", { fermee: true });
  assert.equal(paye.geste, "facture");
  assert.match(paye.precision ?? "", /SIREN de votre facture/);
  assert.equal(parcours("collectivite", { fermee: true }).length, 0);
});
