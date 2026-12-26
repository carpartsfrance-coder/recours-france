/**
 * Une page qui nomme une société change avec elle.
 *
 * Une boutique dit si son vendeur est ouvert, en liquidation, et sous quel nom.
 * Quand le registre bouge, sa page doit suivre le même jour que celle de la
 * société : personne ne doit lire « ouverte » d'un côté et « fermée » de l'autre.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { importer } from "../src/lib/collecte/import";
import { bodacc } from "../src/lib/connecteurs/bodacc";
import { uniteLegales } from "../src/lib/connecteurs/sirene";
import { correctionsDe, leverCorrection, poserCorrection } from "../src/lib/faits/corrections";
import { fichesNommant } from "../src/lib/faits/nommantes";
import { retirer } from "../src/lib/faits/retraits";
import { lireFiche } from "../src/lib/publication/lire";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { canal, relation } from "./aide/fiches";
import { COLONNES_UNITES, annonce, csv, dossier, jsonl, siren, unite } from "./aide/fichiers";

/** 1 tient deux boutiques, 2 héberge tout le monde, 3 a cédé un site à 4, 5 a acheté un fonds à 6. */
const [VENDEUR, HEBERGEUR, ANCIEN, NOUVEAU, ACHETEUR, CEDANT] = [1, 2, 3, 4, 5, 6].map(siren);
const LE = new Date("2026-12-20T08:00:00Z");
const d = dossier();
let n = 0;
let base: BaseEssai;
const p = () => base.prisma;

const sirene = (modifs: Record<number, Record<string, unknown>>, millesime: string) =>
  importer(p(), uniteLegales, csv(path.join(d, `u${++n}.csv`), COLONNES_UNITES, [1, 2, 3, 4, 5, 6].map((i) => unite(i, { denominationUniteLegale: `SOCIETE ${"ABCDEF"[i - 1]}`, ...modifs[i] }))), { millesime });
const publier = (lignes: unknown[]) => importer(p(), bodacc, jsonl(path.join(d, `b${++n}.jsonl`), lignes));
const inscrites = async () => (await p().ficheTouchee.findMany({ orderBy: [{ type: "asc" }, { cle: "asc" }] })).map((f) => `${f.type} ${f.cle}`);
const oublier = () => p().ficheTouchee.deleteMany();
const boutique = async (domaine: string) => (await lireFiche(p(), "BOUTIQUE", domaine, LE))!.contenu;
const lier = (deCle: string, versCle: string, plus: Parameters<typeof relation>[2] = {}) => { const { id, ...r } = relation(deCle, versCle, plus); void id; return p().relationActeur.create({ data: r }); };

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Entreprise", "Boutique", "DomaineWeb", "CanalContact", "RelationActeur", "Fait", "Verification", "FicheTouchee", "Lot", "ErreurCollecte", "AnnonceLegale", "PartieAnnonce", "ProcedureCollective", "RetraitDiffusion", "PurgeAttente" CASCADE`);
  await sirene({}, "2026-10-01");
  const id = (await p().entreprise.findUniqueOrThrow({ where: { siren: VENDEUR } })).id;
  for (const [domaine, entrepriseId] of [["lue.fr", null], ["rattachee.fr", id], ["cedee.fr", null]] as const) await p().boutique.create({ data: { domaine, slug: domaine.replace(".", "-"), nom: domaine, entrepriseId } });
  await lier("lue.fr", VENDEUR);
  await lier("cedee.fr", ANCIEN, { au: new Date("2026-11-01") });
  await lier("cedee.fr", NOUVEAU, { du: new Date("2026-11-01"), collecteLe: new Date("2026-11-02") });
  for (const x of ["lue.fr", "rattachee.fr", "cedee.fr"]) await lier(x, HEBERGEUR, { role: "HEBERGEUR" });
  await p().relationActeur.create({ data: { deType: "ENTREPRISE", deCle: ACHETEUR, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: CEDANT, perimetre: "", etat: "CONFIRMEE", source: "BODACC", sourceRef: "A-20260110-1", preuve: "Annonce", extracteur: "bodacc-1" } });
  const { id: _, ...contact } = canal("lue.fr", { siren: VENDEUR }) as unknown as Record<string, unknown>;
  void _;
  await p().canalContact.create({ data: contact as never });
  await oublier();
});

describe("les pages qui nomment une société", () => {
  test("ses boutiques, celles qu’elle a quittées, l’autre côté d’une vente ; jamais les sites de l’hébergeur", async () => {
    const liees = async (s: string) => (await fichesNommant(p(), [s])).map((f) => f.cle);
    assert.deepEqual(await liees(VENDEUR), ["lue.fr", "rattachee.fr"]);
    assert.deepEqual(await liees(HEBERGEUR), [], "un hébergeur n’est nommé nulle part : ses milliers de sites ne bougent pas");
    assert.deepEqual(await liees(NOUVEAU), ["cedee.fr", ANCIEN], "l’ancien vendeur renvoie vers le nouveau");
    assert.deepEqual(await liees(ANCIEN), ["cedee.fr"]);
    assert.deepEqual([await liees(ACHETEUR), await liees(CEDANT)], [[CEDANT], [ACHETEUR]]);
    await p().relationActeur.updateMany({ where: { deCle: "lue.fr" }, data: { etat: "REFUSEE" } });
    assert.deepEqual(await liees(VENDEUR), ["rattachee.fr"], "un lien refusé ne compte plus");
  });

  test("Sirene ferme une société, puis la rouvre : la boutique suit dans les deux sens", async () => {
    await sirene({ 1: { etatAdministratifUniteLegale: "C", dateDebut: "2026-11-15" } }, "2026-11-20");
    assert.deepEqual(await inscrites(), [`ENTREPRISE ${VENDEUR}`, "BOUTIQUE lue.fr", "BOUTIQUE rattachee.fr"]);
    const fermee = await boutique("lue.fr");
    assert.deepEqual([fermee.type === "BOUTIQUE" && fermee.vendeur?.active, fermee.evenement?.cle], [false, "cessation"]);
    await oublier();
    await sirene({}, "2026-12-01");
    assert.ok((await inscrites()).includes("BOUTIQUE lue.fr"), "une erreur corrigée à la source remet aussi la boutique dans la file");
    const ouverte = await boutique("lue.fr");
    assert.deepEqual([ouverte.type === "BOUTIQUE" && ouverte.vendeur?.active, ouverte.evenement], [true, null]);
  });

  test("un gros import n’inscrit que les pages concernées", async () => {
    await sirene({ 2: { denominationUniteLegale: "HEBERGEUR RENOMME" }, 5: { denominationUniteLegale: "ACHETEUR RENOMME" } }, "2026-11-20");
    assert.deepEqual((await inscrites()).filter((x) => x.startsWith("BOUTIQUE")), []);
    assert.ok((await inscrites()).includes(`ENTREPRISE ${CEDANT}`), "la page du vendeur du fonds nomme l’acheteur");
    await oublier();
    await sirene({ 2: { denominationUniteLegale: "HEBERGEUR RENOMME" }, 5: { denominationUniteLegale: "ACHETEUR RENOMME" } }, "2026-11-20");
    assert.deepEqual(await inscrites(), [], "le même fichier rejoué ne touche personne");
  });

  test("une liquidation publiée paraît sur la boutique le même jour, en tête de file", async () => {
    await publier([annonce(70, "collective", { n: 1, dateparution: "2026-12-10", parution: "20261210", jugement: JSON.stringify({ famille: "Jugement", nature: "Jugement d'ouverture de liquidation judiciaire", date: "2026-12-02", complementJugement: "Liquidateur : SELARL ESSAI" }) })]);
    const file = await p().ficheTouchee.findMany({ where: { priorite: 10 } });
    assert.deepEqual(file.map((f) => f.cle).sort(), [VENDEUR, "lue.fr", "rattachee.fr"].sort());
    const c = await boutique("lue.fr");
    assert.equal(c.evenement?.cle, "liquidation");
  });

  test("une correction faite à la main vaut partout où la société est nommée, et s’efface partout", async () => {
    const r = await poserCorrection(p(), { siren: VENDEUR, champ: "etatAdministratif", saisie: "Fermée", motif: "extrait du registre", auteur: "Camille", maintenant: LE });
    assert.ok("fiches" in r);
    assert.deepEqual(r.fiches.map((f) => f.cle), [VENDEUR, "lue.fr", "rattachee.fr"], "l’administration refait aussi les boutiques, sans attendre la nuit");
    await poserCorrection(p(), { siren: VENDEUR, champ: "denomination", saisie: "Maison Corrigée", motif: "extrait du registre", auteur: "Camille", maintenant: LE });
    for (const domaine of ["lue.fr", "rattachee.fr"]) {
      const c = await boutique(domaine);
      assert.ok(c.type === "BOUTIQUE");
      const s = c.vendeur ?? c.choix[0];
      assert.match(s?.nom ?? "", /corrigée/i, domaine);
      if (c.vendeur) assert.equal(c.vendeur.active, false);
    }
    for (const c of await correctionsDe(p(), VENDEUR)) assert.ok((await leverCorrection(p(), c.id, "posée par erreur", "Camille", LE)).some((f) => f.cle === "lue.fr"));
    const c = await boutique("lue.fr");
    assert.ok(c.type === "BOUTIQUE" && c.vendeur?.active);
    assert.doesNotMatch(c.vendeur.nom ?? "", /corrigée/i);
    const capital = await poserCorrection(p(), { siren: VENDEUR, champ: "capital", saisie: "1500", motif: "extrait du registre", auteur: "Camille", maintenant: LE });
    assert.ok("fiches" in capital && capital.fiches.length === 1, "le capital ne se lit que sur sa propre fiche");
  });

  test("une société retirée : l’ancien vendeur du site ne la nomme plus", async () => {
    const chemins = await retirer(p(), { type: "ENTREPRISE", cle: NOUVEAU, origine: "OPPOSITION", motif: "demande", auteur: "Camille" });
    assert.ok(chemins.some((c) => c.includes(ANCIEN)), "sa page est vidée du cache");
    assert.ok(chemins.includes("/boutiques/cedee-fr"));
    assert.ok((await inscrites()).includes(`ENTREPRISE ${ANCIEN}`));
    assert.doesNotMatch(JSON.stringify((await lireFiche(p(), "ENTREPRISE", ANCIEN, LE))!.contenu), new RegExp(`${NOUVEAU}|SOCIETE D`, "i"));
  });
});
