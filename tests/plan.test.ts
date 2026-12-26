/** Le plan de site : stable, contrôlé avant d'être servi, restaurable, et sans fiche retirée. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { retirer } from "../src/lib/faits/retraits";
import { anneauDe, partitionDe } from "../src/lib/publication/commun";
import { activerPlan, ADRESSES_MAX, controlerFichier, desactiverPlan, ecrireFichier, ecrireIndex, feuilles, indexActif, lireFichier, OCTETS_MAX, plage, preparerPlan, restaurerPlan } from "../src/lib/publication/plan";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "JeuPlan", "FichierPlan", "RetraitDiffusion", "CompteurAnnuaire", "Boutique", "Entreprise" CASCADE`));

const LE = new Date("2026-12-01T10:00:00Z");
const ligne = (type: "ENTREPRISE" | "BOUTIQUE", cle: string, chemin: string, plus: Record<string, unknown> = {}) => ({
  type, cle, chemin, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [], libelle: cle, libelleTri: cle,
  anneau: anneauDe(`${type}:${cle}`), partition: partitionDe(`${type}:${cle}`), empreinte: "x", modifieeLe: LE, ...plus,
});
const fiches = (n: number, debut = 1, plus: Record<string, unknown> = {}) => base.prisma.fichePublique.createMany({ data: Array.from({ length: n }, (_, i) => { const s = siren(debut + i); return ligne("ENTREPRISE", s, `/entreprises/societe-${debut + i}-${s}`, plus); }) });
const lire = async (nom: string) => { const f = await lireFichier(base.prisma, nom); return f && (f.compresse ? gunzipSync(f.contenu) : f.contenu).toString("utf8"); };
const adresses = (xml: string | null) => [...(xml ?? "").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);

test("une feuille trop pleine se coupe en deux, les autres ne bougent pas", () => {
  assert.deepEqual([plage(""), plage("0"), plage("11"), plage("000000000001")], [[0, 4095], [0, 2047], [3072, 4095], [1, 1]]);
  const compte = new Array(4096).fill(1);
  assert.deepEqual(feuilles(compte, [], 5000), [""]);
  assert.deepEqual(feuilles(compte, [], 2100), ["0", "1"]);
  for (let i = 0; i < 1024; i++) compte[i] = 3;
  assert.deepEqual(feuilles(compte, ["0", "1"], 3500), ["00", "01", "1"], "seule la moitié qui déborde se coupe");
  compte.fill(0);
  assert.deepEqual(feuilles(compte, ["00", "01", "1"], 3500), ["00", "01", "1"], "un fichier vidé ne se recolle pas : les adresses ne changent pas de place");
  assert.deepEqual(feuilles(compte, ["00", "1"], 3500), [""], "une couverture incomplète est refaite entière");
  const un = new Array(4096).fill(0); un[7] = 99_999;
  assert.equal(feuilles(un, [], 10).find((p) => plage(p)[0] === 7 && plage(p)[1] === 7), "000000000111", "on ne coupe pas en dessous d’une partition");
});

test("le plan contient exactement les fiches à proposer", async () => {
  await fiches(5);
  await fiches(1, 50, { indexable: false, dansPlan: false, etat: "CONSULTABLE" });
  await base.prisma.fichePublique.create({ data: ligne("BOUTIQUE", "maison-essai.fr", "/boutiques/maison-essai-fr", { modifieeLe: new Date("2026-12-10") }) });
  await base.prisma.compteurAnnuaire.createMany({ data: [{ secteur: "automobile", departement: "13", nombre: 12 }, { secteur: "automobile", departement: "", nombre: 12 }] });
  const b = await preparerPlan(base.prisma);
  assert.deepEqual([b.etat, b.anomalies], ["ACTIF", []]);
  assert.deepEqual(b.fichiers.map((f) => f.nom), ["pages", "annuaire", "entreprises", "boutiques"]);
  const index = (await indexActif(base.prisma))!;
  assert.deepEqual(index.fichiers.map((f) => f.chemin), ["/sitemap-annuaire.xml", "/sitemap-boutiques.xml", "/sitemap-entreprises.xml", "/sitemap-pages.xml"]);
  const enBase = (await base.prisma.fichePublique.findMany({ where: { type: "ENTREPRISE", dansPlan: true }, select: { chemin: true } })).map((f) => f.chemin).sort();
  assert.deepEqual(adresses(await lire("entreprises")).sort(), enBase);
  assert.match((await lire("boutiques"))!, /<loc>[^<]+\/boutiques\/maison-essai-fr<\/loc><lastmod>2026-12-10<\/lastmod>/);
  const pages = (await lire("pages"))!;
  assert.ok(!pages.includes("lastmod"), "sans date connue, aucune date n’est annoncée");
  assert.ok(adresses(await lire("annuaire")).includes("/annuaire/automobile/13-bouches-du-rhone"));
  assert.match(ecrireIndex(index.fichiers), /sitemap-boutiques\.xml<\/loc><lastmod>2026-12-10<\/lastmod>/);
});

test("une fiche garde son fichier quand d’autres arrivent", async () => {
  await fiches(60);
  await preparerPlan(base.prisma, { limite: 40 });
  const place = async () => { const m = new Map<string, string>(); for (const f of (await indexActif(base.prisma))!.fichiers) { const nom = f.chemin.slice(9, -4); if (nom.startsWith("entreprises")) for (const a of adresses(await lire(nom))) m.set(a, nom); } return m; };
  const avant = await place();
  assert.equal(avant.size, 60);
  await fiches(10, 500);
  await preparerPlan(base.prisma, { limite: 60 });
  const apres = await place();
  assert.equal(apres.size, 70);
  for (const [a, nom] of avant) assert.equal(apres.get(a), nom);
});

test("une fiche retirée quitte le plan sans attendre le suivant", async () => {
  await fiches(4);
  await base.prisma.boutique.create({ data: { domaine: "darty-essai.fr", nom: "Darty Essai", slug: "darty-essai-fr" } });
  await base.prisma.boutique.create({ data: { domaine: "y-essai.fr", nom: "Y Essai", slug: "y-essai-fr" } });
  await base.prisma.fichePublique.createMany({ data: [ligne("BOUTIQUE", "darty-essai.fr", "/boutiques/darty-essai-fr"), ligne("BOUTIQUE", "y-essai.fr", "/boutiques/y-essai-fr")] });
  await preparerPlan(base.prisma);
  await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(2), origine: "OPPOSITION", motif: "essai", effetLe: new Date("2020-01-01") });
  await retirer(base.prisma, { type: "BOUTIQUE", cle: "y-essai.fr", origine: "MODERATION", motif: "essai" });
  const xml = (await lire("entreprises"))!;
  assert.equal(adresses(xml).length, 3, "même quand la décision est plus ancienne que le plan");
  assert.ok(!xml.includes(siren(2)));
  assert.deepEqual(controlerFichier("entreprises", xml, 3), []);
  assert.deepEqual(adresses(await lire("boutiques")), ["/boutiques/darty-essai-fr"], "une adresse qui se termine de la même façon reste");
  assert.equal((await preparerPlan(base.prisma, { accord: true })).fichiers.find((f) => f.nom === "entreprises")!.adresses, 3);
  await restaurerPlan(base.prisma);
  assert.ok(!(await lire("entreprises"))!.includes(siren(2)), "un retour en arrière ne la ressuscite pas");
});

test("une chute anormale ne se met pas en ligne toute seule", async () => {
  assert.equal((await preparerPlan(base.prisma)).etat, "REFUSE", "aucune fiche : on garde l’ancien plan");
  assert.equal(await indexActif(base.prisma), null);
  await fiches(20);
  const premier = await preparerPlan(base.prisma);
  await base.prisma.fichePublique.updateMany({ where: { cle: { in: [1, 2, 3, 4, 5].map(siren) } }, data: { indexable: false, dansPlan: false, etat: "CONSULTABLE" } });
  const refuse = await preparerPlan(base.prisma);
  assert.deepEqual([refuse.etat, refuse.anomalies.length], ["REFUSE", 1]);
  assert.match(refuse.anomalies[0], /15 fiches au lieu de 20/);
  assert.equal((await indexActif(base.prisma))!.empreinte, premier.id);
  await assert.rejects(activerPlan(base.prisma, refuse.id), /refusé/);
  const accepte = await preparerPlan(base.prisma, { accord: true });
  assert.equal(accepte.etat, "ACTIF");
  assert.equal(adresses(await lire("entreprises")).length, 15);
  assert.equal(await restaurerPlan(base.prisma), premier.id);
  assert.equal(adresses(await lire("entreprises")).length, 20);
  assert.equal(await desactiverPlan(base.prisma), 1);
  assert.equal(await indexActif(base.prisma), null, "l’ancien plan de site reprend la main");
  assert.equal(await lire("entreprises"), null);
});

test("les contrôles voient ce que Google refuserait", () => {
  const le = LE;
  const bon = ecrireFichier([{ chemin: "/entreprises/a-000000001", modifieeLe: le }]);
  assert.deepEqual(controlerFichier("entreprises", bon, 1), []);
  assert.match(controlerFichier("entreprises", bon, 2)[0], /1 adresses au lieu de 2/);
  assert.match(controlerFichier("entreprises", ecrireFichier([{ chemin: "/entreprises/a-1", modifieeLe: le }, { chemin: "/entreprises/a-1", modifieeLe: le }]), 2)[0], /double/);
  for (const chemin of ["/mon-espace/dossier/x", "/entreprises/a?page=2", "/entreprises/a/dossiers", "/admin", "//ailleurs.fr/x", "/signaler/a"]) assert.match(controlerFichier("entreprises", ecrireFichier([{ chemin, modifieeLe: le }]), 1)[0] ?? "", /inattendue/, chemin);
  assert.match(controlerFichier("entreprises", bon.replace("</urlset>\n", ""), 1)[0], /structure/);
});

test("au-delà des limites du protocole, en nombre ou en poids, un fichier se coupe", async () => {
  const poser = (type: string, n: number, chemin: string) => base.prisma.$executeRawUnsafe(
    `INSERT INTO "FichePublique" (type, cle, chemin, etat, indexable, "dansAnnuaire", "dansPlan", motifs, services, "sourcesDecisives", libelle, "libelleTri", secteur, departement, "communeSlug", famille, anneau, partition, demarche, numero, empreinte, "modifieeLe", politique)
     SELECT '${type}', '${type}-' || i, ${chemin}, 'INDEXABLE', true, true, true, '{}', '{}', '{}', 'x', 'x', 'autre', '', '', 'x', i, i % 4096, false, 1, 'x', now(), 'services' FROM generate_series(1, ${n}) AS i`);
  // Trop de fiches, trop de pages d'annuaire, et des adresses assez longues pour dépasser cinquante mégaoctets bien avant cinquante mille lignes.
  await poser("ENTREPRISE", 60_000, `'/entreprises/societe-' || lpad(i::text, 9, '0')`);
  await poser("ANNUAIRE", 52_000, `'/annuaire/autre/59-nord/commune-' || i`);
  await poser("BOUTIQUE", 28_000, `'/boutiques/' || repeat('a', 1900) || i`);
  const b = await preparerPlan(base.prisma);
  assert.deepEqual([b.etat, b.anomalies], ["ACTIF", []]);
  for (const [racine, attendues] of [["entreprises", 60_000], ["annuaire", 52_000], ["boutiques", 28_000]] as const) {
    const siens = b.fichiers.filter((f) => f.nom.startsWith(racine));
    assert.ok(siens.length >= 2, `${racine} : ${siens.map((f) => f.nom).join(", ")}`);
    assert.equal(siens.reduce((n, f) => n + f.adresses, 0), attendues);
    const vues = new Set<string>();
    for (const f of siens) for (const a of adresses(await lire(f.nom))) vues.add(a);
    assert.equal(vues.size, attendues, `${racine} : ni oubli, ni doublon`);
  }
  for (const f of b.fichiers) assert.ok(f.adresses <= ADRESSES_MAX && f.octets <= OCTETS_MAX, `${f.nom} : ${f.adresses} adresses, ${f.octets} octets`);
  assert.equal((await indexActif(base.prisma))!.fichiers.length, b.fichiers.length, "l’index cite chaque morceau");
  // Et si un fichier trop gros était écrit malgré tout, il ne partirait pas.
  const trop = Array.from({ length: ADRESSES_MAX + 1 }, (_, i) => ({ chemin: `/entreprises/a-${i}`, modifieeLe: LE }));
  assert.match(controlerFichier("entreprises", ecrireFichier(trop), trop.length).join(), /50001 adresses : le protocole en accepte 50000/);
  const lourd = Array.from({ length: 24_000 }, (_, i) => ({ chemin: `/entreprises/${"a".repeat(1900)}-${i}`, modifieeLe: LE }));
  assert.match(controlerFichier("entreprises", ecrireFichier(lourd), lourd.length).join(), /octets : au-delà de la limite/);
});

test("on garde deux ensembles pour revenir en arrière, pas davantage", async () => {
  await fiches(3);
  for (let i = 0; i < 5; i++) await preparerPlan(base.prisma);
  assert.equal(await base.prisma.jeuPlan.count(), 3);
  assert.equal(await base.prisma.jeuPlan.count({ where: { etat: "ACTIF" } }), 1);
});
