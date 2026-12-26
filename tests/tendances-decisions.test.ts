/**
 * Deux sources sensibles : des tendances qui ne doivent désigner personne, et
 * des décisions qui ne doivent paraître qu'après lecture humaine.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { importer } from "../src/lib/collecte/import";
import { dgccrf } from "../src/lib/connecteurs/dgccrf";
import { signalconso } from "../src/lib/connecteurs/signalconso";
import { versJour } from "../src/lib/dates";
import { lireFiche } from "../src/lib/publication/lire";
import type { ContenuEntreprise } from "../src/lib/publication/types";
import { DOMAINES, DOMAINE_DU_SECTEUR, domaineDe } from "../src/lib/referentiels/signalconso";
import { tendanceDuSecteur } from "../src/lib/tendances";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { j, MAINTENANT } from "./aide/fiches";
import { dossier, jsonl, siren } from "./aide/fichiers";

let base: BaseEssai;
const p = () => base.prisma;
const d = dossier();
let n = 0;
before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });

describe("SignalConso : des tendances, jamais une entreprise", () => {
  beforeEach(async () => { await p().$executeRawUnsafe(`TRUNCATE "IndicateurAgrege", "Lot", "ErreurCollecte" CASCADE`); });
  const ligne = (i: number, mois: string, category: string, plus: object = {}) => ({
    id: `${(i * 2654435761 % 4294967296).toString(16).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}`, creationdate: `${mois}-15T10:00:00+01:00`, category,
    subcategories: JSON.stringify(["Commande jamais reçue", "Le site ne répond plus"]), dep_code: "59", signalement_transmis: 1, signalement_reponse: i % 4 === 0 ? 1 : 0, ...plus,
  });
  const mois = (k: number) => new Date(Date.UTC(2024, 10 + k, 15)).toISOString().slice(0, 7);
  /** De novembre 2024 à novembre 2026 : douze signalements d'achat par mois, puis quinze. */
  const fichier = () => {
    let i = 0;
    const l: object[] = [];
    for (let k = 0; k < 25; k++) {
      for (let x = 0; x < (k < 12 ? 12 : 15); x++) l.push(ligne(++i, mois(k), k % 2 ? "Achat (Magasin ou Internet)" : "AchatInternet"));
      for (let x = 0; x < 3; x++) l.push(ligne(++i, mois(k), "Voiture / Véhicule / Vélo"));
      l.push(ligne(++i, mois(k), "Coronavirus"));
    }
    return l;
  };
  const passer = (l: object[], millesime = "2026-12-01") => importer(p(), signalconso, jsonl(path.join(d, `s${++n}.jsonl`), l), { millesime });

  test("chaque écriture d’une catégorie mène au même domaine", () => {
    assert.deepEqual(["AchatMagasin", "Achat (Magasin ou Internet)", "TelephonieFaiMedias", "Téléphonie / Fournisseur d'accès internet / médias", "BanqueAssuranceMutuelle", "Internet (hors achats)", "VoitureVehicule", "Voiture / Véhicule / Vélo", "Secteur de la santé", "EauGazElectricite", "Travail au noir"].map(domaineDe),
      ["achat", "achat", "telecom", "telecom", "banque", "internet", "automobile", "automobile", "sante", "energie", null]);
    for (const x of Object.values(DOMAINE_DU_SECTEUR)) assert.ok(x && DOMAINES[x]);
  });

  test("douze mois entiers, l’évolution, et rien sous cent signalements", async () => {
    await passer(fichier());
    const t = (await tendanceDuSecteur(p(), "vente-distance", MAINTENANT))!;
    assert.deepEqual([t.du, t.au, t.recus, t.evolution, t.objets], ["2025-11", "2026-10", 180, 25, [{ libelle: "Commande jamais reçue", nombre: 180 }]]);
    assert.ok(t.reponse && t.reponse.sur === 180 && t.reponse.pourcent >= 20 && t.reponse.pourcent <= 30, JSON.stringify(t.reponse));
    assert.equal(await tendanceDuSecteur(p(), "automobile", MAINTENANT), null, "trente-six signalements : rien à montrer");
    assert.equal(await tendanceDuSecteur(p(), "logistique", MAINTENANT), null, "aucun domaine ne recouvre ce secteur");
    assert.equal(await tendanceDuSecteur(p(), "vente-distance", j("2028-06-01")), null, "un chiffre trop vieux ne se montre plus");
    assert.deepEqual([...new Set((await p().indicateurAgrege.findMany()).map((x) => x.source))], ["signalconso"], "les comptes de travail sont effacés");
    assert.equal((await p().indicateurAgrege.findMany()).some((x) => /\d{9}/.test(x.cle)), false);
  });

  test("une coupure en plein milieu ne compte rien deux fois, et l’ancien chiffre reste montré jusqu’au bout", async () => {
    await passer(fichier(), "2026-11-01");
    const petit = { ...signalconso, tailleLot: 100 };
    let paquets = 0;
    const coupe = { ...petit, appliquer: async (...a: Parameters<typeof petit.appliquer>) => { if (++paquets === 3) throw Object.assign(new Error("Can't reach database server"), { code: "P1001" }); return petit.appliquer(...a); } };
    const f = jsonl(path.join(d, "coupe.jsonl"), [...fichier(), ligne(99_999, "2026-10", "AchatInternet")]);
    await assert.rejects(importer(p(), coupe, f, { millesime: "2026-12-01" }));
    assert.equal((await tendanceDuSecteur(p(), "vente-distance", MAINTENANT))!.recus, 180);
    await importer(p(), petit, f, { millesime: "2026-12-01" });
    assert.equal((await tendanceDuSecteur(p(), "vente-distance", MAINTENANT))!.recus, 181);
  });
});

describe("DGCCRF : rien ne paraît sans une lecture humaine", () => {
  beforeEach(async () => {
    await p().$executeRawUnsafe(`TRUNCATE "DecisionAdministrative", "Verification", "FicheTouchee", "Lot", "ErreurCollecte", "Entreprise" CASCADE`);
    await p().entreprise.createMany({ data: [1, 2, 3].map((k) => ({ siren: siren(k), slug: `essai-${siren(k)}`, denomination: k === 3 ? "DUPONT CAMILLE" : "GRANDE VITRINE", categorieJuridique: k === 3 ? "1000" : "5710", commune: `VILLE ${k}` })) });
  });
  const decision = (reference: string, plus: object = {}) => ({
    reference, type: "Amende administrative", entite: "Grande Vitrine", siren: siren(1), objet: "Annonces de réduction de prix trompeuses", portee: "Ventes en ligne de 2025", date_decision: "2026-09-10", date_publication: "2026-10-01", fin_publication: "2027-10-01",
    suites: "", url: "https://www.economie.gouv.fr/dgccrf/essai", ...plus,
  });
  const passer = (l: object[], millesime: string) => importer(p(), dgccrf, jsonl(path.join(d, `d${++n}.jsonl`), l), { millesime });
  const montrees = async (k: number, le = MAINTENANT) => ((await lireFiche(p(), "ENTREPRISE", siren(k), le))!.contenu as ContenuEntreprise).sanctions;
  const confirmer = (id: string, s: string) => p().decisionAdministrative.update({ where: { id: `dgccrf:${id}` }, data: { siren: s, rapprochement: "CONFIRMEE", controle: "VALIDE" } });

  test("une décision attend, avec les sociétés possibles sous les yeux", async () => {
    await passer([decision("a"), decision("b", { siren: "", entite: "Grandé Vitrine" }), decision("c", { siren: siren(2), entite: "Autre nom" }), decision("d", { siren: siren(3), entite: "Dupont Camille" })], "2026-10-02");
    assert.deepEqual([await montrees(1), await montrees(2)], [[], []]);
    const q = await p().verification.findMany({ orderBy: { sujetCle: "asc" } });
    type Proposee = { candidates: { siren: string; motif: string }[] };
    assert.deepEqual(q.map((x) => (x.valeurProposee as Proposee).candidates.map((c) => `${c.siren.slice(-1)} ${c.motif}`)),
      [["1 numéro publié et même nom"], ["1 même nom, sans numéro publié", "2 même nom, sans numéro publié"], ["2 numéro publié, mais nom différent"], []], "une personne physique n’est jamais proposée ; un nom accentué se reconnaît");
  });

  test("confirmée, elle paraît ; modifiée, terminée ou retirée, elle disparaît", async () => {
    await passer([decision("a"), decision("b", { objet: "Autre objet" })], "2026-10-02");
    await confirmer("a", siren(1));
    const [s] = await montrees(1);
    assert.deepEqual([s.issue, s.juridiction, s.le, s.suites], ["Amende administrative", "DGCCRF", "2026-09-10", "Portée : Ventes en ligne de 2025. Publication officielle jusqu’au 1er octobre 2027."]);
    assert.deepEqual(await montrees(1, j("2027-10-02")), [], "la durée de publication est passée");

    await p().ficheTouchee.deleteMany();
    await passer([decision("a"), decision("b", { objet: "Autre objet" }), decision("e")], "2026-10-03");
    assert.equal((await montrees(1)).length, 1, "le même texte garde sa validation");
    assert.equal(await p().ficheTouchee.count(), 0);

    await passer([decision("a", { suites: "Décision annulée par le tribunal administratif" }), decision("b", { objet: "Autre objet" })], "2026-10-04");
    assert.deepEqual(await montrees(1), [], "le texte a changé : une personne relit avant");
    assert.equal((await p().verification.findFirstOrThrow({ where: { sujetCle: "dgccrf:a" } })).etat, "OUVERTE");
    await confirmer("a", siren(1));
    assert.equal((await montrees(1)).length, 1);

    await passer([decision("b", { objet: "Autre objet" })], "2026-10-05");
    assert.deepEqual([await montrees(1), (await p().decisionAdministrative.findUniqueOrThrow({ where: { id: "dgccrf:a" } })).controle], [[], "EXPIRE"]);
    assert.deepEqual((await p().ficheTouchee.findMany()).map((t) => t.cle), [siren(1)]);

    await passer([decision("b", { objet: "Autre objet" }), decision("a", { suites: "Décision annulée par le tribunal administratif" })], "2026-10-06");
    assert.deepEqual([await montrees(1), (await p().verification.findFirstOrThrow({ where: { sujetCle: "dgccrf:a" } })).etat], [[], "OUVERTE"], "elle revient dans la source : la question se repose, sans reparaître d’elle-même");
  });

  test("ni site inconnu, ni date illisible", async () => {
    const { lot } = await passer([decision("a"), decision("b"), decision("c", { url: "https://blog-essai.fr/sanction" }), decision("d", { date_publication: "bientôt" })], "2026-10-02");
    assert.deepEqual([lot.rejetees, await p().decisionAdministrative.count(), versJour((await p().decisionAdministrative.findFirstOrThrow()).finLe)], [2, 2, "2027-10-01"]);
  });
});
