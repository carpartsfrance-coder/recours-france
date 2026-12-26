/**
 * Les accidents qui interdiraient de mettre en service, vus par le public.
 *
 * Chaque partie du code a ses propres essais. Ici, on provoque l'accident sur une
 * base complète, puis on ouvre toutes les pages : ce qui compte est ce que lisent
 * un visiteur et un moteur, pas ce que contient une table.
 */
import assert from "node:assert/strict";
import { readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import type * as BoutEnBout from "../scripts/essais/bout-en-bout";
import type * as EtatPublic from "../scripts/essais/etat-public";
import type * as Import from "../src/lib/collecte/import";
import type * as Lire from "../src/lib/publication/lire";
import type * as Nuit from "../src/lib/nuit";
import type * as Reconstruire from "../src/lib/publication/reconstruire";
import type * as Robot from "../src/lib/robot/file";
import type * as SecondFlux from "../scripts/essais/second-flux";
import type * as Vitrine from "../scripts/essais/vitrine";
import { baseNeuve, psql, type BaseEssai } from "./aide/base";
import { dossier, zip } from "./aide/fichiers";

let base: BaseEssai;
let b: typeof BoutEnBout, e: typeof EtatPublic, i: typeof Import, l: typeof Lire, n: typeof Nuit, r: typeof Reconstruire, f2: typeof SecondFlux, v: typeof Vitrine, robot: typeof Robot;
before(async () => {
  base = await baseNeuve();
  // `src/lib/db.ts` lit l'adresse à son premier chargement : elle se choisit avant.
  process.env.DATABASE_URL = base.url;
  process.env.REGLE_INDEXATION = "services";
  delete process.env.SECRET_INTERNE;
  [b, e, i, l, n, r, f2, v, robot] = await Promise.all([
    import("../scripts/essais/bout-en-bout"), import("../scripts/essais/etat-public"), import("../src/lib/collecte/import"), import("../src/lib/publication/lire"),
    import("../src/lib/nuit"), import("../src/lib/publication/reconstruire"), import("../scripts/essais/second-flux"), import("../scripts/essais/vitrine"),
    import("../src/lib/robot/file"),
  ]);
});
after(async () => {
  delete process.env.REGLE_INDEXATION;
  await (await import("../src/lib/db")).prisma.$disconnect();
  await base.fermer();
});

const JOUR = 86_400_000;
const MAINTENANT = new Date();
const dans = (jours: number) => new Date(MAINTENANT.getTime() + jours * JOUR);
async function passerLaNuit(maintenant: Date) {
  const { etapes } = await n.nuit(base.prisma, { sans: ["collecte", "robot", "mesure"], maintenant });
  assert.deepEqual(etapes.filter((x) => x.etat === "ECHEC").map((x) => `${x.nom} : ${x.motif}`), []);
  // L'accueil affiche le nombre de sociétés estimé par PostgreSQL : on lui fait refaire son compte.
  await base.prisma.$executeRawUnsafe(`ANALYZE "Entreprise"`);
}
/** La vitrine telle qu'elle était il y a une semaine, publiée. */
async function depart() {
  await b.viderBase(base.prisma);
  await v.poserVitrine(base.prisma, dans(-7));
  await f2.fermerParErreur(base.prisma, dans(-7));
  await passerLaNuit(dans(-7));
}
const pareil = (x: EtatPublic.EtatPublic, y: EtatPublic.EtatPublic, quoi: string) => {
  const ecart = e.comparerPublic(x, y);
  assert.ok(e.identiques(ecart), `${quoi} : ${JSON.stringify(ecart)}`);
};

/** Combien de lignes dans chaque table de faits. Les journaux, eux, ont le droit de grandir. */
const contenu = async () => {
  const tables = ["Entreprise", "Boutique", "AnnonceLegale", "PartieAnnonce", "Evenement", "ProcedureCollective", "ExerciceComptable", "RelationActeur", "CanalContact", "VersionCgv", "DesignationMediateur", "Fait", "Qualification", "RappelLien", "Verification", "FichePublique"];
  return Promise.all(tables.map(async (t) => `${t} ${(await base.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${t}"`))[0].n}`));
};

test("un lot coupé à chaque source, repris, puis rejoué deux fois : le public voit la même chose que sans accident", { timeout: 240_000 }, async () => {
  await depart();
  await f2.appliquerSecondFlux(base.prisma, MAINTENANT);
  await passerLaNuit(MAINTENANT);
  const [sansAccident, lignes] = [await e.photographierPublic(base.prisma), await contenu()];

  await depart();
  let coupures = 0;
  // La base tombe au deuxième paquet. La nuit passe sur un import à moitié fait, puis il reprend.
  const coupePuisRepris: typeof i.importer = async (client, c, chemin, o) => {
    let paquets = 0;
    const court = { ...c, tailleLot: 1 };
    await assert.rejects(i.importer(client, { ...court, appliquer: async (tx, x, ctx) => {
      if (++paquets === 2) throw new PrismaClientKnownRequestError("Can't reach database server", { code: "P1001", clientVersion: "essai" });
      return c.appliquer(tx, x, ctx);
    } }, chemin, o), /Can't reach/);
    assert.equal((await client.lot.findFirstOrThrow({ where: { source: c.nom }, orderBy: { debutLe: "desc" } })).etat, "INTERROMPU");
    coupures++;
    await passerLaNuit(MAINTENANT);
    const etat = await e.photographierPublic(base.prisma);
    assert.deepEqual([...etat.pages].filter(([, p]) => p.status !== 200).map(([a]) => a), [], "même à moitié fait, aucune page ne casse");
    return i.importer(client, court, chemin, o);
  };
  await f2.appliquerSecondFlux(base.prisma, MAINTENANT, { importerLot: coupePuisRepris });
  assert.equal(coupures, 3, "Sirene deux fois, BODACC une fois");
  await passerLaNuit(MAINTENANT);
  pareil(sansAccident, await e.photographierPublic(base.prisma), "après la reprise");
  for (let k = 0; k < 2; k++) await f2.appliquerSecondFlux(base.prisma, MAINTENANT, { forcer: true });
  await passerLaNuit(MAINTENANT);
  const final = await e.photographierPublic(base.prisma);
  pareil(sansAccident, final, "après deux rejeux");
  assert.deepEqual(await contenu(), lignes, "ni doublon, ni perte");

  // Le lendemain, tout est relu sans rien de neuf : aucune date n'avance.
  const annoncees = new Set((await base.prisma.fichePublique.findMany({ where: { revoirLe: { lte: dans(1) } }, select: { chemin: true } })).map((x) => x.chemin));
  await r.toucherTout(base.prisma, "relecture");
  await passerLaNuit(dans(1));
  const lendemain = await e.lirePlan();
  assert.deepEqual([...lendemain.plan].filter(([a, d]) => final.plan.get(a) !== d && !annoncees.has(a)), []);
});

/** Un fichier officiel tel qu'il arrive quand quelque chose a mal tourné. `null` : ce cas ne s'applique pas. */
const ACCIDENTS: Record<string, (texte: string, c: (typeof v.FICHIERS)[number]["connecteur"]) => string | null> = {
  "vide": () => "",
  "une page d’erreur à la place du fichier": () => "<html><body><h1>503 Service Unavailable</h1></body></html>\n",
  "coupé au milieu d’une ligne": (t) => { const l = t.trimEnd().split("\n"), k = Math.min(l.length - 1, Math.ceil(l.length * 0.6)); return [...l.slice(0, k), l[k].slice(0, Math.ceil(l[k].length / 3))].join("\n"); },
  // Seule une source livrée entière peut le dire : un flux quotidien a des jours calmes.
  "moitié moins de lignes": (t, c) => { const l = t.trimEnd().split("\n"); return c.complet && l.length > 4 ? l.slice(0, Math.ceil(l.length / 2)).join("\n") + "\n" : null; },
  "une colonne renommée": (t, c) => { const nom = c.obligatoires.at(-1) ?? "formality"; return t.startsWith("{") ? t.replaceAll(`"${nom}":`, `"${nom}_v2":`) : t.replace(nom, `${nom}V2`); },
};

test("fichier vide, coupé, renommé ou remplacé par une page d’erreur ; site en panne, qui refuse ou qui déménage : aucune page ne bouge", { timeout: 240_000 }, async () => {
  v.FICHIERS.length = 0;
  await depart();
  // Une nuit sans incident d'abord : les échéances de la semaine sont passées, il ne reste que les accidents.
  await passerLaNuit(MAINTENANT);
  const [avant, lignes] = [await e.photographierPublic(base.prisma), await contenu()];
  const enPlace = () => base.prisma.lot.findMany({ where: { etat: "APPLIQUE" }, orderBy: { cle: "asc" }, select: { cle: true, finLe: true, millesime: true } });
  const lots = await enPlace();

  // ── Les fichiers officiels ───────────────────────────────────────────────
  const d = dossier();
  const { uniteLegalesJour, etablissementsJour } = await import("../src/lib/connecteurs/sirene");
  // Le premier fichier de chaque source : le plus complet. Les flux du jour de Sirene ont la même forme que le stock.
  const premier = (nom: string) => v.FICHIERS.find((x) => x.connecteur.nom === nom)!;
  const sources = [
    ...[...new Set(v.FICHIERS.map((x) => x.connecteur.nom))].map(premier),
    { ...premier("sirene-unites"), connecteur: uniteLegalesJour as never as (typeof v.FICHIERS)[number]["connecteur"] },
    { ...premier("sirene-etablissements"), connecteur: etablissementsJour as never as (typeof v.FICHIERS)[number]["connecteur"] },
  ];
  assert.ok(sources.length >= 13, `${sources.length} sources : ${sources.map((x) => x.connecteur.nom).join(", ")}`);
  let refuses = 0;
  const refuser = async (quoi: string, c: (typeof sources)[number]["connecteur"], fichier: string, o: object = {}) => {
    await assert.rejects(i.importer(base.prisma, c, fichier, { millesime: "2027-01", ...o }), (x) => x instanceof i.ImportRefuse && Boolean(x.lot.motif), `${c.nom}, ${quoi} : accepté`);
    refuses++;
  };
  for (const { connecteur: c, fichier } of sources) {
    const texte = readFileSync(fichier, "utf8");
    for (const [quoi, abimer] of Object.entries(ACCIDENTS)) {
      const abime = abimer(texte, c);
      if (abime === null) continue;
      const f = path.join(d, `${c.nom}-${refuses}${path.extname(fichier)}`);
      writeFileSync(f, abime);
      await refuser(quoi, c, f);
    }
  }
  // Le stock de l'Insee est une archive ; et une source annonce parfois combien de lignes elle envoie.
  const [unites, annonces] = ["sirene-unites", "bodacc"].map(premier);
  const archive = zip(path.join(d, "stock.zip"), "StockUniteLegale_utf8.csv", readFileSync(unites.fichier, "utf8"));
  truncateSync(archive, Math.round(statSync(archive).size * 0.7));
  await refuser("archive coupée", unites.connecteur, archive);
  const court = path.join(d, "bodacc-court.jsonl");
  writeFileSync(court, readFileSync(annonces.fichier, "utf8").split("\n").slice(0, -1).join("\n") + "\n" + "\n");
  await refuser("moins de lignes que prévu", annonces.connecteur, court, { attendues: 5_000 });
  assert.ok(refuses >= 13 * 4, `${refuses} fichiers refusés`);

  assert.deepEqual(await enPlace(), lots, "le dernier lot valide reste en place");
  assert.deepEqual(await contenu(), lignes, "pas une ligne écrite");
  assert.equal(await base.prisma.ficheTouchee.count(), 0, "aucune fiche à refaire");

  // ── Les sites ────────────────────────────────────────────────────────────
  const s = await v.ouvrirSites();
  try {
    const attendu: [string, string][] = [
      ["telecom-exemple.fr", "OCCUPEE"], ["lilas-exemple.fr", "OCCUPEE"], ["droguerie-exemple.fr", "REFUSEE"], ["marche-exemple.fr", "INJOIGNABLE"], ["meubles-exemple.fr", "LUE"], ["librairie-exemple.fr", "LUE"],
    ];
    const partout = (domaine: string, page: object | string) => { s.sites[domaine] = { ...Object.fromEntries(Object.keys(s.sites[domaine]).map((c) => [c, page])), "/robots.txt": "User-agent: *\n" } as never; };
    partout("telecom-exemple.fr", { statut: 503 });
    partout("lilas-exemple.fr", { statut: 429, entetes: { "retry-after": "3600" } });
    partout("droguerie-exemple.fr", { statut: 403 });
    delete s.sites["marche-exemple.fr"];
    partout("meubles-exemple.fr", { statut: 301, entetes: { location: "https://velos-exemple.fr/" } });
    partout("librairie-exemple.fr", "<!doctype html><title>Boutique</title><div id=\"app\"></div><script src=\"/app.js\"></script>");
    for (const [domaine, resultat] of attendu) {
      const { bilan } = await robot.traiterDomaine(base.prisma, domaine, { reseau: s.reseau, attendre: async () => undefined, maintenant: MAINTENANT });
      assert.equal(bilan?.resultat, resultat, `${domaine} : ${bilan?.motif}`);
    }
    await passerLaNuit(MAINTENANT);
    pareil(avant, await e.photographierPublic(base.prisma), "après toutes ces pannes");

    // Un PDF abîmé ne remplace pas celui qu'on a lu : seules les autres pages du site, bien relues, avancent leur date de contrôle.
    const pdf = "/sales-terms/individual/20261017.pdf";
    s.sites["cdn.pneus-exemple.fr"][pdf] = Buffer.from("%PDF-1.7\nfichier abîmé pendant le transfert");
    const { bilan } = await robot.traiterDomaine(base.prisma, "pneus-exemple.fr", { reseau: s.reseau, attendre: async () => undefined, maintenant: MAINTENANT });
    assert.equal(bilan?.resultat, "LUE");
    assert.ok(await base.prisma.documentPublic.count({ where: { url: { endsWith: pdf }, lisible: false } }), "le PDF abîmé a bien été vu");
    await passerLaNuit(MAINTENANT);
    const apres = await e.photographierPublic(base.prisma);
    assert.deepEqual([...apres.plan], [...avant.plan], "aucune date n’avance dans le plan de site");
    const boutique = b.texteDe(apres.pages.get("/boutiques/pneus-exemple-fr")!.html);
    assert.match(boutique, /version du 17 octobre 2026/);
    assert.match(boutique, /Délai de rétractation annoncé 30 jours/);
  } finally { await s.fermer(); }
});

/** Rend les pages comme si l'on était ce jour-là. */
async function leJour<T>(le: Date, faire: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ["Date"], now: le });
  try { return await faire(); } finally { mock.timers.reset(); }
}

test("des mois sans pouvoir relire un site : ses consignes se taisent partout, puis reviennent avec lui", { timeout: 240_000 }, async () => {
  await depart();
  await passerLaNuit(MAINTENANT);
  // Ce que seul le site du vendeur disait : son service client, ses conditions, son médiateur, qui facture le montage.
  const DU_SITE = [/service\.client@[a-z-]+\.fr/, /02[ .]?40[ .]?00[ .]?00[ .]?04|\+33240000004/, /Conditions de vente du site/, /Médiateur du e-commerce de la FEVAD/i, /ne facture pas ce service/];
  const fiches = (await base.prisma.fichePublique.findMany({ where: { type: { in: ["ENTREPRISE", "BOUTIQUE"] } }, select: { chemin: true } })).map((x) => x.chemin);
  const ouLit = (x: EtatPublic.EtatPublic, motif: RegExp) => fiches.filter((c) => motif.test(x.pages.get(c)!.document));
  const avant = await e.photographierPublic(base.prisma);
  assert.deepEqual(DU_SITE.filter((m) => ouLit(avant, m).length === 0).map(String), [], "chaque consigne se lit d’abord quelque part");

  // Six mois et demi plus tard, aucun site n'a pu être relu.
  const tard = dans(200);
  await passerLaNuit(tard);
  const muet = await leJour(tard, () => e.photographierPublic(base.prisma));
  for (const m of DU_SITE) assert.deepEqual(ouLit(muet, m), [], `encore affiché : ${m}`);
  assert.deepEqual([...muet.pages].filter(([, p]) => p.status !== 200).map(([a]) => a), [], "les pages restent ouvertes");
  assert.deepEqual([...muet.plan.keys()].filter((a) => /^\/(entreprises|boutiques)\//.test(a) && !fiches.includes(a)), []);

  const s = await v.ouvrirSites();
  try { for (const d of Object.keys(s.sites).filter((x) => !x.startsWith("cdn."))) await robot.traiterDomaine(base.prisma, d, { reseau: s.reseau, attendre: async () => undefined, maintenant: tard }); } finally { await s.fermer(); }
  await passerLaNuit(tard);
  const revenu = await leJour(tard, () => e.photographierPublic(base.prisma));
  assert.deepEqual(DU_SITE.filter((m) => ouLit(revenu, m).length === 0).map(String), [], "relu, le site reparle");
});

test("une société, puis un site, retirés : ils ne reparaissent nulle part, quoi qu’on rejoue ou restaure", { timeout: 300_000 }, async () => {
  const { retirer } = await import("../src/lib/faits/retraits");
  const { annuler } = await import("../src/lib/publication/versions");
  const { restaurerPlan } = await import("../src/lib/publication/plan");
  const { ouvrir } = await import("../scripts/essais/pages");
  const { emporterRetraits, reprendreRetraits } = await import("../src/lib/faits/retraits-reprise");
  const { prisma } = await import("../src/lib/db");
  // Copier ou remplacer une base demande que personne n'y soit connecté ; les deux clients se reconnectent seuls.
  const horsLigne = async (sql: string[]) => { await Promise.all([prisma.$disconnect(), base.prisma.$disconnect()]); for (const s of sql) psql("postgres", s); };
  await depart();
  await f2.appliquerSecondFlux(base.prisma, MAINTENANT);
  await passerLaNuit(MAINTENANT);

  const chiffres = (s: string) => new RegExp(s.replace(/(\d{3})(?=\d)/g, "$1[\\s\u00a0\u202f.]?"));
  // Le nom suffit pour la première. La deuxième a une homonyme à Lille : seul son numéro la désigne. La troisième vend sur un site qui
  // reste en ligne. Les deux derniers sont des sites, dont un avec un dossier publié.
  const RETIRES: Record<string, RegExp[]> = { lilas: [/maison[ -]des[ -]lilas/i, chiffres(v.S.lilas)], pneus: [chiffres(v.S.pneus)], marche: [/grand[ -]march[eé][ -]exemple/i, chiffres(v.S.marche)], telecom: [/telecom-exemple[.-]fr/i], meubles: [/meubles-exemple[.-]fr/i] };
  const recherches = ["maison lilas", "pneus exemple", "marche exemple", "telecom-exemple", "meubles-exemple", ...[v.S.lilas, v.S.pneus, v.S.marche].map((s) => s.replace(/(\d{3})(?=\d)/g, "$1 "))];
  const relever = async () => {
    const surfaces = await e.toutesLesSurfaces(base.prisma, recherches);
    // Ce que le visiteur a tapé lui est réaffiché : ce n'est pas une réponse du site.
    const lisible = (a: string, t: string) => { const q = new URL(a, "http://x").searchParams.get("q"); return q ? t.replaceAll(q, "") : t; };
    return Object.fromEntries(Object.entries(RETIRES).map(([nom, motifs]) => [nom, [...surfaces].filter(([a, t]) => motifs.some((m) => m.test(lisible(a, t)))).map(([a]) => a).sort()]));
  };
  const avant = await relever();
  for (const [nom, vues] of Object.entries(avant)) assert.ok(vues.length >= 5, `${nom} se lisait à trop peu d’endroits pour que l’essai compte : ${vues.join(", ")}`);
  await horsLigne([`CREATE DATABASE ${base.nom}_sauvegarde TEMPLATE ${base.nom}`]);
  const slug = async (s: string) => (await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: s }, select: { slug: true } })).slug;
  const adresses = [`/entreprises/${await slug(v.S.lilas)}`, `/entreprises/${await slug(v.S.pneus)}`, `/entreprises/${await slug(v.S.marche)}`, "/boutiques/telecom-exemple-fr", "/boutiques/meubles-exemple-fr"];
  const nullePart = async (quand: string) => {
    assert.deepEqual(await relever(), { lilas: [], pneus: [], marche: [], telecom: [], meubles: [] }, quand);
    for (const a of adresses) assert.equal((await ouvrir(a)).status, 404, `${a}, ${quand}`);
  };

  // Quatre portes d'entrée : une personne exerce son droit, l'Insee signale une opposition, une fiche est rectifiée, un site est modéré.
  await base.prisma.purgeAttente.deleteMany();
  await retirer(base.prisma, { type: "ENTREPRISE", cle: v.S.lilas, origine: "OPPOSITION", motif: "opposition reçue" });
  await f2.opposerDansSirene(base.prisma, MAINTENANT, v.S.pneus);
  await retirer(base.prisma, { type: "ENTREPRISE", cle: v.S.marche, origine: "RECTIFICATION", motif: "fiche contestée" });
  for (const cle of ["telecom-exemple.fr", "meubles-exemple.fr"]) await retirer(base.prisma, { type: "BOUTIQUE", cle, origine: "MODERATION", motif: "site retiré" });
  const emportes = await emporterRetraits(base.prisma);
  const aVider = new Set((await base.prisma.purgeAttente.findMany({ select: { chemin: true } })).map((x) => x.chemin));
  const enCache = Object.values(avant).flat().filter((a) => /^\/(entreprises|boutiques)\/[^/?]+$/.test(a));
  assert.deepEqual(enCache.filter((a) => !aVider.has(a)), [], "chaque page en cache qui les nommait est à vider");
  await nullePart("aussitôt, avant toute nuit");
  await passerLaNuit(MAINTENANT);
  await nullePart("après la nuit");
  // La version d'avant le retrait revient en ligne : elle citait les retirés, dans la page et dans les listes.
  await annuler(base.prisma, (await base.prisma.publication.findFirstOrThrow({ where: { etat: "ACTIVE" }, orderBy: { activeeLe: "desc" } })).id);
  await nullePart("publication de la nuit annulée");

  // On rejoue le stock d'avant l'opposition, toutes les autres sources et la visite du robot d'avant la vente.
  await v.importerVitrine(base.prisma);
  await v.importerAutresSources(base.prisma, MAINTENANT);
  const s = await v.ouvrirSites();
  try { await v.visiterVitrine(base.prisma, MAINTENANT, s); } finally { await s.fermer(); }
  await nullePart("vieux fichiers rejoués");
  await r.toucherTout(base.prisma, "relecture");
  await passerLaNuit(dans(1));
  await nullePart("vieux fichiers rejoués, puis tout relu");

  // Puis tous les retours en arrière possibles, du plus récent au plus ancien.
  const publications = await base.prisma.publication.findMany({ where: { etat: "ACTIVE" }, orderBy: { activeeLe: "desc" }, select: { id: true } });
  assert.ok(publications.length >= 2, "au moins deux publications à annuler");
  for (const p of publications) await annuler(base.prisma, p.id);
  assert.ok(await restaurerPlan(base.prisma), "l’ancien plan de site est revenu");
  await nullePart("publications annulées, ancien plan de site remis");
  await r.toucherTout(base.prisma, "relecture");
  await passerLaNuit(dans(2));
  await nullePart("après la nuit suivante");

  // Enfin la sauvegarde d'avant les retraits revient à la place de la base : elle n'en sait rien.
  await horsLigne([`DROP DATABASE ${base.nom} WITH (FORCE)`, `ALTER DATABASE ${base.nom}_sauvegarde RENAME TO ${base.nom}`]);
  assert.deepEqual(await relever(), avant, "tout le monde est revenu : c’est bien l’ancienne base");
  assert.deepEqual(await reprendreRetraits(base.prisma, emportes), { appliques: emportes.length, pages: aVider.size, aLever: [] });
  await nullePart("sauvegarde restaurée, retraits repris");
  await r.toucherTout(base.prisma, "relecture");
  await passerLaNuit(dans(2));
  await nullePart("sauvegarde restaurée, après la nuit");
});
