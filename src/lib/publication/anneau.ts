/**
 * L'anneau : la place fixe de chaque fiche publiée parmi celles de son groupe.
 *
 * Une fiche renvoie vers celles qui la suivent. La même règle, lue à l'envers,
 * dit quelles pages citent une fiche : quand une société se retire, ce sont
 * celles-là qu'il faut effacer du cache, et pas tout le secteur.
 */
import type { Client } from "../faits/retraits";
import { allumee } from "../options";

/** De quatre à huit liens par bloc, réglable. Zéro éteint les blocs. */
export const LIENS_PAR_BLOC = Math.min(8, Math.max(0, Math.trunc(Number(process.env.LIENS_PAR_BLOC ?? 6)) || 0));
/** Des lignes lues en plus, pour écarter ce que la page relie déjà sans raccourcir le bloc. */
export const MARGE = 12;
/**
 * En dessous, les contacts vérifiés d'un secteur seraient les mêmes sur toutes
 * ses fiches : ce ne serait plus une suggestion, mais un pied de page.
 */
export const VIVIER_CONTACTS = Math.max(1, Number(process.env.VIVIER_CONTACTS ?? 18));

export type Cible = { type: "ENTREPRISE" | "BOUTIQUE"; cle: string; chemin: string; libelle: string; commune: string | null; famille: string; services: string[]; demarche: boolean; demarcheVerifieeLe: Date | null };
export type Suivi = "ENTREPRISE" | "BOUTIQUE";

const CHAMPS = ["cle", "chemin", "libelle", "commune", "famille", "services", "demarche", '"demarcheVerifieeLe"'].join(", ");
const VERIFIEES = [`type = 'ENTREPRISE' AND demarche AND liee AND secteur = $1`, `type = 'BOUTIQUE' AND demarche AND liee AND secteur = $1`];
const AUTOUR = (type: Suivi) => [`type = '${type}' AND indexable AND liee AND secteur = $1 AND departement = $2`];

/** Les suivantes, en repassant par le début s'il le faut. Quelques lignes lues dans l'index, quelle que soit la taille du groupe. */
async function suivantes(client: Client, groupes: string[], valeurs: unknown[], depuis: number, combien: number): Promise<Cible[]> {
  const place = valeurs.length + 1;
  const morceau = (ou: string, tour: 0 | 1) =>
    `(SELECT ${tour} AS tour, anneau, type::text AS type, ${CHAMPS} FROM "FichePublique" WHERE ${ou} AND anneau ${tour ? "<" : ">="} $${place} ORDER BY anneau, cle LIMIT ${combien})`;
  const morceaux = groupes.flatMap((g) => [morceau(g, 0), morceau(g, 1)]).join(" UNION ALL ");
  return client.$queryRawUnsafe<Cible[]>(`SELECT type, ${CHAMPS} FROM (${morceaux}) x ORDER BY tour, anneau, cle LIMIT ${combien}`, ...valeurs, depuis);
}

/** Les contacts vérifiés du secteur qui suivent, ou rien si le secteur en compte trop peu. */
export async function contactsApres(client: Client, secteur: string, depuis: number, combien: number, vivier = VIVIER_CONTACTS): Promise<Cible[]> {
  const cibles = await suivantes(client, VERIFIEES, [secteur], depuis, Math.max(combien, vivier));
  return cibles.length < vivier ? [] : cibles;
}

/** Les fiches du même lieu qui suivent. */
export const voisinesApres = (client: Client, type: Suivi, secteur: string, departement: string, depuis: number, combien: number): Promise<Cible[]> =>
  suivantes(client, AUTOUR(type), [secteur, departement], depuis, combien);

/** Les pages qui montrent un lien vers cette fiche. Un peu large plutôt que trop court. */
export async function citantes(client: Client, type: Suivi, cle: string): Promise<string[]> {
  if (!LIENS_PAR_BLOC || !allumee("LIENS_ENTRE_FICHES")) return [];
  const [f] = await client.$queryRawUnsafe<{ secteur: string; departement: string; anneau: number; demarche: boolean; indexable: boolean }[]>(`SELECT secteur, departement, anneau, demarche, indexable FROM "FichePublique" WHERE type = $1::"TypeFiche" AND cle = $2`, type, cle);
  if (!f?.indexable) return [];
  const precedentes = (ou: string, n: number, combien: number, champs: string) =>
    `(SELECT 0 AS tour, anneau, ${champs} FROM "FichePublique" WHERE ${ou} AND anneau <= $${n} ORDER BY anneau DESC, cle DESC LIMIT ${combien}) UNION ALL (SELECT 1, anneau, ${champs} FROM "FichePublique" WHERE ${ou} AND anneau > $${n} ORDER BY anneau DESC, cle DESC LIMIT ${combien})`;
  const chemins: string[] = [];
  if (type === "BOUTIQUE" || f.departement) {
    const combien = 2 * LIENS_PAR_BLOC + MARGE + 1;
    chemins.push(...(await client.$queryRawUnsafe<{ chemin: string }[]>(`SELECT chemin FROM (${precedentes(AUTOUR(type)[0], 3, combien, "chemin")}) x ORDER BY tour, anneau DESC LIMIT ${combien}`, f.secteur, f.departement, f.anneau)).map((l) => l.chemin));
  }
  if (f.demarche) {
    // Jusqu'où remonter : le rang du dernier contact qu'une page puisse encore aller chercher.
    const combien = Math.max(LIENS_PAR_BLOC + MARGE, VIVIER_CONTACTS) + 1;
    const bornes = await client.$queryRawUnsafe<{ tour: number; anneau: number }[]>(`SELECT tour, anneau FROM (${VERIFIEES.map((v) => precedentes(v, 2, combien, "cle")).join(" UNION ALL ")}) x ORDER BY tour, anneau DESC LIMIT ${combien}`, f.secteur, f.anneau);
    const derniere = bornes.length < combien ? null : bornes.at(-1)!;
    const ou = !derniere ? "true" : derniere.tour === 0 ? "anneau BETWEEN $2 AND $3" : "(anneau <= $3 OR anneau >= $2)";
    chemins.push(...(await client.$queryRawUnsafe<{ chemin: string }[]>(`SELECT chemin FROM "FichePublique" WHERE type IN ('ENTREPRISE', 'BOUTIQUE') AND indexable AND secteur = $1 AND ${ou}`, f.secteur, ...(derniere ? [derniere.anneau, f.anneau] : []))).map((l) => l.chemin));
  }
  return [...new Set(chemins)];
}
