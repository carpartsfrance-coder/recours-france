/**
 * Les sélections de l'accueil et des secteurs.
 *
 * Elles sont calculées la nuit et gardées en base : l'accueil n'a rien à trier
 * pendant la visite, et deux visiteurs voient la même chose. Trois idées
 * distinctes, jamais mêlées : les contacts qu'on vient de vérifier, les fiches
 * qu'on consulte, les derniers litiges publiés. Une sélection trop courte n'est
 * pas montrée, et aucun nombre n'y est estimé.
 *
 * Perdre sa place ici ne coûte rien à une fiche : son lien durable est dans
 * l'annuaire.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { jourLong, versJour } from "../dates";
import type { Client } from "../faits/retraits";
import { LIBELLES_CATEGORIE } from "../format";
import { SECTEURS } from "../maillage";
import { allumee } from "../options";
import { estEssai } from "./charger";
import { ancreDe, versLien, type Cible } from "./liens";

/** En dessous, une sélection a l'air d'un oubli : on ne la montre pas. */
const MINIMUM = 3;
const PAR_SECTEUR = 8;
const ACCUEIL = 8;
/** Une entreprise en fin de liste avec trois visites ne dirait rien de ce que les gens cherchent. */
export const SEUIL_CONSULTATIONS = Math.max(1, Number(process.env.SEUIL_CONSULTATIONS ?? 20));

export type LigneSelection = { chemin: string; libelle: string; detail: string | null; valeur: number | null };
export const DEMARCHES = "accueil:demarches";
export const CONSULTEES = "accueil:consultees";
export const LITIGES = "accueil:litiges";
export const BOUTIQUES = "boutiques:demarches";
export const demarchesDuSecteur = (secteur: string): string => `secteur:${secteur}:demarches`;

type Verifiee = Cible & { secteur: string; rang: number };

/** Les contacts vérifiés en dernier, une fois par professionnel : la boutique et sa société disent la même chose. */
async function verifiees(tx: Client): Promise<Verifiee[]> {
  return tx.$queryRawUnsafe<Verifiee[]>(
    `WITH c AS (
       SELECT f.*, coalesce(e.siren, f.cle) AS groupe FROM "FichePublique" f
       LEFT JOIN "Boutique" b ON f.type = 'BOUTIQUE' AND b.domaine = f.cle LEFT JOIN "Entreprise" e ON e.id = b."entrepriseId"
       WHERE f.type IN ('ENTREPRISE', 'BOUTIQUE') AND f.demarche AND f.indexable AND f.liee
     ), u AS (SELECT DISTINCT ON (groupe) * FROM c ORDER BY groupe, (type = 'BOUTIQUE') DESC, "demarcheVerifieeLe" DESC NULLS LAST, anneau, cle),
     r AS (SELECT u.*, row_number() OVER (PARTITION BY secteur ORDER BY "demarcheVerifieeLe" DESC NULLS LAST, anneau, cle) AS rang FROM u)
     SELECT type::text AS type, cle, chemin, libelle, commune, famille, services, demarche, "demarcheVerifieeLe", secteur, rang::int AS rang FROM r WHERE rang <= ${PAR_SECTEUR} ORDER BY rang, "demarcheVerifieeLe" DESC NULLS LAST, anneau, cle`,
  );
}

async function consultees(tx: Client, maintenant: Date): Promise<LigneSelection[]> {
  const lignes = await tx.$queryRawUnsafe<(Cible & { n: number })[]>(
    `WITH v AS (SELECT type, cle, sum(nombre)::int AS n FROM "ConsultationJour" WHERE jour > $1::date - 30 AND jour <= $1::date GROUP BY 1, 2 HAVING sum(nombre) >= $2)
     SELECT f.type::text AS type, f.cle, f.chemin, f.libelle, f.commune, f.famille, f.services, f.demarche, f."demarcheVerifieeLe", v.n
     FROM v JOIN "FichePublique" f ON f.type = v.type AND f.cle = v.cle AND f.indexable AND f.liee ORDER BY v.n DESC, f.cle LIMIT ${ACCUEIL}`,
    maintenant, SEUIL_CONSULTATIONS,
  );
  return lignes.map((l) => ({ chemin: l.chemin, libelle: ancreDe({ ...l, demarche: false, services: [] }), detail: null, valeur: l.n }));
}

/** Le motif et la date, jamais le récit ni le montant. Un litige par fiche. */
async function litiges(tx: Client): Promise<LigneSelection[]> {
  const lignes = await tx.$queryRawUnsafe<{ email: string; categorie: string; creeLe: Date; chemin: string; libelle: string }[]>(
    `SELECT s.email, s.categorie::text AS categorie, s."creeLe", f.chemin, f.libelle FROM "Signalement" s
     LEFT JOIN "Boutique" b ON b.id = s."boutiqueId" LEFT JOIN "Entreprise" e ON e.id = s."entrepriseId"
     JOIN "FichePublique" f ON f.indexable AND f.liee AND ((f.type = 'BOUTIQUE' AND f.cle = b.domaine) OR (b.id IS NULL AND f.type = 'ENTREPRISE' AND f.cle = e.siren))
     WHERE s.moderation = 'PUBLIE' ORDER BY s."creeLe" DESC, s.id LIMIT 80`,
  );
  const vus = new Set<string>();
  return lignes.filter((l) => !estEssai(l.email) && !vus.has(l.chemin) && vus.add(l.chemin)).slice(0, 6)
    .map((l) => ({ chemin: l.chemin, libelle: l.libelle, detail: `${LIBELLES_CATEGORIE[l.categorie] ?? "Litige"}, déclaré le ${jourLong(versJour(l.creeLe)!)}`, valeur: null }));
}

/** Refait toutes les sélections d'un bloc. Rend le nombre de lignes de chacune. */
export async function recalculerSelections(client: PrismaClient, maintenant = new Date()): Promise<Record<string, number>> {
  return client.$transaction(async (tx) => {
    const v = await verifiees(tx);
    const enLignes = (liste: Verifiee[]) => liste.map((c) => ({ ...versLien(c), libelle: ancreDe(c), valeur: null }));
    // L'accueil prend les mieux placés de chaque secteur, tour à tour : un
    // secteur très visité par le robot n'occupe pas toute la place.
    const selections = new Map<string, LigneSelection[]>([
      [DEMARCHES, enLignes(v.slice(0, ACCUEIL))],
      [BOUTIQUES, enLignes(v.filter((c) => c.type === "BOUTIQUE").slice(0, 12))],
      ...SECTEURS.map((s) => [demarchesDuSecteur(s.code), enLignes(v.filter((c) => c.secteur === s.code))] as [string, LigneSelection[]]),
      [CONSULTEES, await consultees(tx, maintenant)],
      [LITIGES, await litiges(tx)],
    ]);
    const donnees: Prisma.SelectionFichesCreateManyInput[] = [...selections].filter(([, l]) => l.length >= MINIMUM)
      .flatMap(([nom, l]) => l.map(({ chemin, libelle, detail, valeur }, rang) => ({ nom, rang, chemin, libelle, detail, valeur, calculeLe: maintenant })));
    await tx.selectionFiches.deleteMany({});
    await tx.selectionFiches.createMany({ data: donnees });
    // Un an de décomptes suffit à toutes les comparaisons du suivi.
    await tx.$executeRawUnsafe(`DELETE FROM "ConsultationJour" WHERE jour < $1::date - 400`, maintenant);
    return Object.fromEntries([...selections].map(([nom, l]) => [nom, l.length >= MINIMUM ? l.length : 0]));
  }, { timeout: 300_000, maxWait: 20_000 });
}

export async function lireSelections(client: Client, noms: string[]): Promise<Map<string, LigneSelection[]>> {
  const m = new Map<string, LigneSelection[]>();
  if (!allumee("SELECTIONS")) return m;
  const lignes = await client.selectionFiches.findMany({ where: { nom: { in: noms } }, orderBy: [{ nom: "asc" }, { rang: "asc" }] });
  for (const { nom, chemin, libelle, detail, valeur } of lignes) m.set(nom, [...(m.get(nom) ?? []), { chemin, libelle, detail, valeur }]);
  return m;
}
