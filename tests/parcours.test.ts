import assert from "node:assert/strict";
import { test } from "node:test";
import { construireParcours, type Canal, type ServiceConstate } from "../src/lib/parcours/parcours";
import { offreDominante } from "../src/lib/parcours/offres";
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
