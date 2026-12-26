/**
 * L'annuaire : quelles fiches, dans quel ordre, sur quelle page.
 *
 * Chaque fiche utile a une place fixe. Une société est dans la liste de son
 * département et dans celle de sa commune ; une boutique, dans la liste des
 * boutiques de son secteur. Ces listes se lisent telles quelles dans la base au
 * moment de la visite : la première et la dernière page parlent du même état.
 *
 * Trois nombres ne se confondent jamais : les sociétés recensées au répertoire,
 * les fiches documentées que la liste montre toutes, et le reste, qui se trouve
 * par la recherche. Auparavant la page annonçait 3 781 entreprises et en liait
 * 120, sans dire où étaient les autres.
 *
 * Les sociétés recensées se comptent la nuit. Une même table dit alors à la page
 * et au plan de site si la liste est proposée à Google.
 */
import type { PrismaClient } from "@prisma/client";
import type { Client } from "../faits/retraits";
import { communeEnTitre } from "../format";
import { DEPARTEMENTS, SECTEURS, slugDepartement } from "../maillage";
import { reglage } from "../options";
import { PAR_PAGE, nombreDePages } from "../pagination";
import { partitionDe } from "./commun";
import { SURSIS_BASCULE_JOURS, SURSIS_COLLECTE_JOURS, politiqueActive, type Politique } from "./decider";
import { cleTri } from "./ligne";

export type Niveau = "secteur" | "departement" | "commune" | "boutiques";
export type Perimetre = { type: "ENTREPRISE" | "BOUTIQUE"; secteur: string; departement: string; communeSlug?: string };

/** Une liste n'est proposée à Google que si elle mène à assez de fiches utiles. */
export const SEUIL_LISTE = reglage("SEUIL_LISTE", 10, { min: 1 });
/** Elle ne sort qu'une fois descendue nettement plus bas : une fiche en moins ne la fait pas clignoter. */
const SEUIL_SORTIE = Math.ceil(SEUIL_LISTE * 0.7);
/** Autres sociétés recensées, montrées quand la liste d'une commune est courte. */
const COMPLEMENT = 40;

/** Segment d'adresse réservé à la liste des boutiques d'un secteur. */
export const SEGMENT_BOUTIQUES = "boutiques-en-ligne";
export const cheminBoutiques = (secteur: string): string => `/annuaire/${secteur}/${SEGMENT_BOUTIQUES}`;

// ── Lire une liste ───────────────────────────────────────────────────────────

export type Entree = { cle: string; chemin: string; libelle: string; commune: string | null; communeSlug: string; resume: string | null; demarche: boolean };

const ouDe = (p: Perimetre): { sql: string; valeurs: unknown[] } => ({
  sql: `type = $1::"TypeFiche" AND indexable AND secteur = $2 AND departement = $3${p.communeSlug === undefined ? "" : ` AND "communeSlug" = $4`}`,
  valeurs: [p.type, p.secteur, p.departement, ...(p.communeSlug === undefined ? [] : [p.communeSlug])],
});

export async function compter(client: Client, p: Perimetre): Promise<number> {
  const { sql, valeurs } = ouDe(p);
  const [{ n }] = await client.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "FichePublique" WHERE ${sql}`, ...valeurs);
  return n;
}

/**
 * Une page de la liste. `null` : ce numéro n'existe pas.
 *
 * L'ordre va jusqu'à la clé, unique : deux sociétés du même nom dans la même
 * ville gardent chacune leur place, et rien n'est montré deux fois. Les fiches
 * sautées ne sont lues que dans l'index.
 */
export async function lirePageDe(client: Client, p: Perimetre, page: number): Promise<{ total: number; pages: number; entrees: Entree[] } | null> {
  const { sql, valeurs } = ouDe(p);
  const [total, entrees] = await Promise.all([
    compter(client, p),
    client.$queryRawUnsafe<Entree[]>(
      `SELECT f.cle, f.chemin, f.libelle, f.commune, f."communeSlug", f.resume, f.demarche
       FROM (SELECT type, cle FROM "FichePublique" WHERE ${sql} ORDER BY "communeSlug", "libelleTri", cle LIMIT ${PAR_PAGE} OFFSET ${(page - 1) * PAR_PAGE}) k
       JOIN "FichePublique" f ON f.type = k.type AND f.cle = k.cle ORDER BY f."communeSlug", f."libelleTri", f.cle`,
      ...valeurs,
    ),
  ]);
  const pages = nombreDePages(total);
  return page > pages ? null : { total, pages, entrees };
}

export type Lieu = { niveau: Niveau; chemin: string; libelle: string; secteur: string; departement: string; communeSlug: string; recensees: number; proposees: number; indexable: boolean };

const CHAMPS_LIEU = `famille AS niveau, chemin, libelle, secteur, departement, "communeSlug", coalesce(recensees, 0) AS recensees, coalesce(proposees, 0) AS proposees, indexable`;

/** Les lignes de nuit de pages connues d'avance, dans l'ordre demandé. Celles que le calcul n'a pas gardées manquent. */
export async function lireLieux(client: Client, chemins: string[]): Promise<Lieu[]> {
  const lignes = await client.$queryRawUnsafe<Lieu[]>(`SELECT ${CHAMPS_LIEU} FROM "FichePublique" WHERE type = 'ANNUAIRE' AND cle = ANY($1::text[])`, chemins);
  const rang = new Map(chemins.map((c, i) => [c, i]));
  return lignes.sort((a, b) => rang.get(a.chemin)! - rang.get(b.chemin)!);
}

export const lesSecteurs = (client: Client): Promise<Lieu[]> => lireLieux(client, SECTEURS.map((s) => `/annuaire/${s.code}`));
export const lesBoutiques = (client: Client): Promise<Lieu[]> => lireLieux(client, SECTEURS.map((s) => cheminBoutiques(s.code)));
export const lesDepartements = (client: Client, secteur: string): Promise<Lieu[]> => lireLieux(client, DEPARTEMENTS.map((d) => `/annuaire/${secteur}/${slugDepartement(d.code)}`));
/** Le même lieu dans les autres secteurs. */
export const memeLieu = (client: Client, secteur: string, departement: string, communeSlug = ""): Promise<Lieu[]> =>
  lireLieux(client, SECTEURS.filter((s) => s.code !== secteur).map((s) => [`/annuaire/${s.code}`, slugDepartement(departement), communeSlug].filter(Boolean).join("/")));

/**
 * Les communes d'un département qui ont au moins une fiche documentée, par ordre
 * alphabétique. Les autres gardent leur page, mais rien n'y mène : relier cent
 * mille pages sans fiche utile n'aiderait ni le lecteur ni l'exploration.
 */
export const lesCommunes = (client: Client, secteur: string, departement: string): Promise<Lieu[]> =>
  client.$queryRawUnsafe<Lieu[]>(`SELECT ${CHAMPS_LIEU} FROM "FichePublique" WHERE type = 'ANNUAIRE' AND indexable = ANY('{t,f}') AND secteur = $1 AND departement = $2 AND "communeSlug" <> '' ORDER BY "libelleTri", cle`, secteur, departement);

/** Douze communes qui suivent dans l'alphabet, en repassant par le début : chacune est citée par d'autres. */
export function communesSuivantes<T extends { communeSlug: string }>(communes: T[], ici: string): T[] {
  const i = communes.findIndex((c) => c.communeSlug > ici);
  const tour = i < 0 ? communes : [...communes.slice(i), ...communes.slice(0, i)];
  return tour.filter((c) => c.communeSlug !== ici).slice(0, 12);
}

/**
 * D'autres sociétés de la commune, dont on ne connaît que l'identité.
 *
 * Sans tri demandé à la base : PostgreSQL préférerait l'index alphabétique du
 * secteur et le parcourrait en entier pour les petites communes. Quarante lignes
 * prises dans l'index du lieu, puis rangées ici.
 */
export async function autresRecensees(client: Client, p: { secteur: string; departement: string; communeSlug: string }): Promise<{ siren: string; chemin: string; nom: string }[]> {
  const lignes = await client.$queryRawUnsafe<{ siren: string; slug: string; denomination: string }[]>(
    `SELECT e.siren, e.slug, e.denomination FROM "Entreprise" e
     WHERE e.secteur = $1 AND e.departement = $2 AND e."communeSlug" = $3 AND e."etatAdministratif" = 'ACTIVE'
       AND NOT EXISTS (SELECT 1 FROM "FichePublique" f WHERE f.type = 'ENTREPRISE' AND f.cle = e.siren AND f.indexable)
       AND NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e.siren AND r.portee = 'FICHE' AND r."leveLe" IS NULL)
     LIMIT ${COMPLEMENT}`,
    p.secteur, p.departement, p.communeSlug,
  );
  return lignes.map((l) => ({ siren: l.siren, chemin: `/entreprises/${l.slug}`, nom: l.denomination })).sort((a, b) => a.nom.localeCompare(b.nom, "fr") || a.siren.localeCompare(b.siren));
}

/** Y a-t-il au moins une société de ce secteur dans ce département ? Une ligne lue dans l'index. */
export const societeAuDepartement = async (client: Client, secteur: string, departement: string): Promise<boolean> =>
  (await client.$queryRawUnsafe<unknown[]>(`SELECT 1 AS ok FROM "Entreprise" WHERE secteur = $1 AND departement = $2 AND "etatAdministratif" = 'ACTIVE' LIMIT 1`, secteur, departement)).length > 0;

/** Combien de sociétés, sans jamais compter au-delà : pour une page que le calcul de nuit n'a pas gardée. */
export async function recenserCommune(client: Client, p: { secteur: string; departement: string; communeSlug: string }, plafond = 5_000): Promise<{ nom: string; recensees: number } | null> {
  const [l] = await client.$queryRawUnsafe<{ nom: string | null; n: number }[]>(
    `SELECT max(x.commune) AS nom, count(*)::int AS n FROM (SELECT commune FROM "Entreprise" WHERE secteur = $1 AND departement = $2 AND "communeSlug" = $3 LIMIT ${plafond}) x`, p.secteur, p.departement, p.communeSlug,
  );
  return l?.nom ? { nom: l.nom, recensees: l.n } : null;
}

// ── Décider ──────────────────────────────────────────────────────────────────

export type ListeAvant = { indexable: boolean; politique: string; sursisJusquau: Date | null; empreinte: string; modifieeLe: Date };
export type DecisionListe = { indexable: boolean; motif: string; sursisJusquau: Date | null };

/**
 * Une page de liste mérite-t-elle d'être proposée ?
 *
 * La règle d'origine montrait tous les secteurs et départements, aucune commune.
 * La nouvelle regarde ce que la liste contient. Une page déjà proposée ne sort
 * pas d'un coup : elle a le même délai que les fiches. `nouvelle` désigne une
 * liste apparue depuis le premier calcul : l'ancienne règle ne l'a jamais
 * montrée, elle n'a donc rien à préserver.
 */
export function deciderListe(niveau: Niveau, compte: { recensees: number; proposees: number }, c: { politique: Politique; maintenant: Date; avant?: ListeAvant | null; nouvelle?: boolean }): DecisionListe {
  const oui = (motif: string, sursisJusquau: Date | null = null): DecisionListe => ({ indexable: true, motif, sursisJusquau });
  const peuplee = compte.recensees + compte.proposees > 0;
  const origine = peuplee && (niveau === "secteur" || niveau === "departement");
  if (c.politique === "origine") return origine ? oui("regle-origine") : { indexable: false, motif: "hors-regle-origine", sursisJusquau: null };
  if (niveau === "secteur" && peuplee) return oui("navigation");
  if (compte.proposees >= SEUIL_LISTE) return oui("liste-utile");
  const { avant } = c;
  if (avant?.indexable && !avant.sursisJusquau && avant.politique === "services" && compte.proposees >= SEUIL_SORTIE) return oui("liste-utile");
  if (peuplee && (avant ? avant.indexable : origine && !c.nouvelle)) {
    const bascule = !avant || avant.politique !== "services";
    const fin = avant?.sursisJusquau ?? new Date(c.maintenant.getTime() + (bascule ? SURSIS_BASCULE_JOURS : SURSIS_COLLECTE_JOURS) * 86_400_000);
    if (fin > c.maintenant) return oui("sursis", fin);
  }
  return { indexable: false, motif: "liste-courte", sursisJusquau: null };
}

export type Endroit = { niveau: Niveau; secteur: string; departement: string; communeSlug: string };
export type SimulationListes = Record<Niveau, { avant: number; apres: number; entrees: number; sorties: number; enSursis: number }>;
const NIVEAUX: Niveau[] = ["secteur", "departement", "commune", "boutiques"];
/** Listes traitées à la fois. Il y en a trois cent mille : ensemble, elles ne tiennent pas dans la mémoire d'un petit serveur. */
const PAR_LOT = 5_000;
const cleEndroit = (e: Endroit) => [e.niveau, e.secteur, e.departement, e.communeSlug].join("|");

/** Les listes où une fiche proposée prend place. */
export function endroitsDe(f: { type: string; secteur: string; departement: string; communeSlug: string }): Endroit[] {
  if (f.type === "BOUTIQUE") return [{ niveau: "boutiques", secteur: f.secteur, departement: "", communeSlug: "" }];
  const l: Endroit[] = [{ niveau: "secteur", secteur: f.secteur, departement: "", communeSlug: "" }];
  if (f.departement) l.push({ niveau: "departement", secteur: f.secteur, departement: f.departement, communeSlug: "" });
  if (f.departement && f.communeSlug) l.push({ niveau: "commune", secteur: f.secteur, departement: f.departement, communeSlug: f.communeSlug });
  return l;
}

/** Combien de fiches proposées dans chaque liste. On n'en garde que le nombre : un million de fiches ne tiendraient pas en mémoire. */
export type Places = Map<string, Endroit & { proposees: number }>;
export function placer(places: Places, f: Parameters<typeof endroitsDe>[0]): void {
  for (const e of endroitsDe(f)) {
    const cle = cleEndroit(e);
    const l = places.get(cle);
    if (l) l.proposees++; else places.set(cle, { ...e, proposees: 1 });
  }
}

/** Quelles listes seraient proposées si ces fiches-là étaient publiées ? Ne fait que lire. */
export async function simulerListes(client: Client, places: Places, c: { politique: Politique; maintenant: Date }): Promise<SimulationListes> {
  const bilan = Object.fromEntries(NIVEAUX.map((n) => [n, { avant: 0, apres: 0, entrees: 0, sorties: 0, enSursis: 0 }])) as SimulationListes;
  const reste = new Map(places);
  let dejaCalcule = false;
  const juger = (l: Endroit & { recensees: number }, enLigne: ListeAvant | null) => {
    const cle = cleEndroit(l);
    const compte = { recensees: l.recensees, proposees: reste.get(cle)?.proposees ?? 0 };
    reste.delete(cle);
    const b = bilan[l.niveau];
    const avant = enLigne ? enLigne.indexable : !dejaCalcule && deciderListe(l.niveau, compte, { politique: "origine", maintenant: c.maintenant }).indexable;
    const apres = deciderListe(l.niveau, compte, { ...c, avant: enLigne, nouvelle: !enLigne && dejaCalcule });
    if (avant) b.avant++;
    if (apres.indexable) b.apres++;
    if (!avant && apres.indexable) b.entrees++;
    if (avant && !apres.indexable) b.sorties++;
    if (apres.motif === "sursis") b.enSursis++;
  };
  for (let cle = ""; ;) {
    const lignes = await client.$queryRawUnsafe<(ListeAvant & Endroit & { cle: string; recensees: number })[]>(`SELECT cle, famille AS niveau, secteur, departement, "communeSlug", coalesce(recensees, 0) AS recensees, indexable, politique, "sursisJusquau", empreinte, "modifieeLe" FROM "FichePublique" WHERE type = 'ANNUAIRE' AND cle > $1 ORDER BY cle LIMIT ${PAR_LOT}`, cle);
    if (!lignes.length) break;
    dejaCalcule = true;
    cle = lignes[lignes.length - 1].cle;
    for (const l of lignes) juger(l, l);
  }
  // Avant le premier calcul de l'annuaire, le décompte de chaque nuit dit ce qui est proposé.
  if (!dejaCalcule) for (const x of await client.compteurAnnuaire.findMany({ where: { nombre: { gt: 0 } } })) juger({ niveau: x.departement ? "departement" : "secteur", secteur: x.secteur, departement: x.departement, communeSlug: "", recensees: x.nombre }, null);
  for (const l of [...reste.values()]) juger({ ...l, recensees: 0 }, null);
  return bilan;
}

// ── Compter la nuit ──────────────────────────────────────────────────────────

export type BilanAnnuaire = { dureeMs: number; pages: number; proposees: number; entrees: number; sorties: number; parNiveau: Record<Niveau, { pages: number; proposees: number }>; ecrites: number };
type Compte = { niveau: Niveau; secteur: string; departement: string; communeSlug: string; commune: string | null; recensees: number; proposees: number; empreinte: string; chemin: string; libelle: string };
type Enligne = { aIndexable: boolean; aPolitique: string; aSursis: Date | null; aEmpreinte: string; aModifiee: Date };

const LISIBLES = JSON.stringify(DEPARTEMENTS.map((d) => ({ code: d.code, segment: slugDepartement(d.code), nom: d.nom })));
const CODES_SECTEURS = SECTEURS.map((s) => s.code);

/** Compte tout en un seul passage sur le répertoire, étage par étage. Le résultat reste dans la base, dans la table provisoire « compte ». */
async function recenser(tx: Client): Promise<void> {
  await tx.$executeRawUnsafe(`CREATE TEMP TABLE lieu ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($1::jsonb) AS d(code text, segment text, nom text)`, LISIBLES);
  await tx.$executeRawUnsafe(
    `CREATE TEMP TABLE recensement ON COMMIT DROP AS
     SELECT r.secteur, coalesce(l.code, '') AS departement, CASE WHEN l.code IS NULL THEN '' ELSE r."communeSlug" END AS "communeSlug", sum(r.n)::int AS n
     FROM (SELECT CASE WHEN secteur = ANY($1::text[]) THEN secteur ELSE 'autre' END AS secteur, coalesce(departement, '') AS departement, coalesce("communeSlug", '') AS "communeSlug", count(*) AS n FROM "Entreprise" WHERE "etatAdministratif" = 'ACTIVE' GROUP BY 1, 2, 3) r
     LEFT JOIN lieu l ON l.code = r.departement GROUP BY 1, 2, 3`, CODES_SECTEURS,
  );
  // Une page vaut par les fiches qu'elle liste : c'est leur ensemble, et lui
  // seul, qui date la page. Un nombre de sociétés recensées qui bouge n'y change rien.
  await tx.$executeRawUnsafe(
    `CREATE TEMP TABLE compte ON COMMIT DROP AS
     WITH p AS (
       SELECT secteur, departement, "communeSlug", max(commune) AS commune, count(*)::int AS n, md5(string_agg(cle, ',' ORDER BY cle)) AS e
       FROM "FichePublique" WHERE type = 'ENTREPRISE' AND indexable GROUP BY 1, 2, 3
     ), t AS (
       SELECT secteur, departement, "communeSlug", p.commune, coalesce(r.n, 0) AS recensees, coalesce(p.n, 0) AS proposees, coalesce(p.e, '') AS e
       FROM recensement r FULL JOIN p USING (secteur, departement, "communeSlug")
     ), x AS (
       SELECT 'secteur' AS niveau, secteur, '' AS departement, '' AS "communeSlug", NULL::text AS commune, sum(recensees)::int AS recensees, sum(proposees)::int AS proposees, md5(string_agg(e, ',' ORDER BY departement, "communeSlug")) AS empreinte FROM t GROUP BY secteur
       UNION ALL
       SELECT 'departement', secteur, departement, '', NULL, sum(recensees)::int, sum(proposees)::int, md5(string_agg(e, ',' ORDER BY "communeSlug")) FROM t WHERE departement <> '' GROUP BY secteur, departement
       UNION ALL
       SELECT 'commune', secteur, departement, "communeSlug", commune, recensees, proposees, e FROM t WHERE departement <> '' AND "communeSlug" <> '' AND proposees > 0
       UNION ALL
       SELECT 'boutiques', secteur, '', '', NULL, 0, count(*)::int, md5(string_agg(cle, ',' ORDER BY cle)) FROM "FichePublique" WHERE type = 'BOUTIQUE' AND indexable GROUP BY secteur
     )
     SELECT x.niveau, x.secteur, x.departement, x."communeSlug", x.recensees, x.proposees, x.empreinte,
       coalesce(x.commune, CASE WHEN x."communeSlug" <> '' THEN (SELECT e.commune FROM "Entreprise" e WHERE e.secteur = x.secteur AND e.departement = x.departement AND e."communeSlug" = x."communeSlug" LIMIT 1) END) AS commune,
       '/annuaire/' || x.secteur || CASE x.niveau WHEN 'secteur' THEN '' WHEN 'boutiques' THEN '/${SEGMENT_BOUTIQUES}' ELSE '/' || l.segment || CASE WHEN x."communeSlug" = '' THEN '' ELSE '/' || x."communeSlug" END END AS chemin,
       coalesce(l.nom, x.secteur) AS libelle
     FROM x LEFT JOIN lieu l ON l.code = x.departement WHERE x.niveau IN ('secteur', 'boutiques') OR l.code IS NOT NULL`,
  );
  await tx.$executeRawUnsafe(`CREATE UNIQUE INDEX compte_chemin ON compte (chemin)`);
  await tx.$executeRawUnsafe(`ANALYZE compte`);
}

const libelleDe = (c: Compte): string => (c.niveau === "commune" ? communeEnTitre(c.commune ?? c.communeSlug) : c.niveau === "departement" ? c.libelle : (SECTEURS.find((s) => s.code === c.secteur)?.libelle ?? c.secteur));

/** Recompte les listes, décide lesquelles proposer, et remplace l'ancien état d'un bloc. */
export async function recalculerAnnuaire(client: PrismaClient, o: { politique?: Politique; maintenant?: Date } = {}): Promise<BilanAnnuaire> {
  const debut = Date.now();
  const politique = o.politique ?? politiqueActive();
  const maintenant = o.maintenant ?? new Date();
  return client.$transaction(async (tx) => {
    await recenser(tx);
    const [{ dejaCalcule }] = await tx.$queryRawUnsafe<{ dejaCalcule: boolean }[]>(`SELECT EXISTS (SELECT 1 FROM "FichePublique" WHERE type = 'ANNUAIRE') AS "dejaCalcule"`);
    const parNiveau = Object.fromEntries(NIVEAUX.map((n) => [n, { pages: 0, proposees: 0 }])) as BilanAnnuaire["parNiveau"];
    let [entrees, sorties] = [0, 0];
    for (let apres = ""; ;) {
      const lot = await tx.$queryRawUnsafe<(Compte & (Enligne | Record<keyof Enligne, null>))[]>(
        `SELECT c.*, a.indexable AS "aIndexable", a.politique AS "aPolitique", a."sursisJusquau" AS "aSursis", a.empreinte AS "aEmpreinte", a."modifieeLe" AS "aModifiee"
         FROM compte c LEFT JOIN "FichePublique" a ON a.type = 'ANNUAIRE' AND a.cle = c.chemin WHERE c.chemin > $1 ORDER BY c.chemin LIMIT ${PAR_LOT}`, apres,
      );
      if (!lot.length) break;
      apres = lot[lot.length - 1].chemin;
      const aEcrire = lot.map((c) => {
        const a: ListeAvant | null = c.aModifiee ? { indexable: c.aIndexable, politique: c.aPolitique, sursisJusquau: c.aSursis, empreinte: c.aEmpreinte, modifieeLe: c.aModifiee } : null;
        const d = deciderListe(c.niveau, c, { politique, maintenant, avant: a, nouvelle: !a && dejaCalcule });
        const change = !a || a.empreinte !== c.empreinte;
        parNiveau[c.niveau].pages++;
        if (d.indexable) parNiveau[c.niveau].proposees++;
        if (a && d.indexable && !a.indexable) entrees++;
        if (a?.indexable && !d.indexable) sorties++;
        const libelle = libelleDe(c);
        return { cle: c.chemin, chemin: c.chemin, partition: partitionDe(`ANNUAIRE:${c.chemin}`), etat: d.indexable ? "INDEXABLE" : "CONSULTABLE", indexable: d.indexable, dansPlan: d.indexable, motifs: [d.motif], sursisJusquau: d.sursisJusquau, libelle, libelleTri: cleTri(libelle), secteur: c.secteur, departement: c.departement, communeSlug: c.communeSlug, commune: c.niveau === "commune" ? libelle : null, famille: c.niveau, recensees: c.recensees, proposees: c.proposees, empreinte: c.empreinte, modifieeLe: change ? maintenant : a.modifieeLe, politique };
      });
      await tx.$executeRawUnsafe(
        `INSERT INTO "FichePublique" (type, cle, chemin, etat, indexable, "dansAnnuaire", "dansPlan", motifs, services, "sourcesDecisives", "sursisJusquau", libelle, "libelleTri", commune, secteur, departement, "communeSlug", famille, anneau, partition, demarche, recensees, proposees, numero, empreinte, "modifieeLe", "decideeLe", "premiereEligibiliteLe", politique)
         SELECT 'ANNUAIRE', cle, chemin, etat::"EtatPublication", indexable, false, "dansPlan", motifs, '{}', '{}', "sursisJusquau", libelle, "libelleTri", commune, secteur, departement, "communeSlug", famille, 0, partition, false, recensees, proposees, 1, empreinte, "modifieeLe", now(), CASE WHEN indexable THEN now() END, politique
         FROM jsonb_to_recordset($1::jsonb) AS s(cle text, chemin text, partition int, etat text, indexable boolean, "dansPlan" boolean, motifs text[], "sursisJusquau" timestamp, libelle text, "libelleTri" text, commune text, secteur text, departement text, "communeSlug" text, famille text, recensees int, proposees int, empreinte text, "modifieeLe" timestamp, politique text)
         ON CONFLICT (type, cle) DO UPDATE SET partition = EXCLUDED.partition, etat = EXCLUDED.etat, indexable = EXCLUDED.indexable, "dansPlan" = EXCLUDED."dansPlan", motifs = EXCLUDED.motifs, "sursisJusquau" = EXCLUDED."sursisJusquau", libelle = EXCLUDED.libelle, "libelleTri" = EXCLUDED."libelleTri", commune = EXCLUDED.commune, famille = EXCLUDED.famille, recensees = EXCLUDED.recensees, proposees = EXCLUDED.proposees,
           numero = "FichePublique".numero + (CASE WHEN "FichePublique".empreinte <> EXCLUDED.empreinte THEN 1 ELSE 0 END), empreinte = EXCLUDED.empreinte, "modifieeLe" = EXCLUDED."modifieeLe", "decideeLe" = now(), "premiereEligibiliteLe" = coalesce("FichePublique"."premiereEligibiliteLe", EXCLUDED."premiereEligibiliteLe"), politique = EXCLUDED.politique`,
        JSON.stringify(aEcrire),
      );
    }
    // Une page qui disparaît du calcul n'a plus rien à lister : sa ligne part, et
    // l'adresse répond d'elle-même selon ce que contient le répertoire.
    await tx.$executeRawUnsafe(`DELETE FROM "FichePublique" f WHERE f.type = 'ANNUAIRE' AND NOT EXISTS (SELECT 1 FROM compte c WHERE c.chemin = f.cle)`);
    // L'ancienne table de décomptes reste tenue à jour : le code précédent la lit.
    await tx.$executeRawUnsafe(`DELETE FROM "CompteurAnnuaire"`);
    await tx.$executeRawUnsafe(`INSERT INTO "CompteurAnnuaire" (secteur, departement, nombre, "calculeLe") SELECT secteur, departement, recensees, now() FROM "FichePublique" WHERE type = 'ANNUAIRE' AND famille IN ('secteur', 'departement')`);
    const somme = (k: "pages" | "proposees") => NIVEAUX.reduce((n, x) => n + parNiveau[x][k], 0);
    return { dureeMs: Date.now() - debut, pages: somme("pages"), proposees: somme("proposees"), entrees, sorties, parNiveau, ecrites: somme("pages") };
  }, { timeout: 900_000, maxWait: 20_000 });
}
