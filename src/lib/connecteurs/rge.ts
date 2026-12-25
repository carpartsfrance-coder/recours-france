/**
 * Les qualifications RGE, par établissement, par travaux et par dates.
 *
 * Contrat : l'historique de l'ADEME. Chaque ligne porte deux paires de dates.
 * `lien_date_debut` et `lien_date_fin` sont celles du certificat ; `date_debut`
 * et `date_fin` sont celles de la ligne d'historique. Quand un certificat est
 * retiré, ou que l'entreprise change d'adresse, la ligne se ferme et une autre
 * s'ouvre : c'est la dernière écrite qui dit la vraie date de fin.
 *
 * Une qualification terminée reste un fait utile. Elle répond à la question
 * d'un client : « l'entreprise était-elle qualifiée le jour de mon devis ? »
 */
import type { PrismaClient } from "@prisma/client";
import { normaliserDomaine } from "../boutiques";
import type { Brut } from "../collecte/fichiers";
import { fusionner, marquerVues, NON_RETIREE, toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Connecteur, ContexteLot } from "../collecte/import";
import { jourValide, type Jour } from "../dates";

export type LigneRge = {
  siret: string; organisme: string; code: string; nom: string; domaine: string;
  du: Jour; au: Jour; url: string | null; ligneLe: Jour; site: string | null;
};

/** Les colonnes demandées à la source. Ni téléphone, ni courriel : on n'en a pas l'usage. */
export const COLONNES_RGE = ["siret", "organisme", "code_qualification", "nom_qualification", "domaine", "particulier", "date_debut", "date_fin", "lien_date_debut", "lien_date_fin", "url_qualification", "site_internet"];

const lien = (v: string): string | null => { try { const u = new URL(v); return u.protocol === "https:" && !u.username ? u.toString() : null; } catch { return null; } };
/** « Pose de fenêtres (3512) » : le numéro est déjà dans sa colonne. */
const sansCode = (nom: string, code: string): string => (nom.endsWith(`(${code})`) ? nom.slice(0, -code.length - 2).trim() : nom.trim());

const CONNUE = `EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = c.cle)`;
const CLE = { siret: "text", organisme: "text", code: "text", domaine: "text", du: "date" };

export const rge: Connecteur<LigneRge> = {
  nom: "rge",
  titre: "Qualifications RGE (historique)",
  complet: true,
  obligatoires: ["siret", "organisme", "code_qualification", "domaine", "lien_date_debut", "lien_date_fin"],
  lire(b: Brut) {
    const siret = b.v("siret").replace(/\s/g, "");
    if (/^\d{12,13}$/.test(siret)) return { rejet: "SIRET amputé de ses zéros de tête" };
    if (!/^\d{14}$/.test(siret)) return { rejet: "SIRET illisible" };
    // Une entreprise qui ne travaille pas pour les particuliers, ou des travaux
    // que la source ne sait pas nommer : rien à montrer à un client.
    if (b.v("particulier") === "false") return null;
    const domaine = b.v("domaine").replace(/\s+/g, " ");
    if (!domaine || /^(inconnu|non renseigné)$/i.test(domaine)) return null;
    const code = b.v("code_qualification");
    const organisme = b.v("organisme");
    if (!code || !organisme) return { rejet: "qualification sans code ou sans organisme" };
    const du = jourValide(b.v("lien_date_debut")) ?? jourValide(b.v("date_debut"));
    const au = jourValide(b.v("lien_date_fin")) ?? jourValide(b.v("date_fin"));
    if (!du || !au) return { rejet: "qualification sans dates" };
    return {
      siret, organisme, code, domaine, du, au, nom: sansCode(b.v("nom_qualification") || code, code).slice(0, 300), url: b.v("url_qualification") ? lien(b.v("url_qualification")) : null,
      ligneLe: jourValide(b.v("date_debut")) ?? du, site: b.v("site_internet") ? normaliserDomaine(b.v("site_internet")) : null,
    };
  },
  cle: (l) => [l.siret, l.organisme, l.code, l.domaine, l.du, l.ligneLe].join("|"),
  groupe: (l) => l.siret,
  couverture: (l) => ({ annee: l.au.slice(0, 4) }),
  // Deux lignes d'historique le même jour arrivent ; au-delà, le fichier est mal formé.
  seuils: { doublons: 0.05 },

  async appliquer(tx: Tx, lignes, ctx) {
    // Dans un paquet, la dernière ligne écrite par la source l'emporte.
    const recues = [...lignes].sort((a, b) => a.ligneLe.localeCompare(b.ligneLe)).map(({ site: _, ...l }) => ({ ...l, siren: l.siret.slice(0, 9), etat: l.au < l.du ? "NON_APPLICABLE" : "CONNU", lotId: ctx.lotId }));
    const { crees, modifies } = await fusionner(tx, {
      table: "Qualification", cle: Object.keys(CLE),
      colonnes: { ...CLE, siren: "text", nom: "text", au: "date", url: "text", etat: '"EtatFait"', ligneLe: "date", lotId: "text" },
      suivi: ["lotId", "ligneLe"],
      calculees: { id: `'q' || md5(s.siret || '|' || s.organisme || '|' || s.code || '|' || s.domaine || '|' || s.du)` },
      aChaqueFois: { verifieLe: "now()" },
      condition: `"Qualification"."ligneLe" IS NULL OR EXCLUDED."ligneLe" >= "Qualification"."ligneLe"`,
      filtre: NON_RETIREE, retour: "siren",
    }, recues);
    await marquerVues(tx, "Qualification", CLE, recues, ctx.lotId);
    await toucherPlusieurs(tx, "ENTREPRISE", [...crees, ...modifies], "qualification RGE", ctx.lotId, 40, CONNUE);

    // Le site déclaré à l'organisme : une piste pour le robot, pas une preuve.
    const sites = [...new Map(lignes.filter((l) => l.site).map((l) => [l.siret.slice(0, 9), l.site!])).entries()].map(([siren, site]) => ({ siren, site }));
    if (sites.length) await tx.$executeRawUnsafe(
      `INSERT INTO "SiteConnu" (siren, site, origine, "importeLe") SELECT s.siren, s.site, 'rge', now() FROM jsonb_to_recordset($1::jsonb) AS s(siren text, site text)
       WHERE ${NON_RETIREE} AND EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = s.siren) ON CONFLICT (siren) DO NOTHING`, JSON.stringify(sites));
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length };
  },

  finir: (client, ctx) => oublierDisparues(client, ctx),
};

/** L'historique est entier : une ligne qui n'y est plus a été corrigée par la source. */
async function oublierDisparues(client: PrismaClient, ctx: ContexteLot): Promise<void> {
  for (;;) {
    const n = await client.$transaction(async (tx) => {
      const parties = await tx.$queryRawUnsafe<{ siren: string }[]>(
        `UPDATE "Qualification" SET etat = 'ANCIEN' WHERE id IN (SELECT id FROM "Qualification" WHERE "lotId" IS DISTINCT FROM $1 AND etat <> 'ANCIEN' LIMIT 5000) RETURNING siren`, ctx.lotId,
      );
      await toucherPlusieurs(tx, "ENTREPRISE", parties.map((x) => x.siren), "qualification RGE retirée de la source", ctx.lotId, 30, CONNUE);
      return parties.length;
    }, { timeout: 60_000 });
    if (n === 0) return;
  }
}
