/** Liens entre fiches et sélections : répartis, stables, jamais accusateurs, et sans effet quand on les éteint. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { aCommune, de } from "../src/lib/accords";
import { retirer } from "../src/lib/faits/retraits";
import { anneauDe, partitionDe } from "../src/lib/publication/commun";
import { citantes } from "../src/lib/publication/anneau";
import { ancreDe, ciblesDe, type Depart } from "../src/lib/publication/liens";
import { cleTri } from "../src/lib/publication/ligne";
import { BOUTIQUES, CONSULTEES, DEMARCHES, demarchesDuSecteur, lireSelections, LITIGES, recalculerSelections } from "../src/lib/publication/selections";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "SelectionFiches", "ConsultationJour", "RetraitDiffusion", "Signalement", "Boutique", "Entreprise" CASCADE`));

const LE = new Date("2026-12-20T08:00:00Z");
const jour = (n: number) => new Date(Date.UTC(2026, 11, 20 - n));
type Plus = Record<string, unknown>;
const fiche = (type: "ENTREPRISE" | "BOUTIQUE", cle: string, plus: Plus = {}) => ({
  type, cle, chemin: type === "ENTREPRISE" ? `/entreprises/x-${cle}` : `/boutiques/${cle.replace(/\./g, "-")}`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [] as string[], sourcesDecisives: [],
  libelle: cle, libelleTri: cleTri(cle), secteur: "automobile", departement: type === "ENTREPRISE" ? "13" : "", communeSlug: type === "ENTREPRISE" ? "arles" : "", commune: "Arles", famille: "pieces-auto",
  anneau: anneauDe(`${type}:${cle}`), partition: partitionDe(`${type}:${cle}`), empreinte: "x", modifieeLe: LE, demarche: false, ...plus,
});
const verifie = (n = 0): Plus => ({ demarche: true, demarcheVerifieeLe: jour(n), services: ["parcours_verifie"] });
const poser = (lignes: ReturnType<typeof fiche>[]) => base.prisma.fichePublique.createMany({ data: lignes });
const depart = (f: ReturnType<typeof fiche>): Depart => ({ type: f.type, cle: f.cle, chemin: f.chemin, secteur: f.secteur, departement: f.departement });

test("une ancre annonce ce que la page donne, sans accuser", () => {
  const c = { type: "BOUTIQUE" as const, cle: "allo.fr", libelle: "Allo.fr", commune: null, famille: "commerce", services: [], demarche: true };
  assert.equal(ancreDe(c), "Contacter le SAV d’Allo.fr");
  assert.equal(ancreDe({ ...c, famille: "banque", libelle: "Banque Essai" }), "Contacter le service client de Banque Essai");
  assert.equal(ancreDe({ ...c, demarche: false, services: ["vendeur_distingue"] }), "Qui vend sur allo.fr ?");
  assert.equal(ancreDe({ ...c, demarche: false }), "Allo.fr");
  assert.equal(ancreDe({ ...c, type: "ENTREPRISE", demarche: false, libelle: "GARAGE DU PORT", commune: "Le Havre" }), "GARAGE DU PORT au Havre");
  assert.deepEqual([de("Darty"), aCommune("Les Ulis"), aCommune("Lyon"), aCommune("La Rochelle"), aCommune("Lesquin")], ["de Darty", "aux Ulis", "à Lyon", "à La Rochelle", "à Lesquin"]);
});

test("chaque fiche reçoit autant de liens que les autres, et jamais d’elle-même", async () => {
  const fiches = [...Array.from({ length: 150 }, (_, i) => fiche("ENTREPRISE", siren(i + 1), verifie())), ...Array.from({ length: 50 }, (_, i) => fiche("BOUTIQUE", `site-${i}.fr`, verifie()))];
  await poser([...fiches, fiche("ENTREPRISE", siren(900), { ...verifie(), secteur: "voyage" }), fiche("ENTREPRISE", siren(901), { indexable: false, etat: "CONSULTABLE" })]);
  const entrants = new Map<string, number>();
  for (const f of fiches) {
    const { contacts, proches } = await ciblesDe(base.prisma, depart(f));
    assert.equal(contacts.length, 6);
    assert.equal(proches.length, 6);
    const tous = [...contacts, ...proches].map((c) => c.chemin);
    assert.equal(new Set(tous).size, 12, "les deux blocs se complètent");
    assert.ok(!tous.includes(f.chemin), "pas de lien vers soi");
    assert.ok(!tous.some((c) => c.includes(siren(900)) || c.includes(siren(901))), "ni un autre secteur, ni une fiche non proposée");
    for (const c of contacts) entrants.set(c.chemin, (entrants.get(c.chemin) ?? 0) + 1);
  }
  assert.equal(entrants.size, 200, "aucune fiche oubliée");
  assert.deepEqual([...new Set(entrants.values())], [6], "six liens reçus chacune");
});

test("l’arrivée d’une fiche ne change les liens que de quelques voisines", async () => {
  const fiches = Array.from({ length: 120 }, (_, i) => fiche("ENTREPRISE", siren(i + 1), verifie()));
  await poser(fiches);
  const releve = async () => new Map(await Promise.all(fiches.map(async (f) => [f.cle, (await ciblesDe(base.prisma, depart(f))).contacts.map((c) => c.cle).join()] as const)));
  const avant = await releve();
  assert.deepEqual(await releve(), avant, "deux lectures donnent les mêmes liens");
  await poser([fiche("ENTREPRISE", siren(500), verifie())]);
  const apres = await releve();
  assert.equal([...avant].filter(([cle, liens]) => apres.get(cle) !== liens).length, 6);
});

test("ce que la page relie déjà n’est pas répété, et un petit groupe reste petit", async () => {
  const [a, b, c] = [1, 2, 3].map((i) => fiche("ENTREPRISE", siren(i)));
  await poser([a, b, c]);
  assert.deepEqual((await ciblesDe(base.prisma, depart(a), [b.chemin])).proches.map((x) => x.chemin), [c.chemin]);
  assert.deepEqual(await ciblesDe(base.prisma, depart({ ...a, departement: "" })), { contacts: [], proches: [] }, "sans département connu, aucune « proximité » n’est inventée");
  process.env.LIENS_ENTRE_FICHES = "non";
  try { assert.deepEqual(await ciblesDe(base.prisma, depart(a)), { contacts: [], proches: [] }); } finally { delete process.env.LIENS_ENTRE_FICHES; }
});

test("trop peu de contacts vérifiés dans un secteur : le même bloc serait partout, il n’est nulle part", async () => {
  await poser(Array.from({ length: 17 }, (_, i) => fiche("ENTREPRISE", siren(i + 1), { ...verifie(), departement: String(i + 10) })));
  const d = depart(fiche("ENTREPRISE", siren(1), { departement: "" }));
  assert.equal((await ciblesDe(base.prisma, d)).contacts.length, 0);
  await poser([fiche("BOUTIQUE", "dix-huitieme.fr", verifie())]);
  assert.equal((await ciblesDe(base.prisma, d)).contacts.length, 6);
});

test("on sait quelles pages citent une fiche, y compris de l’autre côté de l’anneau", async () => {
  const fiches = [...Array.from({ length: 160 }, (_, i) => fiche("ENTREPRISE", siren(i + 1), { ...(i % 3 ? {} : verifie()), departement: i % 2 ? "13" : "62" })), ...Array.from({ length: 60 }, (_, i) => fiche("BOUTIQUE", `site-${i}.fr`, i % 2 ? {} : verifie()))];
  await poser(fiches);
  const vues = new Map<string, Set<string>>();
  for (const f of fiches) {
    const { contacts, proches } = await ciblesDe(base.prisma, depart(f));
    for (const c of [...contacts, ...proches]) vues.set(c.chemin, (vues.get(c.chemin) ?? new Set()).add(f.chemin));
  }
  let [trouvees, larges] = [0, 0];
  for (const f of fiches) {
    const connues = new Set(await citantes(base.prisma, f.type, f.cle));
    for (const page of vues.get(f.chemin) ?? []) assert.ok(connues.has(page), `${page} cite ${f.chemin}`);
    trouvees += vues.get(f.chemin)?.size ?? 0;
    larges += connues.size;
  }
  assert.ok(trouvees > 1_500 && larges < 12 * trouvees, `${trouvees} liens, ${larges} pages effacées`);
  assert.deepEqual(await citantes(base.prisma, "ENTREPRISE", siren(999)), []);
});

// ── Sélections ───────────────────────────────────────────────────────────────

const boutique = (domaine: string, entrepriseId?: string) => base.prisma.boutique.create({ data: { domaine, slug: domaine.replace(/\./g, "-"), nom: domaine, entrepriseId } });
const signalement = (n: number, boutiqueId: string, plus: Plus = {}) => ({ reference: `RF-2026-12-${String(n).padStart(5, "0")}`, categorie: "LIVRAISON" as const, dateFaits: jour(20), email: `personne${n}@courriel.fr`, moderation: "PUBLIE" as const, boutiqueId, creeLe: jour(n), montant: 412, resume: "Récit privé", ...plus });

test("un professionnel n’apparaît qu’une fois parmi les contacts vérifiés", async () => {
  const e = await base.prisma.entreprise.create({ data: { siren: siren(1), slug: "a", denomination: "A" } });
  await boutique("a.fr", e.id);
  await poser([fiche("BOUTIQUE", "a.fr", verifie(1)), fiche("ENTREPRISE", siren(1), verifie(0)), fiche("BOUTIQUE", "b.fr", verifie(2)), fiche("ENTREPRISE", siren(3), { ...verifie(3), secteur: "voyage", famille: "voyage" }), fiche("ENTREPRISE", siren(4), { ...verifie(0), indexable: false })]);
  const n = await recalculerSelections(base.prisma, LE);
  const s = await lireSelections(base.prisma, [DEMARCHES, demarchesDuSecteur("automobile"), BOUTIQUES]);
  assert.deepEqual(s.get(DEMARCHES)!.map((l) => l.libelle), ["Contacter le SAV d’a.fr", `Contacter le service client de ${siren(3)}`, "Contacter le SAV de b.fr"], "un secteur après l’autre");
  assert.equal(s.get(DEMARCHES)![0].detail, "Contact vérifié en décembre 2026");
  assert.deepEqual([n[demarchesDuSecteur("automobile")], s.has(demarchesDuSecteur("automobile")), s.has(BOUTIQUES)], [0, false, false], "deux lignes : trop court pour être montré");
});

test("les plus consultées viennent de vraies visites, au-dessus d’un seuil", async () => {
  await poser([1, 2, 3, 4, 5].map((i) => fiche("ENTREPRISE", siren(i))));
  const visites = (i: number, combien: number, ilYA = 1) => ({ type: "ENTREPRISE" as const, cle: siren(i), jour: jour(ilYA), nombre: combien });
  await base.prisma.consultationJour.createMany({ data: [visites(1, 40), visites(1, 15, 5), visites(2, 90), visites(3, 25), visites(4, 19), visites(5, 500, 45)] });
  await recalculerSelections(base.prisma, LE);
  assert.deepEqual((await lireSelections(base.prisma, [CONSULTEES])).get(CONSULTEES)!.map((l) => [l.chemin, l.valeur]), [[`/entreprises/x-${siren(2)}`, 90], [`/entreprises/x-${siren(1)}`, 55], [`/entreprises/x-${siren(3)}`, 25]]);
  await base.prisma.consultationJour.deleteMany({ where: { cle: siren(3) } });
  assert.equal((await recalculerSelections(base.prisma, LE))[CONSULTEES], 0, "un classement de deux fiches n’est pas montré");
});

test("les derniers litiges ne disent ni le récit, ni le montant, ni les essais", async () => {
  const sites = await Promise.all(["a.fr", "b.fr", "c.fr", "d.fr"].map((d) => boutique(d)));
  await poser(["a.fr", "b.fr", "c.fr"].map((d) => fiche("BOUTIQUE", d)));
  await base.prisma.signalement.createMany({ data: [signalement(1, sites[0].id), signalement(2, sites[0].id), signalement(3, sites[1].id, { categorie: "GARANTIE" }), signalement(4, sites[2].id), signalement(0, sites[1].id, { email: "essai@example.com" }), signalement(5, sites[3].id), signalement(6, sites[2].id, { moderation: "EN_ATTENTE" })] });
  await recalculerSelections(base.prisma, LE);
  const l = (await lireSelections(base.prisma, [LITIGES])).get(LITIGES)!;
  assert.deepEqual(l.map((x) => [x.chemin, x.detail]), [["/boutiques/a-fr", "Livraison, déclaré le 19 décembre 2026"], ["/boutiques/b-fr", "Garantie, déclaré le 17 décembre 2026"], ["/boutiques/c-fr", "Livraison, déclaré le 16 décembre 2026"]]);
  assert.ok(!JSON.stringify(l).match(/412|Récit|courriel/));
});

test("un retrait vide sa place dans les sélections tout de suite, et le calcul suivant ne l’y remet pas", async () => {
  await Promise.all([1, 2, 3, 4].map((i) => base.prisma.entreprise.create({ data: { siren: siren(i), slug: `x-${siren(i)}`, denomination: `S${i}` } })));
  await poser([1, 2, 3, 4].map((i) => fiche("ENTREPRISE", siren(i), verifie(i))));
  await recalculerSelections(base.prisma, LE);
  const aPurger = await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), origine: "OPPOSITION", motif: "essai" });
  assert.deepEqual([1, 2, 3, 4].map((i) => aPurger.includes(`/entreprises/x-${siren(i)}`)), [true, true, true, true], "la fiche et celles qui la proposaient");
  const chemins = async () => (await lireSelections(base.prisma, [DEMARCHES])).get(DEMARCHES)!.map((l) => l.chemin);
  assert.ok(!(await chemins()).includes(`/entreprises/x-${siren(1)}`));
  await recalculerSelections(base.prisma, LE);
  assert.ok(!(await chemins()).includes(`/entreprises/x-${siren(1)}`));
});
