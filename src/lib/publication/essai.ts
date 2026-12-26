/**
 * Les quatre groupes de l'essai (docs/seo/PROTOCOLE.md).
 *
 * A garde le service corrigé, B reçoit les nouvelles données, C les liens entre
 * fiches, D les deux. Hors essai, une fiche a tout. Le groupe est figé en base
 * avant le départ : il ne dépend ni du visiteur, ni du robot qui passe, et
 * n'apparaît nulle part sur la page.
 *
 * Il n'est lu qu'au moment de composer. La page, elle, lit la fiche telle
 * qu'elle a été composée : un essai n'ajoute rien à son affichage.
 */
import type { Client } from "../faits/retraits";
import { allumee } from "../options";

export type Variante = { enrichie: boolean; liee: boolean };
/** P suit des fiches déjà dans Google, N des fiches nouvelles : l'une et l'autre ont tout. */
export const GROUPES = ["A", "B", "C", "D", "P", "N"] as const;
export type Groupe = (typeof GROUPES)[number];
const COMPLETE: Variante = { enrichie: true, liee: true };
export const VARIANTES: Record<Groupe, Variante> = {
  A: { enrichie: false, liee: false }, B: { enrichie: true, liee: false }, C: { enrichie: false, liee: true }, D: COMPLETE, P: COMPLETE, N: COMPLETE,
};

/** L'essai parti et pas encore arrêté. `ESSAIS=non` le suspend sans toucher à la base. */
export async function essaiEnCours(client: Client): Promise<{ nom: string; departLe: Date } | null> {
  if (!allumee("ESSAIS")) return null;
  const e = await client.essai.findFirst({ where: { departLe: { not: null }, arreteLe: null }, orderBy: { departLe: "desc" }, select: { nom: true, departLe: true } });
  return e ? { nom: e.nom, departLe: e.departLe! } : null;
}

export async function variantesDe(client: Client, type: "ENTREPRISE" | "BOUTIQUE", cles: string[]): Promise<Map<string, Variante>> {
  const essai = cles.length ? await essaiEnCours(client) : null;
  if (!essai) return new Map();
  const lignes = await client.affectationEssai.findMany({ where: { essai: essai.nom, type, cle: { in: cles } }, select: { cle: true, groupe: true } });
  return new Map(lignes.map((l) => [l.cle, VARIANTES[l.groupe as Groupe] ?? COMPLETE]));
}

/**
 * Remet dans la file les fiches en ligne qui ne correspondent pas à leur groupe :
 * un essai suspendu par réglage, repris, ou effacé de la base. Le site se remet
 * d'accord tout seul au passage suivant, sans que personne ait à y penser.
 */
export async function toucherDesaccords(client: Client): Promise<number> {
  const essai = await essaiEnCours(client);
  const sans = (quoi: keyof Variante) => GROUPES.filter((g) => !VARIANTES[g][quoi]);
  return client.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe")
     SELECT f.type, f.cle, 'essai', 30, now() FROM "FichePublique" f LEFT JOIN "AffectationEssai" a ON a.essai = $1 AND a.type = f.type AND a.cle = f.cle
     WHERE f.type <> 'ANNUAIRE' AND (f.liee = (coalesce(a.groupe, '') = ANY($2::text[])) OR (f."empreinteComplete" IS NOT NULL) <> (coalesce(a.groupe, '') = ANY($3::text[])))
     ON CONFLICT (type, cle) DO NOTHING`,
    essai?.nom ?? "", sans("liee"), sans("enrichie"),
  );
}
