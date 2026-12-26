/**
 * Maillage interne de l'annuaire.
 *
 * Treize millions de fiches déposées côte à côte sans un lien entre elles
 * forment treize millions de culs-de-sac : un robot qui en visite une repart
 * aussitôt, et le référencement ne décolle jamais. Les annuaires installés ne
 * publient d'ailleurs aucun plan de site — ni societe.com ni pappers.fr n'en
 * exposent un ; ce qui les fait explorer, c'est la densité de leurs liens
 * internes, que chaque fiche entretient vers ses voisines.
 *
 * Ce module produit les deux étages qui manquaient : les pages de regroupement
 * (secteur, puis département, puis commune) et les liens latéraux d'une fiche
 * vers ses semblables.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { DEPARTEMENTS, SECTEURS, libelleSecteur, nomDepartement } from "@/lib/referentiels/naf";

/** Réduit un libellé à un fragment d'URL stable. */
export function slug(valeur: string): string {
  return valeur
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
}

/**
 * Un département s'écrit `13-bouches-du-rhone`. Le code ouvre le segment pour
 * lever l'ambiguïté des homonymes — la Corse-du-Sud et la Haute-Corse
 * partagent une racine, et beaucoup de communes portent le même nom d'un
 * bout à l'autre du pays.
 */
export function slugDepartement(code: string): string | null {
  const nom = nomDepartement(code);
  return nom ? `${code.toLowerCase()}-${slug(nom)}` : null;
}

export function departementDepuisSlug(fragment: string): string | null {
  const code = fragment.split("-")[0]?.toUpperCase() ?? "";
  return DEPARTEMENTS.some((d) => d.code === code) ? code : null;
}

export function secteurExiste(code: string): boolean {
  return SECTEURS.some((s) => s.code === code);
}

/** Chemins canoniques des pages de regroupement. */
export const cheminSecteur = (secteur: string) => `/annuaire/${secteur}`;
export const cheminDepartement = (secteur: string, code: string) => {
  const d = slugDepartement(code);
  return d ? `/annuaire/${secteur}/${d}` : null;
};
export const cheminCommune = (secteur: string, code: string, commune: string) => {
  const d = slugDepartement(code);
  return d ? `/annuaire/${secteur}/${d}/${slug(commune)}` : null;
};

/** Au-delà de ce temps, une page se passe de ses liens plutôt que de tomber en erreur. */
const DELAI_LIENS_MS = 3_000;

/** Exécute une lecture avec des réglages de la base qui ne valent que pour elle. */
async function avec<T>(reglages: string[], lecture: Prisma.PrismaPromise<T>): Promise<T> {
  const resultats = await prisma.$transaction([...reglages.map((r) => prisma.$executeRawUnsafe(`SET LOCAL ${r}`)), lecture]);
  return resultats[resultats.length - 1] as T;
}

/**
 * Lit une donnée d'accompagnement sans jamais faire tomber la page.
 *
 * La base coupe toute requête à douze secondes, et une requête coupée donnait
 * une erreur 500, à chaque visite. Une liste de liens ne vaut pas une page :
 * celle-ci est coupée à trois secondes, et la page s'affiche sans elle. Toute
 * autre erreur continue de remonter.
 */
export async function bornee<T, S>(quoi: string, lecture: Prisma.PrismaPromise<T>, sinon: S, reglages: string[] = []): Promise<T | S> {
  try {
    return await avec([`statement_timeout = ${DELAI_LIENS_MS}`, ...reglages], lecture);
  } catch (e) {
    if (!/57014|statement timeout/.test(String(e))) throw e;
    console.error(`[maillage] ${quoi} : plus de ${DELAI_LIENS_MS} ms, page servie sans.`);
    return sinon;
  }
}

/** Champs communs aux listes de l'annuaire. */
export const CHAMPS_LISTE = {
  id: true,
  slug: true,
  denomination: true,
  enseigne: true,
  commune: true,
  adresseSiege: true,
  nafLibelle: true,
  siteWeb: true,
  _count: { select: { signalements: true } },
} as const;

export type LigneListe = {
  id: string;
  slug: string;
  denomination: string;
  enseigne: string | null;
  commune: string | null;
  adresseSiege: string | null;
  nafLibelle: string | null;
  siteWeb: string | null;
  _count: { signalements: number };
};

/** À partir de ce nombre de sociétés, un lieu se lit dans l'ordre de l'index. */
const LIEU_DENSE = 15_000;

/**
 * Liste d'entreprises, celles qui portent un signal d'abord.
 *
 * Trier directement par nombre de signalements obligerait la base à parcourir
 * tout le secteur — deux cent mille lignes pour en afficher soixante. On
 * procède donc en trois lectures qui s'appuient chacune sur un index : les
 * entreprises déclarées, puis celles dont on connaît le site, puis le reste par
 * ordre alphabétique. Ce dernier tri seul remonterait les dénominations
 * commençant par une ponctuation, « # HASHTAG LAVAGE » ou « +AUTO », et
 * donnerait à la page l'aspect d'un déversement de données brutes.
 *
 * `nombre` est celui du lieu, s'il est connu. Dans une grande ville, la base se
 * croit dix fois plus petite qu'elle n'est, et choisit de lire toutes les
 * sociétés pour les trier : on l'oblige alors à suivre l'ordre alphabétique de
 * l'index, qui s'arrête dès que la page est pleine.
 */
export async function listerAvecSignalDAbord(
  where: Prisma.EntrepriseWhereInput,
  take: number,
  nombre = 0,
): Promise<LigneListe[]> {
  const lignes: LigneListe[] = [];
  const vus: string[] = [];

  const etapes: Prisma.EntrepriseWhereInput[] = [
    { signalements: { some: { moderation: "PUBLIE" } } },
    { siteWeb: { not: null } },
    {},
  ];

  const ordonnee = nombre > LIEU_DENSE ? ["enable_sort = off"] : [];
  for (const [rang, filtre] of etapes.entries()) {
    if (lignes.length >= take) break;
    const lecture = prisma.entreprise.findMany({
      where: { ...where, ...filtre, ...(vus.length ? { id: { notIn: vus } } : {}) },
      select: CHAMPS_LISTE,
      orderBy: { denomination: "asc" },
      take: take - lignes.length,
    });
    // Les deux premières lectures disent seulement qui passe devant. La
    // dernière fait la page : elle garde le temps entier, et son erreur.
    const lot: LigneListe[] =
      rang === 0 ? await bornee("sociétés signalées", lecture, [])
      : rang === 1 ? await bornee("sociétés dont le site est connu", lecture, [], ordonnee)
      : await avec(ordonnee, lecture);
    lignes.push(...lot);
    vus.push(...lot.map((l) => l.id));
  }

  return lignes;
}

/**
 * Décomptes de l'annuaire, lus dans la table recalculée chaque nuit.
 *
 * Compter en direct coûtait près de deux secondes sur la page d'accueil de
 * l'annuaire — treize millions de lignes parcourues pour afficher seize
 * nombres. Un repli sur le comptage direct reste prévu : sans lui, la page
 * serait vide tant que la tâche nocturne n'a pas tourné une première fois.
 */
export async function decomptes(secteur?: string): Promise<Map<string, number>> {
  const lignes = await prisma.compteurAnnuaire.findMany({
    where: secteur ? { secteur, departement: { not: "" } } : { departement: "" },
    select: { secteur: true, departement: true, nombre: true },
  });
  if (lignes.length > 0) {
    return new Map(lignes.map((l) => [secteur ? l.departement : l.secteur, l.nombre]));
  }

  const groupes = await prisma.entreprise.groupBy({
    by: secteur ? ["departement"] : ["secteur"],
    _count: { _all: true },
    where: {
      etatAdministratif: "ACTIVE",
      ...(secteur ? { secteur, departement: { not: null } } : {}),
    },
  });
  return new Map(
    groupes.map((g) => [
      (secteur ? (g as { departement: string | null }).departement : (g as { secteur: string | null }).secteur) ?? "autre",
      g._count._all,
    ]),
  );
}

export type CommuneFournie = { communeSlug: string; commune: string; nombre: number };

/**
 * Les communes d'un département qui comptent le plus d'entreprises d'un secteur.
 *
 * Le regroupement portait sur `commune`, le nom en clair, absent de l'index :
 * pour compter, la base ouvrait une à une toutes les sociétés du secteur dans
 * le département. Relevé en production le 26 décembre 2026, quatre pages
 * d'annuaire sur trente-deux en erreur 500, dont Paris, Marseille et Nice.
 *
 * On compte donc sur la forme normalisée, que l'index contient, puis on lit un
 * seul nom par commune retenue.
 */
export function communesDuDepartement(secteur: string, departement: string, combien: number): Promise<CommuneFournie[]> {
  return bornee("communes du département", prisma.$queryRaw<CommuneFournie[]>`
    SELECT g."communeSlug", nom.commune, g.nombre
    FROM (
      SELECT "communeSlug", count(*)::int AS nombre FROM "Entreprise"
      WHERE secteur = ${secteur} AND departement = ${departement} AND "etatAdministratif" = 'ACTIVE' AND "communeSlug" IS NOT NULL
      GROUP BY "communeSlug" ORDER BY count(*) DESC, "communeSlug" LIMIT ${combien}
    ) g
    CROSS JOIN LATERAL (
      SELECT e.commune FROM "Entreprise" e
      WHERE e.secteur = ${secteur} AND e.departement = ${departement} AND e."communeSlug" = g."communeSlug" AND e.commune IS NOT NULL
      LIMIT 1
    ) nom
    ORDER BY g.nombre DESC, g."communeSlug"`, []);
}

export type Voisine = {
  id: string;
  slug: string;
  denomination: string;
  commune: string | null;
  nafLibelle: string | null;
  signalements: number;
};

/**
 * Huit voisines au plus, lues sans aucun tri. En SQL, et c'est tout l'intérêt.
 *
 * Le tri par nom avait été retiré le 3 septembre pour cette raison précise,
 * mais `findMany` limité par `take` ajoute de lui-même « ORDER BY id », que
 * rien ne montre dans le code : la correction n'a jamais agi. Pour rendre les
 * huit premières, la base devait toujours lire toutes les sociétés du secteur
 * dans la ville. Relevé en production le 26 décembre 2026 : cinq fiches sur
 * soixante en erreur 500 à chaque visite, à Paris et à Marseille.
 *
 * Sans tri, elle prend les huit premières que l'index lui donne et s'arrête.
 */
const lire = (ou: Prisma.Sql, combien = 8): Promise<Voisine[]> =>
  bornee("entreprises voisines", prisma.$queryRaw<Voisine[]>`
    SELECT e.id, e.slug, e.denomination, e.commune, e."nafLibelle",
      (SELECT count(*)::int FROM "Signalement" s WHERE s."entrepriseId" = e.id) AS signalements
    FROM "Entreprise" e WHERE e."etatAdministratif" = 'ACTIVE' AND ${ou} LIMIT ${combien}`, []);

/**
 * Entreprises du même secteur, en privilégiant celles qui portent une
 * déclaration.
 *
 * Le tri direct par nombre de signalements paraissait naturel mais coûtait un
 * balayage complet : pour désigner huit voisines, la base triait les deux cent
 * mille entreprises du secteur, et la fiche mettait neuf secondes à s'afficher.
 * On part donc de la table des signalements — quelques centaines de lignes —
 * puis on complète avec une lecture d'index. Le résultat est le même, à ceci
 * près qu'il s'obtient en quelques millisecondes.
 */
async function voisinesDuSecteur(secteur: string, siren: string): Promise<Voisine[]> {
  const meme = Prisma.sql`e.secteur = ${secteur} AND e.siren <> ${siren}`;
  const signales = await lire(Prisma.sql`${meme} AND e.id IN (SELECT "entrepriseId" FROM "Signalement" WHERE moderation = 'PUBLIE')`);
  if (signales.length >= 8) return signales;

  const complement = await lire(Prisma.sql`${meme} AND e."siteWeb" IS NOT NULL
    AND e.id <> ALL(${signales.map((e) => e.id)}::text[])`, 8 - signales.length);
  return [...signales, ...complement];
}

/**
 * Entreprises à proposer depuis une fiche.
 *
 * L'ordre des tentatives va du plus proche au plus lâche : même métier dans la
 * même commune, puis même métier dans le département, puis toute activité dans
 * la commune. Une fiche sans adresse — c'est le cas tant que les
 * établissements ne sont pas importés — se rabat sur le seul secteur, ce qui
 * suffit à rendre le graphe parcourable en attendant.
 */
export async function voisines(entreprise: {
  siren: string;
  secteur: string | null;
  departement: string | null;
  commune: string | null;
  communeSlug: string | null;
}): Promise<{ memeVille: Voisine[]; memeDepartement: Voisine[]; memeSecteur: Voisine[] }> {
  const { siren, secteur, departement, communeSlug } = entreprise;
  const [memeVille, memeDepartement, memeSecteur] = await Promise.all([
    // Sur la forme normalisée, et avec le département : c'est la seule
    // combinaison que couvre l'index composite.
    communeSlug && departement && secteur
      ? lire(Prisma.sql`e.secteur = ${secteur} AND e.departement = ${departement} AND e."communeSlug" = ${communeSlug} AND e.siren <> ${siren}`)
      : [],
    departement && secteur
      ? lire(Prisma.sql`e.secteur = ${secteur} AND e.departement = ${departement} AND e.siren <> ${siren}`)
      : [],
    secteur ? voisinesDuSecteur(secteur, siren) : [],
  ]);

  const vus = new Set<string>();
  const filtrer = (lignes: Voisine[]) =>
    lignes.filter((l) => {
      if (vus.has(l.slug)) return false;
      vus.add(l.slug);
      return true;
    });

  return {
    memeVille: filtrer(memeVille),
    memeDepartement: filtrer(memeDepartement),
    memeSecteur: filtrer(memeSecteur),
  };
}

export { libelleSecteur, nomDepartement, SECTEURS, DEPARTEMENTS };
