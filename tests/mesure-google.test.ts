/** Lire la Search Console sans jamais y écrire, reprendre là où l'on s'est arrêté, et importer ses fichiers. Aucun appel réel. */
import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { ADRESSE } from "../src/lib/adresse";
import { connuesDeGoogle } from "../src/lib/mesure/connues";
import { genreDe, importerExport, motifGoogle } from "../src/lib/mesure/imports-google";
import { budgetInspections, ecrireComptesGoogle, inspecterPages, releverHistorique, releverPerformances } from "../src/lib/mesure/relever-google";
import { ErreurGoogle, lireCompte, SearchConsole } from "../src/lib/mesure/search-console";
import { baseNeuve, type BaseEssai } from "./aide/base";

let base: BaseEssai;
let dossier: string;
before(async () => { base = await baseNeuve(); dossier = await mkdtemp(path.join(os.tmpdir(), "gsc-")); });
after(async () => { await rm(dossier, { recursive: true, force: true }); await base.fermer(); });
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "MesureIndexation", "MesureRecherche", "EvenementAgrege", "PassageRobot", "FichePublique", "Essai" CASCADE`));

const cles = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const compte = { client_email: "lecteur@essai.iam.gserviceaccount.com", private_key: cles.privateKey, private_key_id: "k1", token_uri: "https://ailleurs.example/jeton" };

type Appel = { url: string; methode: string; corps: string; jeton: string | null };
/** Un Google de laboratoire : `repondre` reçoit chaque demande faite hors du jeton. */
function google(repondre: (a: Appel, n: number) => { statut?: number; corps?: unknown } | Error, jetons = { refuses: 0 }) {
  const appels: Appel[] = [];
  const attentes: number[] = [];
  let demandes = 0;
  const appel = (async (url: string, init: RequestInit) => {
    const a: Appel = { url: String(url), methode: init.method ?? "GET", corps: String(init.body ?? ""), jeton: new Headers(init.headers).get("authorization") };
    appels.push(a);
    if (a.url === "https://oauth2.googleapis.com/token") return jetons.refuses-- > 0 ? new Response(`{"error":"invalid_grant","assertion":"secret"}`, { status: 400 }) : Response.json({ access_token: `jeton-${appels.filter((x) => x.url === a.url).length}`, expires_in: 3_600 });
    const r = repondre(a, ++demandes);
    if (r instanceof Error) throw r;
    return Response.json(r.corps ?? {}, { status: r.statut ?? 200 });
  }) as unknown as typeof fetch;
  return { sc: new SearchConsole({ compte, site: "sc-domain:recours-france.fr", appel, attendre: async (ms) => { attentes.push(ms); } }), appels, attentes, demandes: () => appels.filter((a) => !a.url.includes("oauth2")) };
}
const inspection = (plus: object = {}) => ({ corps: { inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", googleCanonical: `${ADRESSE}/x`, userCanonical: `${ADRESSE}/x`, lastCrawlTime: "2026-12-01T05:00:00Z", pageFetchState: "SUCCESSFUL", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED", ...plus } } } });

// ── Le compte et ses droits ──────────────────────────────────────────────────

test("le jeton est demandé à Google, signé, et pour la lecture seule", async () => {
  const g = google(() => ({ corps: { permissionLevel: "siteRestrictedUser" } }));
  assert.equal(await g.sc.acces(), "siteRestrictedUser");
  const [demande] = g.appels;
  assert.equal(demande.url, "https://oauth2.googleapis.com/token", "l’adresse écrite dans le fichier du compte est ignorée");
  const [entete, corps, signature] = new URLSearchParams(demande.corps).get("assertion")!.split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${entete}.${corps}`).verify(cles.publicKey, signature, "base64url"));
  const dit = JSON.parse(Buffer.from(corps, "base64url").toString());
  assert.equal(dit.scope, "https://www.googleapis.com/auth/webmasters.readonly");
  assert.equal(dit.aud, "https://oauth2.googleapis.com/token");
  await g.sc.acces();
  assert.equal(g.appels.filter((a) => a.url.includes("oauth2")).length, 1, "le jeton sert plusieurs fois");
});

test("trois adresses appelées, aucune ne modifie quoi que ce soit chez Google", async () => {
  const g = google((a) => (a.url.includes("inspect") ? inspection() : { corps: { rows: [] } }));
  await g.sc.acces(); await g.sc.inspecter(`${ADRESSE}/x`); await g.sc.performances("2026-12-01", "2026-12-01", ["page"]);
  assert.deepEqual(g.demandes().map((a) => `${a.methode} ${new URL(a.url).pathname}`), [
    "GET /webmasters/v3/sites/sc-domain%3Arecours-france.fr", "POST /v1/urlInspection/index:inspect", "POST /webmasters/v3/sites/sc-domain%3Arecours-france.fr/searchAnalytics/query",
  ]);
  assert.ok(g.appels.every((a) => ["oauth2.googleapis.com", "searchconsole.googleapis.com"].includes(new URL(a.url).hostname)));
});

test("un compte absent n’est pas une panne ; un compte abîmé se dit sans montrer la clé", () => {
  assert.equal(lireCompte(""), null);
  assert.throws(() => lireCompte("/fichier/absent.json"), /ni un compte de service/);
  assert.throws(() => lireCompte(JSON.stringify({ client_email: "a@b", private_key: "abc" })), (e: Error) => /incomplet/.test(e.message) && !e.message.includes("abc"));
  assert.equal(lireCompte(JSON.stringify(compte))!.client_email, compte.client_email);
  assert.ok(!("token_uri" in lireCompte(JSON.stringify(compte))!));
});

// ── Les refus et les pannes ──────────────────────────────────────────────────

const genre = async (p: Promise<unknown>): Promise<string> => { try { await p; return "aucune"; } catch (e) { assert.ok(e instanceof ErreurGoogle, String(e)); return e.genre; } };

test("jeton périmé : renouvelé une fois ; toujours refusé : on s’arrête", async () => {
  const une = google((_, n) => (n === 1 ? { statut: 401 } : { corps: { permissionLevel: "siteOwner" } }));
  assert.equal(await une.sc.acces(), "siteOwner");
  assert.deepEqual(une.demandes().map((a) => a.jeton), ["Bearer jeton-1", "Bearer jeton-2"]);
  const toujours = google(() => ({ statut: 401 }));
  assert.equal(await genre(toujours.sc.acces()), "acces");
  assert.equal(toujours.demandes().length, 2, "et non une boucle sans fin");
  const refuse = google(() => ({}), { refuses: 1 });
  await assert.rejects(refuse.sc.acces(), (e: Error) => /réponse 400/.test(e.message) && !/secret|invalid_grant/.test(e.message));
});

test("limite par minute : on attend ; limite du jour : on reprendra demain ; panne : trois nouveaux essais", async () => {
  const minute = google((_, n) => (n === 1 ? { statut: 429 } : inspection()));
  assert.equal((await minute.sc.inspecter(`${ADRESSE}/x`)).verdict, "PASS");
  assert.deepEqual(minute.attentes, [65_000]);
  const jour = google(() => ({ statut: 403, corps: { error: { errors: [{ reason: "quotaExceeded" }] } } }));
  assert.equal(await genre(jour.sc.inspecter(`${ADRESSE}/x`)), "quota");
  const interdit = google(() => ({ statut: 403, corps: { error: { status: "PERMISSION_DENIED", message: "User does not have sufficient permission" } } }));
  assert.equal(await genre(interdit.sc.acces()), "acces");
  const panne = google(() => ({ statut: 503 }));
  assert.equal(await genre(panne.sc.acces()), "panne");
  assert.deepEqual([panne.demandes().length, panne.attentes], [4, [2_000, 8_000, 32_000]]);
  const coupure = google((_, n) => (n < 3 ? new Error("ECONNRESET") : { corps: { permissionLevel: "x" } }));
  assert.equal(await coupure.sc.acces(), "x");
});

// ── Inspecter un panel ───────────────────────────────────────────────────────

const LE = new Date("2026-12-20T08:00:00Z");
const publier = (chemins: string[]) => base.prisma.fichePublique.createMany({ data: chemins.map((chemin, i) => ({ type: "BOUTIQUE" as const, cle: `site-${i}.fr`, chemin, etat: "INDEXABLE" as const, indexable: true, libelle: "x", libelleTri: "x", anneau: i, partition: i, empreinte: "x", modifieeLe: LE })) });

test("chaque état est rangé avec sa date, et celle du dernier changement de la page", async () => {
  await publier(["/boutiques/a"]);
  const g = google(() => inspection({ googleCanonical: `${ADRESSE}/boutiques/a` }));
  const avant = Date.now();
  assert.deepEqual(await inspecterPages(base.prisma, g.sc, ["/boutiques/a"], { budget: 10 }), { faites: 1, restantes: 0, arret: null });
  const [m] = await base.prisma.mesureIndexation.findMany();
  assert.ok(m.mesureeLe.getTime() >= avant, "la date de la réponse");
  assert.deepEqual([m.chemin, m.origine, m.verdict, m.couverture, m.pageFetchState, m.robotsTxtState, m.indexingState, m.lastCrawlTime?.toISOString(), m.changementLe?.toISOString()],
    ["/boutiques/a", "inspection", "PASS", "Submitted and indexed", "SUCCESSFUL", "ALLOWED", "INDEXING_ALLOWED", "2026-12-01T05:00:00.000Z", LE.toISOString()]);
  assert.equal(JSON.parse(g.demandes()[0].corps).inspectionUrl, `${ADRESSE}/boutiques/a`);
});

test("le quota atteint arrête proprement : ce qui est relevé est gardé, le reste attend", async () => {
  const chemins = Array.from({ length: 40 }, (_, i) => `/boutiques/s-${i}`);
  const g = google((_, n) => (n <= 12 ? inspection() : { statut: 429 }));
  const b = await inspecterPages(base.prisma, g.sc, chemins, { budget: 100 });
  assert.equal(b.faites, await base.prisma.mesureIndexation.count());
  assert.ok(b.faites >= 10 && b.faites <= 12, String(b.faites));
  assert.deepEqual([b.restantes, b.arret], [40 - b.faites, "Quota de Google atteint : la suite reprendra demain."]);
  // Une adresse que Google refuse n'empêche pas les autres.
  const un = google((a) => (a.corps.includes("s-3") ? { statut: 400, corps: { error: { message: "Inspected URL does not belong" } } } : inspection()));
  assert.deepEqual(await inspecterPages(base.prisma, un.sc, chemins.slice(0, 6), { budget: 100 }), { faites: 5, restantes: 1, arret: null });
});

test("le budget du jour compte les relevés déjà faits, et jamais plus que Google n’en accorde", async () => {
  assert.equal(await budgetInspections(base.prisma), 1_800);
  await base.prisma.mesureIndexation.createMany({ data: [...Array.from({ length: 5 }, (_, i) => ({ chemin: `/a${i}`, mesureeLe: new Date(), origine: "inspection" })), { chemin: "/b", mesureeLe: new Date(), origine: "export" }, { chemin: "/c", mesureeLe: new Date(Date.now() - 2 * 86_400_000), origine: "inspection" }] });
  assert.equal(await budgetInspections(base.prisma), 1_795);
  process.env.SEARCH_CONSOLE_PAR_JOUR = "90000";
  try { assert.equal(await budgetInspections(base.prisma), 1_995); } finally { delete process.env.SEARCH_CONSOLE_PAR_JOUR; }
  const g = google(() => inspection());
  assert.deepEqual(await inspecterPages(base.prisma, g.sc, ["/x", "/y", "/z"], { budget: 2 }), { faites: 2, restantes: 1, arret: "limite du jour atteinte" });
});

// ── Les performances ─────────────────────────────────────────────────────────

test("les totaux par genre de page pour tout le site, le détail pour les seules fiches d’un essai", async () => {
  await publier(["/boutiques/suivie", "/boutiques/autre"]);
  await base.prisma.essai.create({ data: { nom: "essai", graine: "x", reglages: {}, affectations: { create: [{ type: "BOUTIQUE", cle: "site-0.fr", groupe: "A", grappe: "g", strate: "s", panel: true }] } } });
  const lignes = [{ keys: [`${ADRESSE}/boutiques/suivie`], clicks: 2, impressions: 40, position: 8 }, { keys: [`${ADRESSE.replace("://", "://www.")}/boutiques/suivie`], clicks: 1, impressions: 10, position: 18 }, { keys: [`${ADRESSE}/boutiques/autre`], clicks: 0, impressions: 5, position: 40 }, { keys: ["https://ailleurs.example/x"], clicks: 9, impressions: 9, position: 1 }];
  const g = google((a) => ({ corps: { rows: JSON.parse(a.corps).dimensions.length ? lignes : [{ clicks: 12, impressions: 300, position: 9 }] } }));
  assert.deepEqual(await releverPerformances(base.prisma, g.sc, { maintenant: LE, depuis: "2026-12-16" }), { jours: 2 }, "16 et 17 décembre : les trois derniers jours bougent encore");
  const comptes = async () => (await base.prisma.evenementAgrege.findMany({ where: { nom: "google" }, orderBy: [{ jour: "asc" }, { famille: "asc" }, { detail: "asc" }] })).map((e) => `${e.jour.toISOString().slice(8, 10)} ${e.famille} ${e.detail} ${e.nombre}`);
  const premier = await comptes();
  assert.deepEqual(premier.slice(0, 5), ["16 boutique affichages 55", "16 boutique clics 3", "16 boutique pages-affichees 2", "16 site affichages 300", "16 site clics 12"]);
  const details = await base.prisma.mesureRecherche.findMany({ orderBy: { jour: "asc" } });
  assert.deepEqual(details.map((d) => [d.chemin, d.jours, d.impressions, d.clics, d.position]), [["/boutiques/suivie", 1, 50, 3, 10], ["/boutiques/suivie", 1, 50, 3, 10]], "« autre » ne participe pas : son détail n’est pas gardé");
  // Refait, rien ne double. Sans date, on repart du lendemain du dernier jour fini.
  await releverPerformances(base.prisma, g.sc, { maintenant: LE, depuis: "2026-12-16" });
  assert.deepEqual(await comptes(), premier);
  assert.deepEqual(await releverPerformances(base.prisma, g.sc, { maintenant: LE }), { jours: 0 });
  assert.deepEqual(await releverPerformances(base.prisma, g.sc, { maintenant: new Date("2026-12-22T08:00:00Z") }), { jours: 2 });
});

test("l’historique additionne les mois, et se lit page par page au-delà de 25 000 lignes", async () => {
  const plein = Array.from({ length: 25_000 }, (_, i) => ({ keys: [`${ADRESSE}/boutiques/p-${i}`], clicks: 0, impressions: 1, position: 5 }));
  const g = google((a) => { const q = JSON.parse(a.corps); return { corps: { rows: q.startRow === 0 ? plein : [{ keys: [`${ADRESSE}/boutiques/p-0`], clicks: 1, impressions: 3, position: 5 }] } }; });
  assert.deepEqual(await releverHistorique(base.prisma, g.sc, { maintenant: LE, mois: 2 }), { pages: 25_000 });
  assert.deepEqual(g.demandes().map((a) => { const q = JSON.parse(a.corps); return `${q.startDate} ${q.endDate} ${q.startRow}`; }), ["2026-11-18 2026-12-17 0", "2026-11-18 2026-12-17 25000", "2026-10-19 2026-11-17 0", "2026-10-19 2026-11-17 25000"]);
  assert.equal((await connuesDeGoogle(base.prisma)).get("/boutiques/p-0")!.impressions, 8);
  await releverHistorique(base.prisma, g.sc, { maintenant: LE, mois: 1 });
  assert.equal((await connuesDeGoogle(base.prisma)).get("/boutiques/p-0")!.impressions, 4, "un nouvel historique remplace l’ancien");
});

// ── Les fichiers téléchargés ─────────────────────────────────────────────────

const fichier = async (nom: string, texte: string) => { const f = path.join(dossier, nom); await writeFile(f, texte); return f; };

test("un fichier se reconnaît à ses colonnes, en français comme en anglais", () => {
  const g = (l: string) => genreDe(l.split(","))?.genre ?? null;
  assert.equal(g("Pages les plus populaires,Clics,Impressions,CTR,Position"), "pages-affichees");
  assert.equal(g("Top pages,Clicks,Impressions,CTR,Position"), "pages-affichees");
  assert.equal(g("Date,Clics,Impressions,CTR,Position"), "affichages-par-jour");
  assert.equal(g("Date,Non indexées,Indexées,Impressions"), "indexation-par-jour");
  assert.equal(g("Date,Not indexed,Indexed,Impressions"), "indexation-par-jour");
  assert.equal(g("URL,Dernière exploration"), "adresses-d-un-etat");
  assert.equal(g("Raison,Source,Validation,Pages"), "motifs");
  assert.equal(g("inspectionUrl,verdict,coverageState,lastCrawlTime"), "inspections");
  assert.equal(g("Nom,Prénom,Téléphone"), null);
  assert.deepEqual(["Explorée, actuellement non indexée", "Discovered - currently not indexed", "Exclue par la balise « noindex »", "Introuvable (404)", "Erreur de serveur (5xx)", "Page en double : Google n’a pas choisi la même URL canonique que l’utilisateur", "Autre chose"].map(motifGoogle),
    ["exploree-non-indexee", "detectee-non-indexee", "noindex", "introuvable", "erreur-serveur", "google-autre-adresse", "autre"]);
});

test("ce que le fichier ne dit pas est demandé, jamais deviné", async () => {
  const pages = await fichier("pages.csv", `Pages les plus populaires,Clics,Impressions,CTR,Position\n${ADRESSE}/boutiques/a,3,"1 200",0.2%,"12,5"\n${ADRESSE}/boutiques/b,0,7,0%,40\nhttps://autre.example/x,1,1,1%,1\n`);
  await assert.rejects(importerExport(base.prisma, pages, { maintenant: LE }), /ajoutez --du=AAAA-MM-JJ/);
  await assert.rejects(importerExport(base.prisma, pages, { du: "2026-12-10", au: "2027-01-10", maintenant: LE }), /période/, "une période future n’est pas un relevé");
  const o = { du: "2026-09-01", au: "2026-11-30", maintenant: LE };
  assert.deepEqual(await importerExport(base.prisma, pages, o), { genre: "pages-affichees", lues: 3, ecrites: 2, ailleurs: 1, illisibles: 0 });
  await importerExport(base.prisma, pages, o);
  assert.deepEqual((await base.prisma.mesureRecherche.findMany({ orderBy: { chemin: "asc" } })).map((m) => [m.chemin, m.jours, m.impressions, m.clics, m.position]), [["/boutiques/a", 91, 1_200, 3, 12.5], ["/boutiques/b", 91, 7, 0, 40]]);

  const liste = await fichier("liste.csv", `URL,Dernière exploration\n${ADRESSE}/boutiques/a,2026-11-20\n${ADRESSE}/boutiques/b,\n`);
  await assert.rejects(importerExport(base.prisma, liste, { maintenant: LE }), /de quel état il s’agit/);
  await importerExport(base.prisma, liste, { etat: "Explorée, actuellement non indexée", le: "2026-12-01", maintenant: LE });
  const connues = await connuesDeGoogle(base.prisma);
  assert.equal(connues.get("/boutiques/a")!.indexee, false);
  assert.equal(connues.get("/boutiques/c"), undefined, "absente du fichier : inconnue, pas « non indexée »");
  await assert.rejects(importerExport(base.prisma, liste, { etat: "Indexée", le: "2027-02-01", maintenant: LE }), /dans le futur/);
});

test("les courbes du site et les motifs ; un fichier illisible n’écrit rien", async () => {
  const jours = await fichier("jours.csv", "Date;Non indexées;Indexées;Impressions\n2026-12-01;1 906 900;9 520;11 000\n2026-12-02;1 906 100;9 601;12 000\n");
  assert.equal((await importerExport(base.prisma, jours, { maintenant: LE })).ecrites, 4);
  const [d] = await base.prisma.evenementAgrege.findMany({ where: { detail: "indexees" }, orderBy: { jour: "desc" } });
  assert.deepEqual([d.nombre, d.jour.toISOString().slice(0, 10)], [9_601n, "2026-12-02"]);
  const motifs = await fichier("motifs.csv", "Raison,Source,Validation,Pages\n\"Explorée, actuellement non indexée\",Systèmes Google,Échec,1500\nExclue par la balise « noindex »,Site Web,Non commencée,216910\n");
  await importerExport(base.prisma, motifs, { le: "2026-12-03", maintenant: LE });
  assert.equal((await base.prisma.evenementAgrege.findFirst({ where: { detail: "motif:noindex" } }))!.nombre, 216_910n);
  const abime = await fichier("abime.csv", "Date,Clics,Impressions\n???,a,b\n2026-12-01,1,2\n????,c,d\n");
  await assert.rejects(importerExport(base.prisma, abime, { maintenant: LE }), /rien n’a été importé/);
  assert.equal(await base.prisma.evenementAgrege.count({ where: { detail: "affichages" } }), 0);
  await assert.rejects(importerExport(base.prisma, await fichier("autre.csv", "Nom,Ville\nx,y\n"), { maintenant: LE }), /Fichier non reconnu/);
});

test("un tableau d’inspection garde la vraie date de chaque ligne, et un double import n’ajoute rien", async () => {
  const f = await fichier("inspections.csv", `inspectionUrl,verdict,coverageState,googleCanonical,lastCrawlTime,mesureeLe\n${ADRESSE}/boutiques/a,PASS,Submitted and indexed,${ADRESSE}/boutiques/a,2026-12-01T05:00:00Z,2026-12-10T09:00:00Z\n${ADRESSE}/boutiques/a,NEUTRAL,Crawled - currently not indexed,,2026-12-05T05:00:00Z,2026-12-18T09:00:00Z\n${ADRESSE}/boutiques/b,,,,,\n`);
  assert.deepEqual(await importerExport(base.prisma, f, { maintenant: LE }), { genre: "inspections", lues: 3, ecrites: 2, ailleurs: 0, illisibles: 1 });
  assert.equal((await importerExport(base.prisma, f, { maintenant: LE })).ecrites, 0);
  assert.deepEqual((await base.prisma.mesureIndexation.findMany({ orderBy: { mesureeLe: "asc" } })).map((m) => [m.mesureeLe.toISOString().slice(0, 10), m.origine, m.verdict]), [["2026-12-10", "manuel", "PASS"], ["2026-12-18", "manuel", "NEUTRAL"]]);
  assert.equal((await connuesDeGoogle(base.prisma)).get("/boutiques/a")!.indexee, false, "le dernier relevé fait foi");
});

test("un relevé manuel et un relevé automatique de la même période ne s’additionnent pas", async () => {
  await base.prisma.mesureRecherche.createMany({ data: [{ chemin: "/entreprises/a-327125878", jour: new Date("2026-12-10"), jours: 90, impressions: 100, clics: 4 }, { chemin: "/entreprises/a-327125878", jour: new Date("2026-12-09"), jours: 1, impressions: 30, clics: 1 }, { chemin: "/entreprises/ancien-327125878", jour: new Date("2026-12-10"), jours: 90, impressions: 12, clics: 0 }] });
  const c = (await connuesDeGoogle(base.prisma)).get("E:327125878")!;
  assert.deepEqual([c.impressions, c.clics], [112, 4], "les deux adresses de la même société, elles, s’additionnent");
  await ecrireComptesGoogle(base.prisma, [{ jour: "2026-12-01", famille: "site", detail: "clics", nombre: 10 }]);
  await ecrireComptesGoogle(base.prisma, [{ jour: "2026-12-01", famille: "site", detail: "clics", nombre: 12 }]);
  assert.equal((await base.prisma.evenementAgrege.findFirst())!.nombre, 12n);
});
