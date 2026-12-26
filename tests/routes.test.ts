/**
 * Les adresses techniques, appelées comme le ferait un visiteur.
 *
 * Elles ouvrent la base par `src/lib/db`, qui lit son adresse une seule fois :
 * la base d'essai est donc créée avant de charger quoi que ce soit d'autre.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "JeuPlan", "FichierPlan", "RetraitDiffusion", "Boutique", "Entreprise" CASCADE`));

const adresses = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);

describe("plan de site", () => {
  test("un fichier part en clair : c’est le serveur qui compresse", async () => {
    const { anneauDe, partitionDe } = await import("../src/lib/publication/commun");
    const { preparerPlan } = await import("../src/lib/publication/plan");
    const { GET } = await import("../src/app/api/plan/[nom]/route");
    await base.prisma.fichePublique.createMany({
      data: [1, 2, 3].map((n) => ({
        type: "ENTREPRISE" as const, cle: siren(n), chemin: `/entreprises/societe-${siren(n)}`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [],
        libelle: "x", libelleTri: "x", anneau: anneauDe(`ENTREPRISE:${siren(n)}`), partition: partitionDe(`ENTREPRISE:${siren(n)}`), empreinte: "x", modifieeLe: new Date("2026-12-01"),
      })),
    });
    await preparerPlan(base.prisma);
    const demander = (nom: string, entetes: Record<string, string> = {}) => GET(new Request("http://essai.local/", { headers: { "accept-encoding": "gzip", ...entetes } }), { params: Promise.resolve({ nom }) });
    const r = await demander("entreprises");
    // Un en-tête posé ici serait retiré par Next, et les octets compressés deux fois.
    assert.deepEqual([r.status, r.headers.get("content-encoding"), r.headers.get("content-type")], [200, null, "application/xml; charset=utf-8"]);
    const xml = await r.text();
    assert.ok(xml.startsWith("<?xml"));
    assert.equal(adresses(xml).length, 3);
    const suivant = await demander("entreprises", { "if-none-match": r.headers.get("etag")! });
    assert.deepEqual([suivant.status, await suivant.text()], [304, ""]);
    assert.equal((await demander("inconnu")).status, 404);
  });
});

describe("une société retirée", () => {
  const creer = (n: number) => base.prisma.entreprise.create({ data: { siren: siren(n), slug: `maison-${n}-${siren(n)}`, denomination: `MAISON ${n}`, etatAdministratif: "ACTIVE", categorieJuridique: "5710", naf: "47.91B", secteur: "vente-distance", commune: "LYON", departement: "69" } });

  test("disparaît aussi de l’API et du PDF ; ce qui reste ne porte aucune note", async () => {
    const api = (await import("../src/app/api/entreprises/[siren]/route")).GET;
    const pdf = (await import("../src/app/entreprises/[slug]/fiche.pdf/route")).GET;
    const { retirer } = await import("../src/lib/faits/retraits");
    const [a, b] = [await creer(1), await creer(2)];
    const demander = (x: { siren: string; slug: string }) => Promise.all([
      api(new Request("http://essai.local/"), { params: Promise.resolve({ siren: x.siren }) }),
      pdf(new Request("http://essai.local/"), { params: Promise.resolve({ slug: x.slug }) }),
    ]);

    const [json, fichier] = await demander(a);
    assert.deepEqual([json.status, fichier.status, json.headers.get("x-robots-tag")], [200, 200, "noindex"]);
    const corps = await json.text();
    assert.equal((JSON.parse(corps) as { entreprise: { siren: string } }).entreprise.siren, a.siren);
    assert.doesNotMatch(corps, /indice|score|transparence/i);
    const octets = Buffer.from(await fichier.arrayBuffer());
    assert.equal(octets.subarray(0, 5).toString(), "%PDF-");
    assert.doesNotMatch(octets.toString("latin1"), /\/ 100|[Ii]ndice de transparence|[Ss]core/);

    await retirer(base.prisma, { type: "ENTREPRISE", cle: b.siren, origine: "OPPOSITION", motif: "essai" });
    const [json2, fichier2] = await demander(b);
    assert.deepEqual([json2.status, fichier2.status, json2.headers.get("cache-control")], [404, 404, "no-store"]);
  });
});

describe("ce que le navigateur signale", () => {
  const envoyer = async (corps: unknown, agent = "Mozilla/5.0 (iPhone)") => {
    const { POST } = await import("../src/app/api/vue/route");
    return (await POST(new Request("http://essai.local/api/vue", { method: "POST", headers: { "user-agent": agent, "content-type": "application/json" }, body: typeof corps === "string" ? corps : JSON.stringify(corps) }))).status;
  };
  const comptes = async () => {
    const { ecrireComptages } = await import("../src/lib/mesure/comptages");
    await ecrireComptages(base.prisma, { reverse: async () => [], adresses: async () => [] });
    return (await base.prisma.evenementAgrege.findMany({ where: { nom: "geste" }, orderBy: { detail: "asc" } })).map((e) => `${e.famille} ${e.detail} ${e.groupe || "-"} ${e.nombre}`);
  };
  beforeEach(async () => {
    await comptes();
    await base.prisma.$executeRawUnsafe(`TRUNCATE "EvenementAgrege", "Essai" CASCADE`);
    const publiee = (type: "ENTREPRISE" | "BOUTIQUE", cle: string, n: number) => ({ type, cle, chemin: `/${type === "BOUTIQUE" ? "boutiques" : "entreprises"}/${cle}`, etat: "INDEXABLE" as const, indexable: true, libelle: "x", libelleTri: "x", anneau: n, partition: n, empreinte: "x", modifieeLe: new Date("2026-12-01") });
    await base.prisma.fichePublique.createMany({ data: [publiee("ENTREPRISE", siren(1), 1), publiee("ENTREPRISE", siren(2), 2), publiee("BOUTIQUE", "boutique-exemple.fr", 3)] });
  });

  test("un clic sur un contact est compté par genre, sans dire qui, quoi ni chez quelle entreprise", async () => {
    for (let i = 0; i < 3; i++) assert.equal(await envoyer({ siren: siren(1), geste: "telephone" }), 204);
    assert.equal(await envoyer({ domaine: "boutique-exemple.fr", geste: "mediateur" }), 204);
    assert.deepEqual(await comptes(), ["boutique mediateur - 1", "entreprise telephone - 3"]);
    const tout = JSON.stringify(await base.prisma.evenementAgrege.findMany(), (_, v) => (typeof v === "bigint" ? Number(v) : v));
    assert.ok(!tout.includes(siren(1)) && !tout.includes("boutique-exemple"));
  });

  test("dans un essai, le clic est rangé dans le groupe de la fiche, jamais à son nom", async () => {
    await base.prisma.essai.create({ data: { nom: "janvier", graine: "x", reglages: {}, departLe: new Date(), affectations: { create: [{ type: "ENTREPRISE", cle: siren(1), groupe: "D", grappe: "g", strate: "s", panel: true }] } } });
    await envoyer({ siren: siren(1), geste: "formulaire" });
    await envoyer({ siren: siren(2), geste: "formulaire" });
    assert.deepEqual((await comptes()).sort(), ["entreprise formulaire - 1", "entreprise formulaire D 1"]);
  });

  test("un mot inconnu, un robot ou un réglage éteint n’ajoutent rien", async () => {
    // Le genre est choisi dans une liste fermée : aucun texte libre ne peut entrer dans les comptages.
    for (const geste of ["appeler Mme Martin", "", 4, null, { a: 1 }, ["telephone"]]) assert.equal(await envoyer({ siren: siren(1), geste }), 400, JSON.stringify(geste));
    assert.deepEqual([await envoyer({ geste: "telephone" }), await envoyer({ siren: "12", geste: "telephone" }), await envoyer("{")], [400, 400, 400]);
    assert.equal(await envoyer({ siren: siren(1), geste: "telephone" }, "Mozilla/5.0 (compatible; Googlebot/2.1)"), 204);
    assert.equal(await envoyer({ siren: siren(99), geste: "telephone" }), 204, "une fiche qui n’est pas publiée ne gonfle aucun total");
    process.env.COMPTAGES = "non";
    try { assert.equal(await envoyer({ siren: siren(1), geste: "telephone" }), 204); } finally { delete process.env.COMPTAGES; }
    assert.deepEqual(await comptes(), []);
  });
});
