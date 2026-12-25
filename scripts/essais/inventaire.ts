/**
 * Inventaire de référence : le catalogue figé sur lequel on compare l'avant et
 * l'après.
 *
 * Il contient deux choses, jamais mélangées :
 *
 *  — les CAS RÉELS du cahier des charges (SIREN, nom et activité publics). Les
 *    champs que nous n'avons pas pu recontrôler à la source sont laissés vides
 *    plutôt qu'inventés ;
 *  — un catalogue SYNTHÉTIQUE. Ses SIREN commencent tous par « 00 », une plage
 *    qui n'est pas attribuée : une société fictive ne peut donc pas être prise
 *    pour une vraie, même si ces données sortaient d'ici par accident.
 *
 * Il n'écrit que dans les tables d'origine : la version du site d'avant les
 * travaux doit pouvoir tourner sur exactement les mêmes lignes.
 *
 *   npm run essai:inventaire -- --taille=120000
 */
import { PrismaClient } from "@prisma/client";
import { exigerBaseLocale } from "./base-locale";

exigerBaseLocale();

const prisma = new PrismaClient();
const args = process.argv.slice(2);
const option = (nom: string, defaut: number) =>
  Number(args.find((a) => a.startsWith(`--${nom}=`))?.split("=")[1] ?? defaut) || defaut;

const TAILLE = option("taille", 120_000);

/** Les volumes annoncés sur les trois communes que le cahier des charges fait contrôler. */
const VOLUMES_IMPOSES = [
  { secteur: "automobile", commune: "Marseille", nombre: 3781 },
  { secteur: "automobile", commune: "Aix-en-Provence", nombre: 640 },
  { secteur: "automobile", commune: "Aubagne", nombre: 214 },
];

const COMMUNES: [string, string, string][] = [
  ["Marseille", "13005", "13"], ["Aix-en-Provence", "13100", "13"], ["Aubagne", "13400", "13"],
  ["Arles", "13200", "13"], ["Fos-sur-Mer", "13270", "13"], ["Guînes", "62340", "62"],
  ["Arras", "62000", "62"], ["Calais", "62100", "62"], ["Lille", "59000", "59"],
  ["Roubaix", "59100", "59"], ["Dunkerque", "59140", "59"], ["Paris", "75011", "75"],
  ["Lyon", "69003", "69"], ["Villeurbanne", "69100", "69"], ["Bordeaux", "33000", "33"],
  ["Mérignac", "33700", "33"], ["Nantes", "44000", "44"], ["Saint-Nazaire", "44600", "44"],
  ["Rennes", "35000", "35"], ["Strasbourg", "67000", "67"], ["Toulouse", "31000", "31"],
  ["Nice", "06000", "06"], ["Cannes", "06400", "06"], ["Montpellier", "34000", "34"],
  ["Ajaccio", "20000", "2A"], ["Bastia", "20200", "2B"], ["Saint-Denis", "97400", "974"],
  ["Grenoble", "38000", "38"], ["Dijon", "21000", "21"], ["Tours", "37000", "37"],
  ["Le Mans", "72000", "72"], ["Metz", "57000", "57"], ["Nancy", "54000", "54"],
  ["Clermont-Ferrand", "63000", "63"], ["Poitiers", "86000", "86"], ["Limoges", "87000", "87"],
  ["Pau", "64000", "64"], ["Perpignan", "66000", "66"], ["Annecy", "74000", "74"],
  ["Ivry-sur-Seine", "94200", "94"],
];

/** Un code d'activité représentatif par secteur, avec son poids dans le tirage. */
const ACTIVITES: [string, string, string, number][] = [
  ["automobile", "45.20A", "Entretien et réparation de véhicules automobiles légers", 7],
  ["automobile", "45.32Z", "Commerce de détail d’équipements automobiles", 2],
  ["commerce-detail", "47.71Z", "Commerce de détail d’habillement en magasin spécialisé", 9],
  ["vente-distance", "47.91B", "Vente à distance sur catalogue spécialisé", 6],
  ["travaux", "43.22B", "Travaux d’installation d’équipements thermiques et de climatisation", 7],
  ["travaux", "41.20A", "Construction de maisons individuelles", 4],
  ["immobilier", "68.31Z", "Agences immobilières", 5],
  ["voyage", "79.11Z", "Activités des agences de voyage", 3],
  ["logistique", "53.20Z", "Autres activités de poste et de courrier", 3],
  ["numerique", "62.01Z", "Programmation informatique", 6],
  ["sante-bienetre", "96.02A", "Coiffure", 6],
  ["formation", "85.59A", "Formation continue d’adultes", 5],
  ["reparation", "95.22Z", "Réparation d’appareils électroménagers et d’équipements pour la maison", 3],
  ["restauration", "56.10A", "Restauration traditionnelle", 9],
  ["telecom", "61.20Z", "Télécommunications sans fil", 1],
  ["energie", "35.14Z", "Commerce d’électricité", 1],
  ["banque-assurance", "66.22Z", "Activités auxiliaires de services financiers et d’assurance", 4],
  ["autre", "94.99Z", "Activités des organisations associatives", 6],
  ["autre", "70.22Z", "Activités des sièges sociaux et conseil de gestion", 13],
];

const TETES = ["ATELIER", "MAISON", "COMPTOIR", "ETABLISSEMENTS", "GROUPE", "AGENCE", "CABINET", "STUDIO", "CENTRE", "SOCIETE", "BOUTIQUE", "CHANTIERS", "ESPACE", "PASSAGE", "HALLES", "RELAIS"];
const QUEUES = ["DU PORT", "DES ALPILLES", "DE LA GARE", "DU MOULIN", "DES LICES", "DU LAC", "SAINT MARTIN", "BELLEVUE", "DES ROCHES", "DU CANAL", "DE L ETOILE", "DU PARC", "DES HALLES", "DU PONT", "DE LA COLLINE", "DES TILLEULS", "DU PHARE", "DE LA PLACE", "DU CHATEAU", "DES VIGNES", "DU MARCHE", "DE L OLIVIER", "DE LA FONTAINE"];

const sql = (requete: string, ...valeurs: unknown[]) => prisma.$executeRawUnsafe(requete, ...valeurs);
const slugSql = (colonne: string) =>
  `trim(both '-' from regexp_replace(lower(translate(${colonne}, 'ÀÂÄÉÈÊËÎÏÔÖÙÛÜÇàâäéèêëîïôöùûüç', 'AAAEEEEIIOOUUUCaaaeeeeiioouuuc')), '[^a-z0-9]+', '-', 'g'))`;

async function vider() {
  await sql(`TRUNCATE "Signalement", "Avis", "Boutique", "Evenement", "CompteAnnuel", "DecisionJustice", "DonneeSource",
    "Etablissement", "Entreprise", "CompteurAnnuaire", "SiteConnu", "Mediateur", "ExecutionTache", "JournalAction" CASCADE`);
}

async function catalogueSynthetique() {
  const communes = COMMUNES.map((c, i) => `(${i}, '${c[0].replace(/'/g, "''")}', '${c[1]}', '${c[2]}')`).join(",");
  const poids = ACTIVITES.flatMap((a, i) => Array.from({ length: a[3] }, () => i));
  const activites = ACTIVITES.map((a, i) => `(${i}, '${a[0]}', '${a[1]}', '${a[2].replace(/'/g, "''")}')`).join(",");
  const tetes = `ARRAY[${TETES.map((t) => `'${t}'`).join(",")}]`;
  const queues = `ARRAY[${QUEUES.map((t) => `'${t}'`).join(",")}]`;

  // Rangs réservés : les volumes imposés d'abord, puis le tirage pondéré.
  const imposes: string[] = [];
  let debut = 1;
  for (const v of VOLUMES_IMPOSES) {
    const commune = COMMUNES.findIndex((c) => c[0] === v.commune);
    imposes.push(`WHEN i BETWEEN ${debut} AND ${debut + v.nombre - 1} THEN ${commune}`);
    debut += v.nombre;
  }
  const finImposes = debut - 1;

  await sql(`
    INSERT INTO "Entreprise" (id, slug, siren, "siretSiege", denomination, enseigne, "categorieJuridique", "formeJuridique",
      naf, "nafLibelle", secteur, "dateImmatriculation", "dateCessation", "trancheEffectif",
      "adresseSiege", "codePostal", commune, "communeSlug", departement, "etatAdministratif",
      "nombreEtablissements", "nombreEtablissementsOuverts", "syncSirene", "creeeLe", "majLe")
    WITH communes(rang, commune, cp, dept) AS (VALUES ${communes}),
    activites(rang, secteur, naf, libelle) AS (VALUES ${activites}),
    tirage AS (
      SELECT i,
        lpad(i::text, 9, '0') AS siren,
        abs(hashtextextended('a' || i, 7)) AS h1,
        abs(hashtextextended('b' || i, 11)) AS h2,
        abs(hashtextextended('c' || i, 13)) AS h3
      FROM generate_series(1, ${TAILLE}) AS i
    ),
    choix AS (
      SELECT t.*,
        CASE ${imposes.join(" ")}
          -- Le tirage libre évite les couples imposés, pour que leurs volumes
          -- restent exactement ceux du cahier des charges.
          ELSE 3 + (h1 % ${COMMUNES.length - 3})::int END AS rang_commune,
        CASE WHEN i <= ${finImposes} THEN (h2 % 2)::int
          ELSE (ARRAY[${poids.join(",")}])[1 + (h2 % ${poids.length})::int] END AS rang_activite
      FROM tirage t
    ),
    noms AS (
      SELECT c.*, com.commune, com.cp, com.dept, act.secteur, act.naf, act.libelle,
        (${tetes})[1 + (c.h1 / 7 % ${TETES.length})::int] || ' ' || (${queues})[1 + (c.h2 / 11 % ${QUEUES.length})::int]
          || CASE WHEN c.h3 % 3 = 0 THEN '' ELSE ' ' || (c.h3 % 900 + 10)::text END AS nom
      FROM choix c JOIN communes com ON com.rang = c.rang_commune JOIN activites act ON act.rang = c.rang_activite
    )
    SELECT 'c' || md5('e' || siren), ${slugSql("nom")} || '-' || siren, siren, siren || '00017', nom,
      CASE WHEN h3 % 9 = 0 THEN 'CHEZ ' || (${queues})[1 + (h3 % ${QUEUES.length})::int] END,
      CASE WHEN naf = '94.99Z' THEN '9220' WHEN h3 % 40 = 0 THEN '6540' WHEN h3 % 3 = 0 THEN '5710' ELSE '5499' END,
      CASE WHEN naf = '94.99Z' THEN 'Association déclarée' WHEN h3 % 40 = 0 THEN 'Société civile immobilière'
        WHEN h3 % 3 = 0 THEN 'SAS, société par actions simplifiée' ELSE 'Société à responsabilité limitée (sans autre indication)' END,
      naf, libelle, secteur,
      DATE '1985-01-01' + (h1 % 14500)::int,
      CASE WHEN i > ${finImposes} AND h2 % 12 = 0 THEN DATE '2024-01-01' + (h3 % 900)::int END,
      CASE h3 % 4 WHEN 0 THEN '00' WHEN 1 THEN '01' WHEN 2 THEN '11' ELSE NULL END,
      (h1 % 180 + 1)::text || ' RUE DE LA REPUBLIQUE', cp, commune, ${slugSql("commune")}, dept,
      (CASE WHEN i > ${finImposes} AND h2 % 12 = 0 THEN 'CESSEE' ELSE 'ACTIVE' END)::"EtatAdministratif",
      1, CASE WHEN h2 % 12 = 0 THEN 0 ELSE 1 END,
      TIMESTAMP '2026-08-19 03:00:00', TIMESTAMP '2026-08-19 03:00:00', TIMESTAMP '2026-08-19 03:00:00'
    FROM noms`);

  await sql(`
    INSERT INTO "Etablissement" (id, "entrepriseId", siret, "estSiege", adresse, "codePostal", commune, departement, naf, actif, "dateCreation", source, "verifieLe")
    SELECT 'c' || md5('t' || siren), id, siren || '00017', true, "adresseSiege", "codePostal", commune, departement, naf,
      "etatAdministratif" = 'ACTIVE', "dateImmatriculation", 'SIRENE', TIMESTAMP '2026-08-19 03:00:00'
    FROM "Entreprise"`);
}

type CasReel = {
  slug: string; siren: string; denomination: string; enseigne?: string; naf?: string; nafLibelle?: string; secteur: string;
  cj?: string; forme?: string; commune?: string; cp?: string; dept?: string; actif?: boolean;
};

/**
 * Les cas du cahier des charges. Ce qui n'a pas pu être revérifié à la source
 * depuis cette machine reste vide : mieux vaut un cas incomplet qu'un faux fait
 * sur une société réelle.
 */
const CAS_REELS: CasReel[] = [
  { slug: "allopneus-327125878", siren: "327125878", denomination: "ALLOPNEUS", naf: "45.32Z", nafLibelle: "Commerce de détail d’équipements automobiles", secteur: "automobile", cj: "5710", forme: "SAS, société par actions simplifiée", commune: "Aix-en-Provence", cp: "13100", dept: "13" },
  { slug: "fnac-darty-055800296", siren: "055800296", denomination: "FNAC DARTY", naf: "70.10Z", nafLibelle: "Activités des sièges sociaux et conseil de gestion", secteur: "autre", cj: "5599", forme: "SA à conseil d’administration", commune: "Ivry-sur-Seine", cp: "94200", dept: "94" },
  { slug: "darty-grand-est-303376586", siren: "303376586", denomination: "DARTY GRAND EST", enseigne: "DARTY", naf: "47.54Z", nafLibelle: "Commerce de détail d’appareils électroménagers en magasin spécialisé", secteur: "commerce-detail" },
  { slug: "cdiscount-424059822", siren: "424059822", denomination: "CDISCOUNT", naf: "47.91A", nafLibelle: "Vente à distance sur catalogue général", secteur: "vente-distance", commune: "Bordeaux", cp: "33000", dept: "33" },
  { slug: "atlas-820829919", siren: "820829919", denomination: "ATLAS", secteur: "autre" },
  { slug: "capillum-850243015", siren: "850243015", denomination: "CAPILLUM", secteur: "autre" },
  { slug: "ygonnin-533188470", siren: "533188470", denomination: "YGONNIN", secteur: "autre" },
  { slug: "design-appart-814669099", siren: "814669099", denomination: "DESIGN APPART", secteur: "autre" },
  { slug: "ass-corps-prefect-hauts-fonct-minist-int-390136208", siren: "390136208", denomination: "ASS CORPS PREFECT HAUTS FONCT MINIST INT", naf: "94.99Z", nafLibelle: "Activités des organisations associatives", secteur: "autre", cj: "9220", forme: "Association déclarée", commune: "Paris", cp: "75008", dept: "75" },
];

async function casReels() {
  for (const c of CAS_REELS) {
    await prisma.entreprise.create({
      data: {
        id: `reel-${c.siren}`, slug: c.slug, siren: c.siren, denomination: c.denomination, enseigne: c.enseigne ?? null,
        naf: c.naf ?? null, nafLibelle: c.nafLibelle ?? null, secteur: c.secteur, categorieJuridique: c.cj ?? null,
        formeJuridique: c.forme ?? null, commune: c.commune ?? null, codePostal: c.cp ?? null, departement: c.dept ?? null,
        communeSlug: c.commune ? c.commune.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-") : null,
        etatAdministratif: "ACTIVE", nombreEtablissements: 1, nombreEtablissementsOuverts: 1,
        syncSirene: new Date("2026-08-19T03:00:00Z"),
      },
    });
  }
  const depot = (siren: string, exercice: number, extra: Record<string, unknown> = {}) =>
    prisma.compteAnnuel.create({ data: { entrepriseId: `reel-${siren}`, exercice, dateCloture: new Date(`${exercice}-12-31T00:00:00Z`), source: "BODACC", ...extra } });

  // « Un dépôt ancien » et « une fiche qui affichait déjà plusieurs exercices » :
  // le cahier des charges demande de préserver ces données valides. Les montants
  // réels ne nous sont pas connus ici : ils restent absents.
  await depot("303376586", 2019, { dateDepot: new Date("2020-07-21T00:00:00Z") });
  for (const annee of [2021, 2022, 2023, 2024]) await depot("424059822", annee, { dateDepot: new Date(`${annee + 1}-06-30T00:00:00Z`) });
  await prisma.entreprise.updateMany({ where: { siren: { in: ["303376586", "424059822"] } }, data: { syncBodacc: new Date("2026-08-20T04:00:00Z") } });

  await prisma.boutique.create({
    data: { id: "reelle-allopneus", domaine: "allopneus.com", nom: "Allopneus", slug: "allopneus-com", entrepriseId: "reel-327125878", rattachementSource: "import", rattachementLe: new Date("2026-08-24T00:00:00Z"), derniereActivite: new Date("2026-08-01T00:00:00Z") },
  });
}

async function contenusRares() {
  // Mêmes proportions que la production : une fiche sur cinquante mille environ
  // portait un contenu propre le 30 septembre.
  await sql(`
    INSERT INTO "Evenement" (id, "entrepriseId", date, source, categorie, titre, detail, reference, "procedureCollective", "collecteLe")
    SELECT 'c' || md5('ev' || siren), id, DATE '2025-06-01' + (abs(hashtextextended(siren, 3)) % 400)::int, 'BODACC', 'dpc',
      'Dépôt des comptes annuels', 'Exercice clos le 31/12/2024.', 'Annonce BODACC C n° 2025-' || right(siren, 5), false, now()
    FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif" = 'ACTIVE' ORDER BY md5(siren) LIMIT 260`);
  await sql(`
    INSERT INTO "CompteAnnuel" (id, "entrepriseId", exercice, "dateCloture", "dateDepot", confidentiel, "chiffreAffaires", "resultatNet", source, "verifieLe")
    SELECT 'c' || md5('co' || e.siren), e.id, 2024, DATE '2024-12-31', ev.date, false, 400000 + abs(hashtextextended(e.siren, 5)) % 9000000,
      (abs(hashtextextended(e.siren, 9)) % 400000) - 90000, 'RNE', now()
    FROM "Entreprise" e JOIN "Evenement" ev ON ev."entrepriseId" = e.id ORDER BY md5(e.siren || 'c') LIMIT 191`);
  await sql(`UPDATE "Entreprise" SET "syncBodacc" = TIMESTAMP '2026-08-25 04:00:00' WHERE id IN (SELECT "entrepriseId" FROM "Evenement")`);
  await sql(`
    INSERT INTO "DecisionJustice" (id, "entrepriseId", "judilibreId", juridiction, date, solution, role, "denominationCitee", "collecteLe")
    SELECT 'c' || md5('dj' || siren), id, 'fictif-' || siren, 'Cour d’appel (décision fictive)', DATE '2024-03-01', 'Confirmation', 'defendeur', denomination, now()
    FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif" = 'ACTIVE' ORDER BY md5(siren || 'd') LIMIT 20`);

  // Six sociétés portant une déclaration publiée, plus une rejetée et une
  // retirée : ces deux dernières ne doivent jamais rendre une fiche indexable.
  const cibles = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM "Entreprise" WHERE siren LIKE '00%' AND "etatAdministratif"='ACTIVE' ORDER BY md5(siren || 's') LIMIT 8`,
  );
  let n = 0;
  for (const [rang, c] of cibles.entries()) {
    const etat = rang === 6 ? "REJETE" : rang === 7 ? "RETIRE" : "PUBLIE";
    for (let k = 0; k <= rang % 3; k++) {
      n++;
      await prisma.signalement.create({
        data: {
          reference: `RF-2026-09-${String(n).padStart(5, "0")}`, entrepriseId: c.id, categorie: k % 2 ? "LIVRAISON" : "REMBOURSEMENT",
          sousCategorie: k % 2 ? "Commande non reçue" : "Remboursement non reçu", montant: 120 + 35 * k, dateFaits: new Date("2026-08-12T00:00:00Z"),
          email: `personne-fictive-${n}@dossier.invalid`, moderation: etat, statut: k === 1 ? "RESOLU_CONFIRME" : "EN_COURS",
          resolutionConfirmee: k === 1, creeLe: new Date(`2026-09-${String(3 + n).padStart(2, "0")}T10:00:00Z`),
        },
      });
    }
  }
}

async function boutiques() {
  // Boutiques marchandes, dont une part sans société établie.
  await sql(`
    INSERT INTO "Boutique" (id, domaine, nom, slug, "entrepriseId", "rattachementSource", "rattachementLe", "derniereActivite", "creeLe", "majLe")
    SELECT 'c' || md5('b' || siren), 'boutique-' || siren || '.example', initcap(denomination), 'boutique-' || siren || '-example',
      CASE WHEN abs(hashtextextended(siren, 21)) % 5 < 2 THEN id END, CASE WHEN abs(hashtextextended(siren, 21)) % 5 < 2 THEN 'import' END,
      CASE WHEN abs(hashtextextended(siren, 21)) % 5 < 2 THEN TIMESTAMP '2026-08-24 00:00:00' END,
      CASE WHEN abs(hashtextextended(siren, 23)) % 20 = 0 THEN TIMESTAMP '2021-01-01' ELSE TIMESTAMP '2026-06-01' END,
      TIMESTAMP '2026-08-24 00:00:00', TIMESTAMP '2026-08-24 00:00:00'
    FROM "Entreprise" WHERE siren LIKE '00%' AND secteur IN ('vente-distance', 'commerce-detail') ORDER BY md5(siren || 'b') LIMIT 5000`);

  // Communes et lycées entrés par les imports OpenStreetMap / Wikidata, puis
  // visités par des robots : c'est ce qui remplissait « Boutiques signalées
  // récemment » de quarante sites publics sans la moindre déclaration.
  for (let i = 0; i < 44; i++) {
    const lycee = i % 2 === 1;
    const siren = `0099${String(10000 + i)}`;
    const nom = lycee ? `LYCEE FICTIF NUMERO ${i}` : `COMMUNE FICTIVE NUMERO ${i}`;
    const slug = nom.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    await prisma.entreprise.create({
      data: {
        id: `public-${siren}`, slug: `${slug}-${siren}`, siren, denomination: nom, categorieJuridique: lycee ? "7331" : "7210",
        formeJuridique: lycee ? "Établissement public local d’enseignement" : "Commune et commune nouvelle", secteur: lycee ? "formation" : "autre",
        naf: lycee ? "85.31Z" : "84.11Z", commune: "Arras", communeSlug: "arras", codePostal: "62000", departement: "62", nombreEtablissements: 1, nombreEtablissementsOuverts: 1,
      },
    });
    await prisma.boutique.create({
      data: { domaine: `${slug}.example`, nom: nom.toLowerCase(), slug: `${slug}-example`, entrepriseId: `public-${siren}`, rattachementSource: "osm", rattachementLe: new Date("2026-08-24T00:00:00Z") },
    });
  }
}

async function compteurs() {
  await sql(`INSERT INTO "CompteurAnnuaire" (secteur, departement, nombre)
    SELECT coalesce(secteur, 'autre'), '', count(*) FROM "Entreprise" WHERE "etatAdministratif" = 'ACTIVE' GROUP BY 1`);
  await sql(`INSERT INTO "CompteurAnnuaire" (secteur, departement, nombre)
    SELECT coalesce(secteur, 'autre'), departement, count(*) FROM "Entreprise" WHERE "etatAdministratif" = 'ACTIVE' AND departement IS NOT NULL GROUP BY 1, 2`);
}

async function main() {
  const t0 = Date.now();
  const etape = async (nom: string, travail: () => Promise<unknown>) => {
    const t = Date.now();
    await travail();
    console.log(`  ${nom.padEnd(28)} ${((Date.now() - t) / 1000).toFixed(1)} s`);
  };
  console.log(`Inventaire de référence — ${TAILLE.toLocaleString("fr-FR")} sociétés synthétiques + cas réels\n`);
  await etape("remise à zéro", vider);
  await etape("catalogue synthétique", catalogueSynthetique);
  await etape("cas réels", casReels);
  await etape("contenus rares", contenusRares);
  await etape("boutiques", boutiques);
  await etape("décomptes de l'annuaire", compteurs);
  await etape("statistiques PostgreSQL", () => sql("ANALYZE"));
  const [e, b, s] = await Promise.all([prisma.entreprise.count(), prisma.boutique.count(), prisma.signalement.count()]);
  console.log(`\n${e.toLocaleString("fr-FR")} entreprises, ${b.toLocaleString("fr-FR")} boutiques, ${s} déclarations — ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
