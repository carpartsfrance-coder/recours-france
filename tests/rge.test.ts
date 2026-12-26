/**
 * Les qualifications RGE : un établissement, des travaux, des dates.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { etatDataFair, exporterDataFair } from "../src/lib/collecte/datafair";
import { ImportRefuse, importer } from "../src/lib/collecte/import";
import { COLONNES_RGE, rge } from "../src/lib/connecteurs/rge";
import { versJour } from "../src/lib/dates";
import { retirer } from "../src/lib/faits/retraits";
import { composerEntreprise } from "../src/lib/publication/composer-entreprise";
import type { ContenuEntreprise } from "../src/lib/publication/types";
import { periodesContinues } from "../src/lib/referentiels/rge";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { entreprise, j, MAINTENANT, SIREN } from "./aide/fiches";
import { dossier, jsonl, siren } from "./aide/fichiers";

let base: BaseEssai;
const p = () => base.prisma;
const d = dossier();
let n = 0;

const ligne = (k: number, plus: Record<string, unknown> = {}) => ({
  siret: `${siren(k)}00012`, organisme: "qualibat", code_qualification: "5221", nom_qualification: "Pose de pompes à chaleur (5221)", domaine: "Pompe à chaleur : chauffage", particulier: true,
  date_debut: "2024-01-10", date_fin: null, lien_date_debut: "2024-01-01", lien_date_fin: "2027-12-31", url_qualification: "https://www.qualibat.com/certificat-essai", site_internet: null, ...plus,
});
const fond = Array.from({ length: 60 }, (_, i) => ligne(100 + i));
const historique = (lignes: object[], millesime: string, tailleLot = 2000) => importer(p(), { ...rge, tailleLot }, jsonl(path.join(d, `r${++n}.jsonl`), [...lignes, ...fond]), { millesime });
const lues = async (k = 1) => (await p().qualification.findMany({ where: { siren: siren(k) }, orderBy: [{ domaine: "asc" }, { du: "asc" }] })).map((q) => [q.nom, versJour(q.du), versJour(q.au), q.etat]);
const touchees = async () => (await p().ficheTouchee.findMany({ orderBy: { cle: "asc" } })).map((t) => t.cle);

before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
beforeEach(async () => {
  await p().$executeRawUnsafe(`TRUNCATE "Qualification", "SiteConnu", "FicheTouchee", "Lot", "ErreurCollecte", "Entreprise", "RetraitDiffusion" CASCADE`);
  await p().entreprise.createMany({ data: [1, 2, 3].map((k) => ({ siren: siren(k), slug: `essai-${siren(k)}`, denomination: `ESSAI ${k}` })) });
});

describe("historique RGE", () => {
  test("la dernière ligne écrite par la source dit la vraie date de fin, quel que soit l’ordre", async () => {
    // Le certificat court jusqu'en 2027, mais l'entreprise a déménagé puis l'a perdu.
    const [premiere, deuxieme] = [ligne(1, { date_fin: "2025-03-09", lien_date_fin: "2025-03-09" }), ligne(1, { date_debut: "2025-03-10", date_fin: "2026-02-14", lien_date_fin: "2026-02-14" })];
    for (const [lignes, taille] of [[[premiere, deuxieme], 2000], [[deuxieme, premiere], 2000], [[deuxieme, ligne(200), premiere], 1], [[premiere, ligne(200), deuxieme], 1]] as const) {
      await p().$executeRawUnsafe(`TRUNCATE "Qualification", "Lot"`);
      await historique([...lignes], "2026-12-01", taille);
      assert.deepEqual(await lues(), [["Pose de pompes à chaleur", "2024-01-01", "2026-02-14", "CONNU"]]);
    }
    assert.deepEqual(await touchees(), [siren(1)], "seules les sociétés connues sont à refaire");
  });

  test("rejouer n’écrit rien ; un retrait et une disparition refont la fiche", async () => {
    await historique([ligne(1), ligne(2)], "2026-11-01");
    await p().ficheTouchee.deleteMany();
    const { lot } = await historique([ligne(2), ligne(1)], "2026-11-08");
    assert.deepEqual([lot.creees, lot.modifiees, lot.inchangees], [0, 0, 62]);
    assert.deepEqual(await touchees(), []);

    // La source corrige : l'une est retirée, l'autre n'aurait jamais dû y être.
    await historique([ligne(1, { date_fin: "2026-11-14", lien_date_fin: "2026-11-14" })], "2026-11-15");
    assert.deepEqual(await lues(1), [["Pose de pompes à chaleur", "2024-01-01", "2026-11-14", "CONNU"]]);
    assert.deepEqual(await lues(2), [["Pose de pompes à chaleur", "2024-01-01", "2027-12-31", "ANCIEN"]]);
    assert.deepEqual(await touchees(), [siren(1), siren(2)]);

    await historique([ligne(1, { date_fin: "2026-11-14", lien_date_fin: "2026-11-14" }), ligne(2)], "2026-11-22");
    assert.deepEqual((await lues(2)).map((x) => x[3]), ["CONNU"], "revenue dans la source, elle est de nouveau montrée");
  });

  test("un vieux fichier jamais vu est refusé : il ferait revivre un certificat retiré", async () => {
    await historique([ligne(1, { lien_date_fin: "2026-11-14" })], "2026-11-15");
    await assert.rejects(historique([ligne(1)], "2026-10-01"), (e: unknown) => e instanceof ImportRefuse && /plus ancien que celui déjà en place/.test(e.message));
    assert.equal((await lues(1))[0][2], "2026-11-14");
  });

  test("ce qui n’aide pas un particulier n’entre pas, ce qui est mal formé est compté", async () => {
    const { lot } = await historique([
      ligne(1, { particulier: false }), ligne(1, { domaine: "Inconnu" }), ligne(2, { siret: "100002012" + "0012" }), ligne(3, { lien_date_debut: "2026-05-01", lien_date_fin: "2026-04-30", date_debut: "2026-04-01" }),
      ligne(3, { code_qualification: "9", url_qualification: "javascript:alert(1)" }),
    ], "2026-12-01");
    const k = lot.controles as { horsPerimetre: number; rejets: Record<string, number> };
    assert.deepEqual([k.horsPerimetre, k.rejets], [2, { "SIRET amputé de ses zéros de tête": 1 }]);
    assert.deepEqual(await lues(1), []);
    const trois = await p().qualification.findMany({ where: { siren: siren(3) }, orderBy: { code: "asc" } });
    assert.deepEqual(trois.map((q) => [q.code, q.etat, q.url]), [["5221", "NON_APPLICABLE", "https://www.qualibat.com/certificat-essai"], ["9", "CONNU", null]]);
  });

  test("une société retirée ne revient pas ; son site déclaré n’est qu’une piste pour le robot", async () => {
    await retirer(p(), { type: "ENTREPRISE", cle: siren(2), origine: "OPPOSITION", motif: "demande reçue" });
    await p().siteConnu.create({ data: { siren: siren(3), site: "deja-connu.fr", origine: "wikidata" } });
    await historique([ligne(1, { site_internet: "http://www.Chauffage-Exemple.fr/accueil" }), ligne(2, { site_internet: "retiree.fr" }), ligne(3, { site_internet: "autre.fr" })], "2026-12-01");
    assert.deepEqual(await lues(2), []);
    assert.deepEqual((await p().siteConnu.findMany({ orderBy: { siren: "asc" } })).map((s) => [s.siren, s.site, s.origine]), [[siren(1), "chauffage-exemple.fr", "rge"], [siren(3), "deja-connu.fr", "wikidata"]]);
    assert.ok(!COLONNES_RGE.some((c) => /telephone|email|adresse|nom_entreprise/.test(c)), "aucune coordonnée personnelle n’est demandée");
  });
});

describe("affichage", () => {
  test("des certificats renouvelés sans trou se lisent comme une période", () => {
    const c = (du: string, au: string, plus = {}) => ({ siret: "1", organisme: "qualibat", code: "A", domaine: "Isolation", nom: "Pose", du, au, url: null, ...plus });
    const r = periodesContinues([c("2025-02-10", "2026-02-09"), c("2023-01-15", "2024-01-14"), c("2024-01-10", "2025-01-20"), c("2020-01-01", "2020-12-31"), c("2024-01-01", "2025-01-01", { domaine: "Fenêtres" })]);
    assert.deepEqual(r.map((x) => [x.domaine, x.du, x.au]), [["Fenêtres", "2024-01-01", "2025-01-01"], ["Isolation", "2020-01-01", "2020-12-31"], ["Isolation", "2023-01-15", "2026-02-09"]]);
  });

  test("les qualifications valides d’abord, et le nombre de celles qu’on ne montre pas", () => {
    const q = (i: number, au: string) => ({ id: `q${i}`, siren: SIREN, siret: `${SIREN}${String(i).padStart(5, "0")}`, organisme: "qualitenr", code: `C${i}`, nom: `Qualification ${i}`, domaine: `Travaux ${String(i).padStart(2, "0")}`, du: j("2024-01-01"), au: j(au), url: null, etat: "CONNU", ligneLe: null, collecteLe: j("2026-01-01"), verifieLe: j("2026-01-01"), lotId: null });
    const { contenu } = composerEntreprise(entreprise({ qualifications: [...Array.from({ length: 45 }, (_, i) => q(i + 1, "2025-06-30")), q(50, "2027-06-30")] as never }), MAINTENANT);
    const c = contenu as ContenuEntreprise;
    assert.deepEqual([c.qualifications.length, c.qualificationsAutres, c.qualifications[0].domaine, c.qualifications[0].organisme, c.qualifications[0].commune], [40, 6, "Travaux 50", "Qualit’EnR", null]);
  });
});

describe("export du portail", () => {
  let serveur: Server;
  let adresse = "";
  let mode: "normal" | "court" | "ailleurs" = "normal";
  const vues: string[] = [];
  const lignes = Array.from({ length: 25 }, (_, i) => ligne(i + 1));
  before(async () => {
    serveur = createServer((q, r) => {
      const u = new URL(q.url!, adresse);
      vues.push(u.search);
      r.setHeader("content-type", "application/json");
      if (!u.pathname.endsWith("/lines")) return void r.end(JSON.stringify({ count: 25, dataUpdatedAt: "2026-12-20T03:00:00Z" }));
      const debut = Number(u.searchParams.get("after") ?? 0);
      const suite = debut + 10;
      const reste = mode === "court" ? 15 : 25;
      const next = new URL(u);
      next.searchParams.set("after", String(suite));
      if (mode === "ailleurs") next.host = "exemple.invalid";
      r.end(JSON.stringify({ total: 25, results: lignes.slice(debut, Math.min(suite, reste)), ...(suite < reste ? { next: next.toString() } : {}) }));
    });
    await new Promise<void>((ok) => { serveur.listen(0, "127.0.0.1", () => ok()); });
    adresse = `http://127.0.0.1:${(serveur.address() as { port: number }).port}`;
  });
  after(() => serveur.close());
  const o = { autorise: (u: URL) => u.hostname === "127.0.0.1", attendre: async () => undefined };
  const jeu = () => `${adresse}/data-fair/api/v1/datasets/historique-rge`;

  test("toutes les pages, et rien que les colonnes utiles", async () => {
    assert.deepEqual(await etatDataFair(jeu(), o), { le: "2026-12-20", lignes: 25 });
    const r = await exporterDataFair(jeu(), d, "export", { ...o, colonnes: COLONNES_RGE, tri: "siret", parPage: 10 });
    assert.equal(r.attendues, 25);
    assert.equal(readFileSync(r.chemin!, "utf8").trim().split("\n").length, 25);
    assert.ok(vues.some((v) => v.includes("select=siret") && v.includes("sort=siret")));
  });

  test("un export incomplet ou une suite qui mène ailleurs sont refusés", async () => {
    mode = "court";
    await assert.rejects(exporterDataFair(jeu(), d, "court", { ...o, colonnes: ["siret"], parPage: 10 }), /export incomplet : 15 lignes sur 25/);
    mode = "ailleurs";
    await assert.rejects(exporterDataFair(jeu(), d, "ailleurs", { ...o, colonnes: ["siret"], parPage: 10 }), /suite inattendue/);
  });
});
