/**
 * Des faits de synthèse posés sur l'inventaire d'essai.
 *
 *   npm run essai:faits
 *
 * L'inventaire reproduit le catalogue tel qu'il était : presque uniquement des
 * identités. Ce complément imite ce que les nouvelles sources apportent (dépôts,
 * comptes, contacts relevés, qualifications), pour mesurer les temps de calcul,
 * la navigation et le plan de site à une taille réaliste. Tirage fixe : deux
 * passages donnent les mêmes lignes. Il ne touche que les SIREN en « 00 ».
 */
import { PrismaClient } from "@prisma/client";
import { recalculerGroupes } from "../../src/lib/connecteurs/comptes";
import { exigerBaseLocale } from "./base-locale";

exigerBaseLocale();
const prisma = new PrismaClient();
const tirage = (cle: string, graine: number, sur: number) => `(abs(hashtextextended(${cle}, ${graine})) % ${sur})`;
const sql = (q: string) => prisma.$executeRawUnsafe(q);

async function main() {
  const debut = Date.now();
  const n: Record<string, number> = {};

  // Trois exercices publiés pour un quart des sociétés commerciales, avec des
  // montants étalés pour que les groupes de comparaison aient un sens.
  n.exercices = await sql(`
    INSERT INTO "ExerciceComptable" (id, siren, "dateCloture", perimetre, "typeBilan", "dureeMois", confidentialite, "chiffreAffaires", "resultatNet", "totalBilan", "capitauxPropres", tresorerie, "sourceMontants", "montantsLe", "publicationLe")
    SELECT 'c' || md5('x' || e.siren || a), e.siren, make_date(a, 12, 31), 'SOCIAL', 'SIMPLIFIE', 12, 'PUBLIC', ca, round(ca * marge), round(ca * 0.6), round(ca * 0.2), round(ca * 0.08), 'INPI', TIMESTAMP '2026-11-02', make_date(a + 1, 6, 1 + ${tirage("e.siren", 41, 28)}::int)
    FROM "Entreprise" e CROSS JOIN generate_series(2023, 2025) AS a
    CROSS JOIN LATERAL (SELECT round((80000 + ${tirage("e.siren", 42, 3000)} * 700) * (1 + 0.04 * (a - 2023)))::numeric AS ca, ((${tirage("e.siren || a", 43, 180)} - 40)::numeric / 1000) AS marge) m
    WHERE e.siren LIKE '00%' AND e."categorieJuridique" IN ('5499', '5710', '5498', '5720') AND ${tirage("e.siren", 40, 4)} = 0
    ON CONFLICT (siren, "dateCloture", perimetre) DO NOTHING`);

  // Une annonce de dépôt pour quatre sociétés sur dix, un événement légal pour une sur dix.
  n.annonces = await sql(`
    INSERT INTO "AnnonceLegale" (id, bulletin, parution, numero, "datePublication", famille, contenu, empreinte, url)
    SELECT k.lettre || '-' || to_char(k.le, 'YYYYMMDD') || '-' || ltrim(e.siren, '0'), k.lettre, to_char(k.le, 'YYYYMMDD'), ltrim(e.siren, '0')::int, k.le, k.famille, k.contenu, md5(e.siren || k.famille), 'https://www.bodacc.fr/'
    FROM "Entreprise" e CROSS JOIN LATERAL (VALUES
      ('C', DATE '2026-03-01' + ${tirage("e.siren", 50, 250)}::int, 'dpc', jsonb_build_object('titre', 'Dépôt de comptes', 'depot', jsonb_build_object('cloture', '2025-12-31')), ${tirage("e.siren", 51, 10)} < 4),
      ('B', DATE '2022-01-10' + ${tirage("e.siren", 52, 1500)}::int, 'modification', jsonb_build_object('titre', 'Modification', 'texte', 'transfert du siège social'), ${tirage("e.siren", 53, 10)} = 0),
      ('A', DATE '2019-01-10' + ${tirage("e.siren", 54, 900)}::int, 'immatriculation', jsonb_build_object('titre', 'Immatriculation'), ${tirage("e.siren", 53, 10)} <= 1)
    ) AS k(lettre, le, famille, contenu, present) WHERE e.siren LIKE '00%' AND k.present ON CONFLICT (id) DO NOTHING`);
  n.parties = await sql(`INSERT INTO "PartieAnnonce" (id, "annonceId", siren, role) SELECT 'c' || md5(id), id, lpad(numero::text, 9, '0'), 'CONCERNE' FROM "AnnonceLegale" WHERE url = 'https://www.bodacc.fr/' ON CONFLICT DO NOTHING`);

  // Ce que le robot rapporte de trois boutiques rattachées sur cinq.
  const boutiques = `FROM "Boutique" b JOIN "Entreprise" e ON e.id = b."entrepriseId" WHERE e.siren LIKE '00%' AND ${tirage("b.domaine", 60, 5)} < 3`;
  n.relations = await sql(`
    INSERT INTO "RelationActeur" (id, "deType", "deCle", role, "versType", "versCle", etat, source, "sourceRef", "urlSource", preuve, extracteur, "collecteLe", "verifieLe")
    SELECT 'c' || md5('r' || b.domaine), 'DOMAINE', b.domaine, 'VENDEUR', 'ENTREPRISE', e.siren, 'CONFIRMEE', 'SITE', b.domaine, 'https://' || b.domaine || '/mentions-legales', 'RCS ' || e.siren, 'essai', TIMESTAMP '2026-10-01', TIMESTAMP '2026-12-10' ${boutiques} ON CONFLICT DO NOTHING`);
  n.contacts = await sql(`
    INSERT INTO "CanalContact" (id, domaine, siren, service, destinataires, type, motifs, valeur, justificatifs, etapes, "urlSource", preuve, extracteur, "collecteLe", "verifieLe", "echeanceLe")
    SELECT 'c' || md5(t.type || b.domaine), b.domaine, e.siren, 'tous', 'PARTICULIERS', t.type::"TypeCanal", '{}', t.valeur, '{}', '{}', 'https://' || b.domaine || '/contact', 'Contact relevé', 'essai', TIMESTAMP '2026-10-01', TIMESTAMP '2026-12-10', TIMESTAMP '2027-04-09'
    ${boutiques.replace("WHERE", `CROSS JOIN LATERAL (VALUES ('FORMULAIRE', 'https://' || b.domaine || '/contact'), ('EMAIL', 'service.client@' || b.domaine)) AS t(type, valeur) WHERE`)} ON CONFLICT DO NOTHING`);

  // Une qualification en cours pour un artisan sur cinq.
  n.qualifications = await sql(`
    INSERT INTO "Qualification" (id, siren, siret, organisme, code, nom, domaine, du, au)
    SELECT 'c' || md5('q' || e.siren), e.siren, coalesce(e."siretSiege", e.siren || '00011'), 'Organisme d’essai', 'E-' || k.rang, 'Qualification d’essai', k.domaine, DATE '2024-02-01', DATE '2027-01-31' + ${tirage("e.siren", 71, 600)}::int
    FROM "Entreprise" e CROSS JOIN LATERAL (SELECT 1 + ${tirage("e.siren", 72, 4)} AS rang) r CROSS JOIN LATERAL (SELECT r.rang, (ARRAY['Pompe à chaleur', 'Isolation des combles', 'Chaudière bois', 'Fenêtres'])[r.rang] AS domaine) k
    WHERE e.siren LIKE '00%' AND e.naf LIKE '43%' AND ${tirage("e.siren", 70, 5)} = 0 ON CONFLICT DO NOTHING`);

  n.groupes = (await recalculerGroupes(prisma)) as unknown as number;
  for (const [quoi, combien] of Object.entries(n)) console.log(`${quoi.padEnd(16)} ${typeof combien === "number" ? combien.toLocaleString("fr-FR") : JSON.stringify(combien)}`);
  console.log(`Faits de synthèse posés en ${((Date.now() - debut) / 1000).toFixed(1).replace(".", ",")} s`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
