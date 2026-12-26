/** Le tirage au sort, les parts et les écarts, le tableau de décision : des calculs, sans base ni réseau. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cheminDe, familleDe, identifiantDe } from "../src/lib/mesure/adresses";
import { issueDe } from "../src/lib/mesure/connues";
import { decider, SEUILS, type Constats, type Technique } from "../src/lib/mesure/decisions";
import { hasard, melanger, prendreParPas } from "../src/lib/mesure/hasard";
import { bilanDuGroupe, comparer, partAuJalon, partDe, reussite, solide, type Issue, type Suivie } from "../src/lib/mesure/statistiques";
import { enGrappes, LETTRES, PANEL_MAX, tailleDeGrappe, tirer, tirerPanel, TAILLE_MAX, type Candidate } from "../src/lib/mesure/tirage";
import { anneauDe } from "../src/lib/publication/commun";

const DEPARTEMENTS = ["13", "33", "59", "69", "75"];
const SECTEURS = ["automobile", "travaux", "vente-distance"];
const candidates = (n: number): Candidate[] => Array.from({ length: n }, (_, i) => {
  const cle = String(100_000_000 + i * 7);
  return { type: "ENTREPRISE", cle, chemin: `/entreprises/x-${cle}`, secteur: SECTEURS[i % 3], departement: DEPARTEMENTS[Math.floor(i / 3) % 5], anneau: anneauDe(`ENTREPRISE:${cle}`), impressions: (i * 37) % 900, annee: 1980 + (i % 45), comptes: i % 4 === 0, clics: 2 + (i % 3) };
});

// ── Le hasard ────────────────────────────────────────────────────────────────

test("même graine, même suite ; et la suite ressemble à du hasard", () => {
  const suite = (g: string) => { const a = hasard(g); return Array.from({ length: 5 }, a); };
  assert.deepEqual(suite("janvier"), suite("janvier"));
  assert.notDeepEqual(suite("janvier"), suite("fevrier"));
  const a = hasard("répartition");
  const cases = new Array(10).fill(0);
  for (let i = 0; i < 20_000; i++) cases[Math.floor(a() * 10)]++;
  assert.ok(cases.every((c) => c > 1_800 && c < 2_200), cases.join());
  assert.deepEqual([...melanger([1, 2, 3, 4, 5], hasard("x"))].sort(), [1, 2, 3, 4, 5]);
});

test("un échantillon pris par pas se répartit partout et ne prend personne deux fois", () => {
  const liste = Array.from({ length: 1_000 }, (_, i) => i);
  const pris = prendreParPas(liste, 40, hasard("pas"));
  assert.equal(new Set(pris).size, 40);
  for (let i = 0; i < 10; i++) assert.ok(pris.filter((x) => Math.floor(x / 100) === i).length === 4, "quatre par centaine");
  assert.deepEqual(prendreParPas([1, 2], 5, hasard("x")), [1, 2]);
  assert.deepEqual(prendreParPas([1, 2], 0, hasard("x")), []);
});

// ── Le tirage ────────────────────────────────────────────────────────────────

test("un tirage se refait à l’identique, quel que soit l’ordre où la base rend les fiches", () => {
  const l = candidates(1_200);
  const cle = (t: ReturnType<typeof tirer>) => t.affectees.map((a) => `${a.cle}${a.groupe}${a.panel}`).sort().join();
  const premier = cle(tirer(l, { graine: "essai", panel: 100 }));
  assert.equal(cle(tirer([...l].reverse(), { graine: "essai", panel: 100 })), premier);
  assert.notEqual(cle(tirer(l, { graine: "autre", panel: 100 })), premier);
});

test("chaque fiche dans un seul groupe, chaque tronçon de voisines d’un seul côté, et des groupes comparables", () => {
  const t = tirer(candidates(1_200), { graine: "essai", panel: 100 });
  assert.equal(new Set(t.affectees.map((a) => a.cle)).size, t.affectees.length);
  assert.equal(t.affectees.length + t.laissees, 1_200);
  const parGrappe = new Map<string, Set<string>>();
  for (const a of t.affectees) parGrappe.set(a.grappe, (parGrappe.get(a.grappe) ?? new Set()).add(a.groupe));
  assert.ok([...parGrappe.values()].every((s) => s.size === 1), "un tronçon coupé ferait passer des liens d’un groupe à l’autre");
  for (const g of LETTRES) {
    const siennes = t.affectees.filter((a) => a.groupe === g);
    assert.ok(Math.abs(siennes.length - t.affectees.length / 4) < t.affectees.length * 0.03, `${g} : ${siennes.length}`);
    assert.equal(siennes.filter((a) => a.panel).length, 100);
    // Le panel aussi est réparti : chaque secteur y a sa place.
    assert.equal(new Set(siennes.filter((a) => a.panel).map((a) => a.strate)).size, SECTEURS.length);
  }
  assert.ok(t.equilibre.score < 0.25, `écart ${t.equilibre.score}`);
});

test("les fiches d’un tronçon se suivent sur l’anneau de leur secteur et de leur département", () => {
  const grappes = enGrappes(candidates(900), 20);
  for (const g of grappes) {
    const [type, secteur, departement] = g.nom.split(":");
    assert.equal(type, "E");
    assert.ok(g.fiches.every((f) => f.secteur === secteur && f.departement === departement));
    assert.deepEqual(g.fiches.map((f) => f.anneau), [...g.fiches.map((f) => f.anneau)].sort((a, b) => a - b));
  }
  const memeAnneau = grappes.filter((g) => g.nom.startsWith("E:travaux:69:"));
  for (let i = 1; i < memeAnneau.length; i++) assert.ok(memeAnneau[i - 1].fiches.at(-1)!.anneau < memeAnneau[i].fiches[0].anneau);
});

test("taille plafonnée, panel plafonné, et un essai trop petit est refusé", () => {
  const t = tirer(candidates(14_000), { graine: "grand", taille: 50_000, panel: 5_000 });
  assert.ok(t.affectees.length <= TAILLE_MAX && t.affectees.length > TAILLE_MAX * 0.97, String(t.affectees.length));
  for (const g of LETTRES) assert.equal(t.affectees.filter((a) => a.groupe === g && a.panel).length, PANEL_MAX);
  assert.throws(() => tirer(candidates(3), { graine: "petit" }), /au moins quatre groupes/);
  assert.deepEqual([tailleDeGrappe(10_000), tailleDeGrappe(1_000), tailleDeGrappe(200)], [30, 12, 8]);
  const p = tirerPanel(candidates(900), "P", 5_000, "essai");
  assert.equal(p.length, PANEL_MAX);
  assert.ok(p.every((a) => a.panel && a.groupe === "P"));
});

// ── Les parts et les écarts ──────────────────────────────────────────────────

const fiche = (groupe: string, n: number, issues: Partial<Record<keyof Suivie["issues"], Issue>>, plus: Partial<Suivie> = {}): Suivie => ({ cle: `${groupe}${n}`, groupe, grappe: `${groupe}:g${Math.floor(n / 10)}`, strate: "E:automobile", issues: { J0: "inconnu", J7: "inconnu", J14: "inconnu", J30: "inconnu", J60: "inconnu", J90: "inconnu", ...issues }, ...plus });

test("le critère demande les deux relevés, et la bonne adresse", () => {
  const f = (J30: Issue, J60: Issue) => reussite(fiche("A", 1, { J30, J60 }));
  assert.deepEqual([f("oui", "oui"), f("oui", "non"), f("non", "oui"), f("oui", "autre")], [true, false, false, false]);
  assert.deepEqual([f("oui", "inconnu"), f("non", "inconnu"), f("inconnu", "inconnu")], [null, null, null], "un seul relevé ne suffit pas à conclure, même mauvais");
});

test("ce qui n’est pas observé reste inconnu et élargit les bornes", () => {
  const p = partDe([true, true, false, null, null]);
  assert.deepEqual([p.observees, p.oui, p.inconnues, p.basse, p.haute], [3, 2, 2, 0.4, 0.8]);
  assert.equal(p.part, 2 / 3);
  assert.equal(partDe([null]).part, null, "jamais zéro quand rien n’est lu");
  const l = [fiche("A", 1, { J0: "non", J30: "oui", J60: "oui", J90: "oui" }), fiche("A", 2, { J0: "oui", J30: "non", J60: "non" }), fiche("A", 3, { J0: "oui", J30: "non" }), fiche("A", 4, { J30: "oui", J60: "autre" }), fiche("A", 5, {})];
  const b = bilanDuGroupe(l);
  assert.deepEqual([b.gagnees, b.perdues, b.autreAdresse, b.inconnues], [1, 1, 1, 2]);
  assert.deepEqual([b.basse, b.haute], [0.2, 0.6]);
  assert.deepEqual([b.confirmees.taille, b.confirmees.oui], [1, 1]);
  assert.equal(partAuJalon(l, "J0").part, 2 / 3);
});

test("une part est toujours entre ses bornes", () => {
  const alea = hasard("bornes");
  const issue = (): Issue => (["oui", "non", "autre", "inconnu"] as const)[Math.floor(alea() * 4)];
  for (let essai = 0; essai < 300; essai++) {
    const b = bilanDuGroupe(Array.from({ length: 1 + Math.floor(alea() * 12) }, (_, i) => fiche("A", i, { J0: issue(), J30: issue(), J60: issue(), J90: issue() })));
    for (const p of [b, b.confirmees]) if (p.part !== null) assert.ok(p.basse <= p.part + 1e-9 && p.part <= p.haute + 1e-9, JSON.stringify(p));
  }
});

/** Un groupe dont la part dans l'index varie d'une grappe à l'autre, comme dans la vraie vie. */
const groupe = (g: string, taux: number, n = 400, inconnues = 0): Suivie[] => {
  const alea = hasard(`essai:${g}`);
  const parGrappe = Array.from({ length: Math.ceil(n / 10) }, () => (alea() - 0.5) * 0.2);
  return Array.from({ length: n }, (_, i) => {
    const issue: Issue = i < inconnues ? "inconnu" : alea() < taux + parGrappe[Math.floor(i / 10)] ? "oui" : "non";
    return fiche(g, i, { J30: issue, J60: issue }, { strate: `E:${SECTEURS[Math.floor(i / 10) % 3]}` });
  });
};

test("un grand écart se voit, une absence d’écart ne fait pas de gagnant", () => {
  const net = comparer([...groupe("D", 0.6), ...groupe("A", 0.4)], "D", "A", { graine: "x" })!;
  assert.ok(net.bas > 0 && net.bas < 0.2 && net.haut > 0.2, `${net.bas} à ${net.haut}`);
  assert.ok(solide(net));
  assert.ok(net.visible > 0.05 && net.visible < 0.2);
  const nul = comparer([...groupe("C", 0.41), ...groupe("A", 0.4)], "C", "A", { graine: "x" })!;
  assert.ok(nul.bas < 0 && nul.haut > 0);
  assert.deepEqual(comparer([...groupe("D", 0.6), ...groupe("A", 0.4)], "D", "A", { graine: "x" }), net, "le même rapport refait donne les mêmes nombres");
});

test("partir avec de l’avance ne fait pas gagner, et le retard de départ ne cache pas un gain", () => {
  // L'état d'arrivée suit celui de départ neuf fois sur dix, comme dans l'index : A part avec dix points d'avance.
  const partie = (g: string, depart: number, gain: number, avecDepart = true): Suivie[] => {
    const alea = hasard(`départ:${g}`);
    return Array.from({ length: 400 }, (_, i) => {
      const [u, v] = [alea(), alea()];
      const arrivee: Issue = (v < 0.9 ? u : alea()) < depart + gain ? "oui" : "non";
      return fiche(g, i, { J0: avecDepart ? (u < depart ? "oui" : "non") : "inconnu", J30: arrivee, J60: arrivee }, { strate: `E:${SECTEURS[Math.floor(i / 10) % 3]}` });
    });
  };
  const ecart = (l: Suivie[]) => comparer(l, "D", "A", { graine: "x" })!;
  const sansGain = ecart([...partie("A", 0.5, 0), ...partie("D", 0.4, 0)]);
  assert.ok(sansGain.bas < 0 && sansGain.haut > 0 && Math.abs(sansGain.ecart) < 0.04, `sans gain : ${sansGain.ecart}`);
  const avecGain = ecart([...partie("A", 0.5, 0), ...partie("D", 0.4, 0.1)]);
  assert.ok(avecGain.bas > 0.03 && avecGain.haut < 0.17, `gain de dix points : ${avecGain.bas} à ${avecGain.haut}`);
  // Sans relevé d'avant, rien ne peut être corrigé : l'outil le voit dans un intervalle bien plus large.
  const aveugle = ecart([...partie("A", 0.5, 0, false), ...partie("D", 0.4, 0.1, false)]);
  assert.ok(Math.abs(aveugle.ecart) < 0.06 && aveugle.haut - aveugle.bas > 1.5 * (avecGain.haut - avecGain.bas));
  for (const c of [sansGain, avecGain, aveugle]) assert.ok(c.pire <= c.ecart + 1e-9 && c.ecart <= c.meilleur + 1e-9);
});

test("trente fiches voisines ne valent pas trente preuves", () => {
  // Même nombre de fiches, mais des grappes entières qui basculent d'un bloc.
  const enBloc = (g: string, part: number, taille: number) => Array.from({ length: 400 }, (_, i) => { const issue: Issue = hasard(`${g}:${Math.floor(i / taille)}`)() < part ? "oui" : "non"; return fiche(g, i, { J30: issue, J60: issue }, { grappe: `${g}:${Math.floor(i / taille)}` }); });
  const largeur = (taille: number) => { const c = comparer([...enBloc("D", 0.5, taille), ...enBloc("A", 0.5, taille)], "D", "A", { graine: "x" })!; return c.haut - c.bas; };
  assert.ok(largeur(20) > 2.5 * largeur(1), "l’intervalle s’élargit quand les fiches se ressemblent");
});

test("peu de grappes, trop d’inconnues, un secteur d’un seul côté : la conclusion est retenue", () => {
  const petite = comparer([...groupe("D", 0.9, 60), ...groupe("A", 0.2, 60)], "D", "A", { graine: "x" })!;
  assert.match(petite.avertissements.join(), /Moins de 10 groupes de fiches voisines/);
  assert.equal(solide(petite), false);
  const trouee = comparer([...groupe("D", 0.6, 400, 60), ...groupe("A", 0.4)], "D", "A", { graine: "x" })!;
  assert.match(trouee.avertissements.join(), /n’a pas été observée/);
  assert.equal(solide(trouee), false);
  assert.ok(trouee.pire < trouee.ecart && trouee.meilleur > trouee.ecart);
  const seule = comparer([...groupe("D", 0.6), ...groupe("A", 0.4), ...Array.from({ length: 10 }, (_, i) => fiche("D", 900 + i, { J30: "oui", J60: "oui" }, { strate: "E:voyage" }))], "D", "A", { graine: "x" })!;
  assert.match(seule.avertissements.join(), /1 secteur présent d’un seul côté, non comparé/);
  assert.ok(solide(seule), "ce secteur est écarté du calcul : le reste tient");
  assert.equal(comparer(groupe("D", 0.6), "D", "A", { graine: "x" }), null);
});

// ── Les adresses et les états de Google ──────────────────────────────────────

test("reconnaître nos pages dans un fichier de Google", () => {
  const hote = "http://localhost:3200";
  assert.equal(cheminDe(`${hote}/entreprises/allo-327125878/`), "/entreprises/allo-327125878");
  assert.equal(cheminDe(`${hote}/annuaire/automobile?page=3&utm=x`), "/annuaire/automobile?page=3");
  assert.equal(cheminDe(`${hote}/annuaire/automobile?tri=note`), "/annuaire/automobile");
  assert.deepEqual([cheminDe("https://autre-site.fr/x"), cheminDe("javascript:alert(1)"), cheminDe("")], [null, null, null]);
  assert.equal(identifiantDe("/entreprises/ancien-nom-327125878"), identifiantDe("/entreprises/nouveau-nom-327125878"), "une société renommée reste la même");
  assert.notEqual(identifiantDe("/boutiques/a-fr"), identifiantDe("/boutiques/b-fr"));
  assert.deepEqual(["/", "/entreprises/x-327125878", "/entreprises/x-327125878/suivre", "/boutiques/a-fr", "/boutiques", "/annuaire/travaux/69-rhone", "/aide/livraison", "/signaler", "/sitemap-guides.xml", "/robots.txt", "/a-propos"].map(familleDe),
    ["accueil", "entreprise", "autre", "boutique", "annuaire", "annuaire", "guide", "demarche", "plan", "plan", "autre"]);
});

test("seul l’état enregistré par Google compte, sous notre adresse", () => {
  const p = "/entreprises/allo-327125878";
  const o = (verdict: string | null, couverture: string | null, googleCanonical: string | null = null) => issueDe({ verdict, couverture, googleCanonical }, p);
  assert.equal(o("PASS", "Submitted and indexed", `http://localhost:3200${p}`), "oui");
  assert.equal(o("PASS", "Submitted and indexed", "http://localhost:3200/entreprises/ancien-327125878"), "autre", "l’ancienne adresse n’est pas la nôtre");
  assert.equal(o("PASS", null, "https://copie.example/page"), "autre");
  assert.equal(o("NEUTRAL", "Crawled - currently not indexed"), "non");
  assert.equal(o("VERDICT_UNSPECIFIED", null), "inconnu");
  assert.equal(o(null, null), "inconnu");
  assert.deepEqual([o(null, "Indexée"), o(null, "Envoyée et indexée"), o(null, "Explorée, actuellement non indexée"), o(null, "Indexed, not submitted in sitemap")], ["oui", "oui", "non", "oui"]);
});

// ── Que faire ? ──────────────────────────────────────────────────────────────

const saine: Technique = { pages: 10_000, erreurs: 5, p95: 200, jours: 7 };
const part = (oui: number, observees = 400, taille = 400) => ({ taille, observees, oui, inconnues: taille - observees, part: oui / observees, basse: oui / taille, haute: (oui + taille - observees) / taille });
const constats = (plus: Partial<Constats> = {}): Constats => ({
  jour: 61, securite: { retireesEnLigne: 0, publicationsBloquees: 0, importsRefuses: 0, attributionsEnDoute: 0 }, technique: { initiale: saine, actuelle: saine },
  historiques: { indexees: 400, perdues: 8, inconnues: 0 }, relues: { A: part(320), B: part(330), C: part(325), D: part(335) }, retour: { A: part(200, 320, 320), B: part(210, 330, 330), C: part(205, 325, 325), D: part(250, 335, 335) },
  principale: { essai: "D", temoin: "A", ecart: 0.14, bas: 0.05, haut: 0.22, pire: 0.1, meilleur: 0.18, visible: 0.11, grappes: { essai: 60, temoin: 60 }, avertissements: [] }, confirmation: "attendue", ...plus,
});
const etats = (plus: Partial<Constats> = {}) => Object.fromEntries(decider(constats(plus)).map((d) => [d.cle, d.etat]));

test("les six lignes du tableau de décision", () => {
  assert.deepEqual(etats(), { securite: "rien", technique: "rien", relecture: "rien", retour: "rien", gain: "avancer", incertain: "rien" });
  for (const s of [{ retireesEnLigne: 1 }, { publicationsBloquees: 1 }, { importsRefuses: 2 }]) assert.equal(etats({ securite: { ...constats().securite, ...s } }).securite, "arreter");
  assert.equal(etats({ securite: { ...constats().securite, attributionsEnDoute: 3 } }).securite, "verifier");
  assert.equal(etats({ technique: { initiale: saine, actuelle: { ...saine, erreurs: 80 } } }).technique, "geler");
  assert.equal(etats({ technique: { initiale: saine, actuelle: { ...saine, erreurs: 30 } } }).technique, "rien", "0,3 % reste sous le plancher");
  assert.equal(etats({ technique: { initiale: saine, actuelle: { ...saine, p95: 500 } } }).technique, "geler");
  assert.equal(etats({ technique: { initiale: saine, actuelle: { ...saine, p95: 300 } } }).technique, "rien");
  assert.equal(etats({ historiques: { indexees: 400, perdues: 30, inconnues: 0 } }).technique, "geler");
  assert.equal(etats({ relues: { ...constats().relues, B: part(200) } }).relecture, "verifier");
  assert.equal(etats({ retour: { ...constats().retour, D: part(100, 335, 335) } }).retour, "verifier");
});

test("un gain ne fait avancer que s’il est net, solide et sans alerte à côté", () => {
  const p = constats().principale!;
  assert.deepEqual([etats({ principale: { ...p, ecart: 0.08 } }).gain, etats({ principale: { ...p, ecart: 0.08 } }).incertain], ["rien", "verifier"], "sous dix points, pas de palier");
  assert.equal(etats({ principale: { ...p, bas: -0.01 } }).gain, "rien", "l’intervalle touche zéro");
  assert.equal(etats({ principale: { ...p, avertissements: ["Plus d’une fiche sur dix n’a pas été observée : conclusion suspendue."] } }).gain, "rien");
  assert.equal(etats({ historiques: { indexees: 400, perdues: 60, inconnues: 0 } }).gain, "verifier", "des pages sortent de l’index : on règle cela d’abord");
  const dire = (c: Partial<Constats>) => decider(constats(c)).find((d) => d.cle === "gain")!.action;
  assert.match(dire({}), /confirmer à J\+90/);
  assert.match(dire({ confirmation: "faite" }), /passer au palier suivant/);
});

test("sans mesure, ni feu vert ni alerte", () => {
  const vide = etats({ jour: null, technique: { initiale: null, actuelle: null }, historiques: null, relues: {}, retour: {}, principale: null, confirmation: null });
  assert.deepEqual(vide, { securite: "rien", technique: "inconnu", relecture: "inconnu", retour: "inconnu", gain: "inconnu", incertain: "inconnu" });
  assert.equal(etats({ jour: 20 }).relecture, "inconnu", "trop tôt");
  assert.equal(etats({ jour: 45 }).gain, "inconnu");
  assert.equal(etats({ relues: { ...constats().relues, A: part(100, 200, 400) } }).relecture, "inconnu", "la moitié du panel n’est pas relevée");
  assert.deepEqual([SEUILS.relecture, SEUILS.gain], [0.6, 0.1], "les seuils du cahier des charges");
});
