/**
 * Les pages de l'annuaire, appelées comme le serveur les appelle.
 *
 * On vérifie ce qu'un robot reçoit : le bon code de réponse, une adresse de
 * référence par page, et de vrais liens qui mènent à chaque fiche sans script.
 */
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

type Args = { params: Promise<Record<string, string>>; searchParams: Promise<Record<string, string>> };
type Module = { default: (a: Args) => Promise<ReactNode>; generateMetadata?: (a: Args) => Promise<Metadata>; metadata?: Metadata };
type Reponse = { status: number; vers: string | null; html: string; meta: Metadata | null };

let base: BaseEssai;
let pages: Record<"secteur" | "boutiques" | "departement" | "commune", Module>;
let rendre: (n: ReactNode) => Promise<string>;
const LE = new Date("2026-12-20T03:00:00Z");

before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
  process.env.APP_URL = "https://recours-france.fr";
  process.env.REGLE_INDEXATION = "services";
  const { renderToPipeableStream } = await import("react-dom/server");
  rendre = (n) => new Promise((ok, non) => {
    let html = "";
    const sortie = new Writable({ write(m: Buffer, _e, fin) { html += m.toString(); fin(); }, final(fin) { ok(html); fin(); } });
    const flux = renderToPipeableStream(n, { onAllReady: () => flux.pipe(sortie), onError: non });
  });
  // Chaque page attend ses propres segments ; `aller` les lui donne tous.
  pages = {
    secteur: await import("../src/app/annuaire/[secteur]/page"),
    boutiques: await import("../src/app/annuaire/[secteur]/boutiques-en-ligne/page"),
    departement: await import("../src/app/annuaire/[secteur]/[departement]/page"),
    commune: await import("../src/app/annuaire/[secteur]/[departement]/[commune]/page"),
  } as unknown as typeof pages;
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "SelectionFiches", "RetraitDiffusion", "CompteurAnnuaire", "Entreprise", "Boutique" CASCADE`));

/** Aller à une adresse. L'adresse choisit la page, comme le ferait le serveur. */
async function aller(adresse: string): Promise<Reponse> {
  const u = new URL(adresse, "http://essai.local");
  const [, , secteur, deuxieme, commune] = u.pathname.split("/");
  const [m, params] = !deuxieme ? [pages.secteur, { secteur }] : deuxieme === "boutiques-en-ligne" ? [pages.boutiques, { secteur }] : commune ? [pages.commune, { secteur, departement: deuxieme, commune }] : [pages.departement, { secteur, departement: deuxieme }];
  const args = (): Args => ({ params: Promise.resolve(params as Record<string, string>), searchParams: Promise.resolve(Object.fromEntries(u.searchParams)) });
  try {
    const html = await rendre(await m.default(args()));
    return { status: 200, vers: null, html, meta: await m.generateMetadata!(args()) };
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;")) return { status: Number(digest.split(";")[1]), vers: null, html: "", meta: null };
    if (digest.startsWith("NEXT_REDIRECT;")) return { status: Number(digest.split(";")[3]), vers: digest.split(";")[2], html: "", meta: null };
    throw e;
  }
}

type Lien = { href: string; rel: string };
const liens = (html: string): Lien[] => [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => ({ href: (m[1].match(/href="([^"]*)"/)?.[1] ?? "").replace(/&amp;/g, "&"), rel: m[1].match(/rel="([^"]*)"/)?.[1] ?? "" }));
const suivis = (html: string) => liens(html).filter((l) => !l.rel.includes("nofollow")).map((l) => l.href);
const fiches = (html: string) => suivis(html).filter((h) => /^\/(entreprises|boutiques)\/./.test(h));

async function documenter(n: number, lieu: (i: number) => { departement: string; communeSlug: string; commune: string | null }, type: "ENTREPRISE" | "BOUTIQUE" = "ENTREPRISE", depart = 1) {
  const { anneauDe, partitionDe } = await import("../src/lib/publication/commun");
  await base.prisma.fichePublique.createMany({
    data: Array.from({ length: n }, (_, k) => {
      const i = k + depart;
      const cle = type === "ENTREPRISE" ? siren(i) : `site-${i}.fr`;
      const libelle = `Maison ${String((i * 7919) % 9973).padStart(4, "0")}`;
      return {
        type, cle, chemin: type === "ENTREPRISE" ? `/entreprises/x-${cle}` : `/boutiques/site-${i}-fr`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [],
        secteur: "automobile", ...lieu(i), libelle, libelleTri: libelle.toLowerCase(), anneau: anneauDe(`${type}:${cle}`), partition: partitionDe(`${type}:${cle}`), empreinte: "x", modifieeLe: LE,
      };
    }),
  });
}
const recenser = (de: number, n: number, lieu: { departement: string; communeSlug: string; commune: string }) => base.prisma.entreprise.createMany({
  data: Array.from({ length: n }, (_, k) => ({ siren: siren(de + k), slug: `x-${siren(de + k)}`, denomination: `SOCIETE ${de + k}`, etatAdministratif: "ACTIVE" as const, secteur: "automobile", ...lieu })),
});
const calculer = async () => (await import("../src/lib/publication/annuaire")).recalculerAnnuaire(base.prisma, { politique: "services", maintenant: LE });

const DEPT = "/annuaire/automobile/13-bouches-du-rhone";
const MARSEILLE = { departement: "13", communeSlug: "marseille", commune: "Marseille" };

test("les seize secteurs répondent, même avant le premier calcul de nuit", async () => {
  const { SECTEURS } = await import("../src/lib/maillage");
  assert.equal(SECTEURS.length, 16);
  for (const s of SECTEURS) assert.equal((await aller(`/annuaire/${s.code}`)).status, 200, s.code);
  assert.equal((await aller("/annuaire/secteur-inventé")).status, 404);
});

test("un numéro de page : le premier renvoie à l’adresse nue, un mauvais n’existe pas", async () => {
  await documenter(230, () => MARSEILLE);
  await calculer();
  assert.deepEqual(await aller(`${DEPT}?page=1`), { status: 308, vers: DEPT, html: "", meta: null });
  for (const p of ["0", "-1", "01", "2.0", "abc", "", "1e1", "+2", "4", "9999", "99999999999999999999"]) assert.equal((await aller(`${DEPT}?page=${encodeURIComponent(p)}`)).status, 404, `« ${p} »`);
  for (const p of [2, 3]) assert.equal((await aller(`${DEPT}?page=${p}`)).status, 200);
});

test("une adresse mal écrite renvoie vers la bonne, sans perdre la page", async () => {
  await documenter(130, () => MARSEILLE);
  await recenser(1, 3, { departement: "13", communeSlug: "marseille", commune: "MARSEILLE" });
  await calculer();
  const cas: [string, number, string | null][] = [
    ["/annuaire/Automobile", 308, "/annuaire/automobile"],
    ["/annuaire/automobile/13-bouches-du-rh%C3%B4ne?page=2", 308, `${DEPT}?page=2`],
    ["/annuaire/automobile/13", 308, DEPT],
    ["/annuaire/automobile/13-nimporte-quoi/marseille", 308, `${DEPT}/marseille`],
    [`${DEPT}/Marseille?page=2`, 308, `${DEPT}/marseille?page=2`],
    ["/annuaire/automobile/99-ailleurs", 404, null],
    [`${DEPT}/nulle-part`, 404, null],
    [`${DEPT}/%E0%A4%A`, 404, null],
  ];
  for (const [adresse, status, vers] of cas) {
    const r = await aller(adresse);
    assert.deepEqual([r.status, r.vers], [status, vers], adresse);
  }
});

test("de lien en lien, chaque fiche d’un grand département est atteinte une fois et une seule", async () => {
  const communes = ["aix-en-provence", "arles", "aubagne", "marseille"];
  await documenter(1_234, (i) => ({ departement: "13", communeSlug: communes[i % 4], commune: communes[i % 4] }));
  await calculer();
  const vues: string[] = [];
  const canoniques = new Set<string>();
  let [adresse, tours] = [DEPT, 0];
  const pas = new Map<string, number>();
  for (; adresse; tours++) {
    assert.ok(tours < 20, "la suite des pages doit finir");
    const r = await aller(adresse);
    assert.equal(r.status, 200, adresse);
    vues.push(...fiches(r.html));
    const canonique = String(r.meta!.alternates!.canonical);
    assert.equal(canonique, `https://recours-france.fr${adresse}`, "chaque page est sa propre référence");
    canoniques.add(canonique);
    assert.deepEqual(r.meta!.robots, { index: true, follow: true }, "la page 12 se propose comme la première");
    for (const l of suivis(r.html).filter((h) => h === DEPT || h.startsWith(`${DEPT}?page=`))) if (!pas.has(l)) pas.set(l, tours + 1);
    if (tours) assert.ok(suivis(r.html).includes(DEPT), "un retour vers la première page");
    adresse = r.html.match(/<a[^>]*rel="next"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*rel="next"/)?.slice(1).find(Boolean) ?? "";
  }
  assert.equal(tours, 13);
  assert.equal(canoniques.size, 13);
  assert.equal(vues.length, 1_234);
  assert.equal(new Set(vues).size, 1_234, "ni trou, ni doublon");
  const premiere = await aller(DEPT);
  assert.ok(suivis(premiere.html).includes(`${DEPT}?page=13`), "la dernière page est à un lien de la première");
  // Du premier numéro au plus éloigné : trois liens au plus, sans parcourir la suite une à une.
  const profondeur = new Map([[DEPT, 0]]);
  for (const file = [DEPT]; file.length;) {
    const ici = file.shift()!;
    for (const l of suivis((await aller(ici)).html)) if (l.startsWith(`${DEPT}?page=`) && !profondeur.has(l)) { profondeur.set(l, profondeur.get(ici)! + 1); file.push(l); }
  }
  assert.equal(profondeur.size, 13);
  assert.ok(Math.max(...profondeur.values()) <= 3, `jusqu’à ${Math.max(...profondeur.values())} liens`);
});

test("ce qu’aucun département ne liste a sa place : sièges hors de France, boutiques", async () => {
  await documenter(120, () => ({ departement: "", communeSlug: "", commune: "Genève" }));
  await documenter(150, () => ({ departement: "", communeSlug: "", commune: null }), "BOUTIQUE");
  await calculer();
  const lire = async (chemin: string) => (await Promise.all([chemin, `${chemin}?page=2`].map(aller))).flatMap((r) => fiches(r.html));
  assert.equal(new Set(await lire("/annuaire/automobile")).size, 120);
  assert.equal(new Set(await lire("/annuaire/automobile/boutiques-en-ligne")).size, 150);
  const secteur = await aller("/annuaire/automobile");
  assert.ok(suivis(secteur.html).includes("/annuaire/automobile/boutiques-en-ligne"));
  assert.equal((await aller("/annuaire/energie/boutiques-en-ligne")).status, 404, "une liste vide n’est pas une page");
});

test("une commune sans fiche documentée répond, hors de l’index, sans pousser personne vers des fiches vides", async () => {
  await recenser(1, 55, { departement: "62", communeSlug: "guines", commune: "GUINES" });
  await calculer();
  const guines = await aller("/annuaire/automobile/62-pas-de-calais/guines");
  assert.deepEqual([guines.status, guines.meta!.robots], [200, { index: false, follow: true }]);
  assert.equal(fiches(guines.html).length, 0);
  assert.equal(liens(guines.html).filter((l) => l.href.startsWith("/entreprises/x-") && l.rel.includes("nofollow")).length, 40);
  const dept = await aller("/annuaire/automobile/62-pas-de-calais");
  assert.equal(dept.status, 200);
  assert.ok(!suivis(dept.html).some((h) => h.endsWith("/guines")), "le département ne renvoie pas vers une liste vide");
  assert.equal((await aller("/annuaire/automobile/2a-corse-du-sud")).status, 404, "aucune société : aucune page");
});

test("une fiche retirée quitte la liste à l’instant, et la liste ne se décale pas deux fois", async () => {
  await documenter(101, () => MARSEILLE);
  await recenser(1, 101, { departement: "13", communeSlug: "marseille", commune: "MARSEILLE" });
  await calculer();
  assert.equal((await aller(`${DEPT}?page=2`)).status, 200);
  const { retirer } = await import("../src/lib/faits/retraits");
  await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(5), origine: "OPPOSITION", motif: "essai" });
  const restantes = fiches((await aller(DEPT)).html);
  assert.equal(new Set(restantes).size, 100);
  assert.ok(!restantes.includes(`/entreprises/x-${siren(5)}`));
  assert.equal((await aller(`${DEPT}?page=2`)).status, 404);
});

test("chaque page fixe du plan de site se désigne elle-même comme référence", async () => {
  const { PAGES_FIXES } = await import("../src/lib/publication/plan");
  for (const chemin of PAGES_FIXES) {
    const m = (await import(`../src/app${chemin === "/" ? "" : chemin}/page`)) as Module;
    const meta = m.metadata ?? (await m.generateMetadata!({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
    assert.equal(new URL(String(meta.alternates?.canonical ?? "/absente"), "https://recours-france.fr").pathname, chemin);
    assert.ok(!meta.robots || (meta.robots as { index?: boolean }).index !== false, `${chemin} est dans le plan : elle ne peut pas être écartée de l’index`);
  }
});
