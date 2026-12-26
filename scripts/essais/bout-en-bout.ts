/**
 * La démonstration de bout en bout.
 *
 * Une base vide reçoit des fichiers d'essai par la vraie chaîne. Une semaine
 * passe sans nouvelle. Puis une journée de nouveautés arrive : un site change de
 * vendeur, des comptes sont déposés en retard, deux sociétés fermées par erreur
 * sont rouvertes. On ouvre toutes les pages publiques avant et après, et l'on
 * vérifie que seul le nécessaire a bougé : pages, listes, plan de site, cache.
 *
 * Rien ne sort de la machine : les sources sont des fichiers fabriqués, les
 * sites visités sont servis sur place, et aucun nom n'est réel.
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { jourLong, versJour } from "../../src/lib/dates";
import { nuit } from "../../src/lib/nuit";
import { decisionEnClair, lignesDe } from "../../src/lib/publication/expliquer";
import { lireFiche } from "../../src/lib/publication/lire";
import { toucherTout } from "../../src/lib/publication/reconstruire";
import { annuler } from "../../src/lib/publication/versions";
import { comparerPublic, identiques, liensVoisins, photographierPublic, type Ecart, type EtatPublic } from "./etat-public";
import { proposee, type PageOuverte } from "./pages";
import { appliquerSecondFlux, fermerParErreur, REPRISE, SITE_VENDU } from "./second-flux";
import { poserVitrine, S } from "./vitrine";

export type Controle = { quoi: string; ok: boolean; detail: string };
type Options = { maintenant?: Date; /** Dossier où garder les pages avant et après. */ sortie?: string | null; dire?: (texte: string) => void };

const CACHEE = /^\/(entreprises|boutiques)\/[^/?]+$/;
const LISTE = /^\/annuaire(\/|$)|^\/boutiques(\?|$)|^\/entreprises(\?|$)/;
const nf = (n: number) => n.toLocaleString("fr-FR");
const moins = (a: string[], b: Iterable<string>): string[] => { const s = new Set(b); return a.filter((x) => !s.has(x)); };
/** Le texte que lit une personne, espaces insécables ramenés à des espaces. */
export const texteDe = (html: string): string => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[\s\u00a0\u202f]+/g, " ").trim();

export async function viderBase(p: PrismaClient): Promise<void> {
  const tables = await p.$queryRawUnsafe<{ nom: string }[]>(`SELECT format('%I', tablename) AS nom FROM pg_tables WHERE schemaname = 'public'`);
  await p.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => t.nom).join(", ")} CASCADE`);
}

export async function demontrer(prisma: PrismaClient, { maintenant = new Date(), sortie = null, dire = () => undefined }: Options = {}): Promise<Controle[]> {
  const controles: Controle[] = [];
  const verifier = (quoi: string, ok: boolean, detail = "") => { controles.push({ quoi, ok, detail }); dire(`  ${ok ? "✓" : "✗"} ${quoi}${detail ? ` : ${detail}` : ""}`); };
  const titre = (t: string) => dire(`\n${t}\n${"─".repeat(t.length)}`);
  const depuis = new Date(maintenant.getTime() - 7 * 86_400_000);
  // Les étapes qui vont chercher dehors sont remplacées par des fichiers d'essai.
  const passerLaNuit = async (jour: Date) => { const b = await nuit(prisma, { sans: ["collecte", "robot", "mesure"], maintenant: jour }); const echecs = b.etapes.filter((e) => e.etat === "ECHEC"); if (echecs.length) throw new Error(echecs.map((e) => `${e.nom} : ${e.motif}`).join(" ; ")); };
  const chemin = async (type: "ENTREPRISE" | "BOUTIQUE", cle: string): Promise<string> => (type === "ENTREPRISE" ? `/entreprises/${(await prisma.entreprise.findUniqueOrThrow({ where: { siren: cle }, select: { slug: true } })).slug}` : `/boutiques/${(await prisma.boutique.findUniqueOrThrow({ where: { domaine: cle }, select: { slug: true } })).slug}`);
  const versions = async () => new Map((await prisma.fichePublique.findMany({ select: { chemin: true, numero: true, modifieeLe: true, revoirLe: true } })).map((f) => [f.chemin, f]));

  // ── 1 ────────────────────────────────────────────────────────────────────
  titre(`1. Une base d’essai, le ${jourLong(versJour(depuis))}`);
  await viderBase(prisma);
  await poserVitrine(prisma, depuis);
  await fermerParErreur(prisma, depuis);
  await passerLaNuit(depuis);
  const [toiture, droguerie] = [await chemin("ENTREPRISE", S.toiture), await chemin("BOUTIQUE", "droguerie-exemple.fr")];
  const depart = await photographierPublic(prisma, [toiture]);
  dire(`  ${nf(await prisma.entreprise.count())} sociétés, ${nf(await prisma.boutique.count())} boutiques ; ${nf(depart.pages.size)} pages ouvertes, ${nf(depart.plan.size)} adresses au plan de site.`);
  const erreurs = [...depart.pages].filter(([, p]) => p.status !== 200);
  verifier("toutes les pages publiques répondent", erreurs.length === 0, erreurs.length ? erreurs.map(([a, p]) => `${a} ${p.status}`).join(", ") : `${nf(depart.pages.size)} réponses 200`);
  verifier("chaque adresse du plan est ouverte, à sa place et proposée", [...depart.plan.keys()].every((a) => proposeeIci(a, depart.pages.get(a))), `${nf(depart.plan.size)} adresses`);
  verifier("une société déclarée fermée par erreur n’est pas proposée", !proposeeIci(toiture, depart.pages.get(toiture)) && !depart.plan.has(toiture), "Toiture et Isolation Exemple");
  verifier("sa boutique dit que le vendeur est fermé", /Entreprise fermée|a cessé|déclarée? (cessée|fermée)/i.test(texteDe(depart.pages.get(droguerie)?.html ?? "")), SITE("droguerie"));

  // ── 2 ────────────────────────────────────────────────────────────────────
  titre("2. Une semaine sans nouvelle : on recalcule tout quand même");
  const avantRelecture = await versions();
  await toucherTout(prisma, "relecture");
  await passerLaNuit(maintenant);
  const avant = await photographierPublic(prisma, [toiture]);
  const relues = comparerPublic(depart, avant);
  const annoncees = [...avantRelecture].filter(([, f]) => f.revoirLe && f.revoirLe <= maintenant).map(([c]) => c);
  const surprises = moins([...relues.changees, ...relues.apparues, ...relues.disparues, ...relues.planDates], annoncees).filter((c) => !LISTE.test(c) || annoncees.length === 0);
  verifier("aucune page ne change sans information nouvelle", surprises.length === 0, surprises.length ? surprises.join(", ") : annoncees.length ? `sauf ${annoncees.length} échéance(s) annoncée(s) d’avance` : `${nf(avant.pages.size)} pages identiques`);
  await prisma.purgeAttente.deleteMany();
  const listesProposees = async () => new Map((await prisma.fichePublique.findMany({ where: { type: "ANNUAIRE" }, select: { chemin: true, empreinte: true } })).map((l) => [l.chemin, l]));
  const listesAvant = await listesProposees();

  // ── 3 ────────────────────────────────────────────────────────────────────
  titre(`3. Les nouveautés du ${jourLong(versJour(maintenant))}`);
  const arrivages = await appliquerSecondFlux(prisma, maintenant);
  for (const l of arrivages.lots) dire(`  ${l.source} : ${l.lues} lignes, ${l.creees} créées, ${l.modifiees} modifiées`);
  dire(`  robot : ${SITE_VENDU} relu, ${arrivages.visite.canaux} contact(s), ${arrivages.visite.verifications} question(s) laissée(s) à une personne`);
  await passerLaNuit(maintenant);
  const [cedant, repreneur, duo] = [await chemin("ENTREPRISE", S.lilas), await chemin("ENTREPRISE", REPRISE), await chemin("ENTREPRISE", S.duo2)];
  const vendu = await chemin("BOUTIQUE", SITE_VENDU);
  const attendues = new Map([[vendu, "le site a changé de vendeur"], [cedant, "elle a vendu son activité"], [repreneur, "elle vient de la reprendre"], [duo, "des comptes déposés en retard"], [toiture, "rouverte par Sirene"], [droguerie, "son vendeur est rouvert"]]);
  const apres = await photographierPublic(prisma, [toiture]);

  // ── 4 ────────────────────────────────────────────────────────────────────
  titre("4. Seul le nécessaire a changé");
  const ecart = comparerPublic(avant, apres);
  const bouge = [...ecart.changees, ...ecart.apparues, ...ecart.disparues];
  const fiches = bouge.filter((c) => CACHEE.test(c));
  for (const [c, raison] of attendues) dire(`  ${fiches.includes(c) ? "→" : " "} ${c} (${raison})`);
  verifier("les fiches concernées ont changé, et elles seules", moins(fiches, attendues.keys()).length === 0 && moins([...attendues.keys()], fiches).length === 0, dit(fiches, [...attendues.keys()]));
  const touchees = await prisma.entreprise.findMany({ where: { siren: { in: [S.lilas, REPRISE, S.duo2, S.toiture, S.droguerie] } }, select: { secteur: true, departement: true } });
  const listes = bouge.filter((c) => !CACHEE.test(c));
  const etrangeres = listes.filter((c) => !listeConcernee(c, touchees));
  verifier("les listes modifiées parlent toutes du même métier ou du même lieu", etrangeres.length === 0, etrangeres.length ? etrangeres.join(", ") : `${listes.length} sur ${[...apres.pages.keys()].filter((c) => !CACHEE.test(c)).length}`);
  const voisinage = ecart.voisines.filter((c) => { const [a, b] = [liensVoisins(avant.pages.get(c)), liensVoisins(apres.pages.get(c))]; return ![...moins(b, a), ...moins(a, b)].some((x) => attendues.has(x) || attendues.has(x.split("?")[0])); });
  verifier("ailleurs, seuls des liens vers ces fiches ont bougé", voisinage.length === 0, voisinage.length ? voisinage.join(", ") : `${ecart.voisines.length} pages, au texte inchangé`);
  verifier("le plan de site n’annonce que des pages qui ont changé", moins([...ecart.planDates, ...ecart.planAjoutees, ...ecart.planRetirees], bouge).length === 0, `${ecart.planAjoutees.length} ajoutées, ${ecart.planRetirees.length} retirées, ${ecart.planDates.length} dates avancées, ${apres.plan.size - ecart.planAjoutees.length - ecart.planDates.length} inchangées`);
  // Un nombre de sociétés qui bouge dans un menu ne date pas une page : seules comptent les fiches qu'elle liste.
  const contenances = await listesProposees();
  const garnies = [...contenances].filter(([c, l]) => listesAvant.has(c) && listesAvant.get(c)!.empreinte !== l.empreinte).map(([c]) => c);
  const muettes = [...fiches, ...garnies].filter((c) => avant.plan.has(c) && apres.plan.has(c) && avant.plan.get(c) === apres.plan.get(c));
  verifier("et il annonce chaque fiche et chaque liste modifiées", muettes.length === 0, muettes.length ? muettes.join(", ") : `${fiches.length} fiches et ${garnies.length} listes`);
  const aEffacer = (await prisma.purgeAttente.findMany({ select: { chemin: true } })).map((p) => p.chemin);
  verifier("le cache oublie ces fiches, et rien d’autre", moins(fiches, aEffacer).length === 0 && moins(aEffacer, fiches).length === 0, dit(aEffacer, fiches));
  verifier("une fiche exclue par erreur redevient proposée d’elle-même", proposeeIci(toiture, apres.pages.get(toiture)) && apres.plan.has(toiture), "Toiture et Isolation Exemple");
  verifier("et sa boutique n’affiche plus la fermeture", !/Entreprise fermée/i.test(texteDe(apres.pages.get(droguerie)?.html ?? "")), SITE("droguerie"));

  // ── 5 ────────────────────────────────────────────────────────────────────
  titre("5. De la source à la décision");
  const exemples: { fiche: ["ENTREPRISE" | "BOUTIQUE", string]; montre: { bloc: string; dans: RegExp }[] }[] = [
    { fiche: ["BOUTIQUE", SITE_VENDU], montre: [{ bloc: "Événement important", dans: /LILAS REPRISE EXEMPLE vend sur .+? Avant cette date, c’était MAISON DES LILAS EXEMPLE/i }, { bloc: "Vendeur", dans: /000 001 305/ }, { bloc: "Ancien exploitant", dans: /MAISON DES LILAS EXEMPLE/i }] },
    { fiche: ["ENTREPRISE", S.duo2], montre: [{ bloc: "Finances", dans: new RegExp(`Dépôt confirmé pour l’exercice ${maintenant.getUTCFullYear() - 2}, montants indisponibles`) }] },
    { fiche: ["ENTREPRISE", S.toiture], montre: [{ bloc: "Qualification", dans: /Isolation des combles perdus/ }] },
  ];
  for (const { fiche: [type, cle], montre } of exemples) {
    const f = (await (type === "ENTREPRISE" ? lireFiche(prisma, "ENTREPRISE", cle, maintenant) : lireFiche(prisma, "BOUTIQUE", cle, maintenant)))!;
    const page = apres.pages.get(f.contenu.chemin);
    const lu = texteDe(page?.html ?? "");
    dire(`\n  ${f.contenu.nom} — ${f.contenu.chemin}`);
    const lignes = lignesDe(f.contenu);
    for (const m of montre) {
      const l = lignes.find((x) => x.bloc === m.bloc);
      dire(`    source           ${l?.source ?? "—"}${l?.url ? ` · ${l.url}` : ""}\n    preuve           ${l?.preuve ?? "—"}${l?.le ? `, ${l.le}` : ""}\n    valeur retenue   ${l?.valeur ?? "—"}\n    bloc visible     ${m.bloc}`);
      verifier(`« ${m.bloc} » se lit sur la page`, Boolean(l) && m.dans.test(lu), l?.valeur.slice(0, 110) ?? "ligne absente");
    }
    for (const d of decisionEnClair(f.decision)) dire(`    décision SEO     ${d}`);
    verifier("la page, la décision et le plan de site disent la même chose", f.decision.robots.index === proposee(page?.meta ?? null) && f.decision.robots.index === apres.plan.has(f.contenu.chemin), f.decision.robots.index ? "proposée partout" : "consultable partout");
  }

  // ── 6 ────────────────────────────────────────────────────────────────────
  titre("6. Le même lot rejoué deux fois");
  const numeros = await versions();
  for (let i = 0; i < 2; i++) { await appliquerSecondFlux(prisma, maintenant, { forcer: true }); await passerLaNuit(maintenant); }
  const rejoue = await photographierPublic(prisma, [toiture]);
  const difference = comparerPublic(apres, rejoue);
  verifier("mêmes pages, même plan de site, mêmes dates", identiques(difference), identiques(difference) ? `${nf(rejoue.pages.size)} pages` : resumer(difference));
  const renumerotees = [...(await versions())].filter(([c, f]) => numeros.get(c)?.numero !== f.numero || numeros.get(c)?.modifieeLe.getTime() !== f.modifieeLe.getTime()).map(([c]) => c);
  verifier("aucune fiche renumérotée ni redatée", renumerotees.length === 0, renumerotees.join(", "));

  // ── 7 ────────────────────────────────────────────────────────────────────
  titre("7. Revenir en arrière, puis repartir");
  const publication = await prisma.publication.findFirstOrThrow({ where: { etat: "ACTIVE" }, orderBy: { activeeLe: "desc" } });
  const { restaurees, effacees } = await annuler(prisma, publication.id);
  await nuit(prisma, { seulement: ["compteurs", "plan"], maintenant });
  const retour = await photographierPublic(prisma, [toiture, repreneur]);
  const reste = comparerPublic(avant, retour);
  const nouvelles = [toiture, repreneur];
  const differentes = moins([...reste.changees, ...reste.disparues].filter((c) => CACHEE.test(c)), nouvelles);
  verifier("chaque fiche déjà en ligne retrouve sa version de la veille, avec sa date", differentes.length === 0 && restaurees === attendues.size - nouvelles.length, differentes.length ? differentes.join(", ") : `${restaurees} fiches rétablies`);
  // Les faits restent en base : une fiche toute neuve se consulte encore, mais Google ne la voit plus.
  verifier("celles qui venaient d’entrer ne sont plus proposées nulle part", nouvelles.every((c) => !proposeeIci(c, retour.pages.get(c)) && !retour.plan.has(c)), `${effacees} fiches`);
  const fichesDuPlan = (e: EtatPublic) => [...e.plan].filter(([c]) => CACHEE.test(c)).map(([c, d]) => `${c} ${d}`).sort().join("\n");
  verifier("le plan de site propose les fiches et les dates de la veille", fichesDuPlan(avant) === fichesDuPlan(retour), `${retour.plan.size} adresses`);
  for (const [c] of attendues) await prisma.ficheTouchee.createMany({ data: [c.startsWith("/boutiques") ? { type: "BOUTIQUE" as const, cle: c === vendu ? SITE_VENDU : "droguerie-exemple.fr", raison: "retour" } : { type: "ENTREPRISE" as const, cle: c.slice(-9), raison: "retour" }], skipDuplicates: true });
  await passerLaNuit(maintenant);
  const refait = comparerPublic(apres, await photographierPublic(prisma, [toiture]));
  verifier("un nouveau calcul redonne l’état du jour", identiques(refait), identiques(refait) ? "" : resumer(refait));

  if (sortie) { garder(sortie, { avant, apres }, [...attendues.keys(), "/annuaire", "/"], controles); dire(`\nPages avant et après, plan de site et contrôles : ${sortie}`); }
  const rates = controles.filter((c) => !c.ok).length;
  dire(`\n${rates ? `${rates} contrôle(s) en échec sur ${controles.length}.` : `${controles.length} contrôles, tous réussis.`}`);
  return controles;
}

const SITE = (nom: string) => `${nom}-exemple.fr`;
/** Servie, proposée aux moteurs, et désignée comme sa propre adresse de référence. */
function proposeeIci(adresse: string, p: PageOuverte | undefined): boolean {
  const canonique = String(p?.meta?.alternates?.canonical ?? "");
  return Boolean(p) && p!.status === 200 && proposee(p!.meta) && new URL(canonique || adresse, "http://essai.local").pathname === adresse;
}
const dit = (vues: string[], attendues: string[]): string => { const [trop, manque] = [moins(vues, attendues), moins(attendues, vues)]; return trop.length || manque.length ? [trop.length ? `en trop ${trop.join(", ")}` : "", manque.length ? `il manque ${manque.join(", ")}` : ""].filter(Boolean).join(" ; ") : `${vues.length} pages`; };
const resumer = (e: Ecart): string => Object.entries(e).filter(([, l]) => l.length).map(([k, l]) => `${k} ${(l as string[]).slice(0, 4).join(", ")}${l.length > 4 ? ` et ${l.length - 4} autres` : ""}`).join(" ; ");

/** Une liste suit une fiche si elle est générale, du même métier, ou du même lieu : elle y compte les autres métiers. */
function listeConcernee(adresse: string, touchees: { secteur: string | null; departement: string | null }[]): boolean {
  const [, racine, secteur, departement] = adresse.split("?")[0].split("/");
  if (racine !== "annuaire" || !secteur) return true;
  if (!departement || departement === "boutiques-en-ligne") return touchees.some((t) => t.secteur === secteur);
  return touchees.some((t) => t.departement !== null && departement.startsWith(`${t.departement.toLowerCase()}-`));
}

function garder(dossier: string, etats: Record<string, EtatPublic>, choisies: string[], controles: Controle[]): void {
  rmSync(dossier, { recursive: true, force: true });
  mkdirSync(dossier, { recursive: true });
  copyFileSync(path.resolve(__dirname, "../../src/app/globals.css"), path.join(dossier, "site.css"));
  for (const [nom, e] of Object.entries(etats)) {
    mkdirSync(path.join(dossier, nom, "plan"), { recursive: true });
    for (const c of choisies) { const p = e.pages.get(c); if (p?.status === 200) writeFileSync(path.join(dossier, nom, `${c.replace(/^\//, "").replace(/\//g, "_") || "accueil"}.html`), p.document.replace("</head>", `<link rel="stylesheet" href="../site.css"></head>`)); }
    for (const [f, xml] of e.xml) writeFileSync(path.join(dossier, nom, "plan", path.basename(f)), xml);
  }
  writeFileSync(path.join(dossier, "controles.json"), JSON.stringify(controles, null, 1));
}
