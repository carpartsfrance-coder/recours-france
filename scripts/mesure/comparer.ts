/**
 * Les mêmes adresses, sur l'ancien site puis sur le nouveau.
 *
 *   npm run mesure:comparer -- --avant=http://localhost:3301 --apres=http://localhost:3311 [--sortie=releve.json]
 *
 * L'inventaire est celui de la base d'origine : toutes ses sociétés, toutes ses
 * boutiques. Chaque adresse est ouverte deux fois, comme le ferait Google, et l'on
 * compte ce qui a changé : réponses, noindex, adresses de référence, titres,
 * phrases inexactes, texte propre à chaque fiche. `DATABASE_URL` désigne la base du
 * nouveau site ; elle explique chaque sortie.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { regrouperDoublons, signature } from "../../src/lib/publication/doublons";
import { attribut, texteDe, textePrincipal, trouver, type PageHtml } from "../../src/lib/robot/html";
import { nombre, options } from "../collecte/garde";
import { exigerBaseLocale } from "../essais/base-locale";
import { constater, visiter } from "./visiteur";

type Fiche = { chemin: string; type: "société" | "boutique"; cle: string; noms: string[] };
type Lecture = { statut: number; noindex: boolean; canonique: string | null; titre: string | null; octets: number; ms: number; faux: string[]; phrases: string[] };
type Bilan = {
  statuts: Record<string, number>; proposees: number; titresEnDouble: number; octetsMedians: number; phrasesInexactes: Record<string, number>;
  motsPropresMedians: number; sansTextePropre: number; ressemblantes: number; ressemblantesSansChiffres: number;
};

/** Ce que l'ancien site affirmait sans l'avoir établi. Les phrases du nouveau sont vérifiées par les essais. */
const INEXACTES: { nom: string; motif: RegExp }[] = [
  { nom: "dit qu’aucun compte n’est déposé, sans avoir cherché", motif: /Aucun compte annuel au registre|Aucun dépôt au registre|Non déposé/ },
  { nom: "date une « vérification » du jour de la dernière visite", motif: /Fiche vérifiée|Dernière vérification/ },
  { nom: "annonce des avis, sans en avoir un seul", motif: /Avis sur .{1,80} : litiges|Avis, litiges et informations/ },
  { nom: "affirme une analyse manuelle qui n’a pas eu lieu", motif: /analyse manuelle des mentions légales/ },
];

const plat = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const mediane = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : 0);

/** Chaque ligne, sans le nom de la société, sa ville ni son numéro. Les montants et les dates restent : ce sont des faits. */
function neutre(ligne: string, noms: string[]): string {
  let t = plat(ligne);
  for (const n of noms) if (n.length > 2) t = t.split(n).join("@");
  return t.replace(/\s+/g, " ").trim();
}
const sansChiffres = (t: string) => t.replace(/\d[\d\s.,]*/g, "# ").replace(/\b(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/g, "#");

/** Le corps de la page, sans menus ni listes d'autres fiches : elles ne disent rien de celle-ci. */
const AILLEURS = /^(https?:\/\/[^/]+)?\/(entreprises|boutiques|annuaire)(\/|\?|$)/;
const propre = (page: PageHtml): string =>
  texteDe(trouver(page.racine, "main") ?? page.racine, (e) => ["nav", "header", "footer"].includes(e.tagName) || (e.tagName === "a" && AILLEURS.test(attribut(e, "href") ?? "")));

async function lire(site: string, f: Fiche): Promise<Lecture> {
  const v = await visiter(site + f.chemin, "googlebot");
  const { constat, page } = constater(v);
  const texte = page ? textePrincipal(page) : "";
  return {
    statut: constat.statut, noindex: constat.noindex, titre: constat.titre, octets: constat.octets, ms: constat.ms,
    canonique: constat.canonique ? new URL(constat.canonique).pathname : null,
    faux: INEXACTES.filter((x) => x.motif.test(texte)).map((x) => x.nom),
    phrases: page ? propre(page).split("\n").map((l) => neutre(l, f.noms)).filter((l) => l.length > 3) : [],
  };
}

function resumer(fiches: Fiche[], lues: Map<string, Lecture>, type?: Fiche["type"]): Bilan {
  const siennes = fiches.filter((f) => !type || f.type === type);
  const l = siennes.map((f) => ({ f, l: lues.get(f.chemin)! }));
  const statuts: Record<string, number> = {};
  for (const x of l) statuts[x.l.statut] = (statuts[x.l.statut] ?? 0) + 1;
  const ouvertes = l.filter((x) => x.l.statut === 200);
  const proposees = ouvertes.filter((x) => !x.l.noindex);
  // Une phrase présente sur une fiche sur vingt ou davantage appartient au modèle, pas à la fiche.
  const vues = new Map<string, number>();
  for (const x of ouvertes) for (const p of new Set(x.l.phrases)) vues.set(p, (vues.get(p) ?? 0) + 1);
  const seuil = Math.max(3, ouvertes.length / 20);
  const decouper = (t: string) => t.split(/[^a-z0-9@#%€]+/).filter((m) => m && m !== "@");
  const propres = proposees.map((x) => ({ cle: x.f.chemin, texte: x.l.phrases.filter((p) => (vues.get(p) ?? 0) < seuil).join(" ") })).map((x) => ({ ...x, mots: decouper(x.texte) }));
  const pareilles = (l: { cle: string; mots: string[] }[]) => regrouperDoublons(l.filter((p) => p.mots.length >= 8).map((p) => ({ cle: p.cle, signature: signature(p.mots) }))).reduce((n, g) => n + g.length, 0);
  const titres = new Map<string, number>();
  for (const x of proposees) if (x.l.titre) titres.set(x.l.titre, (titres.get(x.l.titre) ?? 0) + 1);
  return {
    statuts, proposees: proposees.length,
    titresEnDouble: [...titres.values()].filter((n) => n > 1).reduce((a, b) => a + b, 0),
    octetsMedians: mediane(ouvertes.map((x) => x.l.octets)),
    phrasesInexactes: Object.fromEntries(INEXACTES.map((i) => [i.nom, ouvertes.filter((x) => x.l.faux.includes(i.nom)).length])),
    motsPropresMedians: mediane(propres.map((p) => p.mots.length)), sansTextePropre: propres.filter((p) => p.mots.length < 8).length,
    ressemblantes: pareilles(propres), ressemblantesSansChiffres: pareilles(propres.map((p) => ({ cle: p.cle, mots: decouper(sansChiffres(p.texte)) }))),
  };
}

async function main() {
  const { o } = options();
  if (typeof o.avant !== "string" || typeof o.apres !== "string") throw new Error("Indiquer --avant=http://localhost:PORT et --apres=http://localhost:PORT");
  exigerBaseLocale();
  const prisma = new PrismaClient();
  const societes = await prisma.$queryRawUnsafe<{ slug: string; siren: string; nom: string; commune: string | null }[]>(`SELECT slug, siren, denomination AS nom, commune FROM "Entreprise" ORDER BY siren`);
  const boutiques = await prisma.$queryRawUnsafe<{ slug: string; domaine: string; nom: string; vendeur: string | null; commune: string | null }[]>(
    `SELECT b.slug, b.domaine, b.nom, e.denomination AS vendeur, e.commune FROM "Boutique" b LEFT JOIN "Entreprise" e ON e.id = b."entrepriseId" ORDER BY b.domaine`);
  const enClair = (l: (string | null)[]) => [...new Set(l.filter((x): x is string => Boolean(x)).map(plat))].sort((a, b) => b.length - a.length);
  const fiches: Fiche[] = [
    ...societes.map((s): Fiche => ({ chemin: `/entreprises/${s.slug}`, type: "société", cle: s.siren, noms: enClair([s.nom, s.commune, s.siren, s.siren.replace(/(\d{3})(?=\d)/g, "$1 ")]) })),
    ...boutiques.map((b): Fiche => ({ chemin: `/boutiques/${b.slug}`, type: "boutique", cle: b.domaine, noms: enClair([b.nom, b.domaine, b.vendeur, b.commune]) })),
  ];
  console.log(`${nombre(societes.length)} sociétés et ${nombre(boutiques.length)} boutiques, sur les deux sites…`);

  const relever = async (site: string): Promise<Map<string, Lecture>> => {
    const lues = new Map<string, Lecture>();
    let rang = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (rang < fiches.length) { const f = fiches[rang++]; lues.set(f.chemin, await lire(site, f)); }
    }));
    return lues;
  };
  const avant = await relever(o.avant.replace(/\/$/, ""));
  const apres = await relever(o.apres.replace(/\/$/, ""));

  const proposee = (l: Lecture) => l.statut === 200 && !l.noindex;
  const motifs = new Map((await prisma.$queryRawUnsafe<{ type: string; cle: string; motifs: string[] }[]>(`SELECT type::text, cle, motifs FROM "FichePublique"`)).map((f) => [`${f.type}:${f.cle}`, f.motifs]));
  const pourquoi = new Map((await prisma.$queryRawUnsafe<{ siren: string; cj: string | null; etat: string }[]>(`SELECT siren, "categorieJuridique" AS cj, "etatAdministratif"::text AS etat FROM "Entreprise"`)).map((e) => [e.siren, e]));
  const vendeurs = new Map((await prisma.$queryRawUnsafe<{ domaine: string; siren: string | null }[]>(`SELECT b.domaine, e.siren FROM "Boutique" b LEFT JOIN "Entreprise" e ON e.id = b."entrepriseId"`)).map((b) => [b.domaine, b.siren]));
  const raison = (f: Fiche): string => {
    const e = pourquoi.get(f.type === "société" ? f.cle : vendeurs.get(f.cle) ?? "");
    if (e?.cj?.startsWith("7")) return "service public (mairie, école, administration)";
    if (e?.cj?.startsWith("65")) return "société civile, sans clientèle";
    if (e?.etat === "CESSEE") return "société fermée";
    return motifs.get(`${f.type === "société" ? "ENTREPRISE" : "BOUTIQUE"}:${f.cle}`)?.join(", ") || "autre";
  };
  const compter = (l: string[]) => Object.fromEntries([...l.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]));
  const changements = {
    entrees: fiches.filter((f) => !proposee(avant.get(f.chemin)!) && proposee(apres.get(f.chemin)!)).map((f) => f.chemin),
    sorties: compter(fiches.filter((f) => proposee(avant.get(f.chemin)!) && !proposee(apres.get(f.chemin)!)).map(raison)),
    gardees: fiches.filter((f) => proposee(avant.get(f.chemin)!) && proposee(apres.get(f.chemin)!)).length,
    gardeesPourLeMoment: fiches.filter((f) => proposee(apres.get(f.chemin)!) && motifs.get(`${f.type === "société" ? "ENTREPRISE" : "BOUTIQUE"}:${f.cle}`)?.includes("sursis")).length,
    canoniquesChangees: fiches.filter((f) => { const [a, b] = [avant.get(f.chemin)!, apres.get(f.chemin)!]; return a.canonique && b.canonique && a.canonique !== b.canonique; }).map((f) => f.chemin),
    reponsesChangees: compter(fiches.flatMap((f) => { const [a, b] = [avant.get(f.chemin)!, apres.get(f.chemin)!]; return a.statut === b.statut ? [] : [`${a.statut} → ${b.statut}`]; })),
  };
  const releve = {
    faitLe: new Date().toISOString(), inventaire: { societes: societes.length, boutiques: boutiques.length },
    societes: { avant: resumer(fiches, avant, "société"), apres: resumer(fiches, apres, "société") },
    boutiques: { avant: resumer(fiches, avant, "boutique"), apres: resumer(fiches, apres, "boutique") },
    changements: { ...changements, entrees: { nombre: changements.entrees.length, exemples: changements.entrees.slice(0, 10) }, canoniquesChangees: { nombre: changements.canoniquesChangees.length, exemples: changements.canoniquesChangees.slice(0, 10) } },
  };
  await prisma.$disconnect();
  console.log(JSON.stringify(releve, null, 1));
  if (typeof o.sortie === "string") {
    await mkdir(path.dirname(path.resolve(o.sortie)), { recursive: true });
    await writeFile(o.sortie, `${JSON.stringify(releve, null, 1)}\n`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
