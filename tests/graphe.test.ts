/** Le graphe des liens calculé : le même que celui des pages, et complet même à grande échelle. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Graphe, mesurerGraphe, type DonneesDuGraphe, type FicheDuGraphe } from "../scripts/mesure/graphe-liens";
import { chargerGraphe, echantillonner, verifierAilleurs } from "../scripts/mesure/graphe";
import { cheminDepartement, SECTEURS } from "../src/lib/maillage";
import { recalculerAnnuaire } from "../src/lib/publication/annuaire";
import { anneauDe, partitionDe } from "../src/lib/publication/commun";
import { ciblesDe } from "../src/lib/publication/liens";
import { cleTri } from "../src/lib/publication/ligne";
import { recalculerSelections } from "../src/lib/publication/selections";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "VersionFiche", "SelectionFiches", "CompteurAnnuaire", "Entreprise", "Boutique" CASCADE`));

const LE = new Date("2026-12-20T08:00:00Z");
const COMMUNES = ["aix-en-provence", "arles", "aubagne", "marseille", "martigues"];
const ligne = (type: "ENTREPRISE" | "BOUTIQUE", cle: string, i: number) => ({
  type, cle, chemin: type === "ENTREPRISE" ? `/entreprises/x-${cle}` : `/boutiques/${cle.replace(/\./g, "-")}`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [],
  libelle: `Fiche ${i % 90}`, libelleTri: cleTri(`Fiche ${i % 90}`), secteur: i % 3 ? "automobile" : "reparation", departement: type === "BOUTIQUE" || i % 40 === 0 ? "" : "13", communeSlug: type === "BOUTIQUE" || i % 40 === 0 ? "" : COMMUNES[i % 5],
  commune: null, famille: "pieces-auto", anneau: anneauDe(`${type}:${cle}`), partition: partitionDe(`${type}:${cle}`), empreinte: "x", modifieeLe: LE, demarche: i % 4 === 0, demarcheVerifieeLe: i % 4 === 0 ? LE : null, versionId: `v-${type}-${cle}`,
});
const voisin = (i: number) => `/entreprises/x-${siren(i)}`;

test("les liens calculés sont ceux que les pages demandent à la base", async () => {
  const lignes = [...Array.from({ length: 330 }, (_, i) => ligne("ENTREPRISE", siren(i + 1), i)), ...Array.from({ length: 60 }, (_, i) => ligne("BOUTIQUE", `site-${i}.fr`, i))];
  // Chaque fiche cite déjà une société ; une boutique sur dix cite un vendeur qui n'est pas proposé.
  const autres = (l: (typeof lignes)[number], i: number) => (l.type === "ENTREPRISE" ? [voisin(((i * 7) % 330) + 1)] : [i % 10 ? voisin((i % 330) + 1) : voisin(999)]).filter((c) => c !== l.chemin);
  await base.prisma.fichePublique.createMany({ data: lignes });
  await base.prisma.versionFiche.createMany({
    data: lignes.map((l, i) => ({
      id: l.versionId, type: l.type, cle: l.cle, numero: 1, empreinte: "x", decision: {},
      contenu: l.type === "ENTREPRISE" ? { sites: [{ chemin: null }], successions: autres(l, i).map((chemin) => ({ societe: { chemin } })), homonymes: [] } : { vendeur: { chemin: autres(l, i)[0] ?? null }, choix: [], precedents: [] },
    })),
  });
  await recalculerAnnuaire(base.prisma, { politique: "services", maintenant: LE });
  await recalculerSelections(base.prisma, LE);

  const donnees = await chargerGraphe(base.prisma);
  assert.equal(donnees.fiches.length, 390);
  const g = new Graphe(donnees);
  for (const [i, f] of donnees.fiches.entries()) {
    const { contacts, proches } = await ciblesDe(base.prisma, { ...f }, f.autres);
    const calcules = new Set(g.sortants(i).map((n) => g.chemins[n]));
    for (const c of [...contacts, ...proches]) assert.ok(calcules.has(c.chemin), `${f.chemin} doit relier ${c.chemin}`);
    const entreFiches = [...calcules].filter((c) => !c.startsWith("/annuaire") && c !== "/" && c !== "/boutiques");
    assert.equal(entreFiches.length, new Set([...contacts.map((c) => c.chemin), ...proches.map((c) => c.chemin), ...f.autres.filter((c) => g.numero(c) !== undefined)]).size, `${f.chemin} : aucun lien de trop`);
  }

  const m = mesurerGraphe(g, donnees);
  assert.equal(m.fiches.horsAtteinte, 0);
  assert.equal(m.listes.atteintes, m.listes.total);
  assert.ok(m.fiches.clics.max <= 4);
  assert.equal(m.versElleMeme, 0);
  // Le vendeur non proposé n'existe pas dans cette base : le lien mènerait à une erreur.
  assert.deepEqual(await verifierAilleurs(base.prisma, [...g.ailleurs.keys()]), [voisin(999)]);
  const choisies = echantillonner(g, donnees, 60);
  assert.equal(new Set(choisies).size, choisies.length);
  assert.ok(choisies.some((i) => g.chemins[i].includes("?page=")), "l’échantillon contient des pages de suite");
});

const gros = (fiches: number): DonneesDuGraphe => {
  const secteurs = SECTEURS.map((s) => s.code);
  const liste: FicheDuGraphe[] = Array.from({ length: fiches }, (_, i) => {
    const cle = String(100_000_000 + i);
    const departement = i % 200 === 0 ? "" : ["13", "59", "69", "75"][(i >> 4) % 4];
    return { type: "ENTREPRISE", cle, chemin: `/entreprises/x-${cle}`, secteur: secteurs[i % 16], departement, communeSlug: departement ? `commune-${String((i >> 6) % 150).padStart(3, "0")}` : "", anneau: anneauDe(`ENTREPRISE:${cle}`), demarche: i % 9 === 0, liee: true, autres: [] };
  });
  const cle = (f: FicheDuGraphe) => `${f.secteur}|${f.departement}|${f.communeSlug}|${f.cle}`;
  liste.sort((a, b) => (cle(a) < cle(b) ? -1 : 1));
  const listes = new Map<string, DonneesDuGraphe["listes"][number]>();
  const compter = (niveau: "secteur" | "departement" | "commune", chemin: string, f: FicheDuGraphe) => { const l = listes.get(chemin); if (l) l.proposees++; else listes.set(chemin, { niveau, chemin, secteur: f.secteur, departement: niveau === "secteur" ? "" : f.departement, communeSlug: niveau === "commune" ? f.communeSlug : "", proposees: 1 }); };
  for (const f of liste) {
    compter("secteur", `/annuaire/${f.secteur}`, f);
    if (f.departement) { const d = cheminDepartement(f.secteur, f.departement)!; compter("departement", d, f); compter("commune", `${d}/${f.communeSlug}`, f); }
  }
  return { fiches: liste, listes: [...listes.values()], selections: new Map() };
};

test("cent vingt mille fiches : toutes atteintes en peu de liens, sans calcul qui explose", () => {
  const donnees = gros(120_000);
  const t0 = performance.now();
  const m = mesurerGraphe(new Graphe(donnees), donnees);
  const ms = performance.now() - t0;
  assert.equal(m.fiches.atteintes, 120_000);
  assert.ok(m.fiches.clics.p95 <= 5, `95 % des fiches à ${m.fiches.clics.p95} liens de l’accueil`);
  assert.ok(m.fiches.entrants.p10 >= 6, `une fiche reçoit au moins ${m.fiches.entrants.p10} liens`);
  assert.ok(ms < 20_000, `${Math.round(ms)} ms`);
});

test("ce qui est coupé de l’accueil est vu : fiche seule, ou groupe refermé sur lui-même", () => {
  const donnees = gros(2_000);
  // Trois fiches sans liste : les deux premières se citent, la troisième n'est citée par personne.
  const seule = (n: number, autres: string[]): FicheDuGraphe => ({ type: "BOUTIQUE", cle: `ilot-${n}.fr`, chemin: `/boutiques/ilot-${n}-fr`, secteur: "voyage", departement: "", communeSlug: "", anneau: n, demarche: false, liee: false, autres });
  donnees.fiches.push(seule(1, ["/boutiques/ilot-2-fr"]), seule(2, ["/boutiques/ilot-1-fr"]), seule(3, []));
  const m = mesurerGraphe(new Graphe(donnees), donnees);
  assert.deepEqual([m.fiches.horsAtteinte, m.fiches.orphelines, m.ilots.nombre, m.ilots.plusGrand], [3, 1, 2, 2]);
});
