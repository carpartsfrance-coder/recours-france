/**
 * Une seule société, relue à la demande.
 *
 * Elle passe par les mêmes règles que l'import de la nuit : sans cela, une
 * fiche relue le matin dirait autre chose que la même fiche relue la nuit.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { annonce, siren } from "./aide/fichiers";

let base: BaseEssai;
let synchroniser: (typeof import("../src/lib/sources"))["synchroniserEntreprise"];
const vraiFetch = globalThis.fetch;

before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
  for (const v of ["SIRENE_API_KEY", "INPI_USERNAME", "INPI_PASSWORD", "ROBOT_ACTIF"]) delete process.env[v];
  synchroniser = (await import("../src/lib/sources")).synchroniserEntreprise;
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "FicheTouchee", "AnnonceLegale", "ProcedureCollective", "ExerciceComptable", "RetraitDiffusion" CASCADE`));
afterEach(() => { globalThis.fetch = vraiFetch; });

/** Le registre répond ce qu'on lui dit ; toute autre adresse est une erreur de l'essai. */
function registre(n: number, annonces: Record<string, unknown>[], o: { statut_diffusion?: string } = {}): void {
  const societe = {
    siren: siren(n), nom_complet: `SOCIETE ${n}`, nom_raison_sociale: `SOCIETE ${n}`, sigle: null, nature_juridique: "5710", activite_principale: "43.91B", date_creation: "2015-02-01", date_fermeture: null,
    etat_administratif: "A", tranche_effectif_salarie: "11", nombre_etablissements: 1, nombre_etablissements_ouverts: 1, tva: null, statut_diffusion: o.statut_diffusion ?? "O",
    siege: { siret: `${siren(n)}00016`, code_postal: "59000", libelle_commune: "LILLE", departement: "59", etat_administratif: "A", est_siege: true }, dirigeants: [], finances: null, matching_etablissements: [],
  };
  globalThis.fetch = (async (u: string | URL | Request) => {
    const url = String(u instanceof Request ? u.url : u);
    if (url.includes("recherche-entreprises")) return Response.json({ results: [societe], total_results: 1, page: 1, per_page: 5, total_pages: 1 });
    if (url.includes("annonces-commerciales")) return Response.json({ results: annonces, total_count: annonces.length });
    throw new Error(`appel inattendu : ${url}`);
  }) as typeof fetch;
}

test("la procédure, le dépôt et la fiche à refaire viennent des mêmes règles que la nuit", async () => {
  const lignes = [
    annonce(1, "collective", { n: 5, dateparution: "2026-10-02", jugement: JSON.stringify({ famille: "Jugement d'ouverture", nature: "Jugement d'ouverture de liquidation judiciaire", date: "2026-09-28" }) }),
    annonce(2, "dpc", { n: 5, dateparution: "2026-07-01", depot: JSON.stringify({ dateCloture: "2025-12-31", typeDepot: "Comptes annuels et rapports" }) }),
  ];
  registre(5, lignes);
  const r = await synchroniser(siren(5));
  assert.equal(r?.cree, true);
  assert.deepEqual(r?.sources.filter((s) => s.statut === "erreur"), []);
  const procedure = await base.prisma.procedureCollective.findFirst({ where: { siren: siren(5) } });
  assert.deepEqual([procedure?.enCours, procedure?.phase], [true, "LIQUIDATION"]);
  const exercice = await base.prisma.exerciceComptable.findFirst({ where: { siren: siren(5) } });
  assert.equal(exercice?.dateCloture.toISOString().slice(0, 10), "2025-12-31");
  assert.equal(exercice?.chiffreAffaires, null, "un dépôt annoncé ne donne aucun montant");
  assert.equal(await base.prisma.ficheTouchee.count({ where: { cle: siren(5) } }), 1);

  const avant = await base.prisma.annonceLegale.findMany({ orderBy: { id: "asc" } });
  await synchroniser(siren(5));
  assert.deepEqual(await base.prisma.annonceLegale.findMany({ orderBy: { id: "asc" } }), avant, "relire ne réécrit rien");
});

test("une société qui s’oppose à la diffusion n’est pas créée, et ses annonces non plus", async () => {
  registre(6, [annonce(3, "collective", { n: 6 })], { statut_diffusion: "P" });
  assert.equal(await synchroniser(siren(6)), null);
  assert.deepEqual([await base.prisma.entreprise.count(), await base.prisma.annonceLegale.count()], [0, 0]);
});
