/**
 * Les fiches qui nomment une société, en plus de la sienne.
 *
 * Une boutique montre l'état de son vendeur, sa ville, sa liquidation. Une
 * société qui a vendu un fonds ou un site cite son repreneur. Quand l'une
 * change, refaire sa seule fiche laisserait ailleurs une boutique « ouverte »
 * après une liquidation, ou « fermée » après la correction d'une erreur.
 *
 * Les hébergeurs et les prestataires n'apparaissent pas sur ces pages : un
 * changement chez l'un d'eux inscrirait des milliers de sites pour rien. Les
 * homonymes non plus ne sont pas suivis ici : leur liste ne décide de rien.
 */
import type { Client } from "./retraits";

export type Nommante = { type: "ENTREPRISE" | "BOUTIQUE"; cle: string };

const ROLES = `'{VENDEUR,EXPLOITANT,FRANCHISE,EDITEUR,SUCCESSEUR}'::"RoleRelation"[]`;
const TENUES = `NOT IN ('REFUSEE', 'RETIREE')`;
/** $1 : des SIREN. Boutiques tenues ou quittées, sociétés liées par une vente, anciens tenants d'un site repris. */
const NOMMANTES = `
  WITH s AS (SELECT DISTINCT unnest($1::text[]) AS siren),
  vers AS (SELECT s.siren, r."deType", r."deCle" FROM s JOIN "RelationActeur" r ON r."versType" = 'ENTREPRISE' AND r."versCle" = s.siren WHERE r.role = ANY(${ROLES}) AND r.etat ${TENUES})
  SELECT 'BOUTIQUE' AS type, b.domaine AS cle FROM s JOIN "Entreprise" e ON e.siren = s.siren JOIN "Boutique" b ON b."entrepriseId" = e.id
  UNION SELECT 'BOUTIQUE', b.domaine FROM vers v JOIN "Boutique" b ON b.domaine = v."deCle" WHERE v."deType" = 'DOMAINE'
  UNION SELECT 'ENTREPRISE', v."deCle" FROM vers v WHERE v."deType" = 'ENTREPRISE' AND v."deCle" <> v.siren
  UNION SELECT 'ENTREPRISE', r."versCle" FROM s JOIN "RelationActeur" r ON r."deType" = 'ENTREPRISE' AND r."deCle" = s.siren AND r."versType" = 'ENTREPRISE' WHERE r.etat ${TENUES} AND r."versCle" <> s.siren
  UNION SELECT 'ENTREPRISE', r."versCle" FROM vers v JOIN "RelationActeur" r ON r."deType" = 'DOMAINE' AND r."deCle" = v."deCle" AND r."versType" = 'ENTREPRISE'
    WHERE v."deType" = 'DOMAINE' AND r.au IS NOT NULL AND r.etat ${TENUES} AND r."versCle" <> v.siren`;

export async function fichesNommant(client: Client, sirens: Iterable<string>): Promise<Nommante[]> {
  const liste = [...new Set(sirens)];
  return liste.length ? client.$queryRawUnsafe<Nommante[]>(`${NOMMANTES} ORDER BY 1, 2`, liste) : [];
}

/** Les inscrit à refaire, en une requête : un import en traite cinq mille à la fois. */
export async function toucherNommantes(client: Client, sirens: Iterable<string>, raison: string, { priorite = 50, lotId = null as string | null } = {}): Promise<number> {
  const liste = [...new Set(sirens)];
  if (liste.length === 0) return 0;
  return client.$executeRawUnsafe(
    `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "lotId", "creeLe")
     SELECT n.type::"TypeFiche", n.cle, $2, $3, $4, now() FROM (${NOMMANTES}) n
     ON CONFLICT (type, cle) DO UPDATE SET raison = CASE WHEN EXCLUDED.priorite < "FicheTouchee".priorite THEN EXCLUDED.raison ELSE "FicheTouchee".raison END,
       priorite = least("FicheTouchee".priorite, EXCLUDED.priorite), "lotId" = coalesce(EXCLUDED."lotId", "FicheTouchee"."lotId"), "prisLe" = NULL`,
    liste, raison, priorite, lotId,
  );
}
