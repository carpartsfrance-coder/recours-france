/**
 * Comptes annuels publiés : ratios calculés par la Banque de France et l'INPI.
 *
 * Une ligne par société, date de clôture et type de bilan. Les comptes d'une
 * société et ceux de son groupe portent la même date : c'est le type de bilan
 * qui les sépare, et il fait partie de la clé.
 *
 * Contrat des colonnes : jeu « ratios_inpi_bce » de data.economie.gouv.fr.
 * À confirmer sur le fichier réel avant la première mise en service.
 */
import type { PrismaClient } from "@prisma/client";
import { jourValide, type Jour } from "../dates";
import type { Brut } from "../collecte/fichiers";
import { fusionner, toucherPlusieurs } from "../collecte/fusion";
import type { Connecteur } from "../collecte/import";
import { SEUIL_COMPARABLES, libelleTranche } from "../analyse/comparaison";
import { libelleNaf } from "../referentiels/naf";

export type ComptesPublies = {
  siren: string;
  dateCloture: Jour;
  perimetre: "SOCIAL" | "CONSOLIDE";
  typeBilan: string;
  confidentialite: "PUBLIC" | "RESULTAT_CONFIDENTIEL" | "CONFIDENTIEL" | "INCONNUE";
  chiffreAffaires: number | null;
  margeBrute: number | null;
  ebe: number | null;
  resultatExploitation: number | null;
  resultatNet: number | null;
  ratios: Record<string, number> | null;
};

/** Codes de bilan de l'INPI, communs aux ratios et au registre. */
export const TYPES_BILAN: Record<string, [ComptesPublies["perimetre"], string]> = {
  C: ["SOCIAL", "COMPLET"], S: ["SOCIAL", "SIMPLIFIE"], K: ["CONSOLIDE", "CONSOLIDE"], B: ["SOCIAL", "BANQUE"], A: ["SOCIAL", "ASSURANCE"], AC: ["SOCIAL", "ASSURANCE"], CA: ["SOCIAL", "COMPLET"], SA: ["SOCIAL", "SIMPLIFIE"],
};

/** « 1 234,5 », « 1234.5 », vide. Une valeur illisible n'est pas zéro. */
export function lireNombre(s: string): number | null {
  const t = s.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!t || !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const RATIOS: Record<string, string> = {
  autonomie_financiere: "autonomieFinanciere", taux_d_endettement: "tauxEndettement", ratio_de_liquidite: "liquidite", marge_ebe: "margeEbe",
  caf_sur_ca: "cafSurCa", credit_fournisseurs_jours: "creditFournisseursJours", credit_clients_jours: "creditClientsJours",
};

export const comptesPublies: Connecteur<ComptesPublies> = {
  nom: "comptes-inpi",
  titre: "Comptes annuels publiés (INPI, Banque de France)",
  complet: true,
  tailleLot: 2_000,
  obligatoires: ["siren", "date_cloture_exercice", "chiffre_d_affaires", "resultat_net", "type_bilan"],
  lire(b: Brut) {
    const siren = b.v("siren");
    if (!/^\d{9}$/.test(siren)) return { rejet: /^\d{1,8}$/.test(siren) ? "SIREN amputé de ses zéros de tête" : "SIREN invalide" };
    const cloture = jourValide(b.v("date_cloture_exercice"));
    if (!cloture) return { rejet: "date de clôture illisible" };
    if (cloture > new Date().toISOString().slice(0, 10)) return { rejet: "clôture dans le futur" };
    const type = TYPES_BILAN[b.v("type_bilan").toUpperCase()];
    if (!type) return { rejet: "type de bilan inconnu" };
    const c = b.v("confidentiality").toLowerCase();
    const confidentialite = /public/.test(c) && !/partiel/.test(c) ? "PUBLIC" : /partiel/.test(c) ? "RESULTAT_CONFIDENTIEL" : /confiden/.test(c) ? "CONFIDENTIEL" : c === "" ? "PUBLIC" : "INCONNUE";
    const marge = lireNombre(b.v("marge_brute"));
    // La source écrit parfois zéro pour « absent ». Un zéro n'est retenu que si
    // les comptes sont publics et que rien ne le contredit : annoncer zéro euro
    // de ventes à tort serait une affirmation fausse sur une société nommée.
    const zeroSur = confidentialite === "PUBLIC" && !marge;
    const montant = (nom: string): number | null => {
      const n = lireNombre(b.v(nom));
      return n === 0 && !zeroSur ? null : n;
    };
    const ratios = Object.fromEntries(Object.entries(RATIOS).flatMap(([col, cle]) => { const n = lireNombre(b.v(col)); return n === null ? [] : [[cle, n]]; }));
    return {
      siren, dateCloture: cloture, perimetre: type[0], typeBilan: type[1], confidentialite,
      chiffreAffaires: montant("chiffre_d_affaires"), margeBrute: marge === 0 && !zeroSur ? null : marge, ebe: montant("ebe"),
      resultatExploitation: montant("ebit"), resultatNet: montant("resultat_net"), ratios: Object.keys(ratios).length ? ratios : null,
    };
  },
  cle: (l) => `${l.siren}|${l.dateCloture}|${l.perimetre}`,
  couverture: (l) => ({ annee: l.dateCloture.slice(0, 4) }),
  // Plusieurs saisies d'un même exercice existent : la dernière du fichier l'emporte.
  seuils: { doublons: 0.05 },
  async appliquer(tx, lignes, ctx) {
    const utiles = lignes.filter((l) => l.chiffreAffaires !== null || l.resultatNet !== null || l.ratios !== null || l.confidentialite !== "INCONNUE");
    const { crees, modifies } = await fusionner(
      tx,
      {
        table: "ExerciceComptable",
        cle: ["siren", "dateCloture", "perimetre"],
        colonnes: {
          siren: "text", dateCloture: "date", perimetre: '"PerimetreComptes"', typeBilan: '"TypeBilan"', confidentialite: '"ConfidentialiteComptes"',
          chiffreAffaires: "numeric(20,2)", margeBrute: "numeric(20,2)", ebe: "numeric(20,2)", resultatExploitation: "numeric(20,2)", resultatNet: "numeric(20,2)",
          ratios: "jsonb", sourceMontants: "text", montantsRef: "text", montantsLe: "timestamp", lotMontantsId: "text",
        },
        suivi: ["montantsLe", "lotMontantsId", "montantsRef"],
        // Le registre, lu société par société, prime sur ce fichier qui en est
        // tiré : ses montants restent, et ce qu'il tient confidentiel aussi.
        proteger: { colonnes: ["typeBilan", "confidentialite", "chiffreAffaires", "resultatExploitation", "resultatNet", "sourceMontants", "montantsRef", "montantsLe", "lotMontantsId"], si: `"ExerciceComptable"."montantsRef" LIKE 'RNE %'` },
        condition: `NOT ("ExerciceComptable"."depotLe" IS NOT NULL AND "ExerciceComptable".confidentialite IN ('CONFIDENTIEL', 'RESULTAT_CONFIDENTIEL'))`,
        calculees: { id: `'c' || md5('exercice:' || s.siren || s."dateCloture" || s.perimetre)` },
        aChaqueFois: { verifieLe: "now()" },
        retour: "siren",
      },
      utiles.map((l) => ({ ...l, sourceMontants: "INPI", montantsRef: `ratios_inpi_bce ${ctx.millesime ?? ""}`.trim(), montantsLe: new Date().toISOString(), lotMontantsId: ctx.lotId })),
    );
    if (modifies.length) {
      // Des comptes rectifiés gardent la même date de clôture : on compte les versions.
      await tx.$executeRawUnsafe(`UPDATE "ExerciceComptable" SET version = version + 1 WHERE "lotMontantsId" = $1 AND siren = ANY($2::text[]) AND "collecteLe" < now() - interval '1 second'`, ctx.lotId, modifies);
    }
    await toucherPlusieurs(tx, "ENTREPRISE", [...crees, ...modifies], "Comptes publiés", ctx.lotId, 40);
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length };
  },
  async finir(client) {
    await recalculerGroupes(client);
  },
};

const TRANCHE_SQL = `CASE WHEN ca < 300000 THEN 't0' WHEN ca < 1000000 THEN 't1' WHEN ca < 3000000 THEN 't2' WHEN ca < 10000000 THEN 't3' WHEN ca < 50000000 THEN 't4' ELSE 't5' END`;

/**
 * Recalcule les groupes de comparaison, en une requête.
 *
 * On garde pour chaque quartile trois valeurs voisines : c'est ce qui permet de
 * retirer ensuite une société de son propre groupe sans tout relire. Les groupes
 * trop petits ne sont pas enregistrés du tout.
 */
export async function recalculerGroupes(client: PrismaClient, seuil = SEUIL_COMPARABLES): Promise<{ groupes: number; touchees: number }> {
  const lignes = await client.$queryRawUnsafe<{ groupe: string; indicateur: string; effectif: number; voisines: unknown }[]>(
    `WITH base AS (
       SELECT DISTINCT ON (x.siren, x.perimetre, extract(year FROM x."dateCloture"))
         x.siren, x.perimetre::text AS perimetre, x."dateCloture" AS cloture, x."chiffreAffaires" AS ca, x."resultatNet" AS rn,
         coalesce(CASE WHEN x."totalBilan" > 0 THEN x."capitauxPropres" / x."totalBilan" * 100 END, (x.ratios->>'autonomieFinanciere')::numeric) AS autonomie,
         left(e.naf, 5) AS naf
       FROM "ExerciceComptable" x JOIN "Entreprise" e ON e.siren = x.siren
       WHERE x."chiffreAffaires" > 0 AND NOT x."depotAnnule" AND x.devise = 'EUR' AND coalesce(x."dureeMois", 12) BETWEEN 11 AND 13
         AND length(e.naf) >= 5 AND coalesce(e."nafNomenclature", 'NAFRev2') = 'NAFRev2'
       ORDER BY x.siren, x.perimetre, extract(year FROM x."dateCloture"), x."dateCloture" DESC
     ), suivis AS (
       -- L'exercice précédent se lit sur la ligne d'avant : croiser la table avec
       -- elle-même demandait des milliards de comparaisons.
       SELECT *, lag(cloture) OVER p AS cloture_avant, lag(ca) OVER p AS ca_avant FROM base WINDOW p AS (PARTITION BY siren, perimetre ORDER BY cloture)
     ), valeurs AS (
       SELECT naf || '|' || extract(year FROM cloture)::int || '|' || perimetre || '|' || ${TRANCHE_SQL} AS groupe, 'margeNette' AS indicateur, rn / ca * 100 AS valeur FROM base WHERE rn IS NOT NULL
       UNION ALL
       SELECT naf || '|' || extract(year FROM cloture)::int || '|' || perimetre || '|' || ${TRANCHE_SQL}, 'autonomie', autonomie FROM base WHERE autonomie IS NOT NULL
       UNION ALL
       SELECT naf || '|' || extract(year FROM cloture)::int || '|' || perimetre || '|' || ${TRANCHE_SQL}, 'evolutionCA', (ca - ca_avant) / ca_avant * 100
       FROM suivis WHERE cloture - cloture_avant BETWEEN 320 AND 410
     ), rangees AS (
       SELECT groupe, indicateur, valeur::float8 AS valeur, row_number() OVER (PARTITION BY groupe, indicateur ORDER BY valeur) - 1 AS rang,
         count(*) OVER (PARTITION BY groupe, indicateur) AS n FROM valeurs
     ), voisines AS (
       SELECT r.groupe, r.indicateur, r.n, t.q, floor((r.n - 2) * t.q)::int AS debut, jsonb_agg(r.valeur ORDER BY r.rang) AS valeurs
       FROM rangees r CROSS JOIN (VALUES (0.25), (0.5), (0.75)) AS t(q)
       WHERE r.n > $1 AND r.rang BETWEEN floor((r.n - 2) * t.q) AND floor((r.n - 2) * t.q) + 2
       GROUP BY 1, 2, 3, 4, 5
     )
     SELECT groupe, indicateur, n::int AS effectif, jsonb_agg(jsonb_build_object('q', q, 'debut', debut, 'valeurs', valeurs) ORDER BY q) AS voisines
     FROM voisines GROUP BY 1, 2, 3`,
    seuil,
  );
  const enrichies = lignes.map((l) => {
    const [naf, annee, perimetre, tranche] = l.groupe.split("|");
    const activite = libelleNaf(naf) ?? `code ${naf}`;
    return {
      ...l,
      libelle: `sociétés de la même activité (${activite.charAt(0).toLowerCase()}${activite.slice(1)}), exercice ${annee}, ${libelleTranche(tranche)}${perimetre === "CONSOLIDE" ? ", comptes consolidés" : ""}`,
      filtres: { naf, annee: Number(annee), perimetre, tranche },
    };
  });
  return client.$transaction(async (tx) => {
    const { crees, modifies } = await fusionner(
      tx,
      {
        table: "ComparaisonSecteur", cle: ["groupe", "indicateur"],
        colonnes: { groupe: "text", indicateur: "text", effectif: "int", voisines: "jsonb", libelle: "text", filtres: "jsonb" },
        aChaqueFois: { calculeLe: "now()" }, retour: "groupe",
      },
      enrichies,
    );
    const garder = enrichies.map((l) => `${l.groupe}#${l.indicateur}`);
    const retires = await tx.$queryRawUnsafe<{ groupe: string }[]>(`DELETE FROM "ComparaisonSecteur" WHERE NOT (groupe || '#' || indicateur = ANY($1::text[])) RETURNING groupe`, garder);
    // Seules les sociétés dont le groupe a bougé sont à recomposer.
    const bouges = [...new Set([...crees, ...modifies, ...retires.map((r) => r.groupe)])];
    const touchees = bouges.length
      ? await tx.$executeRawUnsafe(
          `INSERT INTO "FicheTouchee" (type, cle, raison, priorite, "creeLe")
           SELECT DISTINCT 'ENTREPRISE'::"TypeFiche", x.siren, 'Comparaison sectorielle', 80, now()
           FROM "ExerciceComptable" x JOIN "Entreprise" e ON e.siren = x.siren
           WHERE left(e.naf, 5) || '|' || extract(year FROM x."dateCloture")::int || '|' || x.perimetre::text IN (SELECT unnest($1::text[]))
           ON CONFLICT (type, cle) DO NOTHING`,
          [...new Set(bouges.map((g) => g.split("|").slice(0, 3).join("|")))],
        )
      : 0;
    return { groupes: enrichies.length, touchees };
  }, { timeout: 300_000 });
}
