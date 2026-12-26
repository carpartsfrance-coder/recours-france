/** Un essai du tirage à l'arrêt : quatre groupes traités pareil par le plan de site, rien de visible, rien de faux, tout réversible. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { gunzipSync } from "node:zlib";
import type { ExerciceComptable } from "@prisma/client";
import { retirer, toucher } from "../src/lib/faits/retraits";
import { arreterEssai, completerNouvelles, decompteFiches, demarrerEssai, photographier, preparerEssai } from "../src/lib/mesure/conduire";
import { construireRapport, enMarkdown } from "../src/lib/mesure/rapport";
import { FENETRES, jalonAtteint, jalonOuvert, panelARelever } from "../src/lib/mesure/releves";
import { chargerTableau } from "../src/lib/mesure/tableau";
import type { Affectee } from "../src/lib/mesure/tirage";
import { recalculerAnnuaire, lirePageDe } from "../src/lib/publication/annuaire";
import { liensDe } from "../src/lib/publication/liens";
import { lireFiche } from "../src/lib/publication/lire";
import { daterMiseEnService } from "../src/lib/publication/mise-en-service";
import { preparerPlan } from "../src/lib/publication/plan";
import { rafraichirFiche, reconstruire, toucherTout } from "../src/lib/publication/reconstruire";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";
import { canal, exercice } from "./aide/fiches";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); process.env.REGLE_INDEXATION = "services"; });
after(async () => { delete process.env.REGLE_INDEXATION; await base.fermer(); });

const JOUR = new Date("2026-12-20T08:00:00Z");
const apres = (jours: number) => new Date(JOUR.getTime() + jours * 86_400_000);
const VILLES = [["13", "MARSEILLE", "marseille", "13001"], ["59", "LILLE", "lille", "59000"], ["69", "LYON", "lyon", "69001"], ["75", "PARIS", "paris", "75001"]];
const METIERS = [["45.32Z", "automobile"], ["43.21A", "travaux"]];
const TOTAL = 400;

/** Des sociétés qui ont toutes trois exercices publiés ; une sur deux a aussi un contact vérifié, qui est un ajout. */
async function inventaire(n = TOTAL, debut = 1) {
  const l = Array.from({ length: n }, (_, i) => debut + i);
  await base.prisma.entreprise.createMany({ data: l.map((i) => {
    const [s, [departement, commune, communeSlug, codePostal], [naf, secteur]] = [siren(i), VILLES[i % 4], METIERS[Math.floor(i / 4) % 2]];
    return { siren: s, slug: `societe-${i}-${s}`, denomination: `SOCIETE ${i}`, naf, nafNomenclature: "NAFRev2", categorieJuridique: "5710", commune, communeSlug, departement, codePostal, secteur, adresseSiege: "1 RUE DU PORT", etatAdministratif: "ACTIVE" as const, dateImmatriculation: new Date(`${1990 + (i % 30)}-01-01`) };
  }) });
  await base.prisma.exerciceComptable.createMany({ data: l.flatMap((i) => ["2023", "2024", "2025"].map((a, k) => { const { id, ratios, ...x } = exercice(`${a}-12-31`, { chiffreAffaires: 100_000 * (i % 9 + 1) + k * 5_000, resultatNet: 1_000 * (k + 1) }) as unknown as ExerciceComptable; void id; void ratios; return { ...x, siren: siren(i) }; })) });
  await base.prisma.canalContact.createMany({ data: l.filter((i) => i % 2).map((i) => { const { id, ...c } = canal(`site-${i}.fr`, { siren: siren(i), echeanceLe: apres(400) }) as unknown as Record<string, unknown>; void id; return c as never; }) });
}
const refaire = (jours = 0) => reconstruire(base.prisma, { maintenant: apres(jours) });
/** Google a déjà montré toutes ces fiches, sauf celles qu'on exclut. */
const connaitre = (sauf: (n: number) => boolean = () => false) => base.prisma.mesureRecherche.createMany({ data: Array.from({ length: TOTAL }, (_, i) => i + 1).filter((i) => !sauf(i)).map((i) => ({ chemin: `/entreprises/societe-${i}-${siren(i)}`, jour: apres(-20), jours: 90, impressions: 5 + (i * 13) % 300, clics: i % 5 })) });
/** Un relevé du panel : `dedans` dit quelles fiches sont dans l'index. */
const relever = (l: Affectee[], jours: number, dedans: (a: Affectee, rang: number) => boolean | null, vueLe?: Date) => base.prisma.mesureIndexation.createMany({ data: l.filter((a) => a.panel).flatMap((a, i) => { const x = dedans(a, i); return x === null ? [] : [{ chemin: a.chemin, mesureeLe: apres(jours), origine: "inspection", verdict: x ? "PASS" : "NEUTRAL", couverture: x ? "Submitted and indexed" : "Crawled - currently not indexed", lastCrawlTime: vueLe ?? apres(jours - 1) }]; }) });
type Etat = { empreinte: string; modifieeLe: Date; numero: number; indexable: boolean; liee: boolean; chemin: string };
const etats = async (): Promise<Map<string, Etat>> => new Map((await base.prisma.fichePublique.findMany({ where: { type: "ENTREPRISE" } })).map((f) => [f.cle, f]));

beforeEach(async () => {
  await base.prisma.$executeRawUnsafe(`TRUNCATE "Essai", "MesureIndexation", "MesureRecherche", "EvenementAgrege", "PassageRobot", "FichePublique", "VersionFiche", "Publication", "FicheTouchee", "PurgeAttente", "RetraitDiffusion", "CanalContact", "ExerciceComptable", "Entreprise", "JeuPlan", "Signalement" CASCADE`);
  await inventaire();
  await toucherTout(base.prisma, "initialisation");
  await refaire(-10);
  await base.prisma.purgeAttente.deleteMany();
});
const preparer = async (nom = "janvier", panel = 40) => (await preparerEssai(base.prisma, nom, { graine: "graine", panel, maintenant: JOUR })).affectees;
const partir = async (nom = "janvier") => { const { touchees } = await demarrerEssai(base.prisma, nom, { maintenant: JOUR }); await refaire(); return touchees; };
const abcd = (l: Affectee[]) => l.filter((a) => "ABCD".includes(a.groupe));

// ── Préparer ─────────────────────────────────────────────────────────────────

test("un tirage qui ne prouverait rien est refusé", async () => {
  await assert.rejects(preparer("Mauvais Nom"), /minuscules/);
  await assert.rejects(preparer(), /connue de Google/, "sans relevé, on ne sait pas quelles fiches Google a connues");
  await connaitre();
  process.env.REGLE_INDEXATION = "origine";
  try { await assert.rejects(preparer(), /même REGLE_INDEXATION que le site/); } finally { process.env.REGLE_INDEXATION = "services"; }
  await preparer();
  await assert.rejects(preparer(), /déjà tiré/);
  assert.equal(await base.prisma.essai.count(), 1);
});

test("les fiches nouvelles et celles déjà indexées sont suivies à part", async () => {
  await connaitre((i) => i > 360);
  await relever([[1, "P"], [2, "P"], [3, "P"]].map(([i]) => ({ chemin: `/entreprises/societe-${i}-${siren(Number(i))}`, panel: true }) as Affectee), -8, () => true);
  const l = await preparer();
  const de = (g: string) => l.filter((a) => a.groupe === g).map((a) => a.cle);
  assert.deepEqual(de("P").sort(), [1, 2, 3].map(siren).sort(), "déjà dans l’index : elles surveillent les pertes");
  assert.equal(de("N").length, 40);
  assert.ok(de("N").every((c) => Number(c.slice(0, 8)) > 360 || [...Array(40)].some((_, k) => siren(361 + k) === c)), "jamais vues de Google");
  assert.equal(new Set(l.map((a) => a.cle)).size, l.length, "aucune fiche dans deux groupes");
  assert.ok(abcd(l).every((a) => !de("P").includes(a.cle) && !de("N").includes(a.cle)));
});

test("une fiche qui n’aurait plus rien à dire sans les ajouts ne participe pas", async () => {
  await base.prisma.exerciceComptable.deleteMany({ where: { siren: { in: [1, 3, 5].map(siren) } } });
  await toucherTout(base.prisma, "comptes retirés");
  await refaire(-5);
  await connaitre();
  const { reglages, affectees } = await preparerEssai(base.prisma, "janvier", { graine: "g", panel: 20, maintenant: JOUR });
  assert.equal(reglages.vivier.sansServiceSeules, 3, "leur seul service est le contact vérifié");
  assert.ok(!affectees.some((a) => [1, 3, 5].map(siren).includes(a.cle)));
});

// ── Partir ───────────────────────────────────────────────────────────────────

test("au départ : deux groupes s’allègent, aucun ne change de date, aucune fiche ne quitte Google", async () => {
  await connaitre();
  const l = await preparer();
  await assert.rejects(demarrerEssai(base.prisma, "janvier", { maintenant: JOUR }), /Aucun relevé d’indexation avant le départ/);
  await relever(l, -2, (_, i) => i % 3 === 0);
  const avant = await etats();
  assert.equal(await partir(), l.length, "tous les groupes se refont ensemble");
  await assert.rejects(demarrerEssai(base.prisma, "janvier", { maintenant: apres(1) }), /déjà parti/);

  const maintenant = await etats();
  for (const a of l) {
    const [x, y] = [avant.get(a.cle)!, maintenant.get(a.cle)!];
    const contact = Number(a.chemin.split("-")[1]) % 2 === 1;
    const allegee = "AC".includes(a.groupe) && contact;
    assert.ok(y.indexable, a.chemin);
    assert.equal(y.modifieeLe.getTime(), x.modifieeLe.getTime(), `${a.groupe} : Google ne doit pas revenir plus tôt dans un groupe que dans un autre`);
    assert.equal(y.empreinte !== x.empreinte, allegee, `${a.groupe} ${contact}`);
    assert.equal(y.liee, !"AB".includes(a.groupe));
  }
  // Seules les pages qui changent quittent le cache, y compris quand seuls leurs liens changent.
  const changees = l.filter((a) => avant.get(a.cle)!.empreinte !== maintenant.get(a.cle)!.empreinte || "AB".includes(a.groupe)).map((a) => a.chemin);
  assert.deepEqual((await base.prisma.purgeAttente.findMany()).map((p) => p.chemin).sort(), changees.sort());
  // Refaire la même chose ne bouge plus rien : le nouvel état est stable.
  await toucherTout(base.prisma, "nuit suivante");
  assert.deepEqual([(await refaire(1)).modifiees, [...(await etats()).values()].filter((e) => e.modifieeLe > apres(-10)).length], [0, 0]);
});

test("la page de chaque groupe montre ce qu’elle doit, et rien ne trahit l’essai", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  await partir();
  for (const g of ["A", "B", "C", "D"]) {
    const a = l.find((x) => x.groupe === g && Number(x.chemin.split("-")[1]) % 2 === 1)!;
    const f = (await lireFiche(base.prisma, "ENTREPRISE", a.cle, JOUR))!;
    assert.equal(f.origine, "version");
    assert.equal(f.contenu.contacts.length, "BD".includes(g) ? 1 : 0, `contacts du groupe ${g}`);
    assert.equal(f.contenu.finances!.exercices.length, 3, "le service corrigé reste dans tous les groupes");
    assert.equal((await liensDe(base.prisma, f)).length > 0, "CD".includes(g), `liens du groupe ${g}`);
    assert.deepEqual([f.decision.robots, f.decision.dansPlan], [{ index: true, follow: true }, true]);
    const ligne = await base.prisma.$queryRawUnsafe<{ t: string }[]>(`SELECT to_jsonb(f)::text || v.contenu::text || v.decision::text AS t FROM "FichePublique" f JOIN "VersionFiche" v ON v.id = f."versionId" WHERE f.cle = $1`, a.cle);
    for (const trace of ["janvier", a.grappe, `"${g}"`, "essai", "témoin"]) assert.ok(!JSON.stringify([f, ligne]).toLowerCase().includes(trace.toLowerCase()), `${g} : « ${trace} » ne doit apparaître nulle part`);
  }
  // Une voisine sans liens complémentaires n'en reçoit pas non plus.
  const recus = new Set<string>();
  for (const a of l.filter((x) => "CD".includes(x.groupe))) for (const b of await liensDe(base.prisma, (await lireFiche(base.prisma, "ENTREPRISE", a.cle, JOUR))!)) for (const x of b.liens) recus.add(x.chemin);
  assert.ok(recus.size > 50 && !l.some((a) => "AB".includes(a.groupe) && recus.has(a.chemin)));
});

test("annuaire et plan de site : les quatre groupes y sont, à égalité", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  await partir();
  await recalculerAnnuaire(base.prisma, { maintenant: JOUR });
  assert.equal((await preparerPlan(base.prisma, { activer: true })).etat, "ACTIF");
  const jeu = await base.prisma.jeuPlan.findFirstOrThrow({ where: { etat: "ACTIF" }, include: { contenus: true } });
  const xml = jeu.contenus.map((c) => gunzipSync(Buffer.from(c.contenu)).toString()).join("");
  const dates = new Map([...xml.matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map((m) => [new URL(m[1]).pathname, m[2].slice(0, 10)]));
  for (const g of ["A", "B", "C", "D"]) assert.deepEqual([...new Set(l.filter((a) => a.groupe === g).map((a) => dates.get(a.chemin)))], ["2026-12-10"], `groupe ${g}`);
  const liste: string[] = [];
  for (let p = 1; ; p++) { const x = await lirePageDe(base.prisma, { type: "ENTREPRISE", secteur: "travaux", departement: "69" }, p); if (!x?.entrees.length) break; liste.push(...x.entrees.map((e) => e.chemin)); if (p >= x.pages) break; }
  const attendues = l.filter((a) => a.strate === "E:travaux" && a.grappe.includes(":69:")).map((a) => a.chemin);
  assert.ok(attendues.length > 20 && attendues.every((c) => liste.includes(c)));
});

// ── Pendant ──────────────────────────────────────────────────────────────────

test("une information fausse se corrige partout le même jour, témoin compris", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  await partir();
  const choisies = ["A", "B", "C", "D"].map((g) => l.find((a) => a.groupe === g && Number(a.chemin.split("-")[1]) % 2 === 1)!);
  for (const a of choisies) {
    await base.prisma.entreprise.update({ where: { siren: a.cle }, data: { commune: "NICE", communeSlug: "nice", departement: "06", codePostal: "06000" } });
    await toucher(base.prisma, "ENTREPRISE", a.cle, "adresse corrigée");
  }
  assert.equal((await refaire(5)).modifiees, 4);
  const e = await etats();
  for (const a of choisies) {
    assert.equal(e.get(a.cle)!.modifieeLe.getTime(), apres(5).getTime(), a.groupe);
    assert.equal((await lireFiche(base.prisma, "ENTREPRISE", a.cle, apres(5)))!.contenu.identite.commune, "Nice");
  }
  // Un contact qui change chez une fiche du témoin : sa page ne le montre pas, elle ne se dit donc pas modifiée.
  const [temoin, , , complete] = choisies;
  await base.prisma.canalContact.updateMany({ where: { siren: { in: [temoin.cle, complete.cle] } }, data: { valeur: "https://nouveau.fr/sav" } });
  for (const a of [temoin, complete]) await toucher(base.prisma, "ENTREPRISE", a.cle, "contact changé");
  await refaire(6);
  const f = await etats();
  assert.deepEqual([f.get(temoin.cle)!.modifieeLe.getTime(), f.get(complete.cle)!.modifieeLe.getTime()], [apres(5).getTime(), apres(6).getTime()]);
  // Une fiche refaite seule, depuis l'administration, reste dans son groupe.
  await rafraichirFiche(base.prisma, "ENTREPRISE", temoin.cle, apres(7));
  assert.deepEqual([(await etats()).get(temoin.cle)!.liee, (await lireFiche(base.prisma, "ENTREPRISE", temoin.cle, apres(7)))!.contenu.contacts.length], [false, 0]);
});

test("une demande de retrait passe avant l’essai", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  await partir();
  const a = l.find((x) => x.groupe === "D")!;
  await retirer(base.prisma, { type: "ENTREPRISE", cle: a.cle, origine: "MODERATION", motif: "demande acceptée" });
  assert.equal(await lireFiche(base.prisma, "ENTREPRISE", a.cle, JOUR), null);
  const r = await construireRapport(base.prisma, "janvier", apres(8));
  assert.equal(r.groupes.find((g) => g.groupe === "D")!.exhaustifs.sorties, 1, "le rapport la compte, sans la nommer");
  assert.ok(!JSON.stringify(r).includes(a.cle));
  assert.equal(r.decisions.find((d) => d.cle === "securite")!.etat, "rien");
});

test("chaque relevé dans sa fenêtre, une seule fois, et rien entre deux fenêtres", async () => {
  assert.deepEqual([jalonOuvert(null, JOUR), jalonOuvert(JOUR, JOUR), jalonOuvert(JOUR, apres(3)), jalonOuvert(JOUR, apres(7)), jalonOuvert(JOUR, apres(40)), jalonOuvert(JOUR, apres(50)), jalonOuvert(JOUR, apres(74.5)), jalonOuvert(JOUR, apres(200))], ["J0", "J0", null, "J7", "J30", null, "J60", null]);
  assert.deepEqual([jalonAtteint(JOUR, apres(6)), jalonAtteint(JOUR, apres(59)), jalonAtteint(JOUR, apres(61))], ["J0", "J30", "J60"]);
  for (const [a, b] of [["J7", "J14"], ["J14", "J30"], ["J30", "J60"], ["J60", "J90"]] as const) assert.ok(FENETRES[a].au < FENETRES[b].du, "un relevé ne peut pas compter pour deux jalons");
  assert.equal(await panelARelever(base.prisma, JOUR), null);
  await connaitre();
  const l = await preparer();
  const suivies = l.filter((a) => a.panel).length;
  assert.deepEqual([(await panelARelever(base.prisma, JOUR))!.jalon, (await panelARelever(base.prisma, JOUR))!.chemins.length], ["J0", suivies]);
  await relever(l, -2, (_, i) => (i < 30 ? true : null));
  assert.equal((await panelARelever(base.prisma, JOUR))!.chemins.length, suivies - 30, "ce qui est relevé n’est pas redemandé");
  await partir();
  assert.equal((await panelARelever(base.prisma, apres(3)))!.chemins.length, 0);
  assert.equal((await panelARelever(base.prisma, apres(8)))!.chemins.length, suivies);
  await arreterEssai(base.prisma, "janvier", "essai interrompu", apres(9));
  assert.equal(await panelARelever(base.prisma, apres(10)), null);
  assert.deepEqual((await panelARelever(base.prisma, apres(10), "janvier"))!.chemins, []);
});

// ── Lire ─────────────────────────────────────────────────────────────────────

test("le rapport et le tableau de bord disent ce qui est compté, observé, estimé ou inconnu", async () => {
  await connaitre();
  const l = await preparer("janvier", 60);
  await relever(l, -2, (_, i) => i % 3 === 0);
  await partir();
  const avantReleves = await construireRapport(base.prisma, "janvier", apres(31));
  assert.equal(avantReleves.groupes[0].bilan.part, null);
  assert.match(enMarkdown(avantReleves), /pas mesuré/);
  assert.equal(avantReleves.groupes[0].exhaustifs.visitees, null, "aucun passage vérifié : on ne dit pas zéro");

  const gagne = (a: Affectee, i: number) => (a.groupe === "D" ? i % 4 !== 0 : i % 3 === 0);
  await relever(l, 30, gagne); await relever(l, 60, gagne);
  await base.prisma.evenementAgrege.createMany({ data: [{ jour: apres(10), nom: "googlebot", famille: "entreprise", detail: "200", groupe: "", nombre: 5n }, { jour: apres(10), nom: "geste", famille: "entreprise", detail: "telephone", groupe: "D", nombre: 7n }, { jour: apres(40), nom: "google", famille: "site", detail: "indexees", groupe: "", nombre: 9_600n }] });
  await base.prisma.mesureRecherche.create({ data: { chemin: l.find((a) => a.groupe === "D")!.chemin, jour: apres(20), jours: 1, impressions: 50, clics: 4 } });
  const r = await construireRapport(base.prisma, "janvier", apres(61));
  const de = (g: string) => r.groupes.find((x) => x.groupe === g)!;
  assert.equal(r.jalon, "J60");
  assert.deepEqual([de("D").bilan.taille, de("D").bilan.inconnues, de("D").bilan.part! > 0.7, de("A").bilan.part! < 0.4], [60, 0, true, true]);
  assert.deepEqual([de("D").exhaustifs.contacts, de("D").estimations?.impressions, de("D").estimations?.clics, de("A").estimations, de("A").exhaustifs.visitees], [7, 50, 4, null, 0]);
  const principale = r.comparaisons.find((c) => c.principale)!;
  assert.ok(principale.ecart > 0.3 && principale.bas > 0, `${principale.ecart}`);
  assert.equal(r.decisions.length, 6);
  assert.ok(r.limites.some((x) => /Moins de cent fiches suivies/.test(x)));
  const texte = enMarkdown(r);
  assert.ok(!/societe-\d|\d{9}/i.test(texte), "aucune entreprise nommée dans un rapport");
  assert.deepEqual(await construireRapport(base.prisma, "janvier", apres(61)), r, "le même jour, le même rapport");

  await recalculerAnnuaire(base.prisma, { maintenant: JOUR });
  await photographier(base.prisma, apres(61)); await photographier(base.prisma, apres(61));
  const t = await chargerTableau(base.prisma, apres(62));
  assert.equal(t.fiches.proposees, TOTAL);
  assert.equal(t.courbes.proposees.valeurs.at(-1), TOTAL, "deux photos le même jour n’en font qu’une, et une liste n’est pas une fiche");
  assert.equal(t.courbes.jours.at(-1), "2027-02-19", "aujourd’hui n’est pas fini : la courbe s’arrête hier");
  assert.equal(t.courbes.proposees.valeurs.at(-2), null, "un jour sans mesure n’est pas un jour à zéro");
  assert.deepEqual([t.google.indexees, t.google.affichages28, t.essai!.nom], [{ nombre: 9_600, le: "2027-01-29" }, null, "janvier"]);
});

test("sans essai ni Search Console, le tableau de bord reste lisible", async () => {
  const t = await chargerTableau(base.prisma, JOUR);
  assert.deepEqual([t.essai, t.google.indexees, t.relues7, t.gestes, t.decisions.length], [null, null, null, [], 6]);
  assert.equal(t.fiches.proposees, TOTAL);
});

// ── Arrêter ──────────────────────────────────────────────────────────────────

test("à l’arrêt, toutes les pages redeviennent complètes ; suspendre par réglage suffit aussi", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  const avant = await etats();
  await partir();
  await preparer("fevrier");
  await assert.rejects(demarrerEssai(base.prisma, "fevrier", { maintenant: apres(1) }), /Un seul à la fois/);
  // Le réglage suffit : la nuit suivante remet les pages complètes, puis les groupes quand on le retire.
  const pendant = await etats();
  process.env.ESSAIS = "non";
  try { await refaire(2); } finally { delete process.env.ESSAIS; }
  assert.ok([...(await etats())].every(([cle, e]) => e.empreinte === avant.get(cle)!.empreinte && e.liee));
  await refaire(3);
  assert.ok([...(await etats())].every(([cle, e]) => e.empreinte === pendant.get(cle)!.empreinte && e.liee === pendant.get(cle)!.liee));
  assert.equal((await refaire(3)).lues, 0, "une fois d’accord, plus rien à refaire");

  await assert.rejects(arreterEssai(base.prisma, "janvier", "  "), /Dites pourquoi/);
  assert.equal((await arreterEssai(base.prisma, "janvier", "résultats à J+90", apres(4))).touchees, l.length);
  await refaire(4);
  const fin = await etats();
  assert.ok([...fin].every(([cle, e]) => e.empreinte === avant.get(cle)!.empreinte && e.liee && e.indexable));
  await assert.rejects(arreterEssai(base.prisma, "janvier", "encore"), /n’est pas en cours/);
  await assert.rejects(demarrerEssai(base.prisma, "janvier", { maintenant: apres(5) }), /terminé/, "un essai arrêté ne repart pas : ses groupes ont été mélangés");
  // Un complément qui réapparaît est un vrai changement, lui : Google a une raison de revenir.
  const rendue = l.find((a) => a.groupe === "A" && Number(a.chemin.split("-")[1]) % 2 === 1)!;
  assert.ok(fin.get(rendue.cle)!.modifieeLe > apres(3));
});

test("un essai effacé de la base ne laisse aucune page allégée derrière lui", async () => {
  await connaitre();
  const l = await preparer();
  await relever(l, -2, () => true);
  const avant = await etats();
  await partir();
  assert.ok([...(await etats()).values()].some((e) => !e.liee));
  await base.prisma.essai.deleteMany();
  await refaire(1);
  assert.ok([...(await etats())].every(([cle, e]) => e.empreinte === avant.get(cle)!.empreinte && e.liee && e.indexable));
});

test("les fiches devenues proposables pendant l’essai se suivent à part, une fois", async () => {
  await connaitre();
  const l = await preparer();
  await assert.rejects(completerNouvelles(base.prisma, "janvier"), /pas parti/);
  await relever(l, -2, () => true);
  await partir();
  await inventaire(12, 700);
  await toucherTout(base.prisma, "nouvelles");
  await refaire(3);
  await base.prisma.fichePublique.updateMany({ where: { cle: { in: Array.from({ length: 12 }, (_, i) => siren(700 + i)) } }, data: { premiereEligibiliteLe: apres(3) } });
  assert.equal(await completerNouvelles(base.prisma, "janvier"), 12);
  await assert.rejects(completerNouvelles(base.prisma, "janvier"), /déjà tiré/);
  assert.equal((await decompteFiches(base.prisma)).proposees, TOTAL + 12);
});

// ── Le jour de la mise en service ────────────────────────────────────────────

test("les pages prennent la date où elles ont vraiment changé, une seule fois", async () => {
  await recalculerAnnuaire(base.prisma, { maintenant: apres(-10) });
  assert.equal(await daterMiseEnService(base.prisma, { maintenant: JOUR }), await base.prisma.fichePublique.count());
  assert.ok((await base.prisma.fichePublique.findMany()).every((f) => f.modifieeLe.getTime() === JOUR.getTime()));
  await assert.rejects(daterMiseEnService(base.prisma, { maintenant: apres(3) }), /Déjà fait le 20 décembre 2026/);
  // La nuit suivante, rien n'a changé : la date tient.
  await toucherTout(base.prisma, "nuit");
  await refaire(1);
  assert.ok([...(await etats()).values()].every((e) => e.modifieeLe.getTime() === JOUR.getTime()));
  await base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "Publication" CASCADE`);
  await assert.rejects(daterMiseEnService(base.prisma), /Aucune fiche publiée/);
});
