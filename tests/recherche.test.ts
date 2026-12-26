/** Trouver la bonne entreprise : le nom exact d'abord, jamais une piste donnée pour un vendeur. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "../scripts/essais/fichiers";
import { estTropLong } from "../src/lib/indisponibilite";
import type * as Recherche from "../src/lib/recherche";

let base: BaseEssai;
let q: typeof Recherche;
let r: typeof import("../src/lib/faits/retraits");
before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
  [q, r] = await Promise.all([import("../src/lib/recherche"), import("../src/lib/faits/retraits")]);
});
after(async () => { await (await import("../src/lib/db")).prisma.$disconnect(); await base.fermer(); });
beforeEach(async () => { for (const t of ["RetraitDiffusion", "Signalement", "Boutique", "Entreprise"]) await base.prisma.$executeRawUnsafe(`TRUNCATE "${t}" CASCADE`); });

type Ligne = { nom: string; enseigne?: string; cessee?: boolean; departement?: string };
const creer = (premier: number, lignes: Ligne[]) => base.prisma.entreprise.createMany({
  data: lignes.map((l, i) => ({ siren: siren(premier + i), slug: `societe-${siren(premier + i)}`, denomination: l.nom, enseigne: l.enseigne ?? null, etatAdministratif: l.cessee ? "CESSEE" as const : "ACTIVE" as const, departement: l.departement ?? "13", secteur: "automobile" })),
});
const noms = async (saisie: string, o?: Parameters<typeof Recherche.rechercher>[1]) => (await q.rechercher(saisie, o)).resultats.map((e) => e.denomination);

test("le nom exact passe devant mille noms qui le contiennent, et l’entreprise ouverte devant la fermée", async () => {
  await creer(1, Array.from({ length: 1_200 }, (_, i) => ({ nom: `SUPERGARAGE NUMERO ${i}` })));
  await creer(2_000, [{ nom: "GARAGES REUNIS" }, { nom: "GARAGE", cessee: true }, { nom: "GARAGE" }, { nom: "LE BON GARAGE" }]);
  const t = await q.rechercher("garage", { limite: 3 });
  assert.deepEqual(t.resultats.slice(0, 2).map((e) => [e.denomination, e.etatAdministratif]), [["GARAGE", "ACTIVE"], ["GARAGE", "CESSEE"]]);
  assert.equal(t.resultats.length, 3);
  assert.ok(t.total! > q.PLAFOND_COMPTE, "on annonce « plus de mille », sans les compter");
  // Assez peu de réponses pour les lire toutes : le rang est alors complet.
  await base.prisma.entreprise.deleteMany({ where: { denomination: { startsWith: "SUPER" }, siren: { gt: siren(20) } } });
  assert.deepEqual((await noms("garage", { limite: 5 })).slice(0, 4), ["GARAGE", "GARAGE", "GARAGES REUNIS", "LE BON GARAGE"]);
});

test("accents, jokers et enseignes", async () => {
  await creer(1, [{ nom: "SOCIETE DE L'ECLUSE" }, { nom: "100% PIZZA" }, { nom: "1000 PIZZAS" }, { nom: "A_B CONSEIL" }, { nom: "AXB CONSEIL" }, { nom: "HOLDING DU SUD", enseigne: "Chez Zoé" }]);
  assert.deepEqual(await noms("Société de l'Écluse"), ["SOCIETE DE L'ECLUSE"]);
  assert.deepEqual(await noms("100%"), ["100% PIZZA"], "le signe % se cherche tel quel");
  assert.deepEqual(await noms("a_b"), ["A_B CONSEIL"]);
  assert.deepEqual(await noms("chez zoé"), ["HOLDING DU SUD"]);
  assert.deepEqual(await noms("...."), []);
  assert.deepEqual(await noms("pizza", { departement: "75" }), []);
});

test("l’adresse d’un site mène à sa fiche ; son vendeur n’est cité que s’il est établi", async () => {
  await creer(1, [{ nom: "PNEUS DU SUD" }, { nom: "PNEUS DU NORD" }]);
  const [a, b] = await base.prisma.entreprise.findMany({ orderBy: { siren: "asc" } });
  await base.prisma.boutique.createMany({ data: [
    { domaine: "pneus-prouves.fr", slug: "pneus-prouves-fr", nom: "Pneus prouvés", entrepriseId: a.id, rattachementSource: "mentions-legales" },
    { domaine: "pneus-supposes.fr", slug: "pneus-supposes-fr", nom: "Pneus supposés", entrepriseId: b.id, rattachementSource: "import" },
  ] });
  const prouve = await q.rechercher("https://www.pneus-prouves.fr/panier");
  assert.deepEqual([prouve.resultats.map((e) => e.siren), prouve.sites.map((s) => [s.slug, s.vendeur])], [[a.siren], [["pneus-prouves-fr", "PNEUS DU SUD"]]]);
  const suppose = await q.rechercher("pneus-supposes.fr");
  assert.deepEqual([suppose.resultats, suppose.sites.map((s) => [s.slug, s.vendeur])], [[], [["pneus-supposes-fr", null]]]);
});

test("l’administration retrouve aussi une société retirée ; sans saisie, celles des derniers dossiers", async () => {
  await creer(1, [{ nom: "ZIGZAG UN" }, { nom: "ZIGZAG" }, { nom: "JAMAIS VISEE" }]);
  await r.retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), origine: "MODERATION", motif: "Essai" });
  const admin = async (saisie: string) => (await q.societesPourAdministration(saisie)).map((e) => e.siren);
  assert.deepEqual(await admin("zigzag"), [siren(2), siren(1)], "le nom exact d’abord, la retirée comprise");
  assert.deepEqual(await admin(siren(1)), [siren(1)]);
  assert.deepEqual([await admin("zz"), await admin("introuvable"), await admin(siren(9))], [[], [], []]);
  assert.deepEqual(await admin(" "), [], "aucun dossier : rien à montrer");
  const [a, b] = await base.prisma.entreprise.findMany({ orderBy: { siren: "asc" } });
  const dossier = (reference: string, entrepriseId: string, creeLe: string) => ({ reference, entrepriseId, creeLe: new Date(creeLe), categorie: "REMBOURSEMENT" as const, dateFaits: new Date(creeLe), email: "essai@example.com" });
  await base.prisma.signalement.createMany({ data: [dossier("E-1", b.id, "2026-10-01"), dossier("E-2", a.id, "2026-10-02"), dossier("E-3", b.id, "2026-10-03")] });
  assert.deepEqual(await admin(""), [siren(2), siren(1)], "une ligne par société, la dernière visée en tête");
});

test("une société retirée ne se trouve plus et ne se compte plus ; une requête trop longue se reconnaît", async () => {
  await creer(1, [{ nom: "ZIGZAG UN" }, { nom: "ZIGZAG DEUX" }]);
  assert.equal((await q.rechercher("zigzag")).total, 2);
  await r.retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), origine: "MODERATION", motif: "Essai" });
  const t = await q.rechercher("zigzag");
  assert.deepEqual([t.resultats.map((e) => e.denomination), t.total], [["ZIGZAG DEUX"], 1]);
  const longue = base.prisma.$transaction([base.prisma.$executeRawUnsafe("SET LOCAL statement_timeout = 30"), base.prisma.$queryRawUnsafe("SELECT 1 AS n FROM pg_sleep(5)")]);
  await assert.rejects(longue, (e) => estTropLong(e));
  await assert.rejects(base.prisma.$queryRawUnsafe("SELECT * FROM nulle_part"), (e) => !estTropLong(e));
});
