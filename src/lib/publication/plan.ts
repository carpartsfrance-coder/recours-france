/**
 * Le plan de site : la liste des pages proposées à Google.
 *
 * Il se prépare à l'avance, d'un bloc, à partir des mêmes fiches que les pages :
 * un ensemble de fichiers est écrit, contrôlé, puis mis en ligne d'un seul coup.
 * L'ancien ensemble reste en base et peut revenir.
 *
 * Une fiche reste dans le même fichier d'un mois à l'autre. Sa place vient de sa
 * clé, pas de son rang : auparavant, une seule entrée décalait toutes les
 * suivantes, et chaque fichier semblait avoir changé. Un fichier trop plein se
 * coupe en deux ; il ne se recolle jamais.
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Prisma, PrismaClient } from "@prisma/client";
import { ADRESSE } from "../adresse";
import { versJour } from "../dates";
import type { Client } from "../faits/retraits";
import { cheminDepartement, cheminSecteur, SECTEURS } from "../maillage";
import { PARTITIONS } from "./commun";

/** Le protocole accepte 50 000 adresses et 50 Mo par fichier. On s'arrête avant. */
export const ADRESSES_MAX = 50_000;
export const OCTETS_MAX = 45 * 1024 * 1024;
const COUPER_AU_DELA = 40_000;
/** Ce que pèse une adresse quand un fichier atteint ses deux limites à la fois : les plus longues comptent double, ou triple. */
const OCTETS_PAR_ADRESSE = OCTETS_MAX / ADRESSES_MAX;
const BITS = Math.log2(PARTITIONS);
/** Jeux d'avant que l'on garde pour revenir en arrière. */
const JEUX_GARDES = 2;
/** Un plan qui perd plus de dix pour cent de ses fiches attend un accord. */
const BAISSE_MAX = 0.1;

export const PAGES_FIXES = [
  "/", "/entreprises", "/boutiques", "/annuaire", "/signaler", "/methodologie", "/aide", "/aide/justificatifs", "/aide/droits", "/demarches-officielles",
  "/aide/remboursement-refuse", "/aide/commande-non-recue", "/aide/garantie-refusee", "/aide/resiliation-prelevement", "/aide/reclamation-ecrite", "/aide/mediateur",
  "/a-propos", "/contact", "/mentions-legales", "/conditions-generales", "/donnees-personnelles", "/accessibilite", "/cookies", "/charte-de-moderation",
];

export type Adresse = { chemin: string; modifieeLe: Date | null };

// ── Écrire le XML ────────────────────────────────────────────────────────────

const ENTETE = '<?xml version="1.0" encoding="UTF-8"?>\n';
const ESPACE = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const adresse = (chemin: string) => echapper(`${ADRESSE}${chemin === "/" ? "" : chemin}`);
const dateXml = (d: Date | null) => (d ? `<lastmod>${versJour(d)}</lastmod>` : "");

/** Une adresse par ligne : retirer une fiche au moment de servir le fichier revient à sauter une ligne. */
export const ecrireFichier = (adresses: Adresse[]): string => `${ENTETE}<urlset ${ESPACE}>\n${adresses.map((a) => `<url><loc>${adresse(a.chemin)}</loc>${dateXml(a.modifieeLe)}</url>\n`).join("")}</urlset>\n`;
export const ecrireIndex = (fichiers: { chemin: string; modifieLe: Date | null }[]): string => `${ENTETE}<sitemapindex ${ESPACE}>\n${fichiers.map((f) => `<sitemap><loc>${adresse(f.chemin)}</loc>${dateXml(f.modifieLe)}</sitemap>\n`).join("")}</sitemapindex>\n`;
export const cheminFichier = (nom: string) => `/sitemap-${nom}.xml`;

// ── Répartir ─────────────────────────────────────────────────────────────────

/** Les partitions couvertes par un préfixe binaire : « 01 » couvre le deuxième quart. */
export const plage = (prefixe: string): [number, number] => {
  const largeur = 2 ** (BITS - prefixe.length);
  const debut = prefixe ? parseInt(prefixe, 2) * largeur : 0;
  return [debut, debut + largeur - 1];
};

/** Part des feuilles déjà en ligne, et ne coupe que celles qui débordent. */
export function feuilles(compte: ArrayLike<number>, anciennes: string[] = [], limite = COUPER_AU_DELA): string[] {
  const total = (p: string) => { const [a, b] = plage(p); let n = 0; for (let i = a; i <= b; i++) n += compte[i] ?? 0; return n; };
  const couper = (p: string): string[] => (total(p) > limite && p.length < BITS ? [...couper(`${p}0`), ...couper(`${p}1`)] : [p]);
  const couverte = anciennes.reduce((n, p) => n + 2 ** (BITS - p.length), 0) === PARTITIONS;
  return (couverte ? anciennes : [""]).flatMap(couper).sort();
}

const FICHES = [["ENTREPRISE", "entreprises"], ["BOUTIQUE", "boutiques"]] as const;
const nomDe = (racine: string, prefixe: string) => (prefixe ? `${racine}-${prefixe}` : racine);
const prefixesDe = (noms: string[], racine: string) => noms.flatMap((n) => (n === racine ? [""] : n.startsWith(`${racine}-`) && /^[01]+$/.test(n.slice(racine.length + 1)) ? [n.slice(racine.length + 1)] : []));

// ── Préparer ─────────────────────────────────────────────────────────────────

const NON_RETIREE = `NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = f.type::text::"TypeSujet" AND r."sujetCle" = f.cle AND r.portee = 'FICHE' AND r."leveLe" IS NULL)`;
const A_PROPOSER = `f."dansPlan" AND f.indexable AND f.etat = 'INDEXABLE'`;

/** Avant le premier calcul de l'annuaire : les secteurs, et les couples déjà comptés chaque nuit. */
async function pagesAnnuaireSansCalcul(tx: Client): Promise<Adresse[]> {
  const couples = await tx.compteurAnnuaire.findMany({ where: { departement: { not: "" } }, select: { secteur: true, departement: true }, orderBy: [{ secteur: "asc" }, { departement: "asc" }] });
  return [...SECTEURS.map((s) => cheminSecteur(s.code)), ...couples.map((c) => (c.secteur && c.departement ? cheminDepartement(c.secteur, c.departement) : null))].filter((c): c is string => Boolean(c)).map((chemin) => ({ chemin, modifieeLe: null }));
}

export type BilanPlan = { id: string; etat: "ACTIF" | "REFUSE" | "PREPARE"; fichiers: { nom: string; adresses: number; octets: number }[]; adresses: number; octets: number; anomalies: string[]; dureeMs: number };

/** Prépare un ensemble complet, le contrôle, et le met en ligne s'il est sain. */
export async function preparerPlan(client: PrismaClient, o: { activer?: boolean; accord?: boolean; limite?: number } = {}): Promise<BilanPlan> {
  const debut = Date.now();
  const actif = await client.jeuPlan.findFirst({ where: { etat: "ACTIF" }, include: { contenus: { select: { nom: true, adresses: true } } } });
  const enLigne = actif?.contenus ?? [];
  const jeu = await client.jeuPlan.create({ data: { etat: "PREPARE" }, select: { id: true } });
  const fichiers: BilanPlan["fichiers"] = [];
  const anomalies: string[] = [];
  const ligneVide = Buffer.byteLength(ecrireFichier([{ chemin: "", modifieeLe: new Date() }])) - Buffer.byteLength(ecrireFichier([]));

  // Une seule photographie de la base : aucune fiche ne passe d'un fichier à
  // l'autre, ni ne disparaît, pendant l'écriture.
  await client.$transaction(async (tx) => {
    const poser = async (nom: string, adresses: Adresse[]) => {
      const xml = ecrireFichier(adresses);
      const octets = Buffer.byteLength(xml);
      anomalies.push(...controlerFichier(nom, xml, adresses.length));
      const dates = adresses.flatMap((a) => (a.modifieeLe ? [a.modifieeLe.getTime()] : []));
      await tx.fichierPlan.create({ data: { jeuId: jeu.id, nom, adresses: adresses.length, octets, modifieLe: dates.length ? new Date(dates.reduce((a, b) => Math.max(a, b))) : null, empreinte: createHash("sha256").update(xml).digest("hex").slice(0, 24), contenu: gzipSync(xml, { level: 6 }) } });
      fichiers.push({ nom, adresses: adresses.length, octets });
    };
    await poser("pages", PAGES_FIXES.map((chemin) => ({ chemin, modifieeLe: null })));
    const annuaireCalcule = (await tx.fichePublique.count({ where: { type: "ANNUAIRE" } })) > 0;
    if (!annuaireCalcule) await poser("annuaire", await pagesAnnuaireSansCalcul(tx));
    for (const [type, racine] of [...(annuaireCalcule ? [["ANNUAIRE", "annuaire"] as const] : []), ...FICHES]) {
      const ou = `f.type = $1::"TypeFiche" AND ${A_PROPOSER}${type === "ANNUAIRE" ? "" : ` AND ${NON_RETIREE}`}`;
      const parts = await tx.$queryRawUnsafe<{ partition: number; n: number; octets: number }[]>(`SELECT f.partition, count(*)::int AS n, sum(octet_length(f.chemin) + $2::int)::float8 AS octets FROM "FichePublique" f WHERE ${ou} GROUP BY 1`, type, ligneVide);
      const compte = new Uint32Array(PARTITIONS);
      for (const p of parts) compte[p.partition] = Math.max(p.n, Math.ceil(p.octets / OCTETS_PAR_ADRESSE));
      const attendues = parts.reduce((n, p) => n + p.n, 0);
      let ecrites = 0;
      for (const prefixe of feuilles(compte, prefixesDe(enLigne.map((f) => f.nom), racine), o.limite)) {
        const [a, b] = plage(prefixe);
        const adresses = await tx.$queryRawUnsafe<Adresse[]>(`SELECT f.chemin, f."modifieeLe" FROM "FichePublique" f WHERE ${ou} AND f.partition BETWEEN $2 AND $3 ORDER BY f.partition, f.cle`, type, a, b);
        await poser(nomDe(racine, prefixe), adresses);
        ecrites += adresses.length;
      }
      if (ecrites !== attendues) anomalies.push(`${racine} : ${ecrites} adresses écrites pour ${attendues} fiches à proposer`);
    }
  }, { isolationLevel: "RepeatableRead", timeout: 900_000, maxWait: 20_000 });

  const fiches = (liste: { nom: string; adresses: number }[]) => liste.filter((f) => FICHES.some(([, r]) => f.nom === r || f.nom.startsWith(`${r}-`))).reduce((n, f) => n + f.adresses, 0);
  const [avant, apres] = [fiches(enLigne), fiches(fichiers)];
  const reserves: string[] = [];
  if (!apres) reserves.push("aucune fiche publiée : lancez d’abord la reconstruction");
  if (avant && apres < avant * (1 - BAISSE_MAX)) reserves.push(`${apres} fiches au lieu de ${avant} : relisez les sorties avant de donner votre accord`);

  const adresses = fichiers.reduce((n, f) => n + f.adresses, 0);
  const octets = fichiers.reduce((n, f) => n + f.octets, 0);
  const sain = anomalies.length === 0 && (reserves.length === 0 || o.accord === true);
  await client.jeuPlan.update({ where: { id: jeu.id }, data: { etat: sain ? "PREPARE" : "REFUSE", fichiers: fichiers.length, adresses, octets, controles: { anomalies, reserves, avant, apres } } });
  const mettre = sain && o.activer !== false;
  if (mettre) await activerPlan(client, jeu.id);
  return { id: jeu.id, etat: mettre ? "ACTIF" : sain ? "PREPARE" : "REFUSE", fichiers, adresses, octets, anomalies: [...anomalies, ...reserves], dureeMs: Date.now() - debut };
}

const PERMISES = /^\/(?:entreprises|boutiques)\/[a-z0-9][a-z0-9-]*$|^\/annuaire(?:\/[a-z0-9-]+){1,3}$/;

/** Relit un fichier tel que Google le lira. */
export function controlerFichier(nom: string, xml: string, attendues: number): string[] {
  const defauts: string[] = [];
  const octets = Buffer.byteLength(xml);
  if (!xml.startsWith(`${ENTETE}<urlset `) || !xml.endsWith("</urlset>\n")) defauts.push("structure incomplète");
  const lignes = xml.split("\n").filter((l) => l.startsWith("<url>"));
  if (lignes.length !== attendues) defauts.push(`${lignes.length} adresses au lieu de ${attendues}`);
  if (lignes.length > ADRESSES_MAX) defauts.push(`${lignes.length} adresses : le protocole en accepte ${ADRESSES_MAX}`);
  if (octets > OCTETS_MAX) defauts.push(`${octets} octets : au-delà de la limite`);
  const vues = new Set<string>();
  const fixes = new Set(PAGES_FIXES);
  for (const l of lignes) {
    const m = l.match(/^<url><loc>([^<]+)<\/loc>(?:<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>)?<\/url>$/);
    if (!m) { defauts.push(`ligne illisible : ${l.slice(0, 120)}`); break; }
    if (vues.has(m[1])) { defauts.push(`adresse en double : ${m[1]}`); break; }
    vues.add(m[1]);
    const chemin = m[1].startsWith(ADRESSE) ? m[1].slice(ADRESSE.length) || "/" : "";
    if (!(nom === "pages" ? fixes.has(chemin) : PERMISES.test(chemin))) { defauts.push(`adresse inattendue : ${m[1]}`); break; }
  }
  return defauts.map((d) => `${nom} : ${d}`);
}

// ── Mettre en ligne, revenir en arrière ──────────────────────────────────────

const basculer = async (tx: Prisma.TransactionClient, id: string | null) => {
  await tx.jeuPlan.updateMany({ where: { etat: "ACTIF" }, data: { etat: "ARCHIVE" } });
  if (id) await tx.jeuPlan.update({ where: { id }, data: { etat: "ACTIF", activeLe: new Date() } });
};

export async function activerPlan(client: PrismaClient, id: string): Promise<void> {
  await client.$transaction(async (tx) => {
    const jeu = await tx.jeuPlan.findUniqueOrThrow({ where: { id }, select: { etat: true } });
    if (jeu.etat === "REFUSE") throw new Error("Ce plan de site a été refusé par les contrôles.");
    await basculer(tx, id);
    const vieux = await tx.jeuPlan.findMany({ where: { etat: "ARCHIVE", activeLe: { not: null } }, orderBy: { activeLe: "desc" }, skip: JEUX_GARDES, select: { id: true } });
    await tx.jeuPlan.deleteMany({ where: { OR: [{ id: { in: vieux.map((v) => v.id) } }, { etat: { in: ["PREPARE", "REFUSE"] }, id: { not: id }, creeLe: { lt: new Date(Date.now() - 7 * 86_400_000) } }] } });
  });
}

/** Remet en ligne l'ensemble précédent. */
export async function restaurerPlan(client: PrismaClient): Promise<string | null> {
  return client.$transaction(async (tx) => {
    const avant = await tx.jeuPlan.findFirst({ where: { etat: "ARCHIVE", activeLe: { not: null } }, orderBy: { activeLe: "desc" }, select: { id: true } });
    if (!avant) return null;
    await basculer(tx, avant.id);
    return avant.id;
  });
}

/** Rend la main à l'ancien plan de site, calculé à la demande. */
export const desactiverPlan = async (client: PrismaClient): Promise<number> => (await client.jeuPlan.updateMany({ where: { etat: "ACTIF" }, data: { etat: "ARCHIVE" } })).count;

// ── Servir ───────────────────────────────────────────────────────────────────

export async function indexActif(client: Client): Promise<{ fichiers: { chemin: string; modifieLe: Date | null }[]; empreinte: string } | null> {
  const jeu = await client.jeuPlan.findFirst({ where: { etat: "ACTIF" }, select: { id: true, contenus: { select: { nom: true, modifieLe: true, adresses: true }, orderBy: { nom: "asc" } } } });
  if (!jeu) return null;
  // Un fichier vide coûte une visite au robot sans rien lui apprendre.
  return { empreinte: jeu.id, fichiers: jeu.contenus.filter((f) => f.adresses > 0).map((f) => ({ chemin: cheminFichier(f.nom), modifieLe: f.modifieLe })) };
}

export type Fichier = { contenu: Buffer; compresse: boolean; empreinte: string };

/**
 * Un fichier tel qu'il doit partir maintenant. Une fiche retirée depuis
 * l'écriture en est ôtée au passage, sans attendre le prochain plan. Un robot
 * qui a lu l'index juste avant une bascule reçoit encore l'ancien fichier.
 */
export async function lireFichier(client: Client, nom: string): Promise<Fichier | null> {
  const [f] = await client.$queryRawUnsafe<{ contenu: Uint8Array; empreinte: string; creeLe: Date }[]>(
    `SELECT f.contenu, f.empreinte, j."creeLe" FROM "FichierPlan" f JOIN "JeuPlan" j ON j.id = f."jeuId" WHERE f.nom = $1 AND (j.etat = 'ACTIF' OR (j.etat = 'ARCHIVE' AND EXISTS (SELECT 1 FROM "JeuPlan" a WHERE a.etat = 'ACTIF'))) ORDER BY (j.etat = 'ACTIF') DESC, j."activeLe" DESC LIMIT 1`, nom,
  );
  if (!f) return null;
  const contenu = Buffer.from(f.contenu);
  const retires = await retiresDepuis(client, nom, f.creeLe);
  if (!retires.length) return { contenu, compresse: true, empreinte: f.empreinte };
  const partis = new Set(retires);
  const societe = nom.startsWith("entreprises");
  const garde = gunzipSync(contenu).toString("utf8").split("\n").filter((l) => {
    const fin = l.match(/^<url><loc>[^<]*\/([^<\/]+)<\/loc>/)?.[1];
    return !fin || !partis.has(societe ? fin.slice(-9) : fin);
  }).join("\n");
  return { contenu: Buffer.from(garde), compresse: false, empreinte: `${f.empreinte}-${retires.length}` };
}

/** SIREN des sociétés, ou adresse des boutiques, retirés après l'écriture du fichier. */
async function retiresDepuis(client: Client, nom: string, le: Date): Promise<string[]> {
  const type = nom.startsWith("entreprises") ? "ENTREPRISE" : nom.startsWith("boutiques") ? "BOUTIQUE" : null;
  if (!type) return [];
  const lignes = await client.retraitDiffusion.findMany({ where: { sujetType: type, portee: "FICHE", leveLe: null, poseLe: { gte: le } }, select: { sujetCle: true } });
  if (type === "ENTREPRISE" || lignes.length === 0) return lignes.map((l) => l.sujetCle);
  return (await client.boutique.findMany({ where: { domaine: { in: lignes.map((l) => l.sujetCle) } }, select: { slug: true } })).map((b) => b.slug);
}
