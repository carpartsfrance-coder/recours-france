/**
 * La chaîne d'import, sur une vraie base et de faux fichiers.
 *
 * Chaque test correspond à un accident qui arrive : une coupure au milieu, un
 * fichier tronqué, une colonne renommée, un numéro passé par un tableur, deux
 * imports lancés ensemble, un vieux fichier rejoué.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { after, before, beforeEach, describe, test } from "node:test";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import { avecVerrou, VerrouPerdu, VerrouPris } from "../src/lib/collecte/verrou";
import { DejaVu, ImportRefuse, importer, rejouerErreurs, type Connecteur, type Controles } from "../src/lib/collecte/import";
import { delaiDemande, telecharger, TelechargementRefuse } from "../src/lib/collecte/telecharger";
import { etablissements, etablissementsJour, successions, uniteLegales, uniteLegalesJour, departementDe } from "../src/lib/connecteurs/sirene";
import { aplatir, nouveautesSirene } from "../src/lib/connecteurs/sirene-api";
import { retirer } from "../src/lib/faits/retraits";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { COLONNES_ETABLISSEMENTS, COLONNES_UNITES, csv, dossier, etablissement, siren, unite, zip } from "./aide/fichiers";

let base: BaseEssai;
const d = dossier();
let compteur = 0;
const fichier = (ext = "csv") => path.join(d, `f${++compteur}.${ext}`);
const unites = (lignes: Record<string, unknown>[], colonnes = COLONNES_UNITES) => csv(fichier(), colonnes, lignes);
const serie = (de: number, a: number, plus: (n: number) => Record<string, unknown> = () => ({})) => Array.from({ length: a - de + 1 }, (_, i) => unite(de + i, plus(de + i)));

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Lot", "ErreurCollecte", "VerrouTache", "RetraitDiffusion", "FicheTouchee", "CorrespondanceNaf", "SuccessionEtablissement" CASCADE`);
});

/** Le même connecteur, qui tombe en panne au n-ième paquet. */
const enPanne = <L>(c: Connecteur<L>, auPaquet: number): Connecteur<L> => {
  let n = 0;
  return { ...c, appliquer: async (tx, l, ctx) => {
    if (++n === auPaquet) throw new PrismaClientKnownRequestError("Can't reach database server", { code: "P1001", clientVersion: "essai" });
    return c.appliquer(tx, l, ctx);
  } };
};

describe("import", () => {
  test("un import interrompu reprend au bon endroit, et un second passage n’écrit rien", async () => {
    const f = unites(serie(1, 1000));
    const c = { ...uniteLegales, tailleLot: 100 };
    await assert.rejects(importer(base.prisma, enPanne(c, 4), f), /Can't reach/);
    const arrete = await base.prisma.lot.findFirstOrThrow();
    assert.equal(arrete.etat, "INTERROMPU");
    assert.equal(arrete.curseur, 300);
    assert.equal(await base.prisma.entreprise.count(), 300, "les paquets validés sont gardés, le paquet interrompu n’a rien laissé");

    const { lot } = await importer(base.prisma, c, f);
    assert.equal(lot.etat, "APPLIQUE");
    assert.equal(lot.id, arrete.id, "la reprise continue le même lot");
    assert.deepEqual([lot.creees, lot.modifiees, lot.lues], [1000, 0, 1000]);
    assert.equal(await base.prisma.entreprise.count(), 1000);

    const deux = await importer(base.prisma, c, f);
    assert.equal(deux.dejaApplique, true);
    const force = await importer(base.prisma, c, f, { forcer: true });
    assert.deepEqual([force.lot.creees, force.lot.modifiees, force.lot.inchangees], [0, 0, 1000], "rejouer à la main ne modifie rien");
  });

  test("un fichier tronqué, incomplet ou renommé est refusé avant toute écriture", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 500)));
    const avant = await base.prisma.entreprise.count();

    const complet = zip(fichier("zip"), "StockUniteLegale_utf8.csv", readFileSync(unites(serie(1, 600)), "utf8"));
    const coupe = fichier("zip");
    writeFileSync(coupe, readFileSync(complet).subarray(0, 2000));
    await assert.rejects(importer(base.prisma, uniteLegales, coupe), (e: ImportRefuse) => e.lot.etat === "REFUSE" && /incomplète/.test(e.lot.motif ?? ""));

    const gz = fichier("csv.gz");
    writeFileSync(gz, gzipSync(readFileSync(unites(serie(1, 600)))).subarray(0, 2000));
    await assert.rejects(importer(base.prisma, uniteLegales, gz), (e: ImportRefuse) => e.lot.etat === "REFUSE");

    await assert.rejects(importer(base.prisma, uniteLegales, unites(serie(1, 100)), { attendues: 500 }), /100 lignes lues sur 500 annoncées/);
    await assert.rejects(importer(base.prisma, uniteLegales, unites(serie(1, 300))), /300 lignes contre 500/);
    await assert.rejects(
      importer(base.prisma, uniteLegales, unites(serie(1, 500), COLONNES_UNITES.map((c) => (c === "denominationUniteLegale" ? "denomination" : c)))),
      /denominationUniteLegale/,
    );
    writeFileSync(fichier(), "");
    await assert.rejects(importer(base.prisma, uniteLegales, path.join(d, `f${compteur}.csv`)), ImportRefuse);
    assert.equal(await base.prisma.entreprise.count(), avant, "le catalogue est resté intact");
  });

  test("les doublons se comptent juste, même dans un gros fichier en désordre", () => {
    const vus = (cles: string[]) => { const d = new DejaVu(); return [cles.filter((c) => d.vu(c)).length, d.mesurable]; };
    const melanger = (n: number, cle: (i: number) => string) => Array.from({ length: n }, (_, i) => cle((i * 7919) % n));
    const annonces = melanger(300_000, (i) => `A2026${String(i).padStart(6, "0")}`);
    assert.deepEqual(vus(annonces), [0, true]);
    assert.deepEqual(vus([...annonces, annonces[12], "A2026", annonces[299_999]]), [2, true]);
    const sirens = melanger(50_000, (i) => String(100_000_000 + i * 8_999));
    assert.deepEqual(vus([...sirens, sirens[40_000]]), [1, true]);
    // Trié puis soudain en désordre, au-delà de ce qui est gardé : on le dit, plutôt que d'annoncer zéro.
    assert.deepEqual(vus([...[...annonces].sort(), "A2026000001"]), [0, false]);
  });

  test("un SIREN amputé de ses zéros est rejeté, jamais complété", async () => {
    const lignes = serie(1, 200);
    lignes[10].siren = "12345";
    const { lot } = await importer(base.prisma, uniteLegales, unites(lignes));
    assert.equal(lot.creees, 199);
    assert.deepEqual((lot.controles as Controles).rejets, { "SIREN amputé de ses zéros de tête": 1 });
    assert.equal(await base.prisma.entreprise.count({ where: { siren: { endsWith: "12345" } } }), 0);
    const e = await base.prisma.erreurCollecte.findFirstOrThrow();
    assert.equal(e.ligne, 11);
    // Un fichier entier abîmé de la même façon ne passe pas.
    await assert.rejects(importer(base.prisma, uniteLegales, unites(serie(1, 200).map((l) => ({ ...l, siren: String(Number(l.siren)) })))), /illisibles/);
  });

  test("la simulation compte tout et ne garde rien", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 100)));
    await base.prisma.ficheTouchee.deleteMany();
    const f = unites([...serie(1, 100, (n) => (n <= 10 ? { denominationUniteLegale: `Nouveau nom ${n}`, dateDernierTraitementUniteLegale: "2026-07-01T00:00:00" } : {})), ...serie(101, 130)]);
    const { lot } = await importer(base.prisma, { ...uniteLegales, tailleLot: 50 }, f, { simulation: true });
    assert.deepEqual([lot.etat, lot.creees, lot.modifiees, lot.inchangees], ["VALIDE", 30, 10, 90]);
    assert.equal(await base.prisma.entreprise.count(), 100);
    assert.equal(await base.prisma.entreprise.count({ where: { denomination: { startsWith: "NOUVEAU" } } }), 0);
    const reel = await importer(base.prisma, uniteLegales, f);
    assert.deepEqual([reel.lot.creees, reel.lot.modifiees], [30, 10], "l’import réel fait ce que la simulation annonçait");
  });

  test("deux imports de la même source ne tournent pas ensemble", async () => {
    await avecVerrou(base.prisma, "import:sirene-unites", async () => {
      await assert.rejects(importer(base.prisma, uniteLegales, unites(serie(1, 10))), VerrouPris);
    });
    // Une tâche figée, dont le verrou a expiré puis a été repris, ne peut plus écrire.
    await avecVerrou(base.prisma, "x", async (v) => {
      await base.prisma.$executeRawUnsafe(`UPDATE "VerrouTache" SET "expireLe" = now() - interval '1 second' WHERE nom = 'x'`);
      await avecVerrou(base.prisma, "x", async () => { await assert.rejects(v.prolonger(), VerrouPerdu); });
    });
    assert.equal(await base.prisma.verrouTache.count(), 0);
  });

  test("une tâche arrêtée à la main rend son verrou aussitôt, et n'écrit plus", async () => {
    const veilleur = () => undefined; // sans lui, l'essai lui-même s'arrêterait
    process.on("SIGTERM", veilleur);
    try {
      await avecVerrou(base.prisma, "nuit", () => avecVerrou(base.prisma, "import:x", async (v) => {
        process.emit("SIGTERM");
        for (let i = 0; i < 100 && (await base.prisma.verrouTache.count()) > 0; i++) await new Promise((r) => setTimeout(r, 20));
        await assert.rejects(v.prolonger(), VerrouPerdu);
        await avecVerrou(base.prisma, "import:x", async () => undefined);
      }));
      assert.equal(process.listenerCount("SIGTERM"), 1, "plus aucune écoute ne reste une fois le travail fini");
    } finally {
      process.off("SIGTERM", veilleur);
    }
  });

  test("une ligne fautive est isolée, ses voisines passent, et elle se rejoue", async () => {
    const lignes = serie(1, 400);
    lignes[123].denominationUniteLegale = "FAUTIVE";
    let reparee = false;
    const c: Connecteur<never> = { ...(uniteLegales as never as Connecteur<never>), tailleLot: 200, appliquer: async (tx, l, ctx) => {
      if (!reparee && (l as { denomination: string }[]).some((x) => x.denomination === "FAUTIVE")) throw new Error("valeur refusée par la base");
      return (uniteLegales as never as Connecteur<never>).appliquer(tx, l, ctx);
    } };
    const { lot } = await importer(base.prisma, c, unites(lignes));
    assert.deepEqual([lot.etat, lot.creees, lot.rejetees], ["APPLIQUE", 399, 1]);
    const e = await base.prisma.erreurCollecte.findFirstOrThrow();
    assert.equal(e.ligne, 124);
    assert.equal((await rejouerErreurs(base.prisma, [c])).examinees, 0, "pas avant l’heure prévue");
    assert.deepEqual(await rejouerErreurs(base.prisma, [c], { tout: true }), { examinees: 1, resolues: 0 });
    reparee = true;
    assert.deepEqual(await rejouerErreurs(base.prisma, [c], { tout: true }), { examinees: 1, resolues: 1 });
    assert.equal(await base.prisma.entreprise.count({ where: { siren: siren(124) } }), 1);
  });
});

describe("Sirene", () => {
  test("l’adresse de la page et le secteur ne bougent pas quand l’Insee renomme ou renumérote", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 50)));
    const avant = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(7) } });
    assert.equal(avant.naf25, "47.91Y");
    // Après la bascule de janvier 2027 : le nouveau code seul, dans la colonne de l'ancien.
    const apres = serie(1, 51, (n) => ({
      activitePrincipaleUniteLegale: "47.91Y", nomenclatureActivitePrincipaleUniteLegale: "NAF25", activitePrincipaleNAF25UniteLegale: "", dateDernierTraitementUniteLegale: "2027-01-06T00:00:00",
      ...(n === 7 ? { denominationUniteLegale: "Nouveau Nom" } : {}),
    }));
    await importer(base.prisma, uniteLegales, unites(apres));
    const e = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(7) } });
    assert.deepEqual([e.naf, e.nafNomenclature, e.naf25, e.secteur, e.slug], ["47.91A", "NAFRev2", "47.91Y", avant.secteur, avant.slug]);
    assert.equal(e.denomination, "NOUVEAU NOM");
    // Créée après la bascule, sans ancien code : le secteur vient de la correspondance apprise.
    const neuve = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(51) } });
    assert.deepEqual([neuve.naf, neuve.naf25, neuve.secteur], [null, "47.91Y", avant.secteur]);
  });

  test("une opposition retire la fiche, aucun vieux fichier ne la ramène, une levée la rétablit", async () => {
    const ancien = unites(serie(1, 100));
    await importer(base.prisma, uniteLegales, ancien);
    await importer(base.prisma, uniteLegales, unites(serie(1, 100, (n) => (n === 3 ? { statutDiffusionUniteLegale: "P", denominationUniteLegale: "[ND]", dateDernierTraitementUniteLegale: "2026-08-01T00:00:00" } : {}))));
    assert.equal(await base.prisma.entreprise.count({ where: { siren: siren(3) } }), 0);
    assert.equal(await base.prisma.retraitDiffusion.count({ where: { sujetCle: siren(3), leveLe: null, origine: "SIRENE" } }), 1);

    await importer(base.prisma, uniteLegales, ancien, { forcer: true });
    assert.equal(await base.prisma.entreprise.count({ where: { siren: siren(3) } }), 0, "un ancien fichier ne ressuscite pas la fiche");

    await importer(base.prisma, uniteLegalesJour, unites([unite(3, { dateDernierTraitementUniteLegale: "2026-09-01T00:00:00" })]));
    assert.equal(await base.prisma.entreprise.count({ where: { siren: siren(3) } }), 1);

    // Un retrait décidé ici, sur demande, ne dépend pas de Sirene.
    await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(4), origine: "OPPOSITION", motif: "demande reçue" });
    await importer(base.prisma, uniteLegalesJour, unites([unite(4, { dateDernierTraitementUniteLegale: "2026-10-01T00:00:00" })]));
    assert.equal(await base.prisma.entreprise.count({ where: { siren: siren(4) } }), 0);
  });

  test("un vieux fichier ne remplace pas une information plus récente", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 20, () => ({ denominationUniteLegale: "Récent", dateDernierTraitementUniteLegale: "2026-10-01T00:00:00" }))));
    await importer(base.prisma, uniteLegalesJour, unites(serie(1, 20, () => ({ denominationUniteLegale: "Ancien", dateDernierTraitementUniteLegale: "2026-02-01T00:00:00" }))));
    assert.equal(await base.prisma.entreprise.count({ where: { denomination: "RÉCENT" } }), 20);
  });

  test("les personnes physiques n’entrent jamais", async () => {
    const { lot } = await importer(base.prisma, uniteLegales, unites([unite(1), unite(2, { categorieJuridiqueUniteLegale: "1000", denominationUniteLegale: "" }), unite(3, { categorieJuridiqueUniteLegale: "1000", statutDiffusionUniteLegale: "P", denominationUniteLegale: "[ND]" })]));
    assert.equal(lot.creees, 1);
    assert.equal((lot.controles as Controles).horsPerimetre, 2);
    assert.equal(await base.prisma.retraitDiffusion.count(), 0, "on ne tient pas la liste des particuliers qui se sont opposés");
  });

  test("établissements : siège, nombre de lieux, enseignes, adresse masquée", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 5)));
    const stock = csv(fichier(), COLONNES_ETABLISSEMENTS, [
      etablissement(1, "00011"),
      etablissement(2, "00011", { etablissementSiege: "false", enseigne1Etablissement: "PNEUS SUD", etatAdministratifEtablissement: "F", dateDebut: "2020-01-31" }),
      etablissement(2, "00029", { codePostalEtablissement: "13008", libelleCommuneEtablissement: "MARSEILLE 8", codeCommuneEtablissement: "13208", enseigne1Etablissement: "PNEUS NORD" }),
      etablissement(3, "00011", { statutDiffusionEtablissement: "P", numeroVoieEtablissement: "[ND]", libelleVoieEtablissement: "[ND]" }),
      etablissement(9, "00011"),
    ]);
    const { lot } = await importer(base.prisma, etablissements, stock);
    const e = (n: number) => base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(n) }, include: { etablissements: true } });
    const [un, deux, trois] = [await e(1), await e(2), await e(3)];
    assert.deepEqual([un.adresseSiege, un.communeSlug, un.departement, un.nombreEtablissements, un.etablissements.length], ["12 RUE DES ESSAIS", "guines", "62", 1, 0], "un seul lieu sans enseigne n’est pas dupliqué");
    assert.deepEqual([deux.departement, deux.nombreEtablissements, deux.nombreEtablissementsOuverts, deux.enseigne, deux.etablissements.length], ["13", 2, 1, "PNEUS NORD", 2]);
    assert.equal(trois.adresseSiege, null);
    assert.equal(trois.commune, "GUINES");
    assert.equal(lot.rapprochees, 4, "l’établissement d’une société inconnue est ignoré");

    // Une nouveauté quotidienne ne montre qu'un lieu : le total ne doit pas chuter.
    await importer(base.prisma, etablissementsJour, csv(fichier(), COLONNES_ETABLISSEMENTS, [etablissement(2, "00029", { codePostalEtablissement: "13100", libelleCommuneEtablissement: "AIX-EN-PROVENCE", codeCommuneEtablissement: "13001", dateDernierTraitementEtablissement: "2026-09-01T00:00:00" })]));
    const apres = await e(2);
    assert.deepEqual([apres.nombreEtablissements, apres.communeSlug], [2, "aix-en-provence"]);
  });

  test("un siège à l’étranger : sa ville et son pays, sans département resté de l’ancien siège", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 2)));
    await importer(base.prisma, etablissements, csv(fichier(), COLONNES_ETABLISSEMENTS, [etablissement(1, "00011"), etablissement(2, "00011")]));
    const ailleurs = { codePostalEtablissement: "", libelleCommuneEtablissement: "", codeCommuneEtablissement: "", numeroVoieEtablissement: "", typeVoieEtablissement: "", libelleVoieEtablissement: "HOLLYHILL INDUSTRIAL ESTATE", dateDernierTraitementEtablissement: "2026-09-01T00:00:00" };
    await importer(base.prisma, etablissementsJour, csv(fichier(), [...COLONNES_ETABLISSEMENTS, "libelleCommuneEtrangerEtablissement", "libellePaysEtrangerEtablissement"], [
      etablissement(1, "00029", { ...ailleurs, libelleCommuneEtrangerEtablissement: "CORK", libellePaysEtrangerEtablissement: "IRLANDE" }),
      etablissement(2, "00029", { ...ailleurs, libelleCommuneEtrangerEtablissement: "LUXEMBOURG", libellePaysEtrangerEtablissement: "LUXEMBOURG" }),
    ]));
    const lieux = await base.prisma.entreprise.findMany({ where: { siren: { in: [siren(1), siren(2)] } }, orderBy: { siren: "asc" }, select: { adresseSiege: true, commune: true, codePostal: true, communeSlug: true, departement: true } });
    assert.deepEqual(lieux.map((l) => Object.values(l)), [["HOLLYHILL INDUSTRIAL ESTATE", "CORK (IRLANDE)", null, null, null], ["HOLLYHILL INDUSTRIAL ESTATE", "LUXEMBOURG", null, null, null]]);
  });

  test("départements : Corse, outre-mer, zéro de tête", () => {
    assert.deepEqual([departementDe("2A004"), departementDe("2B033"), departementDe("97411"), departementDe("01004"), departementDe("", "06000"), departementDe("", "20000"), departementDe("", "")], ["2A", "2B", "974", "01", "06", null, null]);
  });

  test("les successions relient deux sociétés, pas un simple déménagement", async () => {
    await importer(base.prisma, uniteLegales, unites(serie(1, 3)));
    await base.prisma.fichePublique.create({ data: { type: "ENTREPRISE", cle: siren(1), chemin: "/entreprises/x", version: 1, empreinte: "x", contenu: {}, decision: {} } as never }).catch(() => undefined);
    const c = ["siretEtablissementPredecesseur", "siretEtablissementSuccesseur", "dateLienSuccession", "transfertSiege", "continuiteEconomique", "dateDernierTraitementLienSuccession"];
    const { lot } = await importer(base.prisma, successions, csv(fichier(), c, [
      { siretEtablissementPredecesseur: `${siren(1)}00011`, siretEtablissementSuccesseur: `${siren(2)}00011`, dateLienSuccession: "2026-03-31", transfertSiege: "false", continuiteEconomique: "true" },
      { siretEtablissementPredecesseur: `${siren(1)}00011`, siretEtablissementSuccesseur: `${siren(1)}00029`, dateLienSuccession: "2026-03-31", transfertSiege: "true", continuiteEconomique: "true" },
      { siretEtablissementPredecesseur: `${siren(77)}00011`, siretEtablissementSuccesseur: `${siren(78)}00011`, dateLienSuccession: "2026-03-31", transfertSiege: "true", continuiteEconomique: "true" },
    ]));
    assert.equal(lot.creees, 2);
  });
});

describe("téléchargement", () => {
  let serveur: Server;
  let url = "";
  const contenu = Buffer.from(Array.from({ length: 5000 }, (_, i) => `ligne ${i}`).join("\n"));
  const appels: { chemin: string; range?: string; siRange?: string }[] = [];
  let etag = '"v1"';
  before(async () => {
    serveur = createServer((q, r) => {
      const chemin = q.url ?? "/";
      appels.push({ chemin, range: q.headers.range, siRange: q.headers["if-range"] as string | undefined });
      const nb = appels.filter((a) => a.chemin === chemin).length;
      if (chemin === "/ailleurs") return r.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }).end();
      if (chemin === "/occupe") return nb < 3 ? r.writeHead(429, { "retry-after": "7" }).end() : r.writeHead(200, { "content-length": 4 }).end("fini");
      if (chemin === "/html") return r.writeHead(200, { "content-type": "text/html" }).end("<h1>Maintenance</h1>");
      if (chemin === "/coupe" && nb === 1) {
        r.writeHead(200, { "content-length": contenu.length, etag });
        r.write(contenu.subarray(0, 20_000));
        // La coupure vient une fois le début écrit sur le disque, quelle que soit la charge de la machine.
        const guet = setInterval(() => { if (statSync(path.join(d, "coupe.txt.partiel"), { throwIfNoEntry: false })?.size) { clearInterval(guet); r.destroy(); } }, 10);
        return;
      }
      if (q.headers["if-none-match"] === etag) return r.writeHead(304).end();
      const m = q.headers.range?.match(/bytes=(\d+)-/);
      if (m && q.headers["if-range"] === etag) return r.writeHead(206, { "content-length": contenu.length - Number(m[1]), etag }).end(contenu.subarray(Number(m[1])));
      r.writeHead(200, { "content-length": contenu.length, etag }).end(contenu);
    });
    await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(serveur.address() as { port: number }).port}`;
  });
  after(() => { serveur.close(); });
  const autorise = (u: URL) => u.hostname === "127.0.0.1";

  test("une coupure se reprend à l’octet près", async () => {
    const t = await telecharger(`${url}/coupe`, { dossier: d, nom: "coupe.txt", autorise, attendre: async () => undefined });
    assert.ok(readFileSync(t.chemin!).equals(contenu));
    const reprise = appels.filter((a) => a.chemin === "/coupe")[1];
    assert.match(reprise.range ?? "", /^bytes=\d+-$/);
    assert.equal(reprise.siRange, '"v1"');
  });

  test("rien de neuf : la source n’est pas retéléchargée", async () => {
    const t = await telecharger(`${url}/meme`, { dossier: d, nom: "meme.txt", autorise, etag });
    assert.equal(t.inchange, true);
  });

  test("on attend le temps demandé par la source, et l’on refuse une page d’erreur ou une redirection interne", async () => {
    const attentes: number[] = [];
    await telecharger(`${url}/occupe`, { dossier: d, nom: "occupe.txt", autorise, attendre: async (ms) => { attentes.push(ms); } });
    assert.deepEqual(attentes, [7000, 7000]);
    await assert.rejects(telecharger(`${url}/html`, { dossier: d, nom: "html.txt", autorise }), /page web/);
    await assert.rejects(telecharger(`${url}/ailleurs`, { dossier: d, nom: "x.txt", autorise }), /hors de la liste/);
    await assert.rejects(telecharger("https://exemple.test/x.csv", { dossier: d, nom: "x.txt" }), TelechargementRefuse);
    await assert.rejects(telecharger(`${url}/meme`, { dossier: d, nom: "y.txt", autorise, sha1: "00" }), /empreinte/);
    assert.equal(delaiDemande("Thu, 01 Jan 2026 00:01:00 GMT", 0, Date.parse("2026-01-01T00:00:00Z")), 60_000);
  });

  test("l’API Sirene est ramenée aux colonnes du stock, et une page manquante se voit", async () => {
    const brut = {
      siren: siren(1), statutDiffusionUniteLegale: "O", dateCreationUniteLegale: "2020-01-01", dateDernierTraitementUniteLegale: "2026-12-20T08:00:00.000",
      periodesUniteLegale: [
        { dateFin: "2024-01-01", dateDebut: "2020-01-01", etatAdministratifUniteLegale: "A", denominationUniteLegale: "Avant" },
        { dateFin: null, dateDebut: "2024-01-02", etatAdministratifUniteLegale: "A", denominationUniteLegale: "Maintenant", categorieJuridiqueUniteLegale: "5710", activitePrincipaleUniteLegale: "47.91A", nomenclatureActivitePrincipaleUniteLegale: "NAFRev2" },
      ],
    };
    assert.equal(aplatir(brut).denominationUniteLegale, "Maintenant");
    const s = createServer((q, r) => {
      const curseur = new URL(q.url!, "http://x").searchParams.get("curseur");
      assert.equal(q.headers["x-insee-api-key-integration"], "cle");
      const page = curseur === "*" ? { header: { total: 2, curseurSuivant: "b" }, unitesLegales: [brut] } : { header: { total: 2, curseurSuivant: curseur }, unitesLegales: curseur === "b" ? [{ ...brut, siren: siren(2) }] : [] };
      r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(page));
    });
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    const o = { base: `http://127.0.0.1:${(s.address() as { port: number }).port}`, cle: "cle", autorise, attendre: async () => undefined };
    const { chemin, attendues } = await nouveautesSirene("siren", "2026-12-20", d, o);
    s.close();
    const { lot } = await importer(base.prisma, uniteLegalesJour, chemin, { attendues });
    assert.deepEqual([lot.creees, lot.attendues], [2, 2]);
    assert.equal((await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(1) } })).denomination, "MAINTENANT");
  });
});
