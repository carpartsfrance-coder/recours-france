/**
 * Des fiches qui disent la même chose.
 *
 * On compare le texte propre à chaque fiche, après avoir remplacé ce qui change
 * mécaniquement d'une société à l'autre : son nom, sa ville, son site, son
 * numéro. Les montants et les dates restent : ce sont des faits. Un second
 * calcul les efface aussi, pour mesurer la part du gabarit.
 *
 * C'est une mesure, jamais une décision : deux SIREN ne sont pas fusionnés parce
 * que leurs fiches se ressemblent.
 */
import { jourLong } from "../dates";
import { formatSiren } from "../format";
import { parcoursDe } from "./parcours";
import type { ContenuBoutique, ContenuEntreprise } from "./types";

type Contenu = ContenuEntreprise | ContenuBoutique;

/** Ce que la fiche affiche et qui lui appartient, sans menus, titres ni consignes communes. */
export function textePrincipal(c: Contenu): string {
  const commun = [
    ...c.reponse.map((r) => r.texte), c.evenement ? `${c.evenement.texte} ${c.evenement.consequence}` : "",
    ...parcoursDe(c).flatMap((m) => [m.libelle, m.interlocuteur, m.precision ?? "", m.canal ? `${m.canal.valeur} ${m.canal.horaires ?? ""} ${m.canal.delaiAnnonce ?? ""}` : ""]),
    c.mediateur ? `${c.mediateur.nom} ${c.mediateur.siteWeb ?? ""}` : "", ...c.questions.map((q) => q.reponse), ...c.rappels.map((r) => `${r.libelle} ${r.motif ?? ""}`),
    c.dossiers.total ? `${c.dossiers.total} dossiers ${c.dossiers.derniers.map((d) => `${d.categorie} ${d.faitsLe}`).join(" ")}` : "",
  ];
  const propre = c.type === "ENTREPRISE"
    ? [c.identite.activite ?? "", ...(c.finances?.phrases ?? []), ...c.chronologie.map((x) => `${jourLong(x.le)} ${x.titre} ${x.texte ?? ""}`), ...c.qualifications.map((q) => `${q.domaine} ${q.organisme} ${jourLong(q.du)} ${jourLong(q.au)}`), ...c.successions.map((s) => `${s.sens} ${s.societe.nom ?? ""} ${s.objet ?? ""}`), ...c.decisions.map((x) => `${x.juridiction} ${x.objet ?? ""} ${x.issue}`), ...c.sites.map((s) => s.domaine)]
    : [...c.regles.map((r) => `${r.libelle} ${r.valeur}`), c.vendeur?.nom ?? "", ...c.precedents.map((p) => `${p.nom ?? ""} ${p.au ?? ""}`)];
  return [...commun, ...propre].filter(Boolean).join(". ");
}

const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const plat = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, " ");

export function neutraliser(texte: string, c: Contenu, chiffres: boolean): string[] {
  const propres = c.type === "ENTREPRISE"
    ? [c.nom, c.raisonSociale, ...c.autresNoms, c.identite.commune, c.identite.siren, formatSiren(c.identite.siren), ...c.sites.map((s) => s.domaine), ...c.contacts.map((x) => x.domaine)]
    : [c.nom, c.domaine, c.vendeur?.nom, c.vendeur?.commune, c.vendeur?.siren, c.vendeur?.siren ? formatSiren(c.vendeur.siren) : null];
  let t = plat(texte);
  for (const p of propres.filter((x): x is string => Boolean(x && x.length > 2)).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(echapper(plat(p)), "g"), " @ ");
  if (chiffres) t = t.replace(/\d[\d\s,.]*/g, " # ").replace(/\b(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/g, " # ");
  return t.split(/[^a-z0-9@#%€]+/).filter(Boolean);
}

// ── Empreintes de ressemblance ───────────────────────────────────────────────

const SIGNATURE = 48;
const BANDES = 12;
const melange = (h: number, k: number): number => { let x = (h ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0; x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0; x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0; return (x ^ (x >>> 16)) >>> 0; };

export function signature(mots: string[]): Uint32Array {
  const s = new Uint32Array(SIGNATURE).fill(0xffffffff);
  const pas = Math.min(4, mots.length);
  for (let i = 0; i + pas <= mots.length; i++) {
    let h = 2166136261;
    for (let j = 0; j < pas; j++) { const m = mots[i + j]; for (let k = 0; k < m.length; k++) h = Math.imul(h ^ m.charCodeAt(k), 16777619); h = Math.imul(h ^ 32, 16777619); }
    for (let k = 0; k < SIGNATURE; k++) { const v = melange(h, k); if (v < s[k]) s[k] = v; }
  }
  return s;
}
export const ressemblance = (a: Uint32Array, b: Uint32Array): number => { let n = 0; for (let k = 0; k < SIGNATURE; k++) if (a[k] === b[k]) n++; return n / SIGNATURE; };

/**
 * Les empreintes de toutes les fiches, rangées côte à côte.
 *
 * Une simulation complète en compare plus d'un million. Deux octets par case
 * suffisent (deux textes différents tombent d'accord par hasard une fois sur
 * 65 536) et un seul grand tableau remplace un million de petits.
 */
export class Empreintes {
  private cases = new Uint16Array(SIGNATURE * 1_024);
  nombre = 0;

  ajouter(s: Uint32Array): void {
    const debut = this.nombre++ * SIGNATURE;
    if (debut + SIGNATURE > this.cases.length) { const plus = new Uint16Array(this.cases.length * 2); plus.set(this.cases); this.cases = plus; }
    for (let k = 0; k < SIGNATURE; k++) this.cases[debut + k] = s[k];
  }

  /** Les rangs des fiches dont le texte propre se ressemble à plus de 85 %, groupe par groupe, du plus grand au plus petit. */
  regrouper(seuil = 0.85): number[][] {
    const { cases, nombre } = this;
    const parent = Int32Array.from({ length: nombre }, (_, i) => i);
    const racine = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const pareilles = (i: number, j: number): boolean => { let n = 0; for (let k = 0; k < SIGNATURE; k++) if (cases[i * SIGNATURE + k] === cases[j * SIGNATURE + k]) n++; return n / SIGNATURE >= seuil; };
    const lignes = SIGNATURE / BANDES;
    for (let b = 0; b < BANDES; b++) {
      const seaux = new Map<number, number>();
      for (let i = 0; i < nombre; i++) {
        const o = i * SIGNATURE + b * lignes;
        const cle = (((cases[o] | (cases[o + 1] << 16)) >>> 0) % 2_097_152) * 4_294_967_296 + ((cases[o + 2] | (cases[o + 3] << 16)) >>> 0);
        const premier = seaux.get(cle);
        // On compare au premier du seau, pas à tous : le calcul reste proportionnel au nombre de fiches.
        if (premier === undefined) seaux.set(cle, i);
        else if (racine(premier) !== racine(i) && pareilles(premier, i)) parent[racine(i)] = racine(premier);
      }
    }
    const taille = new Int32Array(nombre);
    for (let i = 0; i < nombre; i++) taille[racine(i)]++;
    const groupes = new Map<number, number[]>();
    for (let i = 0; i < nombre; i++) { const r = racine(i); if (taille[r] < 2) continue; const g = groupes.get(r); if (g) g.push(i); else groupes.set(r, [i]); }
    return [...groupes.values()].sort((a, b) => b.length - a.length);
  }
}

/** Regroupe les fiches dont le texte propre se ressemble à plus de 85 %. */
export function regrouperDoublons(fiches: { cle: string; signature: Uint32Array }[], seuil = 0.85): string[][] {
  const e = new Empreintes();
  for (const f of fiches) e.ajouter(f.signature);
  return e.regrouper(seuil).map((g) => g.map((i) => fiches[i].cle));
}
