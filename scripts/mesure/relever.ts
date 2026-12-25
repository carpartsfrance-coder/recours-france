/**
 * Relevé des pages de référence : les cas réels du cahier des charges et un
 * exemplaire de chaque modèle de page, demandés sous trois identités.
 *
 *   npm run mesure:relever -- --base=http://localhost:3300 --sortie=docs/seo/releves/avant-pages.json
 *
 * Le même script, sur le même inventaire, sert avant et après les travaux :
 * c'est ce qui rend la comparaison honnête.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { constater, visiter, type Constat, type Identite } from "./visiteur";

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

const IDENTITES: Identite[] = ["visiteur", "googlebot", "inspection"];

export type Releve = { chemin: string; pourquoi: string; parIdentite: Record<Identite, Constat>; liensFiches: number; liensFichesDistincts: number };

async function main() {
  const lignes: Releve[] = [];
  for (const p of PAGES) {
    const parIdentite = {} as Record<Identite, Constat>;
    let liensFiches = 0;
    let distincts = 0;
    for (const identite of IDENTITES) {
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

  if (SORTIE) {
    await mkdir(path.dirname(SORTIE), { recursive: true });
    await writeFile(SORTIE, JSON.stringify({ base: BASE, releveLe: new Date().toISOString(), pages: lignes }, null, 1) + "\n");
    console.log(`Relevé écrit dans ${SORTIE}`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
