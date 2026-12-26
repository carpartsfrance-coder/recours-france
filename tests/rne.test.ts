/**
 * Le registre national : ce qu'il ajoute à une fiche, et ce qui ne doit jamais
 * en sortir. Le registre des essais est un petit serveur local ; aucune donnée
 * réelle n'est utilisée.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { importer } from "../src/lib/collecte/import";
import { bodacc, resumerModification } from "../src/lib/connecteurs/bodacc";
import { comptesPublies } from "../src/lib/connecteurs/comptes";
import { enregistrerUne, expurger, lireSociete, montantLiasse, rne, type SocieteRne } from "../src/lib/connecteurs/rne";
import { aDemander, lireAuRegistre, ouvrirRegistre } from "../src/lib/connecteurs/rne-api";
import { versJour } from "../src/lib/dates";
import { lireFiche } from "../src/lib/publication/lire";
import type { ContenuEntreprise } from "../src/lib/publication/types";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { j, MAINTENANT } from "./aide/fiches";
import { annonce, COLONNES_COMPTES, csv, dossier, jsonl, siren } from "./aide/fichiers";

let base: BaseEssai;
const p = () => base.prisma;
const d = dossier();
let n = 0;

/** Un montant comme l'INPI l'écrit : quinze chiffres, le signe devant. */
const m = (v: number) => (v < 0 ? "-" : "") + String(Math.abs(v)).padStart(15, "0");
type Montants = Partial<Record<string, number>>;
const liasse = (cases: Montants, colonne: string) => Object.entries(cases).map(([code, v]) => ({ code, [colonne]: m(v!) }));
const complet = (actif: Montants, passif: Montants, resultat: Montants, net: Montants) => [
  { numero: 1, liasses: liasse(actif, "m3") }, { numero: 2, liasses: liasse(passif, "m1") }, { numero: 3, liasses: [...liasse(resultat, "m3"), ...liasse(net, "m1")] },
];
const saisi = (id: string, cloture: string, depot: string, pages: object[], plus: object = {}) => ({
  id, dateCloture: cloture, dateDepot: depot, typeBilan: "C", confidentiality: "Public",
  bilanSaisi: { bilan: { identite: { codeTypeBilan: "C", codeConfidentialite: "0", dateClotureExercice: cloture, dateDepot: depot, dureeExerciceN: "12", codeDevise: "EUR", codeSaisie: "00", denomination: "ESSAI", ...plus }, detail: { pages } } },
});
const EXERCICE = complet({ CO: 900_000, CF: 120_000, BX: 80_000, BT: 150_000, BL: 10_000 }, { DL: 300_000, EE: 900_000, DU: 200_000, DX: 90_000 }, { FJ: 2_000_000, GG: 90_000 }, { HN: 60_000 });

/** Une réponse entière du registre, avec ce que l'on n'en veut pas. */
const societe = (s: string, plus: { pieces?: object; description?: object; etablissement?: object; formalite?: object; contenu?: object } = {}) => ({
  id: `id-${s}`, siren: s, updatedAt: "2026-11-02T10:00:00+01:00", nombreEtablissementsOuverts: 1,
  formality: {
    siren: s, diffusionINSEE: "O", diffusionCommerciale: false, formeJuridique: "5710", codeAPE: "4791B", typePersonne: "M",
    content: {
      natureCreation: { dateCreation: "2015-03-01", formeJuridique: "5710" },
      registreAnterieur: { rncs: { estPresent: true, dateImmatriculation: "2015-03-12" } },
      personneMorale: {
        identite: {
          entreprise: { denomination: "ESSAI", formeJuridique: "5710" }, description: { montantCapital: 50_000, deviseCapital: "EUR", capitalVariable: false, objet: "Vente d’articles", ...plus.description },
          entrepreneur: { descriptionPersonne: { nom: "SECRETNOM", prenoms: ["Camille"], dateDeNaissance: "1980-05" } },
        },
        adresseEntreprise: { adresse: { voie: "RUE SECRETE", codePostal: "59000" } },
        etablissementPrincipal: {
          descriptionEtablissement: { siret: `${s}00011`, nomCommercial: "Essai Boutique" }, adresse: { voie: "RUE SECRETE" },
          activites: [{ descriptionDetaillee: "Entretien de vélos" }, { indicateurPrincipal: true, descriptionDetaillee: "Vente en ligne de  vélos et d’accessoires" }],
          nomsDeDomaine: [{ nomDomaine: "https://www.essai-velo.fr/" }], ...plus.etablissement,
        },
        composition: { pouvoirs: [{ individu: { descriptionPersonne: { nom: "SECRETNOM", prenoms: ["Camille"] }, adresseDomicile: { voie: "RUE SECRETE" } } }] },
        beneficiairesEffectifs: [{ beneficiaire: { descriptionPersonne: { nom: "SECRETNOM" } } }],
      },
      ...plus.contenu,
    },
    ...plus.formalite,
  },
  pieces: { actes: [], bilans: [], bilansSaisis: [], ...plus.pieces },
});
const lue = (json: unknown): SocieteRne => { const l = lireSociete(json); assert.ok(l && !("rejet" in l), JSON.stringify(l)); return l; };
const passer = (lignes: object[]) => importer(p(), rne, jsonl(path.join(d, `r${++n}.jsonl`), lignes.map((l) => ({ luLe: `2026-12-${String(n % 28 + 1).padStart(2, "0")}`, ...l }))));
const exercices = async (s: string) => (await p().exerciceComptable.findMany({ where: { siren: s }, orderBy: [{ dateCloture: "desc" }, { perimetre: "asc" }] }));
const ratios = (lignes: Record<string, string>[], millesime: string) => importer(p(), comptesPublies, csv(path.join(d, `c${++n}.csv`), COLONNES_COMPTES, lignes), { millesime });

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Fait", "SiteConnu", "ExerciceComptable", "AnnonceLegale", "ProcedureCollective", "Verification", "FicheTouchee", "Lot", "ErreurCollecte", "Entreprise", "RetraitDiffusion", "FichePublique", "ConsultationJour" CASCADE`);
  await p().entreprise.createMany({ data: [1, 2, 3, 4, 5].map((k) => ({ siren: siren(k), slug: `essai-${siren(k)}`, denomination: `ESSAI ${k}`, categorieJuridique: k === 5 ? "9220" : "5710", naf: "47.91B" })) });
});

describe("ce que l’on garde du registre", () => {
  test("aucun nom, aucune adresse, même dans le fichier de passage", () => {
    const texte = JSON.stringify(expurger(societe(siren(1))));
    assert.doesNotMatch(texte, /SECRET|Camille|1980|59000|adresse|composition|entrepreneur|beneficiaire/i);
    assert.match(texte, /Essai Boutique/);
  });

  test("le capital, l’activité déclarée, l’immatriculation et les sites sont lus là où ils sont", () => {
    const l = lue(societe(siren(1), { description: { capitalVariable: true } }));
    assert.deepEqual([l.capital, l.devise, l.capitalVariable, l.nomCommercial, l.activite, l.registre, l.immatriculeeLe, l.domaines],
      [50_000, "EUR", true, "Essai Boutique", "Vente en ligne de vélos et d’accessoires", "registre du commerce", "2015-03-12", ["essai-velo.fr"]]);
  });

  test("d’un entrepreneur individuel, seulement le métier", () => {
    const morale = societe(siren(1)).formality.content.personneMorale;
    const l = lue(societe(siren(1), { contenu: { personneMorale: undefined, personnePhysique: { ...morale, identite: { entrepreneur: morale.identite.entrepreneur } } } }));
    assert.deepEqual([l.absente, l.activite, l.nomCommercial, l.capital, l.immatriculeeLe, l.domaines], [false, "Vente en ligne de vélos et d’accessoires", null, null, null, []]);
  });

  test("opposition à la diffusion, société inconnue, réponse amputée", () => {
    assert.equal(lireSociete(societe(siren(1), { formalite: { diffusionINSEE: "N" } })), null);
    assert.equal(lue({ siren: siren(1), absente: true }).absente, true);
    assert.deepEqual(lireSociete({ formality: { siren: "12345", content: {} } }), { rejet: "SIREN absent ou amputé" });
    assert.deepEqual(lireSociete({ formality: { siren: siren(1), content: {} } }), { rejet: "aucune rubrique d’identité" });
  });

  test("les actes utiles à un client, jamais une nomination", () => {
    const acte = (id: string, le: string, typeActe: string, decision?: string, plus: object = {}) => ({ id, dateDepot: le, nomDocument: "x", typeRdd: [{ typeActe, decision }], confidentiality: "Public", ...plus });
    const l = lue(societe(siren(1), { pieces: { actes: [
      acte("a1", "2026-02-01", "Procès-verbal d’assemblée", "Changement de président : Camille SECRETNOM"), acte("a2", "2026-03-01", "Procès-verbal d’assemblée", "Transfert du siège social"),
      acte("a3", "2025-01-01", "Statuts mis à jour"), acte("a4", "2024-06-01", "Décision de l’associé unique", "Augmentation du capital social"), acte("a5", "2024-07-01", "Procès-verbal", "Dissolution", { deleted: true }),
    ] } }));
    assert.deepEqual(l.actes.map((a) => [a.id, a.nature]), [["a2", "transfert du siège"], ["a4", "modification du capital"]]);
  });

  test("ne pas se dissoudre n’est pas se dissoudre", () => {
    const suite = "poursuite de l’activité malgré des capitaux propres inférieurs à la moitié du capital";
    assert.equal(resumerModification("Poursuite de l’activité malgré un actif net devenu inférieur à la moitié du capital social"), suite);
    assert.equal(resumerModification("Décision de non dissolution anticipée"), suite);
    assert.equal(resumerModification("Annulation de la dissolution anticipée ; transfert du siège social"), "annulation de la dissolution, transfert du siège");
    assert.equal(resumerModification("Dissolution de la société"), "dissolution");
    assert.equal(resumerModification("Cessation totale d’activité de l’établissement secondaire"), null);
    assert.equal(resumerModification("Mise en sommeil de la société"), "mise en sommeil");
    assert.equal(resumerModification("Changement relatif à l’objet social"), "modification de l’activité");
    assert.equal(resumerModification("modification survenue sur l’activité, la dénomination"), "changement de dénomination, modification de l’activité");
  });
});

describe("les comptes déposés", () => {
  test("un montant est un texte à taille fixe, et un vide n’est pas zéro", () => {
    assert.deepEqual([montantLiasse("-000000002197350"), montantLiasse("000000000000000"), montantLiasse(""), montantLiasse(null), montantLiasse("12,5")], [-2_197_350, 0, null, null, null]);
  });

  test("complets, consolidés au même jour, exercice de dix-huit mois, zéro réel", () => {
    const zero = complet({ CO: 1_000 }, { DL: 1_000, EE: 1_000 }, { FJ: 0, GG: 0 }, { HN: 0 });
    const l = lue(societe(siren(1), { pieces: { bilansSaisis: [
      saisi("b1", "2025-12-31", "2026-06-10", EXERCICE), saisi("b2", "2025-12-31", "2026-06-10", complet({ CO: 9_000_000 }, { EE: 9_000_000 }, { FJ: 20_000_000 }, { HN: 500_000 }), { codeTypeBilan: "K" }),
      saisi("b3", "20240630", "2024-12-01", zero, { dureeExerciceN: "18" }),
    ] } }));
    assert.deepEqual(l.comptes.map((c) => [c.cloture, c.perimetre, c.dureeMois, c.valeurs?.chiffreAffaires]), [["2025-12-31", "SOCIAL", 12, 2_000_000], ["2025-12-31", "CONSOLIDE", 12, 20_000_000], ["2024-06-30", "SOCIAL", 18, 0]]);
    assert.deepEqual(l.comptes[0].valeurs, { chiffreAffaires: 2_000_000, resultatExploitation: 90_000, resultatNet: 60_000, capitauxPropres: 300_000, totalBilan: 900_000, tresorerie: 120_000, creancesClients: 80_000, stocks: 160_000, dettesFinancieres: 200_000, dettesFournisseurs: 90_000 });
  });

  test("le dernier dépôt corrige le précédent, et la mention la plus stricte l’emporte", () => {
    const bilan = (id: string, depot: string, confidentiality: string) => ({ id, dateCloture: "2025-12-31", dateDepot: depot, typeBilan: "C", confidentiality });
    const seul = (pieces: object) => lue(societe(siren(1), { pieces })).comptes.map((c) => [c.ref, c.confidentialite, c.valeurs?.chiffreAffaires ?? null, c.valeurs?.totalBilan ?? null]);
    assert.deepEqual(seul({ bilans: [bilan("d1", "2026-06-10", "Public")], bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", EXERCICE)] }), [["RNE b1", "PUBLIC", 2_000_000, 900_000]]);
    assert.deepEqual(seul({ bilans: [bilan("d2", "2026-09-01", "Public")], bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", EXERCICE)] }), [["RNE d2", "PUBLIC", null, null]], "un second dépôt pas encore saisi remplace le premier");
    assert.deepEqual(seul({ bilans: [bilan("d1", "2026-06-10", "Confidentiel")], bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", EXERCICE)] }), [["RNE b1", "CONFIDENTIEL", null, null]]);
    assert.deepEqual(seul({ bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", EXERCICE, { codeConfidentialite: "2" })] }), [["RNE b1", "RESULTAT_CONFIDENTIEL", null, 900_000]]);
  });

  test("les comptes simplifiés ne sont publiés que si les colonnes se confirment", () => {
    const pages = (actif: number) => [{ liasses: [...liasse({ "110": actif, "142": 40_000, "180": 100_000 }, "m3")] }, { liasses: liasse({ "210": 150_000, "218": 30_000, "270": 9_000, "310": 7_000 }, "m1") }];
    const l = (actif: number) => lue(societe(siren(1), { pieces: { bilansSaisis: [saisi("s1", "2025-12-31", "2026-06-10", pages(actif), { codeTypeBilan: "S" })] } })).comptes[0];
    assert.deepEqual(l(100_000).valeurs, { chiffreAffaires: 180_000, resultatExploitation: 9_000, resultatNet: 7_000, capitauxPropres: 40_000, totalBilan: 100_000 });
    assert.deepEqual([l(80_000).valeurs, l(80_000).incoherent], [null, true]);
  });
});

describe("dans la base", () => {
  const avecComptes = (s: string, plus: object = {}, pages = EXERCICE) => societe(s, { pieces: { bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", pages, plus)] } });

  test("une société connue est complétée, une autre ignorée, et rejouer ne change rien", async () => {
    await p().entreprise.update({ where: { siren: siren(1) }, data: { representantLegal: "à garder", greffe: "Lille", formeJuridique: "SAS" } });
    const { lot } = await passer([avecComptes(siren(1)), societe(siren(2), { description: { montantCapital: null }, etablissement: { nomsDeDomaine: [] } }), societe(siren(900)), { siren: siren(3), absente: true }]);
    assert.deepEqual([lot.etat, lot.modifiees, lot.rejetees], ["APPLIQUE", 2, 0]);
    const e = await p().entreprise.findUniqueOrThrow({ where: { siren: siren(1) } });
    assert.deepEqual([Number(e.capital), e.devise, e.greffe, e.formeJuridique, e.representantLegal, e.syncRne !== null], [50_000, "EUR", "Lille", "SAS", "à garder", true]);
    assert.equal(await p().entreprise.count({ where: { siren: siren(900) } }), 0);
    assert.ok((await p().entreprise.findUniqueOrThrow({ where: { siren: siren(3) } })).syncRne, "une absence se note aussi : on ne redemande pas chaque nuit");
    assert.deepEqual((await p().siteConnu.findMany()).map((x) => [x.siren, x.site, x.origine]), [[siren(1), "essai-velo.fr", "rne"]]);
    assert.deepEqual((await p().fait.findMany({ where: { sujetCle: siren(1) }, orderBy: { champ: "asc" } })).map((f) => f.champ), ["activite_declaree", "immatriculation", "nom_commercial"]);
    await p().ficheTouchee.deleteMany();
    const bis = await passer([avecComptes(siren(1))]);
    assert.deepEqual([bis.lot.modifiees, bis.lot.inchangees, await p().ficheTouchee.count()], [0, 1, 0]);
  });

  test("ce que le registre ne dit plus disparaît de la fiche, et reste daté en base", async () => {
    await passer([societe(siren(1))]);
    await passer([societe(siren(1), { etablissement: { descriptionEtablissement: {} } })]);
    const f = await p().fait.findFirstOrThrow({ where: { sujetCle: siren(1), champ: "nom_commercial" } });
    assert.ok(f.remplaceLe);
    await passer([societe(siren(1))]);
    assert.equal((await p().fait.findUniqueOrThrow({ where: { id: f.id } })).remplaceLe, null, "la même déclaration revient : même fait, à nouveau valable");
  });

  test("le fichier des ratios ne remplace pas le registre, et complète ce qu’il ne dit pas", async () => {
    await passer([avecComptes(siren(1))]);
    const ligne = (s: string, plus: Record<string, string> = {}) => ({ siren: s, date_cloture_exercice: "2025-12-31", chiffre_d_affaires: "1", marge_brute: "700000", ebe: "120000", ebit: "2", resultat_net: "3", type_bilan: "C", confidentiality: "Public", ...plus });
    await ratios([ligne(siren(1)), ligne(siren(2), { chiffre_d_affaires: "500000" })], "2026-12-01");
    const [un] = await exercices(siren(1));
    assert.deepEqual([Number(un.chiffreAffaires), Number(un.resultatNet), Number(un.margeBrute), Number(un.ebe), un.montantsRef], [2_000_000, 60_000, 700_000, 120_000, "RNE b1"]);
    assert.equal(Number((await exercices(siren(2)))[0].chiffreAffaires), 500_000);
    // Le registre arrive ensuite pour la seconde : il corrige.
    await p().$executeRawUnsafe(`UPDATE "ExerciceComptable" SET "collecteLe" = now() - interval '1 day'`);
    await passer([avecComptes(siren(2))]);
    const [deux] = await exercices(siren(2));
    assert.deepEqual([Number(deux.chiffreAffaires), deux.montantsRef, deux.version], [2_000_000, "RNE b1", 2]);
  });

  test("des comptes devenus confidentiels s’effacent, et rien ne les fait revenir", async () => {
    const ligne = { siren: siren(1), date_cloture_exercice: "2025-12-31", chiffre_d_affaires: "2000000", resultat_net: "60000", marge_brute: "9", ebe: "8", type_bilan: "C", confidentiality: "Public" };
    await ratios([ligne], "2026-11-01");
    await passer([avecComptes(siren(1), { codeConfidentialite: "1" })]);
    const vide = async () => { const [x] = await exercices(siren(1)); return [x.confidentialite, x.chiffreAffaires, x.resultatNet, x.margeBrute, x.ebe, x.totalBilan, x.sourceMontants]; };
    const attendu = ["CONFIDENTIEL", null, null, null, null, null, null];
    assert.deepEqual(await vide(), attendu);
    await ratios([{ ...ligne, ebe: "10" }], "2026-12-01");
    assert.deepEqual(await vide(), attendu, "le fichier des ratios revient avec d’anciens montants");
    await importer(p(), bodacc, jsonl(path.join(d, `b${++n}.jsonl`), [annonce(41, "dpc", { n: 1, dateparution: "2026-07-01", depot: JSON.stringify({ dateCloture: "2025-12-31", typeDepot: "Comptes annuels et rapports" }) })]));
    assert.deepEqual(await vide(), attendu, "le BODACC annonce le dépôt sans connaître la mention");
    const { contenu } = (await lireFiche(p(), "ENTREPRISE", siren(1), MAINTENANT))!;
    assert.match(JSON.stringify((contenu as ContenuEntreprise).finances), /confidentiel/i);
  });

  test("un bilan déséquilibré n’est pas publié : une personne regarde", async () => {
    await passer([avecComptes(siren(1), {}, complet({ CO: 500_000 }, { DL: 1, EE: 900_000 }, { FJ: 2_000_000 }, { HN: 1 }))]);
    const [x] = await exercices(siren(1));
    assert.deepEqual([x.chiffreAffaires, x.sourceMontants, versJour(x.depotLe)], [null, null, "2026-06-10"]);
    assert.deepEqual((await p().verification.findMany()).map((v) => [v.type, v.champ, v.etat]), [["COMPTES_INCOHERENTS", "comptes:2025-12-31", "OUVERTE"]]);
  });

  test("ni société retirée, ni diffusion restreinte", async () => {
    await p().entreprise.update({ where: { siren: siren(1) }, data: { statutDiffusion: "P" } });
    await p().retraitDiffusion.create({ data: { sujetType: "ENTREPRISE", sujetCle: siren(2), origine: "OPPOSITION", motif: "essai", portee: "FICHE" } });
    await passer([avecComptes(siren(1)), avecComptes(siren(2))]);
    assert.deepEqual([await p().fait.count(), await p().exerciceComptable.count(), await p().entreprise.count({ where: { capital: { not: null } } })], [0, 0, 0]);
  });

  test("sur la fiche : les mots de l’entreprise, l’immatriculation, et un acte qui n’est raconté qu’une fois", async () => {
    const actes = [{ id: "a1", dateDepot: "2026-03-20", typeRdd: [{ typeActe: "Procès-verbal", decision: "Transfert du siège social" }, { typeActe: "Procès-verbal", decision: "Augmentation du capital social" }] }];
    await importer(p(), bodacc, jsonl(path.join(d, `b${++n}.jsonl`), [annonce(42, "modification", { n: 1, dateparution: "2026-04-02", modificationsgenerales: JSON.stringify({ descriptif: "Transfert du siège social" }) })]));
    assert.equal(await enregistrerUne(p(), societe(siren(1), { pieces: { actes }, description: { capitalVariable: true } })), true);
    const f = (await lireFiche(p(), "ENTREPRISE", siren(1), MAINTENANT))!;
    const c = f.contenu as ContenuEntreprise;
    assert.deepEqual([c.identite.activiteDeclaree, c.identite.immatriculation, c.identite.capital, c.identite.capitalVariable], ["Vente en ligne de vélos et d’accessoires", { registre: "registre du commerce", le: "2015-03-12" }, 50_000, true]);
    assert.ok(c.autresNoms.includes("Essai Boutique"), JSON.stringify(c.autresNoms));
    assert.deepEqual(c.chronologie.filter((e) => e.famille === "registre").map((e) => [e.le, e.texte, e.significative]), [["2026-03-20", "Modification du capital", false]]);
    assert.ok(c.sources.some((s) => /Registre national/.test(s.nom)));
    assert.doesNotMatch(JSON.stringify(c), /SECRET/);
  });
});

describe("interroger le registre", () => {
  type Appel = { chemin: string; jeton: string | null };
  let serveur: Server;
  let adresse = "";
  let appels: Appel[] = [];
  let repondre: (a: Appel, rang: number) => { statut: number; corps?: unknown; entetes?: Record<string, string> };
  const attentes: number[] = [];
  const o = () => ({ base: adresse, compte: { nom: "essai", secret: "mot-de-passe-essai" }, intervalleMs: 0, attendre: async (ms: number) => { attentes.push(ms); } });
  const lire = (r: IncomingMessage) => new Promise<void>((ok) => { r.on("data", () => {}); r.on("end", () => ok()); });

  before(async () => {
    serveur = createServer(async (requete, reponse) => {
      await lire(requete);
      const a = { chemin: requete.url ?? "", jeton: requete.headers.authorization?.replace("Bearer ", "") ?? null };
      appels.push(a);
      const r = repondre(a, appels.length);
      reponse.writeHead(r.statut, { "Content-Type": "application/json", ...r.entetes });
      reponse.end(JSON.stringify(r.corps ?? {}));
    });
    await new Promise<void>((ok) => { serveur.listen(0, "127.0.0.1", ok); });
    adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/api`;
  });
  after(() => { serveur.close(); });
  beforeEach(() => { appels = []; attentes.length = 0; });
  const normal = (a: Appel): ReturnType<typeof repondre> => {
    if (a.chemin === "/api/sso/login") return { statut: 200, corps: { token: "jeton" } };
    const s = a.chemin.match(/companies\/(\d{9})/)?.[1] ?? "";
    if (s === siren(3)) return { statut: 404 };
    return a.chemin.endsWith("/attachments") ? { statut: 200, corps: { actes: [], bilans: [], bilansSaisis: [saisi("b1", "2025-12-31", "2026-06-10", EXERCICE)] } } : { statut: 200, corps: { ...societe(s), pieces: undefined } };
  };

  test("une seule connexion, deux appels par société, un fichier sans aucun nom", async () => {
    repondre = normal;
    const r = await lireAuRegistre([siren(1), siren(3), siren(2)], d, "nuit", o());
    assert.deepEqual([r.lues, r.arret, appels.map((a) => a.chemin.replace("/api", ""))], [3, null, ["/sso/login", `/companies/${siren(1)}`, `/companies/${siren(1)}/attachments`, `/companies/${siren(3)}`, `/companies/${siren(2)}`, `/companies/${siren(2)}/attachments`]]);
    const texte = readFileSync(r.chemin, "utf8");
    assert.doesNotMatch(texte, /SECRET|Camille|adresse/i);
    const { lot } = await importer(p(), rne, r.chemin);
    assert.deepEqual([lot.etat, lot.lues, lot.modifiees], ["APPLIQUE", 3, 2]);
    assert.equal(Number((await exercices(siren(1)))[0].chiffreAffaires), 2_000_000);
  });

  test("un jeton expiré se redemande une fois ; un compte refusé, jamais", async () => {
    let expire = true;
    repondre = (a) => { if (a.jeton && expire) { expire = false; return { statut: 401 }; } return normal(a); };
    await ouvrirRegistre(o()).societe(siren(1));
    assert.equal(appels.filter((a) => a.chemin.endsWith("/login")).length, 2);
    appels = [];
    repondre = () => ({ statut: 401 });
    await assert.rejects(ouvrirRegistre(o()).societe(siren(1)), /compte INPI refusé/);
    assert.equal(appels.length, 1, "plusieurs essais bloqueraient le compte");
  });

  test("ralentir quand on le demande, s’arrêter au quota en gardant ce qui est lu", async () => {
    repondre = (a, rang) => (rang === 2 ? { statut: 429, entetes: { "Retry-After": "3" } } : a.chemin.includes(siren(2)) ? { statut: 429, entetes: { "Retry-After": "36000" } } : normal(a));
    const r = await lireAuRegistre([siren(1), siren(2), siren(4)], d, "quota", o());
    assert.deepEqual([r.lues, r.arret, attentes], [1, "quota du jour atteint", [3_000]]);
    assert.equal(readFileSync(r.chemin, "utf8").trim().split("\n").length, 1);
  });

  test("d’abord les fiches qui servent, puis celles à qui il manque des comptes", async () => {
    const publier = (k: number) => p().fichePublique.create({ data: { type: "ENTREPRISE", cle: siren(k), chemin: `/entreprises/essai-${siren(k)}`, etat: "INDEXABLE", politique: "services", partition: 0, anneau: k, libelle: `ESSAI ${k}`, libelleTri: `essai ${k}`, empreinte: "x", modifieeLe: j("2026-12-01") } });
    for (const k of [1, 2, 5]) await publier(k);
    await p().consultationJour.create({ data: { type: "ENTREPRISE", cle: siren(2), jour: new Date(), nombre: 4 } });
    await p().exerciceComptable.create({ data: { siren: siren(4), dateCloture: new Date(new Date().getUTCFullYear() - 1, 11, 31), perimetre: "SOCIAL", confidentialite: "PUBLIC", publicationLe: new Date() } });
    assert.deepEqual(await aDemander(p(), 10), [siren(2), siren(1), siren(4)], "l’association n’est pas au registre, la troisième société n’a pas de fiche");
    await p().entreprise.update({ where: { siren: siren(2) }, data: { syncRne: new Date() } });
    assert.deepEqual(await aDemander(p(), 10), [siren(1), siren(4)]);
  });
});
