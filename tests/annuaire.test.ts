/** L'annuaire : aucune fiche utile sans place, aucune page hors bornes, des comptes qui disent ce qu'ils comptent. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { adressePage, lirePage, nombreDePages, numerosAffiches, PAR_PAGE } from "../src/lib/pagination";
import { deciderListe, lesCommunes, lireLieux, lirePageDe, recalculerAnnuaire, recenserCommune, autresRecensees, type ListeAvant } from "../src/lib/publication/annuaire";
import { anneauDe, partitionDe } from "../src/lib/publication/commun";
import { cleTri } from "../src/lib/publication/ligne";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "RetraitDiffusion", "CompteurAnnuaire", "Boutique", "Entreprise" CASCADE`));

const LE = new Date("2026-12-01T10:00:00Z");
const J = (n: number) => new Date(LE.getTime() + n * 86_400_000);
type Lieu = { secteur?: string; departement?: string; communeSlug?: string; commune?: string | null };
const societe = (n: number, l: Lieu = {}, plus: Record<string, unknown> = {}) => ({
  siren: siren(n), slug: `societe-${n}-${siren(n)}`, denomination: `SOCIETE ${n}`, secteur: l.secteur ?? "automobile", departement: l.departement ?? "13", commune: l.commune ?? "MARSEILLE", communeSlug: l.communeSlug ?? "marseille", ...plus,
});
const fiche = (type: "ENTREPRISE" | "BOUTIQUE", cle: string, nom: string, l: Lieu = {}, plus: Record<string, unknown> = {}) => ({
  type, cle, chemin: type === "ENTREPRISE" ? `/entreprises/x-${cle}` : `/boutiques/${cle.replace(/\./g, "-")}`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [],
  libelle: nom, libelleTri: cleTri(nom), secteur: l.secteur ?? "automobile", departement: l.departement ?? "13", communeSlug: l.communeSlug ?? "marseille", commune: l.commune ?? "Marseille",
  anneau: anneauDe(`${type}:${cle}`), partition: partitionDe(`${type}:${cle}`), empreinte: "x", modifieeLe: LE, ...plus,
});
const documenter = (debut: number, combien: number, l: Lieu = {}) => base.prisma.fichePublique.createMany({ data: Array.from({ length: combien }, (_, i) => fiche("ENTREPRISE", siren(debut + i), `SOCIETE ${debut + i}`, l)) });
const recenser = (debut: number, combien: number, l: Lieu = {}, plus: Record<string, unknown> = {}) => base.prisma.entreprise.createMany({ data: Array.from({ length: combien }, (_, i) => societe(debut + i, l, plus)) as never });

// ── Numéros de page ──────────────────────────────────────────────────────────

test("un numéro de page est un entier écrit simplement, ou n’existe pas", () => {
  assert.deepEqual([lirePage(undefined), lirePage("1"), lirePage("2"), lirePage("738")], [1, 1, 2, 738]);
  for (const v of ["0", "-1", "01", "1.5", "2 ", "abc", "", "9999999", ["2", "3"]]) assert.equal(lirePage(v), null, `refusé : ${JSON.stringify(v)}`);
  assert.deepEqual([adressePage("/a", 1), adressePage("/a", 2)], ["/a", "/a?page=2"]);
  assert.deepEqual([nombreDePages(0), nombreDePages(PAR_PAGE), nombreDePages(PAR_PAGE + 1)], [1, 1, 2]);
});

test("toute page s’atteint en quatre liens au plus depuis la première, et inversement", () => {
  for (const pages of [1, 2, 9, 10, 11, 47, 100, 101, 340, 1_000, 1_234]) {
    const suivre = (depart: number) => {
      const distance = new Map([[depart, 0]]);
      for (let niveau = [depart]; niveau.length; ) {
        const apres: number[] = [];
        for (const p of niveau) for (const q of numerosAffiches(p, pages)) if (!distance.has(q)) { distance.set(q, distance.get(p)! + 1); apres.push(q); }
        niveau = apres;
      }
      return distance;
    };
    for (const depart of [1, pages, Math.ceil(pages / 2)]) {
      const d = suivre(depart);
      assert.equal(d.size, pages, `${pages} pages : toutes atteintes depuis ${depart}`);
      assert.ok(Math.max(...d.values()) <= 4, `${pages} pages : ${Math.max(...d.values())} liens au plus depuis ${depart}`);
    }
    for (let p = 1; p <= pages; p += Math.max(1, Math.floor(pages / 50))) {
      const n = numerosAffiches(p, pages);
      assert.ok(n.length <= 36 && n.every((x) => x >= 1 && x <= pages) && new Set(n).size === n.length);
      assert.ok((p === 1 || n.includes(p - 1)) && (p === pages || n.includes(p + 1)), "les voisines y sont toujours");
    }
  }
});

// ── Lire une liste ───────────────────────────────────────────────────────────

test("sur un inventaire figé, les pages se suivent sans trou ni doublon", async () => {
  // Mille deux cents fiches, dont beaucoup portent le même nom dans la même ville.
  await base.prisma.fichePublique.createMany({ data: Array.from({ length: 1_234 }, (_, i) => fiche("ENTREPRISE", siren(i + 1), i % 3 ? `GARAGE DU PORT ${i % 40}` : "GARAGE CENTRAL", { communeSlug: ["aix-en-provence", "arles", "marseille", ""][i % 4], commune: ["Aix-en-Provence", "Arles", "Marseille", null][i % 4] })) });
  await documenter(5_000, 7, { departement: "62", communeSlug: "guines", commune: "Guînes" });
  await base.prisma.fichePublique.createMany({ data: [fiche("ENTREPRISE", siren(6_000), "CONSULTABLE", {}, { indexable: false, etat: "CONSULTABLE" }), fiche("BOUTIQUE", "pneus-essai.fr", "Pneus Essai", { departement: "", communeSlug: "" })] });
  const p = { type: "ENTREPRISE" as const, secteur: "automobile", departement: "13" };
  const vues: string[] = [];
  const premiere = (await lirePageDe(base.prisma, p, 1))!;
  assert.deepEqual([premiere.total, premiere.pages, premiere.entrees.length], [1_234, 13, 100]);
  for (let n = 1; n <= premiere.pages; n++) vues.push(...(await lirePageDe(base.prisma, p, n))!.entrees.map((e) => e.cle));
  assert.equal(vues.length, 1_234);
  assert.equal(new Set(vues).size, 1_234, "aucune fiche en double");
  assert.equal(await lirePageDe(base.prisma, p, 14), null, "une page de trop n’existe pas");
  const marseille = (await lirePageDe(base.prisma, { ...p, communeSlug: "marseille" }, 1))!;
  assert.equal(marseille.total, 308);
  assert.ok(marseille.entrees.every((e) => e.communeSlug === "marseille"));
  const vide = (await lirePageDe(base.prisma, { ...p, departement: "75" }, 1))!;
  assert.deepEqual([vide.total, vide.pages, vide.entrees.length], [0, 1, 0]);
  const boutiques = (await lirePageDe(base.prisma, { type: "BOUTIQUE", secteur: "automobile", departement: "" }, 1))!;
  assert.deepEqual(boutiques.entrees.map((e) => e.cle), ["pneus-essai.fr"]);
});

test("éteindre les pages suivantes ne laisse que la première", async () => {
  await documenter(1, 150);
  process.env.PAGES_SUIVANTES = "non";
  try {
    const p = { type: "ENTREPRISE" as const, secteur: "automobile", departement: "13" };
    assert.deepEqual([(await lirePageDe(base.prisma, p, 1))!.pages, await lirePageDe(base.prisma, p, 2)], [1, null]);
  } finally { delete process.env.PAGES_SUIVANTES; }
});

// ── Compter ──────────────────────────────────────────────────────────────────

test("recensées, documentées et cherchables ne se mélangent pas", async () => {
  await recenser(1, 30);
  await recenser(100, 5, {}, { etatAdministratif: "CESSEE" });
  await recenser(200, 4, { departement: "13", communeSlug: "arles", commune: "ARLES" });
  await recenser(300, 3, { departement: "99", communeSlug: "geneve", commune: "GENEVE" });
  await recenser(400, 2, { secteur: "secteur-inconnu" });
  await recenser(500, 6, { departement: "62", communeSlug: "guines", commune: "GUINES" });
  await documenter(1, 12);
  await documenter(200, 1, { communeSlug: "arles", commune: "Arles" });
  await base.prisma.fichePublique.createMany({ data: ["a.fr", "b.fr"].map((d) => fiche("BOUTIQUE", d, d, { departement: "", communeSlug: "" })) });
  const b = await recalculerAnnuaire(base.prisma, { politique: "services", maintenant: LE });
  const lieux = await lireLieux(base.prisma, ["/annuaire/automobile", "/annuaire/automobile/13-bouches-du-rhone", "/annuaire/automobile/13-bouches-du-rhone/marseille", "/annuaire/automobile/13-bouches-du-rhone/arles", "/annuaire/automobile/boutiques-en-ligne", "/annuaire/autre"]);
  assert.deepEqual(lieux.map((l) => [l.niveau, l.libelle, l.recensees, l.proposees, l.indexable]), [
    ["secteur", "Automobile et deux-roues", 43, 13, true],
    ["departement", "Bouches-du-Rhône", 34, 13, true],
    ["commune", "Marseille", 30, 12, true],
    ["commune", "Arles", 4, 1, false],
    ["boutiques", "Automobile et deux-roues", 0, 2, false],
    ["secteur", "Autres activités", 2, 0, true],
  ]);
  assert.equal(b.parNiveau.commune.pages, 2, "une commune étrangère, ou sans fiche documentée, n’est reliée nulle part ; ses sociétés comptent dans le secteur");
  assert.deepEqual(await lesCommunes(base.prisma, "automobile", "62"), []);
  assert.deepEqual(await recenserCommune(base.prisma, { secteur: "automobile", departement: "62", communeSlug: "guines" }), { nom: "GUINES", recensees: 6 }, "son adresse, déjà connue, répond toujours");
  assert.deepEqual((await lesCommunes(base.prisma, "automobile", "13")).map((l) => l.libelle), ["Arles", "Marseille"]);
  assert.equal(await base.prisma.compteurAnnuaire.count({ where: { secteur: "automobile", departement: "13", nombre: 34 } }), 1, "l’ancienne table reste juste pour l’ancien code");
  assert.deepEqual((await autresRecensees(base.prisma, { secteur: "automobile", departement: "13", communeSlug: "arles" })).map((x) => x.nom), ["SOCIETE 201", "SOCIETE 202", "SOCIETE 203"], "les fiches déjà listées ne sont pas répétées");
  assert.deepEqual(await recenserCommune(base.prisma, { secteur: "automobile", departement: "13", communeSlug: "arles" }), { nom: "ARLES", recensees: 4 });
  assert.equal(await recenserCommune(base.prisma, { secteur: "automobile", departement: "13", communeSlug: "nulle-part" }), null);
});

test("la date d’une liste ne bouge que si ses fiches changent", async () => {
  await recenser(1, 20);
  await documenter(1, 12);
  const dater = async () => (await base.prisma.fichePublique.findUniqueOrThrow({ where: { type_cle: { type: "ANNUAIRE", cle: "/annuaire/automobile/13-bouches-du-rhone" } }, select: { modifieeLe: true } })).modifieeLe;
  await recalculerAnnuaire(base.prisma, { politique: "services", maintenant: LE });
  await recenser(500, 10);
  await recalculerAnnuaire(base.prisma, { politique: "services", maintenant: J(1) });
  assert.deepEqual(await dater(), LE, "dix sociétés recensées de plus : la page n’a rien de nouveau à montrer");
  await documenter(13, 1);
  await recalculerAnnuaire(base.prisma, { politique: "services", maintenant: J(2) });
  assert.deepEqual(await dater(), J(2));
  assert.equal((await lireLieux(base.prisma, ["/annuaire/automobile/13-bouches-du-rhone"]))[0].recensees, 30);
});

test("une commune qui perd sa dernière fiche documentée quitte les listes, sans casser son adresse", async () => {
  await recenser(1, 3, { departement: "62", communeSlug: "guines", commune: "GUINES" });
  await documenter(1, 1, { departement: "62", communeSlug: "guines", commune: "Guines" });
  const chemin = "/annuaire/automobile/62-pas-de-calais/guines";
  await recalculerAnnuaire(base.prisma, { politique: "origine", maintenant: LE });
  assert.equal((await lireLieux(base.prisma, [chemin])).length, 1);
  await base.prisma.fichePublique.deleteMany({ where: { type: "ENTREPRISE" } });
  await recalculerAnnuaire(base.prisma, { politique: "origine", maintenant: J(1) });
  assert.equal((await lireLieux(base.prisma, [chemin])).length, 0);
  assert.equal((await recenserCommune(base.prisma, { secteur: "automobile", departement: "62", communeSlug: "guines" }))?.recensees, 3);
  await base.prisma.entreprise.deleteMany({});
  await recalculerAnnuaire(base.prisma, { politique: "origine", maintenant: J(2) });
  assert.equal(await base.prisma.fichePublique.count({ where: { type: "ANNUAIRE" } }), 0);
});

// ── Proposer ou non ──────────────────────────────────────────────────────────

const avant = (plus: Partial<ListeAvant>): ListeAvant => ({ indexable: true, politique: "services", sursisJusquau: null, empreinte: "x", modifieeLe: LE, ...plus });

test("la règle d’origine montre secteurs et départements, jamais les communes", () => {
  const c = { politique: "origine" as const, maintenant: LE };
  assert.deepEqual((["secteur", "departement", "commune", "boutiques"] as const).map((n) => deciderListe(n, { recensees: 500, proposees: 50 }, c).indexable), [true, true, false, false]);
  assert.equal(deciderListe("departement", { recensees: 0, proposees: 0 }, c).indexable, false);
});

test("la nouvelle règle regarde ce que la liste contient, sans la faire clignoter", () => {
  const c = { politique: "services" as const, maintenant: LE };
  assert.equal(deciderListe("commune", { recensees: 3_781, proposees: 9 }, c).indexable, false);
  assert.equal(deciderListe("commune", { recensees: 12, proposees: 10 }, c).indexable, true);
  assert.equal(deciderListe("secteur", { recensees: 12, proposees: 0 }, c).indexable, true, "un secteur reste une page de navigation");
  assert.deepEqual(deciderListe("commune", { recensees: 50, proposees: 8 }, { ...c, avant: avant({}) }), { indexable: true, motif: "liste-utile", sursisJusquau: null }, "deux fiches en moins ne la font pas sortir");
  const baisse = deciderListe("commune", { recensees: 50, proposees: 2 }, { ...c, avant: avant({}) });
  assert.deepEqual([baisse.indexable, baisse.motif, baisse.sursisJusquau], [true, "sursis", J(45)]);
  assert.deepEqual(deciderListe("commune", { recensees: 50, proposees: 2 }, { politique: "services", maintenant: J(44), avant: avant({ sursisJusquau: J(45) }) }).sursisJusquau, J(45), "le délai ne se renouvelle pas tout seul");
  assert.equal(deciderListe("commune", { recensees: 50, proposees: 2 }, { politique: "services", maintenant: J(46), avant: avant({ sursisJusquau: J(45) }) }).indexable, false);
});

test("changer de règle ne fait sortir aucun département d’un coup", () => {
  for (const a of [null, avant({ politique: "origine" })]) {
    const d = deciderListe("departement", { recensees: 900, proposees: 0 }, { politique: "services", maintenant: LE, avant: a });
    assert.deepEqual([d.indexable, d.motif, d.sursisJusquau], [true, "sursis", J(180)]);
  }
  assert.equal(deciderListe("commune", { recensees: 900, proposees: 0 }, { politique: "services", maintenant: LE, avant: null }).indexable, false, "une commune n’était pas proposée : rien à préserver");
  // Une première société s'installe dans un département, des mois plus tard : cette liste n'a jamais été sur Google.
  assert.deepEqual(deciderListe("departement", { recensees: 1, proposees: 1 }, { politique: "services", maintenant: LE, avant: null, nouvelle: true }), { indexable: false, motif: "liste-courte", sursisJusquau: null });
});
