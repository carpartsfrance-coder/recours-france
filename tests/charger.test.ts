/**
 * Une fiche ouverte seule dit la même chose que recomposée dans un paquet.
 *
 * Seule, sa page demande d'abord quelles tables parlent d'elle, et ne lit que
 * celles-là. Oublier une table la ferait taire sans aucune erreur : la fiche
 * serait juste la nuit, et incomplète au premier visiteur. Vérifié sur toute la
 * vitrine, après s'être assuré que chaque table y a quelque chose à dire.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { siren } from "../scripts/essais/fichiers";
import { poserVitrine } from "../scripts/essais/vitrine";
import { masqueDuContact } from "../src/lib/faits/retraits";
import { chargerBoutiques, chargerEntreprises } from "../src/lib/publication/charger";
import { composerBoutique } from "../src/lib/publication/composer-boutique";
import { composerEntreprise } from "../src/lib/publication/composer-entreprise";
import { lireFiche } from "../src/lib/publication/lire";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { MAINTENANT, j } from "./aide/fiches";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(async () => { await base?.fermer(); });

test("ouverte seule ou recomposée la nuit, une fiche est la même", async () => {
  const p = base.prisma;
  await poserVitrine(p, MAINTENANT);
  // Ce que la vitrine n'a pas : les anciennes tables, un rappel qui cite une société, des informations masquées.
  const societes = await p.entreprise.findMany({ select: { id: true, siren: true }, orderBy: { siren: "asc" } });
  const [a, b] = societes;
  await p.compteAnnuel.create({ data: { entrepriseId: a.id, exercice: 2023, dateCloture: j("2023-12-31"), chiffreAffaires: 1_000_000 } });
  await p.evenement.create({ data: { entrepriseId: a.id, date: j("2025-05-02"), source: "BODACC", categorie: "depot", titre: "Dépôt des comptes", reference: "essai-1" } });
  await p.decisionJustice.create({ data: { entrepriseId: b.id, judilibreId: "essai-1", juridiction: "Tribunal d’essai", role: "defendeur", denominationCitee: "ESSAI", date: j("2025-02-03") } });
  const { rappelRef } = await p.rappelLien.findFirstOrThrow();
  await p.rappelLien.create({ data: { rappelRef, sujetType: "ENTREPRISE", sujetCle: b.siren, role: "DISTRIBUTEUR", etat: "CONFIRMEE" } });
  await p.decisionAdministrative.create({ data: { id: "essai-1", source: "DGCCRF", type: "Injonction", entiteCitee: "ESSAI", siren: b.siren, rapprochement: "CONFIRMEE", controle: "VALIDE", objet: "affichage des prix", url: "https://exemple.invalid/", dateDecision: j("2026-05-04") } });
  const { domaine } = await p.canalContact.findFirstOrThrow({ where: { type: "EMAIL" }, orderBy: { domaine: "asc" } });
  await p.retraitDiffusion.createMany({ data: [
    { sujetType: "ENTREPRISE", sujetCle: a.siren, portee: "ADRESSE", origine: "RECTIFICATION", motif: "essai" },
    { sujetType: "BOUTIQUE", sujetCle: domaine, portee: "CHAMP", champ: masqueDuContact("EMAIL"), origine: "RECTIFICATION", motif: "essai" },
  ] });

  // Et une société dont rien ne dit quel site elle tient : son contact, son médiateur et la question qui la concerne ne sont connus que par son numéro.
  const sansSite = siren(987_600);
  await p.entreprise.create({ data: { siren: sansSite, slug: `essai-${sansSite}`, denomination: "SANS SITE CONNU", categorieJuridique: "5710", secteur: "travaux" } });
  societes.push({ id: "", siren: sansSite });
  const preuve = { urlSource: "https://sans-site-exemple.fr/contact", preuve: "essai", extracteur: "essai", verifieLe: MAINTENANT };
  await p.canalContact.create({ data: { domaine: "sans-site-exemple.fr", siren: sansSite, type: "EMAIL", valeur: "aide@sans-site-exemple.fr", echeanceLe: j("2027-03-01"), ...preuve } });
  await p.designationMediateur.create({ data: { siren: sansSite, nomCite: "Médiateur d’essai", mediateurId: (await p.mediateur.findFirstOrThrow({ where: { retireLe: null } })).id, etat: "CONFIRMEE", ...preuve } });
  await p.verification.create({ data: { type: "MEDIATEUR_INCONNU", sujetType: "ENTREPRISE", sujetCle: sansSite, champ: "mediateur", cause: "essai", sources: [] } });

  const remplies = {
    etablissement: await p.etablissement.count(), exercice: await p.exerciceComptable.count(), annonce: await p.partieAnnonce.count(), procedure: await p.procedureCollective.count(),
    "relation d’un site": await p.relationActeur.count({ where: { deType: "DOMAINE" } }), "relation entre sociétés": await p.relationActeur.count({ where: { deType: "ENTREPRISE" } }),
    "fait d’une société": await p.fait.count({ where: { sujetType: "ENTREPRISE" } }), "fait d’un site": await p.fait.count({ where: { sujetType: "DOMAINE" } }), qualification: await p.qualification.count(),
    "rappel d’un site": await p.rappelLien.count({ where: { sujetType: "DOMAINE" } }), sanction: await p.decisionAdministrative.count(),
    "dossier d’une société": await p.signalement.count({ where: { entrepriseId: { not: null }, moderation: "PUBLIE" } }), "dossier d’une boutique": await p.signalement.count({ where: { boutiqueId: { not: null }, moderation: "PUBLIE" } }),
    contact: await p.canalContact.count(), médiateur: await p.designationMediateur.count(), conditions: await p.versionCgv.count(),
    "question sur une société": await p.verification.count({ where: { etat: "OUVERTE", sujetType: "ENTREPRISE" } }), "question sur un site": await p.verification.count({ where: { etat: "OUVERTE", sujetType: "DOMAINE" } }),
    "retrait d’une société": await p.retraitDiffusion.count({ where: { sujetType: "ENTREPRISE" } }), "retrait d’un site": await p.retraitDiffusion.count({ where: { sujetType: "BOUTIQUE" } }),
  };
  for (const [quoi, n] of Object.entries(remplies)) assert.ok(n > 0, `la vitrine n’a aucun exemple : ${quoi}`);

  const sites = await p.boutique.findMany({ select: { domaine: true } });
  const [toutes, tous] = await Promise.all([chargerEntreprises(p, societes.map((e) => e.siren)), chargerBoutiques(p, sites.map((s) => s.domaine))]);
  assert.ok(toutes.size > 30 && tous.size > 10, `${toutes.size} sociétés, ${tous.size} boutiques`);
  for (const [cle, d] of toutes) {
    const seule = (await chargerEntreprises(p, [cle])).get(cle)!;
    assert.deepEqual(composerEntreprise(seule, MAINTENANT), composerEntreprise(d, MAINTENANT), cle);
    assert.deepEqual(seule.restrictions, d.restrictions, cle);
  }
  for (const [cle, d] of tous) {
    const seule = (await chargerBoutiques(p, [cle])).get(cle)!;
    assert.deepEqual(composerBoutique(seule, MAINTENANT), composerBoutique(d, MAINTENANT), cle);
    assert.deepEqual(seule.restrictions, d.restrictions, cle);
  }
});

test("une fiche sans autre donnée que l’identité se lit en dix questions au plus", async () => {
  const seule = siren(987_654);
  await base.prisma.entreprise.create({ data: { siren: seule, slug: `essai-${seule}`, denomination: "SEULE EN SON GENRE", categorieJuridique: "5710", secteur: "travaux" } });
  await base.prisma.boutique.create({ data: { domaine: "seule-exemple.fr", slug: "seule-exemple-fr", nom: "Seule" } });
  const questions: string[] = [];
  const compteur = new PrismaClient({ datasourceUrl: base.url, log: [{ emit: "event", level: "query" }] });
  compteur.$on("query", (q) => { questions.push(q.query.replace(/\s+/g, " ").slice(0, 90)); });
  try {
    for (const [type, cle] of [["ENTREPRISE", seule], ["BOUTIQUE", "seule-exemple.fr"]] as const) {
      questions.length = 0;
      const lue = type === "ENTREPRISE" ? await lireFiche(compteur, type, cle, MAINTENANT) : await lireFiche(compteur, type, cle, MAINTENANT);
      assert.equal(lue?.origine, "direct");
      assert.ok(questions.length <= 10, `${type} : ${questions.length} questions\n${questions.join("\n")}`);
    }
  } finally {
    await compteur.$disconnect();
  }
});
