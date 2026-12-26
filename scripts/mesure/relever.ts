/**
 * Relevé des pages de référence : les cas réels du cahier des charges et un
 * exemplaire de chaque modèle de page, demandés sous trois identités.
 *
 *   npm run mesure:relever -- --base=http://localhost:3300 --sortie=docs/seo/releves/avant-pages.json
 *
 * Le même script, sur le même inventaire, sert avant et après les travaux :
 * c'est ce qui rend la comparaison honnête.
 *
 * À la fin, il compare : chacun reçoit-il la même page ? Avec `--navigateur`, il
 * ouvre aussi chaque adresse dans un vrai navigateur, au format d'un téléphone,
 * et vérifie que les scripts n'y changent rien d'important. Playwright n'est pas
 * une dépendance du projet : voir `scripts/essais/navigateur.ts`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { constater, IDENTITES, visiter, type Constat, type Identite } from "./visiteur";

const args = process.argv.slice(2);
const option = (nom: string) => args.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3);
const BASE = (option("base") ?? "http://localhost:3200").replace(/\/$/, "");
const SORTIE = option("sortie");

/** Chemins figés. Un cas ajouté doit rester : une régression se lit dans la durée. */
export const PAGES: { chemin: string; pourquoi: string }[] = [
  { chemin: "/", pourquoi: "accueil" },
  { chemin: "/entreprises/allopneus-327125878", pourquoi: "cas réel : dépôt affiché à zéro, motifs de chantier" },
  { chemin: "/boutiques/allopneus-com", pourquoi: "cas réel : boutique sans contact" },
  { chemin: "/entreprises/fnac-darty-055800296", pourquoi: "cas réel : SIREN commençant par zéro" },
  { chemin: "/entreprises/darty-grand-est-303376586", pourquoi: "cas réel : un dépôt ancien" },
  { chemin: "/entreprises/cdiscount-424059822", pourquoi: "cas réel : plusieurs exercices déjà affichés" },
  { chemin: "/entreprises/atlas-820829919", pourquoi: "cas réel : clics puis noindex" },
  { chemin: "/entreprises/capillum-850243015", pourquoi: "cas réel : clics puis noindex" },
  { chemin: "/entreprises/ygonnin-533188470", pourquoi: "cas réel : admissible en direct, absente de l'index" },
  { chemin: "/entreprises/design-appart-814669099", pourquoi: "cas réel : admissible en direct, absente de l'index" },
  { chemin: "/entreprises/ass-corps-prefect-hauts-fonct-minist-int-390136208", pourquoi: "cas réel : 5xx, association" },
  { chemin: "/annuaire", pourquoi: "racine de l'annuaire" },
  { chemin: "/annuaire/automobile", pourquoi: "secteur" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone", pourquoi: "secteur et département" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/marseille", pourquoi: "cas réel : 3 781 entreprises annoncées" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/aix-en-provence", pourquoi: "cas réel : Aix" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/aubagne", pourquoi: "cas réel : Aubagne" },
  { chemin: "/annuaire/autre/62-pas-de-calais/guines", pourquoi: "cas réel : 5xx puis noindex" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/marseille?page=1", pourquoi: "première page écrite avec son numéro" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/marseille?page=2", pourquoi: "deuxième page" },
  { chemin: "/annuaire/automobile/13-bouches-du-rhone/marseille?page=9999", pourquoi: "page hors limites" },
  { chemin: "/boutiques", pourquoi: "cas réel : quarante liens sans déclaration" },
  { chemin: "/entreprises", pourquoi: "recherche" },
  { chemin: "/entreprises?q=atelier&tri=nom&page=3", pourquoi: "recherche paramétrée" },
  { chemin: "/entreprises/ancien-nom-327125878", pourquoi: "ancien slug" },
  { chemin: "/entreprises/personne-111111111", pourquoi: "identifiant inconnu" },
  { chemin: "/entreprises/allopneus-327125878/dossiers", pourquoi: "sous-page des dossiers" },
  { chemin: "/entreprises/allopneus-327125878/dossiers?page=9999", pourquoi: "sous-page hors limites" },
  { chemin: "/boutiques/inconnue-example", pourquoi: "boutique inconnue" },
];

const NOMS: Identite[] = ["visiteur", "googlebot", "inspection"];

/** Ce qu'un moteur retient d'une page. Sa durée et son poids n'en font pas partie. */
const RETENU = ["statut", "redirections", "titre", "nbTitres", "titreDansHead", "canonique", "nbCanoniques", "canoniqueDansHead", "robots", "robotsDansHead", "xRobots", "noindex", "h1", "mots", "liens", "ldInvalides"] as const;
const ecarts = (a: Constat, b: Constat): string[] => RETENU.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k} : ${JSON.stringify(a[k])} puis ${JSON.stringify(b[k])}`);

/** La page une fois ses scripts exécutés, lue avec la même règle que le HTML reçu. */
async function apresScripts(lignes: Releve[]): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { chromium } = require("playwright");
  const nav = await chromium.launch();
  const differences: string[] = [];
  try {
    for (const identite of NOMS) {
      const contexte = await nav.newContext({ userAgent: IDENTITES[identite], viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: "fr-FR" });
      const page = await contexte.newPage();
      for (const l of lignes) {
        const recu = l.parIdentite[identite];
        if (recu.statut !== 200) continue;
        await page.goto(BASE + l.chemin, { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined); // une page qui bavarde n'arrête pas le relevé
        const { constat } = constater({ adresse: BASE + l.chemin, statut: recu.statut, redirections: recu.redirections, finale: page.url(), entetes: recu.xRobots ? { "x-robots-tag": recu.xRobots } : {}, type: "text/html", corps: await page.content(), octets: 0, ms: 0 });
        differences.push(...ecarts(recu, constat).map((x) => `${l.chemin} (${identite}) ${x}`));
      }
      await contexte.close();
    }
  } finally { await nav.close(); }
  return differences;
}

export type Releve = { chemin: string; pourquoi: string; parIdentite: Record<Identite, Constat>; liensFiches: number; liensFichesDistincts: number };

async function main() {
  const lignes: Releve[] = [];
  for (const p of PAGES) {
    const parIdentite = {} as Record<Identite, Constat>;
    let liensFiches = 0;
    let distincts = 0;
    for (const identite of NOMS) {
      const { constat, page } = constater(await visiter(BASE + p.chemin, identite));
      parIdentite[identite] = constat;
      if (identite === "googlebot" && page) {
        const fiches = page.liens.filter((l) => l.url && /\/(entreprises|boutiques)\/[^/?#]+$/.test(new URL(l.url).pathname)).map((l) => l.url!);
        liensFiches = fiches.length;
        distincts = new Set(fiches).size;
      }
    }
    lignes.push({ ...p, parIdentite, liensFiches, liensFichesDistincts: distincts });
  }

  const tableau = lignes.map((l) => {
    const g = l.parIdentite.googlebot;
    const i = l.parIdentite.inspection;
    return {
      chemin: l.chemin.slice(0, 62),
      statut: [...g.redirections.map((r) => r.statut), g.statut].join("→"),
      noindex: g.noindex ? "oui" : "non",
      "tête Googlebot": g.titre ? (g.titreDansHead && g.canoniqueDansHead && g.robotsDansHead ? "oui" : "NON") : "—",
      "tête inspection": i.titre ? (i.titreDansHead && i.canoniqueDansHead && i.robotsDansHead ? "oui" : "NON") : "—",
      canonique: g.canonique ? "oui" : "—",
      mots: g.mots,
      fiches: l.liensFichesDistincts,
    };
  });
  console.table(tableau);

  const dire = (quoi: string, differences: string[]) => console.log(differences.length ? `${quoi} : ${differences.length} écart(s)\n${differences.map((d) => `  ${d}`).join("\n")}` : `${quoi} : identiques.`);
  dire(`Visiteur, Googlebot et outil d’inspection, sur ${lignes.length} adresses`, lignes.flatMap((l) => (["googlebot", "inspection"] as const).flatMap((i) => ecarts(l.parIdentite.visiteur, l.parIdentite[i]).map((x) => `${l.chemin} (${i}) ${x}`))));
  if (args.includes("--navigateur")) dire(`Avant et après les scripts, sur ${lignes.filter((l) => l.parIdentite.visiteur.statut === 200).length} pages ouvertes au téléphone`, await apresScripts(lignes));

  if (SORTIE) {
    await mkdir(path.dirname(SORTIE), { recursive: true });
    await writeFile(SORTIE, JSON.stringify({ base: BASE, releveLe: new Date().toISOString(), pages: lignes }, null, 1) + "\n");
    console.log(`Relevé écrit dans ${SORTIE}`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
