/**
 * Que se passerait-il si l'on changeait de règle ?
 *
 * Lit la base, compose chaque fiche, décide deux fois (règle en vigueur, règle
 * visée) et compte les entrées et les sorties avec leurs raisons et des exemples.
 * N'écrit rien : ni fiche, ni version, ni file.
 */
import type { PrismaClient } from "@prisma/client";
import { LIBELLES_FAMILLE } from "../referentiels/familles";
import { libelleSecteur } from "../referentiels/naf";
import { simulerListes, type Niveau, type SimulationListes } from "./annuaire";
import { deciderPublication, libelleMotif, SURSIS_BASCULE_JOURS, type Politique } from "./decider";
import { neutraliser, regrouperDoublons, signature, textePrincipal } from "./doublons";
import { versLigne, type Ligne } from "./ligne";
import { composer, contexteCourant, precedentes, SOCIETES_AVEC_FAITS, type TypeSuivi } from "./reconstruire";

const PAQUET = 250;
const EXEMPLES = 10;

export type Compte = { nombre: number; exemples: string[] };
export type Mouvements = { total: number; motifs: Record<string, Compte>; familles: Record<string, number>; secteurs: Record<string, number>; departements: Record<string, number> };
export type Simulation = {
  regle: Politique; calculeLe: string; echantillon: number | null; lues: Record<TypeSuivi, number>; candidates: Record<TypeSuivi, number>;
  societesEnBase: number; avant: number; apres: number;
  entrees: Mouvements;
  /** Quittent Google dès la bascule. */
  sortiesImmediates: Mouvements;
  /** Gardées le temps de les vérifier, perdues ensuite si rien de nouveau n'est trouvé. */
  sortiesATerme: Mouvements;
  /** Fiches qui n'entreraient pas sans cette source. */
  parSource: Record<string, { entrees: number; seule: number }>;
  parService: Record<string, number>;
  aCompleter: number;
  /** Pages de liste. Vide sur un échantillon : elles se jugent au nombre total de fiches qu'elles listent. */
  listes: SimulationListes | null;
  doublons: { fiches: number; groupes: number; part: number; plusGrands: string[][]; partGabarit: number };
  alertes: string[];
  dureeMs: number;
};

const mouvements = (): Mouvements => ({ total: 0, motifs: {}, familles: {}, secteurs: {}, departements: {} });
const plus = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
function noter(m: Mouvements, motifs: string[], chemin: string, famille: string, secteur: string, departement: string) {
  m.total++;
  for (const x of motifs) { const c = (m.motifs[x] ??= { nombre: 0, exemples: [] }); c.nombre++; if (c.exemples.length < EXEMPLES) c.exemples.push(chemin); }
  plus(m.familles, famille); plus(m.secteurs, secteur); if (departement) plus(m.departements, departement);
}

export async function simuler(client: PrismaClient, o: { regle?: Politique; echantillon?: number | null; maintenant?: Date; surPaquet?: (lues: number, total: number) => void } = {}): Promise<Simulation> {
  const debut = Date.now();
  const maintenant = o.maintenant ?? new Date();
  const regle = o.regle ?? "services";
  const contexte = await contexteCourant(client, maintenant, regle);
  const r: Simulation = {
    regle, calculeLe: maintenant.toISOString(), echantillon: o.echantillon ?? null, lues: { ENTREPRISE: 0, BOUTIQUE: 0 }, candidates: { ENTREPRISE: 0, BOUTIQUE: 0 }, societesEnBase: 0, avant: 0, apres: 0,
    entrees: mouvements(), sortiesImmediates: mouvements(), sortiesATerme: mouvements(), parSource: {}, parService: {}, aCompleter: 0, listes: null, doublons: { fiches: 0, groupes: 0, part: 0, plusGrands: [], partGabarit: 0 }, alertes: [], dureeMs: 0,
  };
  const [{ n }] = await client.$queryRawUnsafe<{ n: number }[]>(`SELECT greatest(reltuples, 0)::int AS n FROM pg_class WHERE oid = '"Entreprise"'::regclass`);
  r.societesEnBase = n;

  const proposees: Pick<Ligne, "type" | "secteur" | "departement" | "communeSlug">[] = [];
  const signatures: { cle: string; signature: Uint32Array; gabarit: Uint32Array }[] = [];
  const sources: Record<TypeSuivi, string> = {
    ENTREPRISE: `SELECT f.siren AS cle FROM (${SOCIETES_AVEC_FAITS}) f WHERE f.siren <> ''`,
    BOUTIQUE: `SELECT domaine AS cle FROM "Boutique"`,
  };
  for (const type of ["ENTREPRISE", "BOUTIQUE"] as const) {
    // Un échantillon se tire au hachage de la clé : même tirage à chaque fois,
    // sans favoriser les sociétés anciennes ou les premiers départements.
    const cles = (await client.$queryRawUnsafe<{ cle: string }[]>(`SELECT cle FROM (${sources[type]}) t ORDER BY ${o.echantillon ? `md5(cle) LIMIT ${Math.floor(o.echantillon)}` : "cle"}`)).map((x) => x.cle);
    r.candidates[type] = o.echantillon ? Number((await client.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM (${sources[type]}) t`))[0].n) : cles.length;
    for (let i = 0; i < cles.length; i += PAQUET) {
      const paquet = cles.slice(i, i + PAQUET);
      const [fiches, enLigne] = await Promise.all([composer(client, type, paquet, maintenant), precedentes(client, type, paquet)]);
      for (const [cle, f] of fiches) {
        const avantCetteRegle = enLigne.get(cle) ?? null;
        const actuelle = avantCetteRegle ? avantCetteRegle.etat === "INDEXABLE" : deciderPublication(f, { ...contexte, politique: "origine" }).etat === "INDEXABLE";
        const visee = deciderPublication(f, { ...contexte, precedente: avantCetteRegle });
        const seche = deciderPublication(f, { ...contexte, precedente: null, heriter: false, ouverture: undefined });
        const c = f.contenu;
        const departement = c.type === "ENTREPRISE" ? (c.identite.departement ?? "") : "";
        r.lues[type]++;
        if (actuelle) r.avant++;
        if (visee.etat === "INDEXABLE") {
          r.apres++;
          const l = versLigne(f, visee);
          proposees.push({ type: l.type, secteur: l.secteur, departement: l.departement, communeSlug: l.communeSlug });
        }
        if (visee.aEnrichir) r.aCompleter++;
        if (seche.etat === "INDEXABLE") {
          for (const s of seche.services) plus(r.parService, s);
          const texte = textePrincipal(c);
          signatures.push({ cle: c.chemin, signature: signature(neutraliser(texte, c, false)), gabarit: signature(neutraliser(texte, c, true)) });
        }
        if (!actuelle && visee.etat === "INDEXABLE") {
          noter(r.entrees, visee.motifs, c.chemin, LIBELLES_FAMILLE[c.famille], libelleSecteur(c.secteur), departement);
          for (const s of visee.sourcesDecisives) (r.parSource[s] ??= { entrees: 0, seule: 0 }).seule++;
          for (const s of new Set(visee.services.flatMap((x) => SOURCES_SERVICE[x] ?? []))) (r.parSource[s] ??= { entrees: 0, seule: 0 }).entrees++;
        }
        if (actuelle && visee.etat !== "INDEXABLE") noter(r.sortiesImmediates, visee.motifs, c.chemin, LIBELLES_FAMILLE[c.famille], libelleSecteur(c.secteur), departement);
        else if (actuelle && visee.sursisJusquau) noter(r.sortiesATerme, seche.motifs, c.chemin, LIBELLES_FAMILLE[c.famille], libelleSecteur(c.secteur), departement);
      }
      o.surPaquet?.(i + paquet.length, cles.length);
    }
  }

  if (!o.echantillon) r.listes = await simulerListes(client, proposees, { politique: regle, maintenant });

  const doublons = regrouperDoublons(signatures);
  const gabarit = regrouperDoublons(signatures.map((s) => ({ cle: s.cle, signature: s.gabarit })));
  const somme = (g: string[][]) => g.reduce((t, x) => t + x.length, 0);
  const part = (k: number) => (signatures.length ? Math.round((k / signatures.length) * 1000) / 10 : 0);
  r.doublons = { fiches: somme(doublons), groupes: doublons.length, part: part(somme(doublons)), plusGrands: doublons.slice(0, 5).map((g) => g.slice(0, 5)), partGabarit: part(somme(gabarit)) };

  if (r.avant && r.sortiesImmediates.total > Math.max(50, r.avant * 0.05)) r.alertes.push(`${r.sortiesImmediates.total} fiches déjà proposées sortiraient aussitôt : plus de 5 % du total.`);
  if (r.sortiesATerme.total) r.alertes.push(`${r.sortiesATerme.total} fiches auraient ${SURSIS_BASCULE_JOURS} jours pour être complétées avant de sortir.`);
  if (r.doublons.part > 10) r.alertes.push(`${virgule(r.doublons.part)} % des fiches éligibles ressemblent fortement à une autre : à relire avant d’ouvrir.`);
  r.dureeMs = Date.now() - debut;
  return r;
}

const SOURCES_SERVICE: Record<string, string[]> = {
  parcours_verifie: ["SITE"], vendeur_distingue: ["SITE"], identite_historique: ["BODACC", "SITE", "SIRENE"], qualification_verifiable: ["RGE"], chronologie_utile: ["BODACC"], analyse_financiere: ["INPI"],
  dossier_public: ["RECOURS_FRANCE"], decisions_publiques: ["JUDILIBRE", "AUTORITE"], rappel_securite: ["RAPPELCONSO"],
};

const NOMS_LISTES: Record<Niveau, string> = { secteur: "Secteurs", departement: "Secteur et département", commune: "Secteur et commune", boutiques: "Boutiques d’un secteur" };
const nf = new Intl.NumberFormat("fr-FR");
const virgule = (n: number) => String(n).replace(".", ",");
/** Le rapport en clair, prêt à être relu par le propriétaire. */
export function rapport(r: Simulation): string {
  const l: string[] = [`# Simulation du ${r.calculeLe.slice(0, 10)}`, ""];
  l.push(`Règle essayée : **${r.regle === "services" ? "une fiche va sur Google si elle rend un service" : "règle du 30 septembre 2026"}**. Rien n’a été modifié.`, "");
  l.push(`${nf.format(r.lues.ENTREPRISE)} sociétés et ${nf.format(r.lues.BOUTIQUE)} boutiques lues${r.echantillon ? ` (échantillon ; ${nf.format(r.candidates.ENTREPRISE)} et ${nf.format(r.candidates.BOUTIQUE)} en tout)` : ""}, sur ${nf.format(r.societesEnBase)} sociétés en base. Les autres n’ont que leur identité : elles restent consultables, hors de Google.`, "");
  l.push("| | Fiches |", "|---|---:|", `| Proposées aujourd’hui | ${nf.format(r.avant)} |`, `| Entrées | +${nf.format(r.entrees.total)} |`, `| Sorties immédiates | −${nf.format(r.sortiesImmediates.total)} |`, `| **Proposées après** | **${nf.format(r.apres)}** |`, `| dont maintenues le temps d’être vérifiées | ${nf.format(r.sortiesATerme.total)} |`, `| À compléter | ${nf.format(r.aCompleter)} |`, "");
  for (const a of r.alertes) l.push(`> ${a}`, "");
  const bloc = (titre: string, m: Mouvements) => {
    if (!m.total) return;
    l.push(`## ${titre}`, "", "| Raison | Fiches | Exemples |", "|---|---:|---|");
    for (const [motif, c] of Object.entries(m.motifs).sort((a, b) => b[1].nombre - a[1].nombre)) l.push(`| ${libelleMotif(motif)} | ${nf.format(c.nombre)} | ${c.exemples.slice(0, 3).join(" ")} |`);
    const tete = (o: Record<string, number>, n = 6) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${nf.format(v)}`).join(", ");
    l.push("", `Activités : ${tete(m.familles)}.`, "", `Secteurs : ${tete(m.secteurs)}.`, ...(Object.keys(m.departements).length ? ["", `Départements : ${tete(m.departements, 10)}.`] : []), "");
  };
  bloc("Entrées", r.entrees);
  bloc("Sorties immédiates", r.sortiesImmediates);
  bloc("Sorties à terme, si rien n’est trouvé", r.sortiesATerme);
  if (r.listes) {
    l.push("## Pages de l’annuaire", "", "| Liste | Proposées aujourd’hui | Entrées | Sorties | Proposées après | dont maintenues 180 jours |", "|---|---:|---:|---:|---:|---:|");
    for (const [n, c] of Object.entries(r.listes) as [Niveau, SimulationListes[Niveau]][]) l.push(`| ${NOMS_LISTES[n]} | ${nf.format(c.avant)} | +${nf.format(c.entrees)} | −${nf.format(c.sorties)} | ${nf.format(c.apres)} | ${nf.format(c.enSursis)} |`);
    l.push("");
  }
  if (Object.keys(r.parSource).length) {
    l.push("## Ce que chaque source apporte", "", "| Source | Contribue à | Indispensable à |", "|---|---:|---:|");
    for (const [s, c] of Object.entries(r.parSource).sort((a, b) => b[1].entrees - a[1].entrees)) l.push(`| ${s} | ${nf.format(c.entrees)} | ${nf.format(c.seule)} |`);
    l.push("");
  }
  l.push("## Fiches qui se ressemblent", "", `${nf.format(r.doublons.fiches)} fiches éligibles (${virgule(r.doublons.part)} %) ont un texte très proche d’une autre, une fois les noms retirés. Sans les chiffres ni les dates, la part monte à ${virgule(r.doublons.partGabarit)} % : c’est la part de phrases communes.`, "");
  for (const g of r.doublons.plusGrands) l.push(`- ${g.join(" ")}`);
  l.push("", `Calcul : ${(r.dureeMs / 1000).toFixed(1).replace(".", ",")} s.`, "");
  return l.join("\n");
}
