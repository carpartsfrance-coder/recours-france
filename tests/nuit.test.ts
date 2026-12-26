/** La chaîne de la nuit : l'ordre, les pannes isolées, ce qui reste éteint, une seule à la fois. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import type { Source } from "../src/lib/connecteurs";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { annonce, siren } from "./aide/fichiers";

let base: BaseEssai;
let nuit: (typeof import("../src/lib/nuit"))["nuit"];
let taches: typeof import("../src/lib/taches");
let bodacc: Source;
let dossier: string;
const LE = new Date("2026-12-20T03:00:00Z");

before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
  for (const v of ["COLLECTE_AUTO", "ROBOT_ACTIF", "SEARCH_CONSOLE_COMPTE", "SECRET_INTERNE", "ALERTE_EMAIL", "MAIL_REPLY_TO"]) delete process.env[v];
  process.env.REGLE_INDEXATION = "services";
  ({ nuit } = await import("../src/lib/nuit"));
  taches = await import("../src/lib/taches");
  bodacc = (await import("../src/lib/connecteurs")).SOURCES.bodacc;
  dossier = await mkdtemp(path.join(os.tmpdir(), "nuit-"));
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
  await rm(dossier, { recursive: true, force: true });
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Boutique", "FichePublique", "FicheTouchee", "Lot", "AnnonceLegale", "ProcedureCollective", "ExecutionTache", "VerrouTache", "JeuPlan", "Publication", "PurgeAttente", "EvenementAgrege", "MesureIndexation", "MesureRecherche", "Essai" CASCADE`));

const societe = (n: number) => base.prisma.entreprise.create({ data: { siren: siren(n), slug: `societe-${n}-${siren(n)}`, denomination: `SOCIETE ${n}`, secteur: "travaux", departement: "59", codePostal: "59000", commune: "LILLE", communeSlug: "lille", etatAdministratif: "ACTIVE" } });
const fichier = async (nom: string, lignes: unknown[]) => { await mkdir(dossier, { recursive: true }); const f = path.join(dossier, nom); await writeFile(f, `${lignes.map((l) => JSON.stringify(l)).join("\n")}\n`); return f; };
const source = (obtenir: Source["obtenir"]): Source => ({ ...bodacc, obtenir });

test("de la source au plan de site, en une fois", async () => {
  await societe(1);
  const f = await fichier("jour.jsonl", [annonce(10, "collective", { n: 1, dateparution: "2026-12-18", jugement: JSON.stringify({ famille: "Jugement d'ouverture", nature: "Jugement d'ouverture de liquidation judiciaire", date: "2026-12-15" }) })]);
  const dites: string[] = [];
  const b = await nuit(base.prisma, { maintenant: LE, dossier, choisies: ["bodacc"], sources: { bodacc: source(async () => [{ chemin: f, millesime: "2026-12-20", url: null, attendues: 1, fenetre: null }]) }, dire: (t) => dites.push(t) });
  assert.deepEqual(b.etapes.map((e) => [e.nom, e.etat]), [["collecte", "FAITE"], ["robot", "ETEINTE"], ["decisions", "FAITE"], ["fiches", "FAITE"], ["cache", "ETEINTE"], ["compteurs", "FAITE"], ["plan", "FAITE"], ["mesure", "FAITE"]], dites.join("\n"));
  assert.equal(await base.prisma.procedureCollective.count({ where: { siren: siren(1), enCours: true } }), 1);
  assert.equal((await base.prisma.fichePublique.findFirst({ where: { cle: siren(1) } }))?.etat, "INDEXABLE", "l’annonce du jour a fait naître la fiche");
  assert.ok((await base.prisma.jeuPlan.findFirst({ where: { etat: "ACTIF" }, include: { contenus: true } }))!.contenus.some((c) => c.nom.includes("entreprises") && c.adresses === 1), "et le plan de site la cite déjà");
  assert.equal(existsSync(f), false, "le fichier appliqué est effacé");
  const suivi = await base.prisma.executionTache.findMany({ orderBy: { debutLe: "asc" }, select: { nom: true, statut: true } });
  assert.deepEqual(suivi.map((s) => `${s.nom} ${s.statut}`), ["collecte SUCCES", "decisions SUCCES", "fiches SUCCES", "compteurs SUCCES", "plan SUCCES", "mesure SUCCES"]);
  assert.deepEqual((await base.prisma.evenementAgrege.findMany()).map((e) => [e.nom, e.famille, e.detail, Number(e.nombre)]).sort(), [["photo", "annuaire", "proposees", 2], ["photo", "entreprise", "avec-service", 1], ["photo", "entreprise", "proposees", 1]], "et la nuit se termine par un décompte");
});

test("une source en panne n’arrête ni les autres sources, ni les fiches", async () => {
  await societe(2);
  const f = await fichier("bon.jsonl", [annonce(20, "collective", { n: 2, dateparution: "2026-12-18", jugement: JSON.stringify({ nature: "Jugement d'ouverture de liquidation judiciaire" }) })]);
  const tronque = await fichier("tronque.jsonl", [annonce(21, "dpc", { n: 2 })]);
  const b = await nuit(base.prisma, {
    maintenant: LE, dossier, choisies: ["muette", "tronquee", "bodacc", "inconnue"],
    sources: {
      muette: source(async () => { throw new Error("la source répond 503"); }),
      tronquee: { ...source(async () => [{ chemin: tronque, millesime: "2026-12-19", url: null, attendues: 50_000, fenetre: null }]), connecteur: { ...bodacc.connecteur, nom: "tronquee" } as never },
      bodacc: source(async () => [{ chemin: f, millesime: "2026-12-20", url: null, attendues: 1, fenetre: null }]),
    },
  });
  const collecte = b.etapes[0];
  assert.equal(collecte.etat, "ECHEC");
  assert.match(collecte.motif!, /muette : la source répond 503/);
  assert.match(collecte.motif!, /tronquee : /);
  assert.match(collecte.motif!, /inconnue : source inconnue/);
  assert.doesNotMatch(collecte.motif!, /bodacc/);
  assert.equal(b.aSurveiller.length, 1);
  assert.ok(existsSync(tronque), "un fichier refusé reste là pour être examiné");
  assert.equal(await base.prisma.procedureCollective.count(), 1, "la source saine a été lue");
  assert.deepEqual(b.etapes.slice(1).map((e) => e.etat), ["ETEINTE", "FAITE", "FAITE", "ETEINTE", "FAITE", "FAITE", "FAITE"]);
});

test("rien ne sort vers l’extérieur sans réglage ; une fonction éteinte n’est pas une panne", async () => {
  const b = await nuit(base.prisma, { maintenant: LE, dossier });
  assert.deepEqual(b.etapes.filter((e) => e.etat === "ETEINTE").map((e) => e.nom), ["collecte", "robot", "cache"]);
  const noms = async () => (await taches.etatDesTaches()).map((t) => t.nom);
  const eteintes = await noms();
  for (const n of ["collecte", "robot", "cache", "scores"]) assert.ok(!eteintes.includes(n as never), n);
  assert.ok(eteintes.includes("sync") && eteintes.includes("fiches"));
  process.env.COLLECTE_AUTO = "bodacc, sirene-unites-jour";
  process.env.ROBOT_ACTIF = "oui";
  const allumees = await noms();
  delete process.env.COLLECTE_AUTO;
  delete process.env.ROBOT_ACTIF;
  assert.ok(allumees.includes("collecte") && allumees.includes("robot") && !allumees.includes("sync"), "l’import remplace la synchronisation fiche à fiche");
});

test("les tâches arrêtées tiennent en un courriel par semaine ; une tâche jamais installée n’en envoie aucun", async () => {
  const envoyes: { subject: string; text: string }[] = [];
  // Chargé comme le fait la messagerie du site : c'est ce module-là qu'il faut intercepter.
  const { createTransport } = await import("nodemailer");
  const m = mock.method(Object.getPrototypeOf(createTransport({})) as { sendMail: unknown }, "sendMail" as never, async (c: { subject: string; text: string }) => { envoyes.push(c); });
  const reglages = { MAIL_ENABLED: "true", SMTP_HOST: "essai.invalid", SMTP_USER: "x", SMTP_PASSWORD: "x", ALERTE_EMAIL: "alerte@exemple.invalid" };
  const avant = Object.fromEntries(Object.keys(reglages).map((k) => [k, process.env[k]]));
  Object.assign(process.env, reglages);
  // Sans fiche à publier, le plan de site échouerait à bon droit : ce n'est pas l'objet ici.
  const passer = () => nuit(base.prisma, { dossier, sans: ["plan"] });
  try {
    await passer();
    assert.equal(envoyes.length, 0, "première nuit : rien n’est arrêté, tout commence");
    const vieux = new Date(Date.now() - 100 * 86_400_000);
    await base.prisma.executionTache.createMany({ data: [
      { nom: "sync", debutLe: vieux, finLe: vieux, statut: "SUCCES" }, { nom: "relances", debutLe: vieux, finLe: vieux, statut: "SUCCES" }, { nom: "contestations", debutLe: vieux, finLe: vieux, statut: "ECHEC" },
    ] });
    await passer();
    assert.equal(envoyes.length, 1);
    for (const mot of ["Synchronisation", "Rappels", "n'a jamais abouti"]) assert.ok(envoyes[0].text.includes(mot), mot);
    assert.ok(!envoyes[0].text.includes("Purge"), "jamais lancée : pas installée");
    await passer();
    assert.equal(envoyes.length, 1, "déjà dit");
    await base.prisma.$executeRaw`UPDATE "ExecutionTache" SET "debutLe" = now() - interval '8 days' WHERE nom LIKE 'alerte:%'`;
    await passer();
    assert.equal(envoyes.length, 2, "un rappel la semaine suivante");
  } finally {
    m.mock.restore();
    for (const [k, v] of Object.entries(avant)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("la table des sociétés est nettoyée avant d’être comptée", async () => {
  const passe = async () => (await base.prisma.$queryRaw<{ le: Date | null }[]>`SELECT last_vacuum AS le FROM pg_stat_user_tables WHERE relname = 'Entreprise'`)[0].le;
  const avant = await passe();
  const dites: string[] = [];
  await nuit(base.prisma, { dossier, seulement: ["compteurs"], dire: (t) => dites.push(t) });
  const apres = await passe();
  assert.ok(apres && (!avant || apres > avant));
  assert.ok(!dites.some((t) => t.includes("nettoyage")), dites.join("\n"));
});

test("une seule exécution à la fois, et seulement les étapes demandées", async () => {
  await base.prisma.verrouTache.create({ data: { nom: "nuit", jeton: "autre", expireLe: new Date(Date.now() + 60_000) } });
  assert.equal((await nuit(base.prisma, { dossier })).occupee, true);
  assert.equal(await base.prisma.executionTache.count(), 0);
  await base.prisma.verrouTache.deleteMany();
  assert.deepEqual((await nuit(base.prisma, { dossier, seulement: ["compteurs", "plan"] })).etapes.map((e) => e.nom), ["compteurs", "plan"]);
  assert.deepEqual((await nuit(base.prisma, { dossier, sans: ["collecte", "robot", "cache"] })).etapes.map((e) => e.nom), ["decisions", "fiches", "compteurs", "plan", "mesure"]);
  await assert.rejects(nuit(base.prisma, { seulement: ["fiche"] }), /Étape inconnue : fiche/);
});

test("une nuit tuée net ne bloque pas la suivante plus d’un quart d’heure", async () => {
  const reste: number[] = [];
  const lire = async () => { const v = await base.prisma.verrouTache.findUnique({ where: { nom: "nuit" } }); reste.push((v!.expireLe.getTime() - Date.now()) / 60_000); };
  await nuit(base.prisma, { dossier, seulement: ["collecte"], choisies: ["temoin"], sources: { temoin: source(async () => { await lire(); return []; }) } });
  assert.equal(reste.length, 1);
  assert.ok(reste[0] > 10 && reste[0] <= 15.1, `${reste[0]} minutes`);
  assert.equal(await base.prisma.verrouTache.count(), 0, "une nuit finie le rend aussitôt");
});

test("une étape qui a tué la nuit précédente passe en dernier, et l’on est prévenu", async () => {
  await societe(3);
  const debutLe = new Date(Date.now() - 86_400_000);
  await base.prisma.executionTache.createMany({ data: [{ nom: "decisions", debutLe, finLe: debutLe, statut: "SUCCES" }, { nom: "collecte", debutLe }] });
  const o = { maintenant: LE, dossier, choisies: ["temoin"], sources: { temoin: source(async () => []) } };
  const b = await nuit(base.prisma, o);
  const tournees = (x: typeof b) => x.etapes.filter((e) => e.etat !== "ETEINTE").map((e) => e.nom);
  assert.deepEqual(tournees(b), ["decisions", "fiches", "compteurs", "plan", "mesure", "collecte"]);
  assert.match(b.aSurveiller[0], /Lire les sources publiques : arrêtée net la dernière fois/);
  const c = await nuit(base.prisma, o);
  assert.deepEqual(tournees(c), ["collecte", "decisions", "fiches", "compteurs", "plan", "mesure"], "cette fois elle a fini : elle reprend sa place");
  assert.ok(!c.aSurveiller.some((l) => /arrêtée net/.test(l)));
});

test("avec un accès à la Search Console, la nuit relève la recherche puis le panel, dans la limite du jour", async () => {
  const { SearchConsole, ErreurGoogle } = await import("../src/lib/mesure/search-console");
  const jour = (n: number) => new Date(LE.getTime() + n * 86_400_000);
  await base.prisma.fichePublique.createMany({ data: [1, 2, 3, 4].map((n) => ({ type: "ENTREPRISE" as const, cle: siren(n), chemin: `/entreprises/societe-${n}-${siren(n)}`, etat: "INDEXABLE" as const, indexable: true, libelle: "x", libelleTri: "x", anneau: n, partition: n, empreinte: "x", modifieeLe: LE })) });
  await base.prisma.essai.create({ data: { nom: "janvier", graine: "x", reglages: {}, departLe: jour(-7), affectations: { create: [1, 2, 3, 4].map((n) => ({ type: "ENTREPRISE" as const, cle: siren(n), groupe: "ABCD"[n - 1], grappe: `g${n}`, strate: "s", panel: n < 4 })) } } });
  const demandes: string[] = [];
  class Faux extends SearchConsole {
    constructor(private readonly quota = false) { super({ compte: { client_email: "x", private_key: "x" }, site: "sc-domain:essai.local" }); }
    override async performances(du: string) { demandes.push(`recherche ${du}`); return []; }
    override async inspecter(adresse: string) { if (this.quota) throw new ErreurGoogle("quota", "Quota de Google atteint : la suite reprendra demain."); demandes.push(`page ${new URL(adresse).pathname}`); return { verdict: "PASS", couverture: "Submitted and indexed", googleCanonical: adresse, userCanonical: adresse, lastCrawlTime: null, pageFetchState: null, robotsTxtState: null, indexingState: null }; }
  }
  // Des dates vraies : le relevé porte celle de la réponse, et la fenêtre de J+7 se juge dessus.
  const maintenant = new Date();
  await base.prisma.essai.updateMany({ data: { departLe: new Date(maintenant.getTime() - 7 * 86_400_000) } });
  process.env.SEARCH_CONSOLE_PAR_JOUR = "2";
  try {
    const passer = async (sc = new Faux()) => { demandes.length = 0; const b = await nuit(base.prisma, { maintenant, dossier, seulement: ["mesure"], searchConsole: () => sc }); assert.deepEqual(b.etapes.map((e) => e.etat), ["FAITE"]); return demandes.filter((d) => d.startsWith("page")).length; };
    assert.equal(await passer(), 2, "la limite du jour");
    assert.equal(await base.prisma.mesureIndexation.count(), 2);
    assert.equal(await passer(), 0, "rien de plus le même jour");
    process.env.SEARCH_CONSOLE_PAR_JOUR = "50";
    assert.equal(await passer(new Faux(true)), 0, "un quota atteint n’est pas une panne de la nuit");
    assert.equal(await passer(), 1, "la suite, sans redemander ce qui est relevé");
    assert.equal(await passer(), 0, "et la fiche hors panel n’est jamais demandée");
    assert.ok(!demandes.some((d) => d.startsWith("recherche")), "les jours déjà lus ne sont pas relus");
  } finally { delete process.env.SEARCH_CONSOLE_PAR_JOUR; }
});
