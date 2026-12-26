/**
 * Répéter une vague complète avant la vraie : tirage, départ, pages, relevés,
 * rapports, arrêt et retour arrière.
 *
 *   DATABASE_URL=postgresql://…/recours_essai_vague REGLE_INDEXATION=services \
 *     npm run essai:vague -- [--fiches=1000] [--site=http://localhost:3312] [--sortie=docs/seo/releves/vague.md] [--garder]
 *
 * Tout ce qui vient de Google est INVENTÉ ici, avec un effet connu d'avance :
 * c'est ce qui permet de vérifier que l'outil retrouve cet effet. Rien de ce
 * qui sort de cette commande ne prédit ce que Google fera.
 *
 * Avec `--site`, les pages des quatre groupes sont ouvertes sur un serveur
 * local branché sur la même base. Avec `--garder`, l'essai n'est pas arrêté : on
 * peut regarder la page « Mesure » de l'administration.
 */
import "./reglages";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { ADRESSE } from "../../src/lib/adresse";
import { ajouterJours, versJour } from "../../src/lib/dates";
import { arreterEssai, demarrerEssai, preparerEssai } from "../../src/lib/mesure/conduire";
import { points } from "../../src/lib/mesure/decisions";
import { hasard } from "../../src/lib/mesure/hasard";
import { importerExport } from "../../src/lib/mesure/imports-google";
import { construireRapport, enMarkdown, ETATS_DECISION } from "../../src/lib/mesure/rapport";
import type { Jalon } from "../../src/lib/mesure/statistiques";
import type { Affectee } from "../../src/lib/mesure/tirage";
import { recalculerAnnuaire } from "../../src/lib/publication/annuaire";
import { preparerPlan } from "../../src/lib/publication/plan";
import { purger } from "../../src/lib/publication/purge";
import { reconstruire } from "../../src/lib/publication/reconstruire";
import { recalculerSelections } from "../../src/lib/publication/selections";
import { duree, nombre, options } from "../collecte/garde";
import { chargerGraphe } from "../mesure/graphe";
import { Graphe, liensEntreGroupes, mesurerGraphe } from "../mesure/graphe-liens";
import { exigerBaseLocale } from "./base-locale";

exigerBaseLocale();
const prisma = new PrismaClient();
const NOM = "vague-essai";
/** L'effet inventé, en points : c'est lui que le rapport doit retrouver. */
const EFFETS: Record<string, number> = { A: 0, B: 0.08, C: 0.04, D: 0.15 };
const DEPART_ANCIEN = 0.38;
const JOUR_MS = 86_400_000;

let etape = Date.now();
let defauts = 0;
const dire = (t: string) => { console.log(`${t}  [${duree(Date.now() - etape)}]`); etape = Date.now(); };
const verifier = (quoi: string, ok: boolean, detail = "") => { if (!ok) defauts++; console.log(`  ${ok ? "✓" : "✗"} ${quoi}${detail ? ` : ${detail}` : ""}`); };

type Etat = { cle: string; empreinte: string; chemin: string; liee: boolean; indexable: boolean; modifieeLe: Date };
const lireEtat = async (): Promise<Map<string, Etat>> => new Map((await prisma.$queryRawUnsafe<Etat[]>(
  `SELECT f.type::text || f.cle AS cle, f.empreinte, f.chemin, f.liee, f.indexable, f."modifieeLe" FROM "FichePublique" f JOIN "AffectationEssai" a ON a.essai = '${NOM}' AND a.type = f.type AND a.cle = f.cle`)).map((e) => [e.cle, e]));

const csv = (lignes: (string | number)[][]) => `${lignes.map((l) => l.map((x) => (/[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x)).join(",")).join("\n")}\n`;

/** Un passé inventé : sept fiches sur dix déjà montrées par Google, un quart encore dans l'index. */
async function inventerPasse(dossier: string, depart: Date) {
  const alea = hasard("vague:passe");
  const fiches = await prisma.fichePublique.findMany({ where: { type: { in: ["ENTREPRISE", "BOUTIQUE"] }, indexable: true }, orderBy: [{ type: "asc" }, { cle: "asc" }], select: { chemin: true } });
  const pages: (string | number)[][] = [["Pages les plus populaires", "Clics", "Impressions", "CTR", "Position"]];
  const indexees: string[][] = [["URL", "Dernière exploration"]];
  const jour = versJour(depart)!;
  for (const f of fiches) {
    if (alea() > 0.7) continue;
    const impressions = Math.floor(Math.exp(alea() * 7));
    pages.push([ADRESSE + f.chemin, Math.floor(impressions * alea() * 0.05), impressions, "1,5 %", "12,4"]);
    if (alea() < 0.35) indexees.push([ADRESSE + f.chemin, ajouterJours(jour, -Math.floor(alea() * 60) - 5)]);
  }
  await writeFile(path.join(dossier, "Pages.csv"), csv(pages));
  await writeFile(path.join(dossier, "Tableau.csv"), csv(indexees));
  const a = await importerExport(prisma, path.join(dossier, "Pages.csv"), { du: ajouterJours(jour, -95), au: ajouterJours(jour, -5) });
  const b = await importerExport(prisma, path.join(dossier, "Tableau.csv"), { etat: "Indexée", le: ajouterJours(jour, -50) });
  dire(`Passé inventé : ${nombre(a.ecrites)} pages déjà montrées, ${nombre(b.ecrites)} encore indexées`);
}

/** Les relevés d'un jalon, au format d'un tableau d'inspection, importés comme le ferait une personne. */
async function inventerReleve(dossier: string, affectees: Affectee[], jalon: Jalon, jours: number, depart: Date) {
  const lignes: string[][] = [["inspectionUrl", "verdict", "coverageState", "googleCanonical", "userCanonical", "lastCrawlTime", "pageFetchState", "robotsTxtState", "indexingState", "mesureeLe"]];
  const effetGrappe = new Map<string, number>();
  const alea = hasard("vague:grappes");
  for (const a of affectees) if (!effetGrappe.has(a.grappe)) effetGrappe.set(a.grappe, (alea() - 0.5) * 0.2);
  for (const a of affectees.filter((x) => x.panel)) {
    const sien = hasard(`vague:${a.type}${a.cle}`);
    const [avant, apres, oubli, passage] = [sien(), sien(), sien(), sien()];
    // Une fiche sur vingt-cinq sans relevé : dans la vraie vie, il en manque toujours.
    if (jalon !== "J0" && hasard(`vague:${jalon}:${a.cle}`)() < 0.04) continue;
    const base = a.groupe === "P" ? 1 : a.groupe === "N" ? 0 : DEPART_ANCIEN + (effetGrappe.get(a.grappe) ?? 0);
    const cible = a.groupe === "P" ? 0.98 : a.groupe === "N" ? 0.45 : base + (EFFETS[a.groupe] ?? 0) * Math.min(1, jours / 30);
    const dedans = jalon === "J0" ? avant < base : apres < 0.15 ? sien() < cible : avant < cible;
    const autre = !dedans && oubli < 0.03;
    const adresse = ADRESSE + a.chemin;
    const vue = new Date(depart.getTime() + (passage < 0.8 && jours > 0 ? passage * Math.min(jours, 25) : -20 - passage * 30) * JOUR_MS);
    lignes.push([adresse, dedans ? "PASS" : "NEUTRAL", dedans ? "Submitted and indexed" : autre ? "Duplicate, Google chose different canonical than user" : "Crawled - currently not indexed", dedans ? adresse : autre ? `${ADRESSE}/annuaire` : "", adresse, vue.toISOString(), "SUCCESSFUL", "ALLOWED", "INDEXING_ALLOWED", new Date(depart.getTime() + jours * JOUR_MS).toISOString()]);
  }
  const f = path.join(dossier, `releve-${jalon}.csv`);
  await writeFile(f, csv(lignes));
  return importerExport(prisma, f);
}

/** Le journal du serveur et les totaux de Google, jour par jour. Un hasard tiré de la date : toujours les mêmes nombres. */
async function inventerJournal(depart: Date) {
  await prisma.evenementAgrege.deleteMany();
  await prisma.passageRobot.deleteMany();
  const bruit = (cle: string, ampleur: number) => `(1 + ${ampleur} * (('x' || substr(md5(j::text || '${cle}'), 1, 6))::bit(24)::int / 16777215.0 - 0.5))`;
  await prisma.$executeRawUnsafe(
    `INSERT INTO "EvenementAgrege" (jour, nom, famille, detail, groupe, nombre)
     SELECT j::date, x.nom, x.famille, x.detail, x.groupe, round(x.n)::bigint FROM generate_series($1::date - 14, now()::date, '1 day') AS j,
       LATERAL (VALUES
         ('photo', 'entreprise', 'proposees', '', 27200 + 3 * (j::date - $1::date)), ('photo', 'boutique', 'proposees', '', 1891),
         ('google', 'site', 'indexees', '', CASE WHEN j::date <= now()::date - 4 THEN (7000 + 28 * greatest(0, j::date - $1::date - 12)) * ${bruit("i", 0.01)} END),
         ('google', 'site', 'affichages', '', CASE WHEN j::date <= now()::date - 3 THEN (9000 + 60 * greatest(0, j::date - $1::date - 15)) * ${bruit("a", 0.3)} END),
         ('google', 'site', 'clics', '', CASE WHEN j::date <= now()::date - 3 THEN (160 + 1.1 * greatest(0, j::date - $1::date - 15)) * ${bruit("c", 0.35)} END),
         ('googlebot', 'entreprise', '200', '', (900 + 9 * greatest(0, j::date - $1::date)) * ${bruit("g", 0.5)}), ('googlebot', 'boutique', '200', '', 120 * ${bruit("b", 0.4)}), ('googlebot-non-verifie', 'entreprise', '200', '', 35 * ${bruit("n", 1)}),
         ('page', 'entreprise', '200', '', 4200 * ${bruit("p", 0.2)}), ('page', 'entreprise', '5xx', '', 3 * ${bruit("e", 1)}), ('page', 'boutique', '200', '', 900 * ${bruit("q", 0.2)}), ('page', 'annuaire', '200', '', 700 * ${bruit("r", 0.2)}), ('page', 'accueil', '200', '', 210 * ${bruit("s", 0.2)}),
         ('duree', 'entreprise', '100', '', 3400), ('duree', 'entreprise', '200', '', 620), ('duree', 'entreprise', '300', '', 150), ('duree', 'entreprise', '800', '', 30),
         ('geste', 'entreprise', 'demarche', 'A', 1.2 * ${bruit("w", 1)}), ('geste', 'entreprise', 'demarche', 'B', 1.4 * ${bruit("x", 1)}), ('geste', 'entreprise', 'formulaire', 'D', 2.2 * ${bruit("y", 1)}), ('geste', 'entreprise', 'telephone', 'B', 1.9 * ${bruit("z", 1)}), ('geste', 'entreprise', 'mediateur', 'C', 0.8 * ${bruit("m", 1)})
       ) AS x(nom, famille, detail, groupe, n) WHERE x.n IS NOT NULL`, depart,
  );
  // Quatre fiches sur cinq relues dans les vingt-cinq premiers jours, les autres jamais.
  await prisma.$executeRawUnsafe(
    `UPDATE "AffectationEssai" SET "premierPassageLe" = $1::timestamp + make_interval(secs => 86400 * 25 * h / 0.8) FROM (SELECT type AS t, cle AS c, ('x' || substr(md5(cle), 1, 6))::bit(24)::int / 16777215.0 AS h FROM "AffectationEssai" WHERE essai = '${NOM}') x WHERE essai = '${NOM}' AND type = x.t AND cle = x.c AND x.h < 0.8`, depart,
  );
  await prisma.$executeRawUnsafe(`INSERT INTO "PassageRobot" (chemin, "premierLe", "dernierLe", nombre, statut) SELECT f.chemin, a."premierPassageLe", now() - interval '3 days' * (('x' || substr(md5(f.cle), 7, 6))::bit(24)::int / 4000000.0), 2, 200 FROM "AffectationEssai" a JOIN "FichePublique" f ON f.type = a.type AND f.cle = a.cle WHERE a.essai = '${NOM}' AND a."premierPassageLe" IS NOT NULL`);
  dire("Journal du serveur et totaux de Google inventés");
}

/** Ouvre des pages de chaque groupe et regarde ce qu'elles portent vraiment. */
async function ouvrirPages(site: string, affectees: Affectee[], parGroupe: number) {
  const agent = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };
  const bilan: Record<string, { ouvertes: number; liens: number; contacts: number }> = {};
  for (const groupe of ["A", "B", "C", "D"]) {
    const alea = hasard(`vague:pages:${groupe}`);
    const siennes = affectees.filter((a) => a.groupe === groupe).map((a) => [alea(), a] as const).sort((x, y) => x[0] - y[0]).slice(0, parGroupe).map(([, a]) => a);
    const b = (bilan[groupe] = { ouvertes: 0, liens: 0, contacts: 0 });
    const mauvaises: string[] = [];
    await Promise.all(Array.from({ length: 4 }, async (_, file) => {
      for (let i = file; i < siennes.length; i += 4) {
        const a = siennes[i];
        const r = await fetch(site + a.chemin, { headers: agent, redirect: "manual" });
        const html = await r.text();
        const canonique = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1] ?? "";
        const interdite = /<meta name="(?:robots|googlebot)" content="[^"]*noindex/.test(html) || /noindex/.test(r.headers.get("x-robots-tag") ?? "");
        const trahie = [NOM, a.grappe, `"groupe":"${groupe}"`].some((x) => html.includes(x)) || [...r.headers].some(([k, v]) => /essai|groupe|variant/i.test(k + v));
        if (r.status !== 200 || interdite || new URL(canonique || "http://x/").pathname !== a.chemin || trahie) mauvaises.push(`${a.chemin} (${r.status}${interdite ? ", noindex" : ""}${trahie ? ", groupe visible" : ""}${canonique ? "" : ", sans canonique"})`);
        b.ouvertes++;
        if (/Joindre un autre service client du secteur|fiches documentées,|Autres boutiques documentées/.test(html)) b.liens++;
        if (/data-geste="(?:formulaire|espace-client|aide)"|href="(?:tel|mailto):/.test(html)) b.contacts++;
      }
    }));
    verifier(`groupe ${groupe} : ${b.ouvertes} pages ouvertes, toutes en 200, indexables, à leur adresse, sans trace du groupe`, mauvaises.length === 0, mauvaises.slice(0, 3).join(" ; "));
  }
  console.log(`    blocs de liens : ${Object.entries(bilan).map(([g, b]) => `${g} ${b.liens}/${b.ouvertes}`).join(", ")} ; contacts : ${Object.entries(bilan).map(([g, b]) => `${g} ${b.contacts}/${b.ouvertes}`).join(", ")}`);
  verifier("A et B ne montrent aucun bloc de liens, C et D en montrent", bilan.A.liens === 0 && bilan.B.liens === 0 && bilan.C.liens > 0 && bilan.D.liens > 0);
  verifier("A et C ne montrent aucun contact ajouté", bilan.A.contacts === 0 && bilan.C.contacts === 0);
}

async function main() {
  const { o } = options();
  const taille = Number(o.fiches) || 1_000;
  const debut = Date.now();
  const depart = new Date(Date.now() - 95 * JOUR_MS);
  const dossier = await mkdtemp(path.join(process.env.TMPDIR ?? tmpdir(), "vague-"));
  try {
    // Une répétition laissée en cours a allégé des pages : elles redeviennent complètes avant de servir de point de départ.
    if (await prisma.essai.count({ where: { nom: NOM, departLe: { not: null }, arreteLe: null } })) await arreterEssai(prisma, NOM, "répétition suivante");
    await prisma.mesureIndexation.deleteMany(); await prisma.mesureRecherche.deleteMany();
    // Tout à jour d'abord : une fiche en retard, ou composée par une version
    // plus ancienne du site, changerait pendant l'essai sans lui.
    await prisma.$executeRawUnsafe(`INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe") SELECT type, cle, 'répétition', 0, now() FROM "FichePublique" WHERE indexable AND type <> 'ANNUAIRE' ON CONFLICT (type, cle) DO NOTHING`);
    const file = await reconstruire(prisma);
    await prisma.essai.deleteMany({ where: { nom: NOM } });
    dire(`Fiches à jour : ${nombre(file.lues)} relues, ${nombre(file.modifiees)} modifiées`);
    await inventerPasse(dossier, depart);

    console.log("\n1. Tirage");
    const d = await chargerGraphe(prisma);
    const m = mesurerGraphe(new Graphe(d), d);
    const { reglages, affectees } = await preparerEssai(prisma, NOM, {
      graine: "vague", taille, panel: Math.min(400, Math.floor(taille / 4)), maintenant: depart,
      clics: new Map(d.fiches.flatMap((f, i) => (m.clicsDe(i) >= 0 ? [[f.chemin, m.clicsDe(i)] as const] : []))), liens: (l) => liensEntreGroupes(d, new Map(l.map((a) => [a.type + a.cle, a.groupe]))),
    });
    const effectif = (g: string) => affectees.filter((a) => a.groupe === g).length;
    dire(`  ${nombre(reglages.taille)} fiches en ${reglages.grappes} grappes : ${["A", "B", "C", "D", "P", "N"].map((g) => `${g} ${nombre(effectif(g))}`).join(", ")}`);
    verifier("chaque fiche est dans un seul groupe", new Set(affectees.map((a) => a.type + a.cle)).size === affectees.length);
    const parGrappe = new Map<string, Set<string>>();
    for (const a of affectees) if ("ABCD".includes(a.groupe)) parGrappe.set(a.grappe, (parGrappe.get(a.grappe) ?? new Set()).add(a.groupe));
    verifier("aucune grappe n’est coupée entre deux groupes", [...parGrappe.values()].every((s) => s.size === 1));
    // Avec vingt grappes par groupe, le hasard laisse un peu plus d'écart ; le point de départ est de toute façon corrigé.
    verifier("groupes équilibrés", reglages.equilibre.score < (reglages.grappes < 120 ? 0.35 : 0.25), `écart le plus grand ${reglages.equilibre.score.toFixed(2).replace(".", ",")} écart type`);
    await preparerEssai(prisma, NOM, { graine: "autre" }).then(() => verifier("un tirage ne se refait pas", false), () => verifier("un tirage ne se refait pas", true));

    console.log("\n2. Départ");
    await inventerReleve(dossier, affectees, "J0", -2, depart);
    const avant = await lireEtat();
    await inventerJournal(depart);
    const { touchees } = await demarrerEssai(prisma, NOM, { maintenant: depart });
    const b = await reconstruire(prisma);
    await recalculerAnnuaire(prisma); await recalculerSelections(prisma);
    const plan = await preparerPlan(prisma, { activer: true });
    dire(`  ${nombre(touchees)} fiches à refaire, ${nombre(b.modifiees)} modifiées, ${nombre(b.sorties)} sorties ; plan de site ${plan.etat}, ${nombre(plan.adresses)} adresses`);
    const pendant = await lireEtat();
    const etats = affectees.map((a) => [a, pendant.get(a.type + a.cle)] as const);
    verifier("aucune fiche de l’essai ne quitte Google", etats.every(([, e]) => e?.indexable));
    verifier("A et B sans liens complémentaires, les autres avec", etats.every(([a, e]) => e?.liee === !["A", "B"].includes(a.groupe)));
    const changees = (g: string) => etats.filter(([a, e]) => a.groupe === g && e?.empreinte !== avant.get(a.type + a.cle)?.empreinte).length;
    verifier("le contenu de B, D, P et N n’a pas bougé", ["B", "D", "P", "N"].every((g) => changees(g) === 0), `A ${changees("A")}, C ${changees("C")} pages allégées`);
    const jeu = await prisma.jeuPlan.findFirstOrThrow({ where: { etat: "ACTIF" }, select: { contenus: { select: { contenu: true } } } });
    const adresses = new Set(jeu.contenus.flatMap((f) => [...gunzipSync(Buffer.from(f.contenu)).toString("utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => x[1].slice(ADRESSE.length))));
    verifier("aucune date ne change au départ, dans aucun groupe", etats.every(([a, e]) => e?.modifieeLe.getTime() === avant.get(a.type + a.cle)?.modifieeLe.getTime()));
    verifier("tous les groupes sont dans le plan de site", affectees.every((a) => adresses.has(a.chemin)));
    if (typeof o.site === "string") {
      console.log("\n3. Pages servies");
      const p = await purger(prisma);
      if (p.motif) console.log(`    cache du site non effacé : ${p.motif}`);
      await ouvrirPages(o.site, affectees, 40);
      dire("  pages ouvertes");
    }

    console.log("\n4. Relevés inventés, effet connu");
    let dernier = "";
    for (const [jalon, jours] of [["J7", 7], ["J14", 14], ["J30", 30], ["J60", 60], ["J90", 90]] as const) {
      await inventerReleve(dossier, affectees, jalon, jours, depart);
      const r = await construireRapport(prisma, NOM, new Date(depart.getTime() + (jours + 1) * JOUR_MS));
      const p = r.comparaisons.find((c) => c.principale);
      console.log(`  ${jalon.padEnd(4)} ${p ? `D − A : ${points(p.ecart)} (de ${points(p.bas)} à ${points(p.haut)})` : "critère principal pas encore lisible"} · ${r.decisions.filter((x) => x.etat !== "inconnu" && x.etat !== "rien").map((x) => `${ETATS_DECISION[x.etat]} (${x.cle})`).join(", ") || "rien à signaler"}`);
      if (jours === 60 && p) {
        verifier("l’intervalle contient l’effet inventé", p.bas <= EFFETS.D && EFFETS.D <= p.haut, `vrai effet ${points(EFFETS.D)}`);
        verifier("les fiches sans relevé restent inconnues", r.groupes.every((g) => g.jalons.J60.inconnues > 0 || g.panel === 0));
      }
      dernier = enMarkdown(r);
    }
    if (typeof o.sortie === "string") { await writeFile(o.sortie, `> Répétition sur des données inventées : ce rapport montre le fonctionnement de l’outil, pas un résultat.\n\n${dernier}`); console.log(`  rapport écrit dans ${o.sortie}`); }
    dire("  rapports établis");

    if (o.garder) { console.log("\nEssai laissé en cours."); return; }
    console.log("\n5. Arrêt et retour arrière");
    await arreterEssai(prisma, NOM, "fin de la répétition");
    const retour = await reconstruire(prisma);
    await recalculerAnnuaire(prisma);
    const apres = await lireEtat();
    dire(`  ${nombre(retour.modifiees)} fiches rendues à la page complète`);
    verifier("chaque fiche a retrouvé son contenu et ses liens", [...avant].every(([k, e]) => apres.get(k)?.empreinte === e.empreinte && apres.get(k)?.liee === true && apres.get(k)?.indexable));
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
  console.log(`\n${defauts ? `${defauts} défaut(s)` : "Répétition réussie"} en ${duree(Date.now() - debut)}.`);
}

main().then(() => { if (defauts) process.exitCode = 1; }, (e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
