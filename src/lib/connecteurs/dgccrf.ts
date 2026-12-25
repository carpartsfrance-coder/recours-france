/**
 * Injonctions et sanctions publiées par la répression des fraudes.
 *
 * Dire d'une société qu'elle a été sanctionnée est grave, et une erreur de nom
 * l'est plus encore. Rien ne paraît donc sans qu'une personne ait lu la
 * publication officielle et confirmé la société : la machine ne fait que
 * préparer la question. Une décision retirée de la source, arrivée au terme de
 * sa publication ou modifiée depuis cette lecture ne se montre plus.
 *
 * Aucun jeu de données ouvert n'existe à ce jour pour ces publications. Le
 * fichier est tenu à la main (`npm run collecte:importer -- dgccrf <fichier>`),
 * une ligne par décision encore publiée. Colonnes : reference, type, entite,
 * siren (s'il figure dans la publication), objet, portee, date_decision,
 * date_publication, fin_publication, suites, url.
 */
import type { PrismaClient } from "@prisma/client";
import type { Connecteur, ContexteLot } from "../collecte/import";
import { toucherPlusieurs, type Tx } from "../collecte/fusion";
import { jourValide, lireDateFr, versDate, type Jour } from "../dates";
import { ouvrirVerification } from "../faits/verifications";
import { cleNom } from "../publication/commun";

export type DecisionDgccrf = {
  id: string; type: string; entite: string; siren: string | null; objet: string; portee: string | null;
  decideeLe: Jour | null; publieeLe: Jour; finLe: Jour | null; suites: string | null; url: string;
};

const HOTES = /(^|\.)(economie|dgccrf|legifrance)\.gouv\.fr$/;
const officielle = (url: string): boolean => { try { const u = new URL(url); return u.protocol === "https:" && HOTES.test(u.hostname); } catch { return false; } };
const jour = (s: string): Jour | null => jourValide(s) ?? lireDateFr(s);
const texte = (s: string, max: number): string | null => s.replace(/\s+/g, " ").trim().slice(0, max) || null;
export const QUESTION_DECISION = "DECISION_ADMINISTRATIVE";

export const dgccrf: Connecteur<DecisionDgccrf> = {
  nom: "dgccrf",
  titre: "DGCCRF, injonctions et sanctions publiées",
  complet: true,
  tailleLot: 100,
  obligatoires: ["reference", "type", "entite", "objet", "date_publication", "url"],
  // Un fichier de quelques dizaines de lignes : les pourcentages n'y disent rien.
  seuils: { chute: 1, chuteDepartement: 1, rejets: 0.5 },
  lire(b) {
    const [reference, type, entite, objet] = [texte(b.v("reference"), 120), texte(b.v("type"), 120), texte(b.v("entite"), 200), texte(b.v("objet"), 500)];
    if (!reference || !type || !entite || !objet) return { rejet: "référence, type, entité ou objet absent" };
    const publieeLe = jour(b.v("date_publication"));
    if (!publieeLe) return { rejet: "date de publication illisible" };
    if (!officielle(b.v("url"))) return { rejet: "l’adresse n’est pas celle d’un site officiel" };
    const siren = b.v("siren").replace(/\s/g, "");
    if (siren && !/^\d{9}$/.test(siren)) return { rejet: "SIREN invalide" };
    return {
      id: `dgccrf:${reference}`, type, entite, siren: siren || null, objet, portee: texte(b.v("portee"), 500), decideeLe: jour(b.v("date_decision")), publieeLe, finLe: jour(b.v("fin_publication")),
      suites: texte(b.v("suites"), 500), url: b.v("url"),
    };
  },
  cle: (l) => l.id,
  async appliquer(tx, lignes, ctx) {
    let crees = 0, modifies = 0;
    for (const l of lignes) {
      const deja = await tx.decisionAdministrative.findUnique({ where: { id: l.id } });
      const contenu = { source: "DGCCRF", type: l.type, entiteCitee: l.entite, objet: l.objet, portee: l.portee, dateDecision: l.decideeLe ? versDate(l.decideeLe) : null, publieeLe: versDate(l.publieeLe), finLe: l.finLe ? versDate(l.finLe) : null, suites: l.suites, url: l.url };
      const pareil = deja && deja.controle !== "EXPIRE" && Object.entries(contenu).every(([c, v]) => String((deja as Record<string, unknown>)[c] ?? "") === String(v ?? ""));
      if (pareil) { await tx.decisionAdministrative.update({ where: { id: l.id }, data: { lotId: ctx.lotId, verifieLe: new Date() } }); continue; }
      const candidates = await societesPossibles(tx, l);
      // Ce qu'une personne a confirmé portait sur l'ancien texte : on le relit.
      const data = { ...contenu, siren: deja?.siren ?? null, rapprochement: "A_CONTROLER" as const, controle: "EN_ATTENTE" as const, lotId: ctx.lotId, verifieLe: new Date() };
      await tx.decisionAdministrative.upsert({ where: { id: l.id }, create: { id: l.id, ...data }, update: data });
      if (deja) modifies++; else crees++;
      await ouvrirVerification(tx, {
        type: QUESTION_DECISION, sujetType: "DOCUMENT", sujetCle: l.id, cible: "DecisionAdministrative", cibleId: l.id, priorite: 90,
        cause: deja ? "La décision publiée a changé : elle n’est plus montrée avant une nouvelle lecture." : "Décision à lire sur le site officiel, et société à confirmer, avant toute parution.",
        sources: [{ source: "DGCCRF", valeur: `${l.type} : ${l.entite}`, url: l.url, date: l.publieeLe, preuve: l.objet }],
        actuelle: deja ? { siren: deja.siren, controle: deja.controle, suites: deja.suites } : null,
        proposee: { siren: l.siren, entite: l.entite, objet: l.objet, suites: l.suites, finLe: l.finLe, candidates },
      });
      if (deja?.siren && deja.controle === "VALIDE") await toucherPlusieurs(tx, "ENTREPRISE", [deja.siren], "décision publiée modifiée", ctx.lotId, 90);
    }
    return { crees, modifies, inchanges: lignes.length - crees - modifies };
  },
  finir: retirerDisparues,
};

type Candidate = { siren: string; nom: string; commune: string | null; motif: string };

/** Le SIREN publié d'abord ; à défaut les sociétés du même nom exact, sans en choisir une. */
async function societesPossibles(tx: Tx, l: DecisionDgccrf): Promise<Candidate[]> {
  const champs = { siren: true, denomination: true, commune: true, categorieJuridique: true } as const;
  const lignes = l.siren
    ? await tx.entreprise.findMany({ where: { siren: l.siren }, select: champs })
    : await tx.entreprise.findMany({ where: { denomination: { equals: l.entite, mode: "insensitive" } }, select: champs, take: 6 });
  // Une personne physique n'a pas de fiche de sanction chez nous, même publiée ailleurs.
  return lignes.filter((e) => !e.categorieJuridique?.startsWith("1")).map((e) => ({
    siren: e.siren, nom: e.denomination, commune: e.commune,
    motif: !l.siren ? "même nom, sans numéro publié" : cleNom(e.denomination) === cleNom(l.entite) ? "numéro publié et même nom" : "numéro publié, mais nom différent",
  }));
}

/** Le fichier est entier : ce qui n'y est plus n'est plus publié par l'État, donc plus par nous. */
async function retirerDisparues(client: PrismaClient, ctx: ContexteLot): Promise<void> {
  await client.$transaction(async (tx) => {
    const parties = await tx.decisionAdministrative.findMany({ where: { source: "DGCCRF", controle: { not: "EXPIRE" }, OR: [{ lotId: { not: ctx.lotId } }, { lotId: null }] }, select: { id: true, siren: true } });
    if (parties.length === 0) return;
    const ids = parties.map((x) => x.id);
    await tx.decisionAdministrative.updateMany({ where: { id: { in: ids } }, data: { controle: "EXPIRE", verifieLe: new Date() } });
    await tx.verification.updateMany({ where: { type: QUESTION_DECISION, sujetCle: { in: ids }, etat: "OUVERTE" }, data: { etat: "EXPIREE", traiteLe: new Date() } });
    await toucherPlusieurs(tx, "ENTREPRISE", parties.flatMap((x) => (x.siren ? [x.siren] : [])), "décision retirée de la publication officielle", ctx.lotId, 100);
  });
}
