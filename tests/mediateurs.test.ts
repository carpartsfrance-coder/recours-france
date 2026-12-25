/**
 * La liste officielle des médiateurs : elle contrôle ce qu'un site déclare, et
 * n'attribue jamais un médiateur à une entreprise.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { ImportRefuse, importer } from "../src/lib/collecte/import";
import { mediateursOfficiels } from "../src/lib/connecteurs/mediateurs";
import { versJour } from "../src/lib/dates";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { dossier, jsonl, siren } from "./aide/fichiers";

let base: BaseEssai;
const p = () => base.prisma;
const d = dossier();
let n = 0;

/** Vingt médiateurs sans intérêt : la liste réelle en compte une centaine. */
const FOND = Array.from({ length: 20 }, (_, i) => ({ mediateur: `Médiateur d’essai ${String(i).padStart(2, "0")}`, url: `https://mediateur-${i}.exemple.fr`, libelle_secteur: "Autres services", categorie: "Services" }));
const FEVAD = { mediateur: "Médiateur du e-commerce de la FEVAD", type: "Sectoriel", url: "https://www.mediateur-exemple.fr", code_secteur: "47", libelle_secteur: "Vente à distance", categorie: "Commerce" };
const PNEU = { mediateur: "Médiation du pneu", type: "Sectoriel", url: "mediation-pneu.exemple.fr/saisir", code_secteur: "45", libelle_secteur: "Automobile", categorie: "Commerce" };
const liste = (lignes: object[], millesime: string) => importer(p(), mediateursOfficiels, jsonl(path.join(d, `m${++n}.jsonl`), [...FOND, ...lignes]), { millesime });

const designer = (domaine: string, nomCite: string, plus: object = {}) => p().designationMediateur.create({ data: { domaine, nomCite, extracteur: "regles-1", urlSource: `https://${domaine}/cgv`, preuve: nomCite, ...plus } });
const etat = async (domaine: string) => (await p().designationMediateur.findMany({ where: { domaine }, orderBy: { nomCite: "asc" } })).map((x) => [x.etat, x.mediateurId !== null, versJour(x.referenceLe)]);

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Mediateur", "DesignationMediateur", "Verification", "FicheTouchee", "Lot", "ErreurCollecte", "Entreprise", "Boutique" CASCADE`);
  const e = await p().entreprise.create({ data: { siren: siren(1), slug: `essai-${siren(1)}`, denomination: "ESSAI" } });
  await p().boutique.create({ data: { domaine: "pneus-exemple.fr", slug: "pneus-exemple-fr", nom: "Pneus Exemple", entrepriseId: e.id } });
});

describe("liste officielle", () => {
  test("un nom inconnu hier est reconnu dès que la liste le porte, et la fiche est refaite", async () => {
    await designer("pneus-exemple.fr", "Médiation du pneu");
    await liste([FEVAD], "2026-11-01");
    assert.deepEqual(await etat("pneus-exemple.fr"), [["A_CONTROLER", false, null]]);
    assert.equal(await p().ficheTouchee.count(), 0, "rien n’a changé pour cette fiche");

    const { lot } = await liste([FEVAD, PNEU, { ...PNEU, libelle_secteur: "Réparation" }], "2026-12-01");
    assert.deepEqual([lot.creees, lot.modifiees, lot.inchangees, lot.rapprochees], [1, 0, 21, 1]);
    assert.deepEqual(await etat("pneus-exemple.fr"), [["CONFIRMEE", true, "2026-12-01"]]);
    const m = await p().mediateur.findUniqueOrThrow({ where: { slug: "mediation-du-pneu" } });
    assert.deepEqual([m.siteWeb, m.secteurs, versJour(m.cecmcVerifieLe)], ["https://mediation-pneu.exemple.fr/saisir", ["Automobile", "Réparation"], "2026-12-01"]);
    assert.deepEqual((await p().ficheTouchee.findMany({ orderBy: { type: "asc" } })).map((t) => `${t.type}:${t.cle}`), [`ENTREPRISE:${siren(1)}`, "BOUTIQUE:pneus-exemple.fr"]);
  });

  test("un médiateur qui quitte la liste n’est plus proposé, et une personne est prévenue", async () => {
    await liste([FEVAD, PNEU], "2026-11-01");
    const pneu = await p().mediateur.findUniqueOrThrow({ where: { slug: "mediation-du-pneu" } });
    // Rapproché à la main : le site écrit un sigle que la machine ne reconnaît pas.
    await designer("pneus-exemple.fr", "MDP", { mediateurId: pneu.id, etat: "CONFIRMEE" });
    await liste([FEVAD, PNEU], "2026-11-15");
    assert.deepEqual(await etat("pneus-exemple.fr"), [["CONFIRMEE", true, "2026-11-15"]], "un choix humain tient tant que le médiateur est référencé");

    await liste([FEVAD], "2026-12-01");
    const parti = await p().mediateur.findUniqueOrThrow({ where: { id: pneu.id } });
    assert.deepEqual([versJour(parti.retireLe), parti.agrementCecmc], ["2026-12-01", false]);
    assert.deepEqual(await etat("pneus-exemple.fr"), [["A_CONTROLER", false, null]]);
    assert.deepEqual((await p().verification.findMany()).map((v) => [v.type, v.sujetCle, v.etat]), [["MEDIATEUR_INCONNU", "pneus-exemple.fr", "OUVERTE"]]);

    await liste([FEVAD, PNEU], "2026-12-15");
    assert.equal((await p().mediateur.findUniqueOrThrow({ where: { id: pneu.id } })).retireLe, null, "revenu sur la liste, il redevient une voie de recours");
  });

  test("la source qui revient à une ancienne liste est suivie, un vieux fichier rejoué ne l’est pas", async () => {
    const premier = (await liste([FEVAD, PNEU], "2026-11-01")).lot;
    await liste([FEVAD], "2026-12-01");
    const vieux = await liste([FEVAD, PNEU], "2026-11-01");
    assert.equal(vieux.dejaApplique, true);
    assert.equal(await p().mediateur.count({ where: { retireLe: null } }), 21, "le vieux fichier ne ramène personne");
    const revenu = await liste([FEVAD, PNEU], "2026-12-15");
    assert.deepEqual([revenu.dejaApplique, revenu.lot.id, revenu.lot.millesime], [false, premier.id, "2026-12-15"]);
    assert.equal(await p().mediateur.count({ where: { retireLe: null } }), 22);
  });

  test("aucun médiateur n’est attribué par le secteur, et un refus humain n’est pas rouvert", async () => {
    await designer("pneus-exemple.fr", "Médiation du pneu", { etat: "REFUSEE" });
    await liste([FEVAD, PNEU], "2026-12-01");
    assert.deepEqual(await etat("pneus-exemple.fr"), [["REFUSEE", false, null]]);
    assert.equal(await p().entreprise.count({ where: { mediateurId: { not: null } } }), 0);
  });

  test("une liste trop courte est refusée : elle retirerait tous les médiateurs", async () => {
    await liste([FEVAD, PNEU], "2026-11-01");
    await assert.rejects(importer(p(), mediateursOfficiels, jsonl(path.join(d, "court.jsonl"), [FEVAD]), { millesime: "2026-12-01" }), ImportRefuse);
    await assert.rejects(importer(p(), mediateursOfficiels, jsonl(path.join(d, "renomme.jsonl"), [...FOND, FEVAD].map(({ mediateur, ...r }) => ({ ...r, nom_mediateur: mediateur }))), { millesime: "2026-12-01" }), /mediateur/);
    assert.equal(await p().mediateur.count({ where: { retireLe: null } }), 22);
  });

  test("une adresse piégée ne devient pas un lien", async () => {
    await liste([{ ...FEVAD, url: "javascript:alert(1)" }], "2026-12-01");
    assert.equal((await p().mediateur.findUniqueOrThrow({ where: { slug: "mediateur-du-e-commerce-de-la-fevad" } })).siteWeb, null);
  });
});
