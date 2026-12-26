/** Une facture garde le nom que portait la société ce jour-là. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import type * as Import from "../src/lib/collecte/import";
import type * as Telecharger from "../src/lib/collecte/telecharger";
import type * as Retraits from "../src/lib/faits/retraits";
import type * as Lire from "../src/lib/publication/lire";
import type * as Memoire from "../src/lib/connecteurs/sirene-historique";
import type * as Sirene from "../src/lib/connecteurs/sirene";
import type * as Recherche from "../src/lib/recherche";
import type { ContenuEntreprise } from "../src/lib/publication/types";
import { ajouterJours, versJour } from "../src/lib/dates";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { COLONNES_UNITES, csv, dossier, siren, unite } from "./aide/fichiers";

const COLONNES = ["siren", "dateFin", "dateDebut", "etatAdministratifUniteLegale", "nomUniteLegale", "denominationUniteLegale"];
const MAINTENANT = new Date("2026-12-20T12:00:00Z");
const aujourdhui = versJour(new Date())!;
const ilYA = (jours: number) => ajouterJours(aujourdhui, -jours);

describe("la mémoire de Sirene", () => {
  let base: BaseEssai;
  let i: typeof Import, s: typeof Sirene, m: typeof Memoire, lire: typeof Lire, r: typeof Retraits, q: typeof Recherche, t: typeof Telecharger;
  const d = dossier();
  let n = 0;
  before(async () => {
    base = await baseNeuve();
    process.env.DATABASE_URL = base.url;
    process.env.REGLE_INDEXATION = "services";
    [i, s, m, lire, r, q, t] = await Promise.all([
      import("../src/lib/collecte/import"), import("../src/lib/connecteurs/sirene"), import("../src/lib/connecteurs/sirene-historique"), import("../src/lib/publication/lire"),
      import("../src/lib/faits/retraits"), import("../src/lib/recherche"), import("../src/lib/collecte/telecharger"),
    ]);
  });
  after(async () => {
    const { prisma } = await import("../src/lib/db");
    await prisma.$disconnect();
    await base.fermer();
  });
  beforeEach(async () => { await base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Lot", "ErreurCollecte", "FicheTouchee", "Fait", "RetraitDiffusion" CASCADE`); });

  const societes = (lignes: object[]) => i.importer(base.prisma, s.uniteLegales, csv(path.join(d, `u${++n}.csv`), COLONNES_UNITES, lignes as Record<string, unknown>[]), { millesime: "2026-12-01", forcer: true });
  const periode = (k: number, nom: string, dateDebut: string, dateFin = "", plus: object = {}) => ({ siren: siren(k), denominationUniteLegale: nom, dateDebut, dateFin, etatAdministratifUniteLegale: "A", ...plus });
  const noms = (lignes: object[], millesime = "2026-12-01", o: object = {}) => i.importer(base.prisma, m.anciensNoms, csv(path.join(d, `h${++n}.csv`), COLONNES, lignes as Record<string, unknown>[]), { millesime, forcer: true, ...o });
  const doubles = (lignes: { siren: string; sirenDoublon: string }[], millesime: string) => i.importer(base.prisma, m.numerosDoubles, csv(path.join(d, `d${++n}.csv`), ["siren", "sirenDoublon", "dateDernierTraitementDoublon"], lignes), { millesime, forcer: true });
  const fiche = async (k: number) => (await lire.lireFiche(base.prisma, "ENTREPRISE", siren(k)))!;
  const faits = () => base.prisma.fait.findMany({ orderBy: [{ sujetCle: "asc" }, { sourceRef: "asc" }], select: { sujetCle: true, valeur: true, effetDu: true, effetAu: true, remplaceLe: true } })
    .then((l) => l.map((f) => [f.sujetCle, f.valeur, versJour(f.effetDu), versJour(f.effetAu), f.remplaceLe === null]));

  const LIGNES = [
    // La société 1 a changé deux fois ; une période sépare deux écritures du même nom.
    periode(1, "MAISON DES PNEUS SARL", "2015-03-02", ilYA(2000)),
    periode(1, "MAISON DES PNEUS", ilYA(1999), ilYA(400)),
    periode(1, "LES PNEUS DE GUINES", ilYA(399), ilYA(200)),
    periode(1, "Société Essai 1", ilYA(199), ilYA(100)),
    periode(1, "Société Essai 1", ilYA(99)),
    // La 2 n'a jamais changé que d'adresse ou d'activité.
    periode(2, "SOCIETE ESSAI 2 SAS", "2015-03-02", ilYA(300)),
    periode(2, "Société Essai 2", ilYA(299)),
    // Une personne, un nom non diffusé, un nom d'un autre siècle, une société inconnue ici.
    periode(3, "", "2010-01-01", ilYA(50), { nomUniteLegale: "DUPONT" }),
    periode(2, "[ND]", "2016-01-01", ilYA(280)),
    periode(2, "TRES VIEUX NOM", "1990-01-01", "2003-01-01"),
    periode(999, "INCONNUE ICI", "2015-01-01", ilYA(30)),
  ];

  test("on ne garde que les noms qui s'écrivaient vraiment autrement, dans n'importe quel ordre", async () => {
    await societes([unite(1), unite(2), unite(3)]);
    const attendu = [[siren(1), "LES PNEUS DE GUINES", ilYA(399), ilYA(200), true], [siren(1), "MAISON DES PNEUS", "2015-03-02", ilYA(400), true]];
    const { lot } = await noms([...LIGNES, { ...periode(1, "X", "2015-01-01", ilYA(9)), siren: "12" }], "2026-12-01", { forcer: true });
    assert.deepEqual([lot.etat, lot.rejetees, lot.creees], ["APPLIQUE", 1, 2]);
    assert.deepEqual(await faits(), attendu);
    // À l'envers, puis ligne par ligne : le même résultat, et rien n'est réécrit.
    await base.prisma.ficheTouchee.deleteMany();
    for (const x of [[...LIGNES].reverse(), LIGNES.slice(0, 1), LIGNES.slice(1, 2)]) {
      const { lot } = await noms(x, "2026-12-02");
      assert.deepEqual([lot.creees, lot.modifiees], [0, 0]);
    }
    assert.deepEqual(await faits(), attendu);
    assert.equal(await base.prisma.ficheTouchee.count(), 0);
  });

  test("la fiche répond à qui tient une vieille facture, et l'ancien nom suffit à la rendre utile", async () => {
    await societes([unite(1), unite(2), unite(4, { activitePrincipaleUniteLegale: "64.20Z", activitePrincipaleNAF25UniteLegale: "64.21Y" }), unite(5, { etatAdministratifUniteLegale: "C" }), unite(6)]);
    await base.prisma.entreprise.updateMany({ data: { commune: "GUINES", communeSlug: "guines", departement: "62", codePostal: "62340" } });
    const avant = await fiche(1);
    assert.deepEqual([avant.decision.etat, avant.contenu.anciensNoms], ["CONSULTABLE", []]);
    await noms([...LIGNES, ...[4, 5].map((k) => periode(k, "ANCIENNE ENSEIGNE", "2015-01-01", ilYA(200))), periode(6, "ANCIENNE MAISON", "2015-01-01", ilYA(2500))]);
    const { contenu: c, decision } = await fiche(1);
    assert.deepEqual(c.anciensNoms, [{ nom: "LES PNEUS DE GUINES", jusquAu: ilYA(200) }, { nom: "MAISON DES PNEUS", jusquAu: ilYA(400) }]);
    assert.deepEqual([decision.motifs, decision.services], [["a-publier"], ["identite_historique"]], "l’ancien nom suffit : elle entrera à la prochaine publication");
    assert.match(c.reponse[0].texte, /^SOCIÉTÉ ESSAI 1 s’appelait LES PNEUS DE GUINES jusqu’au .+ C’est la même société, avec le même SIREN\.$/);
    assert.match(c.questions[0].question, /^Ma facture est au nom de LES PNEUS DE GUINES/);
    assert.match(c.titre, /anciennement LES PNEUS DE GUINES$/);
    assert.ok(c.sources.some((x) => /anciens noms/.test(x.objet)) && !c.sources.some((x) => /Registre national/.test(x.nom)), "un nom lu chez l’Insee ne se cite pas comme venant du registre");
    // Une holding, une société fermée, un nom quitté depuis sept ans : affiché, mais pas une raison de proposer la page.
    for (const k of [4, 5, 6]) {
      const f = await fiche(k);
      assert.deepEqual([f.contenu.anciensNoms.length, f.decision.etat, f.decision.services], [1, "CONSULTABLE", []], `société ${k}`);
    }
    assert.equal((await fiche(4)).contenu.famille, "holding");
  });

  test("un nom masqué l'est aussi au passé, et un entrepreneur n'a pas d'ancien nom", async () => {
    await societes([unite(1), unite(2)]);
    await noms([...LIGNES, periode(2, "AUTRE NOM", "2016-01-01", ilYA(90))]);
    assert.equal((await fiche(2)).contenu.anciensNoms.length, 1);
    await base.prisma.entreprise.update({ where: { siren: siren(2) }, data: { categorieJuridique: "1000", enseigne: "Chez Essai" } });
    assert.deepEqual((await fiche(2)).contenu.anciensNoms, []);
    await r.retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), portee: "CHAMP", champ: "denomination", origine: "OPPOSITION", motif: "Demande" });
    assert.deepEqual((await fiche(1)).contenu.anciensNoms, []);
    assert.deepEqual((await q.chercherEntreprises("Maison des Pneus")).map((e) => e.siren), []);
  });

  test("la recherche retrouve la société par le nom de la facture", async () => {
    await societes([unite(1), unite(2, { denominationUniteLegale: "MAISON DES PNEUS DU NORD" }), unite(3)]);
    await noms(LIGNES);
    const trouvees = await q.chercherEntreprises("maison des pneus");
    assert.deepEqual(trouvees.map((e) => [e.siren, e.ancienNom?.nom ?? null]), [[siren(1), "MAISON DES PNEUS"], [siren(2), null]]);
    assert.equal((await q.rechercher("Maison des Pneus SARL")).total, 1, "la forme juridique ne compte pas");
    assert.equal((await q.rechercher("maison des pneus")).total, 2);
    assert.deepEqual((await q.chercherEntreprises("maison des pneus", { departement: "75" })).length, 0);
    await r.retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), origine: "MODERATION", motif: "Essai" });
    assert.deepEqual((await q.chercherEntreprises("maison des pneus")).map((e) => e.siren), [siren(2)]);
  });

  test("deux numéros pour une entreprise : chaque fiche cite l'autre, la fermée s'efface devant l'active", async () => {
    await societes([unite(1), unite(2, { etatAdministratifUniteLegale: "C", denominationUniteLegale: "Société Essai 1" }), unite(3)]);
    await base.prisma.entreprise.updateMany({ data: { commune: "GUINES", communeSlug: "guines", departement: "62" } });
    await doubles([{ siren: siren(1), sirenDoublon: siren(2) }, { siren: siren(3), sirenDoublon: siren(3) }, { siren: siren(1), sirenDoublon: "999999999" }], "2026-12-01");
    const autre = async (k: number) => ((await fiche(k)).contenu as ContenuEntreprise).autreNumero?.siren ?? null;
    assert.deepEqual([await autre(1), await autre(2), await autre(3)], [siren(2), siren(1), null]);
    // « À ne pas confondre avec… » viserait la même entreprise : le second numéro n'est pas un homonyme.
    await societes([unite(1), unite(2, { etatAdministratifUniteLegale: "C", denominationUniteLegale: "Société Essai 1" }), unite(3), unite(4, { denominationUniteLegale: "Société Essai 1" })]);
    assert.deepEqual(((await fiche(1)).contenu as ContenuEntreprise).homonymes.map((h) => h.siren), [siren(4)]);
    assert.deepEqual((await fiche(2)).decision.motifs, ["numero-double"]);
    assert.notDeepEqual((await fiche(1)).decision.motifs, ["numero-double"]);
    assert.ok((await fiche(1)).contenu.cites.includes(siren(2)), "si l’autre se retire, cette page doit le savoir");
    // Rejoué tel quel : rien. Corrigé par l'Insee : le lien disparaît, puis revient.
    await base.prisma.ficheTouchee.deleteMany();
    await doubles([{ siren: siren(2), sirenDoublon: siren(1) }], "2026-12-02");
    assert.equal(await base.prisma.ficheTouchee.count(), 0);
    await doubles([{ siren: siren(3), sirenDoublon: siren(1) }], "2026-12-03");
    assert.deepEqual([await autre(2), await autre(3)], [null, siren(1)]);
    assert.deepEqual((await base.prisma.ficheTouchee.findMany({ orderBy: { cle: "asc" } })).map((f) => f.cle), [siren(1), siren(2), siren(3)]);
    const { lot } = await doubles([{ siren: siren(1), sirenDoublon: siren(2) }], "2026-12-04");
    assert.equal(lot.modifiees, 2);
    assert.equal(await autre(2), siren(1));
    await r.retirer(base.prisma, { type: "ENTREPRISE", cle: siren(2), origine: "OPPOSITION", motif: "Demande" });
    assert.equal(await autre(1), null);
  });

  test("le catalogue officiel range le même stock en Parquet et sa notice en PDF : on prend le fichier lisible", async () => {
    const ressources = [
      { title: "Sirene : Dessin du fichier StockUniteLegaleHistorique", url: "https://exemple.fr/dessin-stockunitelegalehistorique.pdf", last_modified: "2026-12-03" },
      { title: "Sirene : Fichier StockUniteLegaleHistorique du 01 décembre 2026 (format parquet)", url: "https://exemple.fr/StockUniteLegaleHistorique_utf8.parquet", last_modified: "2026-12-02" },
      { title: "Sirene : Fichier StockUniteLegaleHistorique du 01 décembre 2026", url: "https://exemple.fr/StockUniteLegaleHistorique_utf8.zip", last_modified: "2026-12-01", filesize: 12 },
      { title: "Sirene : Fichier StockUniteLegale du 01 décembre 2026", url: "https://exemple.fr/StockUniteLegale_utf8.zip", last_modified: "2026-12-05" },
    ];
    const serveur: Server = createServer((_, rep) => { rep.setHeader("content-type", "application/json"); rep.end(JSON.stringify({ resources: ressources })); });
    await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
    try {
      const o = { base: `http://127.0.0.1:${(serveur.address() as { port: number }).port}`, autorise: (u: URL) => u.hostname === "127.0.0.1", attendre: async () => undefined };
      assert.equal((await t.ressourceDataGouv("sirene", /stock-?unite-?legale-?historique/i, o)).url, ressources[2].url);
    } finally { serveur.close(); }
  });
});
