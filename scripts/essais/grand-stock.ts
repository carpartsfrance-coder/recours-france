/**
 * Un stock à la taille du pays : pour mesurer, au lieu de deviner.
 *
 *   npm run essai:grand-stock -- --societes=9999999 --documentees=1000000 --boutiques=185000
 *
 * Dix millions de sociétés fictives réparties comme le vrai catalogue : une sur
 * trois a fermé, une sur six est une société civile, trente-quatre mille
 * communes, beaucoup d'homonymes. Un million d'entre elles portent des comptes et
 * des annonces. Une sur dix est à Paris : c'est dans les très grandes villes qu'une
 * lecture mal bornée se voit. Ensuite, la vraie chaîne se lance dessus :
 *
 *   npm run nuit -- --seulement=fiches,compteurs,plan
 *
 * Base locale, vide et nommée comme une base d'essai. Compter 25 Go de disque.
 * Tous les SIREN commencent par « 00 », une plage qui n'est pas attribuée.
 */
import { ouvrirLaBase } from "../base";
import { recalculerGroupes } from "../../src/lib/connecteurs/comptes";
import { DEPARTEMENTS } from "../../src/lib/maillage";
import { duree, nombre, options } from "../collecte/garde";
import { exigerBaseLocale } from "./base-locale";

exigerBaseLocale();
const prisma = ouvrirLaBase(`${process.env.DATABASE_URL}${process.env.DATABASE_URL!.includes("?") ? "&" : "?"}connection_limit=4&pool_timeout=0`);
const { o } = options();
const entier = (nom: string, defaut: number, max: number) => Math.min(max, Number(o[nom] ?? defaut) || defaut);
const SOCIETES = entier("societes", 9_999_999, 9_999_999);
const DOCUMENTEES = entier("documentees", 1_000_000, SOCIETES);
const BOUTIQUES = entier("boutiques", 185_000, SOCIETES);

const VILLES_PAR_DEPARTEMENT = 345;
/**
 * Les départements qui pèsent : part du pays pour mille, puis part de leur ville
 * principale pour cent. Ordres de grandeur, pas une statistique. Les autres se
 * partagent le reste à égalité.
 */
const GRANDES_VILLES: Record<string, [number, number]> = {
  "75": [100, 100], "92": [36, 12], "13": [34, 44], "69": [33, 38], "59": [28, 14], "33": [27, 30], "06": [25, 36], "93": [25, 8], "31": [23, 48],
  "94": [20, 8], "34": [20, 34], "44": [19, 32], "83": [19, 18], "78": [18, 8], "38": [17, 22], "77": [17, 4], "91": [16, 5], "95": [16, 6], "67": [14, 36], "35": [14, 32],
};
const SYLLABES = ["ba", "bel", "bo", "ca", "cha", "co", "da", "del", "do", "du", "fa", "fer", "ga", "gri", "la", "le", "lo", "lu", "ma", "mar", "mo", "na", "nel", "pa", "per", "ra", "ri", "ro", "sa", "sen", "si", "ta", "ter", "ti", "va", "ver", "vi", "zan", "zo", "li"].map((x) => x.toUpperCase());
const TETES = ["ATELIER", "MAISON", "COMPTOIR", "ETABLISSEMENTS", "GROUPE", "AGENCE", "CABINET", "STUDIO", "SOCIETE", "BOUTIQUE", "CHANTIERS", "ESPACE", "TRANSPORTS", "GARAGE", "SCI", "HOLDING"];
/** Secteur, code, libellé, poids sur 100. */
const ACTIVITES: [string, string, string, number][] = [
  ["automobile", "45.20A", "Entretien et réparation de véhicules automobiles légers", 3], ["commerce-detail", "47.71Z", "Commerce de détail d’habillement en magasin spécialisé", 9],
  ["vente-distance", "47.91B", "Vente à distance sur catalogue spécialisé", 3], ["travaux", "43.22B", "Travaux d’installation d’équipements thermiques et de climatisation", 11],
  ["immobilier", "68.31Z", "Agences immobilières", 8], ["voyage", "79.11Z", "Activités des agences de voyage", 1], ["logistique", "53.20Z", "Autres activités de poste et de courrier", 3],
  ["numerique", "62.01Z", "Programmation informatique", 5], ["sante-bienetre", "96.02A", "Coiffure", 7], ["formation", "85.59A", "Formation continue d’adultes", 4],
  ["reparation", "95.22Z", "Réparation d’appareils électroménagers et d’équipements pour la maison", 1], ["restauration", "56.10A", "Restauration traditionnelle", 7],
  ["telecom", "61.20Z", "Télécommunications sans fil", 1], ["energie", "35.14Z", "Commerce d’électricité", 1], ["banque-assurance", "66.22Z", "Activités auxiliaires de services financiers et d’assurance", 2],
  ["autre", "70.22Z", "Conseil pour les affaires et autres conseils de gestion", 34],
];

const sql = (q: string) => prisma.$executeRawUnsafe(q);
const texte = (l: string[]) => `ARRAY[${l.map((x) => `'${x.replace(/'/g, "''")}'`).join(",")}]`;
const h = (cle: string, graine: number, sur: number) => `(abs(hashint8extended(${cle}, ${graine})) % ${sur})::int`;
const etape = async (nom: string, faire: () => Promise<unknown>) => { const t = Date.now(); await faire(); console.log(`  ${nom.padEnd(34)} ${duree(Date.now() - t)}`); };
const enTranches = (faire: (de: number, a: number) => Promise<unknown>, morceaux = 40, ensemble = 4) => {
  const pas = Math.ceil(SOCIETES / morceaux);
  let rang = 0;
  return Promise.all(Array.from({ length: ensemble }, async () => { while (rang < morceaux) { const k = rang++; await faire(k * pas + 1, Math.min(SOCIETES, (k + 1) * pas)); } }));
};

async function societes(de: number, a: number) {
  const codes = DEPARTEMENTS.map((d) => d.code);
  const poids = ACTIVITES.flatMap((x, i) => Array.from({ length: x[3] }, () => i + 1));
  const grands = Object.entries(GRANDES_VILLES), petits = codes.filter((c) => !GRANDES_VILLES[c]);
  const reste = 1_000 - grands.reduce((n, [, [part]]) => n + part, 0);
  const departements = [...grands.flatMap(([c, [part]]) => Array.from({ length: part }, () => c)), ...Array.from({ length: reste }, (_, i) => petits[i % petits.length])];
  const villePrincipale = `CASE dept ${grands.map(([c, [, part]]) => `WHEN '${c}' THEN ${part}`).join(" ")} ELSE 0 END`;
  const syl = (graine: number) => `syl[1 + ${h("i", graine, SYLLABES.length)}]`;
  await sql(`
    INSERT INTO "Entreprise" (id, slug, siren, "siretSiege", denomination, "categorieJuridique", "formeJuridique", naf, "nafLibelle", secteur, "dateImmatriculation", "dateCessation",
      "adresseSiege", "codePostal", commune, "communeSlug", departement, "etatAdministratif", "nombreEtablissements", "nombreEtablissementsOuverts", "syncSirene", "creeeLe", "majLe", "statutDiffusion")
    SELECT 'e' || siren, lower(replace(nom, ' ', '-')) || '-' || siren, siren, siren || '00017', nom, cj, CASE cj WHEN '6540' THEN 'Société civile immobilière' WHEN '9220' THEN 'Association déclarée' WHEN '7210' THEN 'Commune et commune nouvelle' WHEN '5710' THEN 'SAS, société par actions simplifiée' ELSE 'Société à responsabilité limitée (sans autre indication)' END,
      naf[act], libelle[act], secteur[act], DATE '1975-01-01' + ${h("i", 5, 18_500)}, CASE WHEN fermee THEN DATE '2015-01-01' + ${h("i", 6, 4_000)} END,
      (1 + ${h("i", 7, 180)}) || ' RUE DE LA REPUBLIQUE', replace(replace(left(dept, 2), '2A', '20'), '2B', '20') || lpad((ville % 1000)::text, 3, '0'), 'Ville ' || ville || ' ' || dept, lower('ville-' || ville || '-' || dept), dept,
      (CASE WHEN fermee THEN 'CESSEE' ELSE 'ACTIVE' END)::"EtatAdministratif", 1, CASE WHEN fermee THEN 0 ELSE 1 END, TIMESTAMP '2026-08-19 03:00:00', TIMESTAMP '2026-08-19 03:00:00', TIMESTAMP '2026-08-19 03:00:00', 'O'
    FROM (
      SELECT i, lpad(i::text, 9, '0') AS siren, naf, libelle, secteur, (poids)[1 + ${h("i", 1, poids.length)}] AS act, ${h("i", 2, 100)} < 31 AS fermee,
        dept, CASE WHEN ${h("i", 13, 100)} < ${villePrincipale} THEN 1 ELSE 1 + floor(${VILLES_PAR_DEPARTEMENT} * power(${h("i", 4, 1_000_000)} / 1000000.0, 3))::int END AS ville,
        (tetes)[1 + ${h("i", 8, TETES.length)}] || ' ' || ${syl(9)} || ${syl(10)} || ${syl(11)} AS nom,
        CASE WHEN r.t < 170 THEN '6540' WHEN r.t < 220 THEN '9220' WHEN r.t < 232 THEN '7210' WHEN r.t < 500 THEN '5710' ELSE '5499' END AS cj
      FROM generate_series(${de}, ${a}) AS i
      CROSS JOIN LATERAL (SELECT ${h("i", 12, 1000)} AS t) r
      CROSS JOIN (SELECT ${texte(departements)} AS codes, ${texte(TETES)} AS tetes, ${texte(SYLLABES)} AS syl, ARRAY[${poids.join(",")}] AS poids, ${texte(ACTIVITES.map((x) => x[1]))} AS naf, ${texte(ACTIVITES.map((x) => x[2]))} AS libelle, ${texte(ACTIVITES.map((x) => x[0]))} AS secteur) listes
      CROSS JOIN LATERAL (SELECT (codes)[1 + ${h("i", 3, 1_000)}] AS dept) d
    ) t`);
}

/** Une société commerciale ouverte sur `sur` : la base des tirages qui suivent. */
const COMMERCIALES = `e."etatAdministratif" = 'ACTIVE' AND e."categorieJuridique" IN ('5499', '5710')`;
const tirage = (graine: number, sur: number) => h("e.siren::bigint", graine, sur);

async function faits() {
  // Environ une société sur deux est commerciale et ouverte : la part se calcule sur elles.
  const [{ n }] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "Entreprise" e WHERE ${COMMERCIALES}`);
  const part = Math.min(1_000, Math.round((DOCUMENTEES / n) * 1_000));
  const tranche = (de: number, a: number) => `e.siren BETWEEN lpad('${de}', 9, '0') AND lpad('${a}', 9, '0')`;
  await etape("comptes, deux exercices", () => enTranches((de, a) => sql(`
    INSERT INTO "ExerciceComptable" (id, siren, "dateCloture", perimetre, "typeBilan", "dureeMois", confidentialite, "chiffreAffaires", "resultatNet", "totalBilan", "capitauxPropres", tresorerie, "sourceMontants", "montantsLe", "publicationLe")
    SELECT 'x' || e.siren || k.annee, e.siren, make_date(k.annee, 12, 31), 'SOCIAL', 'SIMPLIFIE', 12, 'PUBLIC', ca, round(ca * marge), round(ca * 0.6), round(ca * 0.2), round(ca * 0.08), 'INPI', TIMESTAMP '2026-11-02', make_date(k.annee + 1, 6, 1 + ${tirage(41, 28)})
    FROM "Entreprise" e CROSS JOIN (VALUES (2024), (2025)) AS k(annee)
    CROSS JOIN LATERAL (SELECT round((80000 + ${tirage(42, 3000)} * 700) * (1 + 0.04 * (k.annee - 2024)))::numeric AS ca, ((${h("(e.siren || k.annee)::bigint", 43, 180)} - 40)::numeric / 1000) AS marge) m
    WHERE ${tranche(de, a)} AND ${COMMERCIALES} AND ${tirage(40, 1_000)} < ${part}`)));
  await etape("annonces légales", () => enTranches((de, a) => sql(`
    INSERT INTO "AnnonceLegale" (id, bulletin, parution, numero, "datePublication", famille, contenu, empreinte, url)
    SELECT 'C-' || to_char(le, 'YYYYMMDD') || '-' || ltrim(e.siren, '0'), 'C', to_char(le, 'YYYYMMDD'), ltrim(e.siren, '0')::int, le, 'dpc', jsonb_build_object('titre', 'Dépôt de comptes', 'depot', jsonb_build_object('cloture', '2025-12-31')), md5(e.siren), 'https://www.bodacc.fr/'
    FROM "Entreprise" e CROSS JOIN LATERAL (SELECT DATE '2026-03-01' + ${tirage(50, 250)} AS le) d
    WHERE ${tranche(de, a)} AND ${COMMERCIALES} AND ${tirage(40, 1_000)} < ${part}`)));
  await etape("  rattachées aux sociétés", () => sql(`INSERT INTO "PartieAnnonce" (id, "annonceId", siren, role) SELECT 'p' || id, id, lpad(numero::text, 9, '0'), 'CONCERNE' FROM "AnnonceLegale"`));
  await etape("boutiques", () => sql(`
    INSERT INTO "Boutique" (id, domaine, nom, slug, "entrepriseId", "rattachementSource", "rattachementLe", "derniereActivite", "creeLe", "majLe")
    SELECT 'b' || siren, 'boutique-' || siren || '.example', initcap(denomination), 'boutique-' || siren || '-example', CASE WHEN r THEN id END, CASE WHEN r THEN 'import' END, CASE WHEN r THEN TIMESTAMP '2026-08-24' END,
      CASE WHEN ${tirage(61, 100)} < 36 THEN NULL ELSE TIMESTAMP '2026-06-01' END, TIMESTAMP '2026-08-24', TIMESTAMP '2026-08-24'
    FROM (SELECT *, ${tirage(60, 100)} < 37 AS r FROM "Entreprise" e WHERE ${COMMERCIALES} AND e.secteur IN ('vente-distance', 'commerce-detail', 'automobile', 'restauration') LIMIT ${BOUTIQUES}) e`));
  const rattachees = `FROM "Boutique" b JOIN "Entreprise" e ON e.id = b."entrepriseId"`;
  await etape("vendeurs et contacts relevés", async () => {
    await sql(`INSERT INTO "RelationActeur" (id, "deType", "deCle", role, "versType", "versCle", etat, source, "sourceRef", "urlSource", preuve, extracteur, "collecteLe", "verifieLe")
      SELECT 'r' || e.siren, 'DOMAINE', b.domaine, 'VENDEUR', 'ENTREPRISE', e.siren, 'CONFIRMEE', 'SITE', b.domaine, 'https://' || b.domaine || '/mentions-legales', 'RCS ' || e.siren, 'essai', TIMESTAMP '2026-10-01', TIMESTAMP '2026-12-10' ${rattachees}`);
    await sql(`INSERT INTO "CanalContact" (id, domaine, siren, service, destinataires, type, motifs, valeur, justificatifs, etapes, "urlSource", preuve, extracteur, "collecteLe", "verifieLe", "echeanceLe")
      SELECT 'k' || e.siren, b.domaine, e.siren, 'tous', 'PARTICULIERS', 'FORMULAIRE', '{}', 'https://' || b.domaine || '/contact', '{}', '{}', 'https://' || b.domaine || '/contact', 'Contact relevé', 'essai', TIMESTAMP '2026-10-01', TIMESTAMP '2026-12-10', TIMESTAMP '2027-04-09' ${rattachees}`);
  });
}

async function main() {
  const debut = Date.now();
  const deja = await prisma.entreprise.count({ take: 1 });
  if (deja) throw new Error("Cette base contient déjà des sociétés : prenez une base neuve.");
  console.log(`Grand stock : ${nombre(SOCIETES)} sociétés, ${nombre(DOCUMENTEES)} avec des comptes, ${nombre(BOUTIQUES)} boutiques\n`);
  // Remplir une table sans ses index, puis les construire d'un coup : dix fois plus court.
  const index = await prisma.$queryRawUnsafe<{ nom: string; def: string }[]>(`SELECT indexname AS nom, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Entreprise' AND indexname <> 'Entreprise_pkey'`);
  for (const i of index) await sql(`DROP INDEX "${i.nom}"`);
  await etape("sociétés", () => enTranches(societes));
  for (const i of index) await etape(`index ${i.nom.replace("Entreprise_", "").slice(0, 27)}`, () => prisma.$transaction([prisma.$executeRawUnsafe(`SET LOCAL maintenance_work_mem = '1500MB'`), prisma.$executeRawUnsafe(`SET LOCAL max_parallel_maintenance_workers = 3`), prisma.$executeRawUnsafe(i.def)], { timeout: 3_600_000 } as never));
  await etape("statistiques", () => sql(`VACUUM ANALYZE "Entreprise"`));
  await faits();
  await etape("groupes de comparaison", () => recalculerGroupes(prisma));
  await etape("statistiques", () => sql("ANALYZE"));
  const [{ taille }] = await prisma.$queryRawUnsafe<{ taille: string }[]>("SELECT pg_size_pretty(pg_database_size(current_database())) AS taille");
  console.log(`\nPrêt en ${duree(Date.now() - debut)}, ${taille} sur le disque.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
