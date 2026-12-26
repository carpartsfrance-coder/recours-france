/**
 * robots.txt, selon la norme (RFC 9309).
 *
 * L'ancienne lecture ignorait les autorisations, les jokers et la longueur des
 * règles : « Disallow: / » suivi de « Allow: /mentions-legales » fermait tout,
 * et « Disallow: /*?tri= » n'interdisait rien. Ici, la règle la plus longue
 * l'emporte, et à longueur égale l'autorisation.
 *
 * Un site qui répond par une erreur de serveur est tenu pour fermé jusqu'au
 * prochain passage. Un site qui refuse de montrer son robots.txt aussi : la
 * norme l'autoriserait, la politesse non.
 */
export const AGENT = "RecoursFranceBot";
/** L'ancien nom du robot : un refus qui le vise vaut toujours. */
const JETONS = ["recoursfrancebot", "recoursfrance"];

export type Regles = {
  etat: "LU" | "ABSENT" | "REFUSE" | "INJOIGNABLE";
  autorise(chemin: string): boolean;
  /** Attente demandée entre deux pages, en millisecondes. */
  delaiMs: number | null;
};

type Regle = { motif: string; permet: boolean };

const TOUT_OUVERT = () => true;
const TOUT_FERME = () => false;

function normaliser(chemin: string): string {
  // « %7E » et « ~ » désignent la même page.
  return chemin.replace(/%[0-9a-f]{2}/gi, (h) => {
    const c = String.fromCharCode(parseInt(h.slice(1), 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : h.toUpperCase();
  });
}

/** Comparaison avec jokers, sans expression régulière : le motif vient d'un tiers. */
export function correspond(motif: string, chemin: string): boolean {
  const ancre = motif.endsWith("$");
  const parties = (ancre ? motif.slice(0, -1) : motif).split("*");
  if (!chemin.startsWith(parties[0])) return false;
  let i = parties[0].length;
  for (let k = 1; k < parties.length; k++) {
    if (k === parties.length - 1 && ancre) return chemin.length - parties[k].length >= i && chemin.endsWith(parties[k]);
    const j = chemin.indexOf(parties[k], i);
    if (j < 0) return false;
    i = j + parties[k].length;
  }
  return !ancre || i === chemin.length;
}

export function lireRobots(texte: string): Regles {
  const groupes: { agents: string[]; regles: Regle[]; delai: number | null }[] = [];
  let courant: (typeof groupes)[number] | null = null;
  let suiteAgents = false;
  for (const brute of texte.slice(0, 512_000).split(/\r\n|\r|\n/)) {
    const ligne = brute.replace(/^\uFEFF/, "").split("#")[0].trim();
    const deux = ligne.indexOf(":");
    if (deux < 0) continue;
    const cle = ligne.slice(0, deux).trim().toLowerCase();
    const valeur = ligne.slice(deux + 1).trim();
    if (cle === "user-agent") {
      if (!courant || !suiteAgents) groupes.push((courant = { agents: [], regles: [], delai: null }));
      courant.agents.push(valeur.toLowerCase().split(/[\s/]/)[0]);
      suiteAgents = true;
      continue;
    }
    if (cle !== "allow" && cle !== "disallow" && cle !== "crawl-delay") continue;
    suiteAgents = false;
    if (!courant) continue;
    if (cle === "crawl-delay") {
      const s = Number(valeur.replace(",", "."));
      if (Number.isFinite(s) && s >= 0) courant.delai = s * 1000;
    } else if (valeur) courant.regles.push({ motif: normaliser(valeur), permet: cle === "allow" });
  }
  const pour = (jetons: string[]) => groupes.filter((g) => g.agents.some((a) => jetons.includes(a)));
  const miens = pour(JETONS);
  const retenus = miens.length ? miens : pour(["*"]);
  const regles = retenus.flatMap((g) => g.regles);
  const delais = retenus.map((g) => g.delai).filter((d): d is number => d !== null);
  return {
    etat: "LU",
    delaiMs: delais.length ? Math.max(...delais) : null,
    autorise(chemin) {
      const c = normaliser(chemin);
      let meilleure: Regle | null = null;
      for (const r of regles) {
        if (!correspond(r.motif, c)) continue;
        if (!meilleure || r.motif.length > meilleure.motif.length || (r.motif.length === meilleure.motif.length && r.permet)) meilleure = r;
      }
      return meilleure?.permet ?? true;
    },
  };
}

/** Ce que l'on conclut de la réponse obtenue pour /robots.txt. */
export function reglesDepuis(statut: number | null, texte: string): Regles {
  if (statut !== null && statut >= 200 && statut < 300) return lireRobots(texte);
  if (statut === 401 || statut === 403) return { etat: "REFUSE", autorise: TOUT_FERME, delaiMs: null };
  if (statut !== null && statut >= 400 && statut < 500 && statut !== 429) return { etat: "ABSENT", autorise: TOUT_OUVERT, delaiMs: null };
  return { etat: "INJOIGNABLE", autorise: TOUT_FERME, delaiMs: null };
}
