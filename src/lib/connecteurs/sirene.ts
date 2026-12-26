/**
 * Sirene (Insee) : unités légales, établissements, successions.
 *
 * Les mêmes connecteurs lisent le stock mensuel complet et les nouveautés
 * quotidiennes, ramenées aux mêmes colonnes.
 *
 * Trois choses à ne jamais perdre de vue :
 *  — le SIREN est un texte. « 055800296 » passé par un tableur devient
 *    « 55800296 », et ce n'est plus la même entreprise : on le rejette ;
 *  — un « P » dans le statut de diffusion est une demande de retrait, à
 *    appliquer avant tout le reste ;
 *  — le 5 janvier 2027 les codes d'activité changent de nomenclature. L'ancien
 *    code reste celui des adresses du site : une entreprise ne change pas de
 *    page parce que l'Insee renumérote.
 */
import type { PrismaClient } from "@prisma/client";
import { jourValide } from "../dates";
import { toucherNommantes } from "../faits/nommantes";
import { lever, retirer } from "../faits/retraits";
import { slugEntreprise, villeEtrangere } from "../format";
import type { Brut } from "../collecte/fichiers";
import { A_DES_FAITS, NON_RETIREE, fusionner, toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Compteur, Connecteur, ContexteLot } from "../collecte/import";
import { reglage } from "../options";
import { familleActeur } from "../referentiels/familles";
import { BASCULE_NAF, libelleNaf, rangerActivite, secteurDepuisNaf, type Activite } from "../referentiels/naf";
import { libelleJuridique } from "../referentiels/natures-juridiques";

const MASQUE = "[ND]";
/** Pourquoi une boutique, ou le vendeur d'un fonds, passe à la suite d'une autre société. */
const CITEE = "Sirene : une société citée a changé";
const vide = (s: string): string | null => (s === "" || s === MASQUE ? null : s);
const SIREN = /^\d{9}$/;

function motifSiren(siren: string): string {
  return /^\d{1,8}$/.test(siren) ? "SIREN amputé de ses zéros de tête" : "SIREN invalide";
}

export type UniteLegale = {
  siren: string;
  oppose: boolean;
  denomination: string;
  sigle: string | null;
  slug: string;
  categorieJuridique: string | null;
  formeJuridique: string | null;
  naf: string | null;
  nafNomenclature: string | null;
  nafLibelle: string | null;
  naf25: string | null;
  secteur: string | null;
  famille: string;
  /** Début de la période en cours dans Sirene. */
  depuis: string | null;
  dateImmatriculation: string | null;
  dateCessation: string | null;
  trancheEffectif: string | null;
  anneeEffectif: number | null;
  etatAdministratif: "ACTIVE" | "CESSEE";
  sireneTraiteLe: string | null;
};

export const uniteLegales: Connecteur<UniteLegale> = {
  nom: "sirene-unites",
  titre: "Sirene, unités légales",
  complet: true,
  tailleLot: 5_000,
  obligatoires: [
    "siren", "statutDiffusionUniteLegale", "denominationUniteLegale", "categorieJuridiqueUniteLegale", "activitePrincipaleUniteLegale",
    "nomenclatureActivitePrincipaleUniteLegale", "etatAdministratifUniteLegale", "dateCreationUniteLegale", "dateDernierTraitementUniteLegale",
  ],
  lire(b: Brut) {
    const siren = b.v("siren");
    if (!SIREN.test(siren)) return { rejet: motifSiren(siren) };
    const cj = vide(b.v("categorieJuridiqueUniteLegale"));
    const brute = b.v("denominationUniteLegale");
    // Un entrepreneur individuel n'a pas de dénomination : son identité est
    // celle d'une personne, et elle n'est jamais publiée ici.
    if (cj === "1000" || (!brute && !b.v("statutDiffusionUniteLegale").startsWith("P"))) return null;
    const oppose = b.v("statutDiffusionUniteLegale").toUpperCase() === "P" || brute === MASQUE;
    const denomination = (vide(brute) ?? "").toUpperCase();
    const etat = b.v("etatAdministratifUniteLegale");
    if (etat !== "A" && etat !== "C") return { rejet: `état administratif « ${etat.slice(0, 10)} » inconnu` };
    const a = rangerActivite(vide(b.v("activitePrincipaleUniteLegale")), b.v("nomenclatureActivitePrincipaleUniteLegale"), vide(b.v("activitePrincipaleNAF25UniteLegale")));
    const annee = Number(b.v("anneeEffectifsUniteLegale"));
    return {
      siren,
      oppose,
      denomination,
      sigle: vide(b.v("sigleUniteLegale")),
      slug: slugEntreprise(denomination, siren),
      categorieJuridique: cj,
      formeJuridique: libelleJuridique(cj),
      ...a,
      nafLibelle: a.naf ? libelleNaf(a.naf, a.nafNomenclature ?? "NAFRev2") : null,
      secteur: a.naf ? secteurDepuisNaf(a.naf, a.nafNomenclature ?? "NAFRev2") : null,
      famille: familleActeur({ naf: a.naf, nomenclature: a.nafNomenclature, naf25: a.naf25, categorieJuridique: cj }),
      depuis: jourValide(b.v("dateDebut")),
      dateImmatriculation: jourValide(b.v("dateCreationUniteLegale")),
      dateCessation: etat === "C" ? jourValide(b.v("dateDebut")) : null,
      trancheEffectif: vide(b.v("trancheEffectifsUniteLegale")),
      anneeEffectif: annee > 1990 ? annee : null,
      etatAdministratif: etat === "C" ? "CESSEE" : "ACTIVE",
      sireneTraiteLe: jourValide(b.v("dateDernierTraitementUniteLegale")),
    };
  },
  cle: (l) => l.siren,
  couverture: (l) => ({ annee: l.dateImmatriculation?.slice(0, 4) ?? null }),
  async appliquer(tx, lignes, ctx) {
    await appliquerDiffusion(tx, lignes);
    const { lignes: publiables, changees } = await suivreActivite(tx, lignes.filter((l) => !l.oppose), ctx.lotId);
    const { crees, modifies: fusionnees } = await fusionner(
      tx,
      {
        table: "Entreprise",
        cle: ["siren"],
        colonnes: {
          siren: "text", denomination: "text", sigle: "text", slug: "text", categorieJuridique: "text", formeJuridique: "text", naf: "text",
          nafNomenclature: "text", nafLibelle: "text", naf25: "text", secteur: "text", famille: "text", dateImmatriculation: "date",
          dateCessation: "date", trancheEffectif: "text", anneeEffectif: "int", etatAdministratif: '"EtatAdministratif"',
          sireneTraiteLe: "timestamp", lotSireneId: "text", sireneMillesime: "text", statutDiffusion: "text",
        },
        garder: ["sigle", "naf", "nafNomenclature", "nafLibelle", "naf25", "secteur", "formeJuridique", "categorieJuridique", "dateImmatriculation", "trancheEffectif", "anneeEffectif"],
        suivi: ["sireneTraiteLe", "lotSireneId", "sireneMillesime", "statutDiffusion"],
        creation: ["slug"],
        calculees: { id: `'c' || md5('entreprise:' || s.siren)`, creeeLe: "now()" },
        aChaqueFois: { syncSirene: "now()", majLe: "now()" },
        // Rejouer un ancien fichier ne ramène pas l'ancien état.
        condition: `"Entreprise"."sireneTraiteLe" IS NULL OR EXCLUDED."sireneTraiteLe" IS NULL OR EXCLUDED."sireneTraiteLe" >= "Entreprise"."sireneTraiteLe"`,
        filtre: NON_RETIREE,
        retour: "siren",
      },
      publiables.map((l) => ({ ...l, statutDiffusion: "O", lotSireneId: ctx.lotId, sireneMillesime: ctx.millesime })),
    );
    const modifies = [...new Set([...fusionnees, ...changees])];
    await toucherPlusieurs(tx, "ENTREPRISE", [...crees, ...modifies], "Sirene : identité", ctx.lotId, 50, A_DES_FAITS);
    await toucherNommantes(tx, [...crees, ...modifies], CITEE, { lotId: ctx.lotId });
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length };
  },
  async finir(client) {
    await apprendreCorrespondances(client);
  },
};

type Suivie = Activite & { siren: string; nafLibelle: string | null; secteur: string | null; categorieJuridique?: string | null; depuis?: string | null; sireneTraiteLe?: string | null };

/**
 * Après la bascule, Sirene ne donne plus que le nouveau code.
 *
 * L'ancien reste celui du site, parce qu'il décide du rayon de l'annuaire et du
 * groupe de comparaison : le voir disparaître ferait déménager des millions de
 * pages. Il reste tant que les deux codes désignent la même activité, ce que dit
 * la double codification apprise avant janvier. Sinon la société a changé de
 * métier : le nouveau code décide, et l'ancien rejoint l'historique.
 */
export async function suivreActivite<L extends Suivie>(tx: Tx, lignes: L[], lotId: string | null): Promise<{ lignes: L[]; changees: string[] }> {
  const nouvelles = lignes.filter((l) => !l.naf && l.naf25);
  if (nouvelles.length === 0) return { lignes, changees: [] };
  const connues = new Map(
    (await tx.entreprise.findMany({
      where: { siren: { in: nouvelles.map((l) => l.siren) } },
      select: { siren: true, naf: true, nafNomenclature: true, nafLibelle: true, naf25: true, secteur: true, sireneTraiteLe: true },
    })).map((e) => [e.siren, e]),
  );
  const uniques = <T,>(v: (T | null | undefined)[]) => [...new Set(v.filter((x): x is T => Boolean(x)))];
  const paires = await tx.correspondanceNaf.findMany({
    where: { OR: [{ nouveau: { in: uniques(nouvelles.map((l) => l.naf25)) } }, { ancien: { in: uniques([...connues.values()].map((e) => e.naf)) } }] },
    orderBy: [{ effectif: "desc" }, { ancien: "asc" }],
  });
  const memes = new Set(paires.map((p) => `${p.ancien}>${p.nouveau}`));
  const decrits = new Set(paires.map((p) => p.ancien));
  // Triées du plus fréquent au plus rare : la première rencontrée est la bonne.
  const plusFrequent = new Map<string, string>();
  for (const p of paires) if (!plusFrequent.has(p.nouveau)) plusFrequent.set(p.nouveau, p.ancien);
  const secteurDe = (naf25: string) => {
    const ancien = plusFrequent.get(naf25);
    return ancien ? secteurDepuisNaf(ancien) : secteurDepuisNaf(naf25, "NAF25");
  };

  const partis: { siren: string; ancien: string | null; naf25: string; secteur: string; depuis: string | null }[] = [];
  const suivies = lignes.map((l) => {
    if (l.naf || !l.naf25) return l;
    const e = connues.get(l.siren);
    const famille = (naf: string | null) => ("famille" in l ? { famille: familleActeur({ naf, naf25: l.naf25, categorieJuridique: l.categorieJuridique }) } : {});
    if (!e) return { ...l, secteur: secteurDe(l.naf25) };
    // Un fichier plus ancien que ce que l'on sait ne raconte pas un changement.
    if (e.sireneTraiteLe && l.sireneTraiteLe && l.sireneTraiteLe < e.sireneTraiteLe.toISOString().slice(0, 10)) return { ...l, secteur: e.secteur };
    const meme = e.naf ? memes.has(`${e.naf}>${l.naf25}`) || !decrits.has(e.naf) : !e.naf25 || e.naf25 === l.naf25;
    if (meme) return { ...l, naf: e.naf, nafNomenclature: e.nafNomenclature, nafLibelle: e.nafLibelle, secteur: e.secteur ?? secteurDe(l.naf25), ...famille(e.naf) };
    const secteur = secteurDe(l.naf25);
    partis.push({ siren: l.siren, ancien: e.naf ?? e.naf25, naf25: l.naf25, secteur, depuis: [l.depuis, l.sireneTraiteLe].find((x) => x && x > BASCULE_NAF) ?? null });
    return { ...l, secteur };
  });
  if (partis.length) {
    await tx.$executeRawUnsafe(
      `UPDATE "Entreprise" e SET naf = NULL, "nafNomenclature" = NULL, "nafLibelle" = NULL, naf25 = s.naf25, "naf25Depuis" = s.depuis, secteur = s.secteur, "majLe" = now()
       FROM jsonb_to_recordset($1::jsonb) AS s(siren text, naf25 text, depuis date, secteur text) WHERE e.siren = s.siren`,
      JSON.stringify(partis),
    );
    await tx.fait.createMany({
      data: partis.filter((p) => p.ancien).map((p) => ({
        sujetType: "ENTREPRISE" as const, sujetCle: p.siren, champ: "activite_precedente", valeur: p.ancien!, etat: "ANCIEN" as const,
        effetAu: p.depuis ? new Date(p.depuis) : null, source: "SIRENE", sourceRef: p.ancien!, extracteur: "import", lotId,
      })),
      skipDuplicates: true,
    });
  }
  return { lignes: suivies, changees: partis.map((p) => p.siren) };
}

/**
 * Applique les oppositions, et lève celles que Sirene a levées.
 *
 * On ne garde un retrait que pour les personnes morales : un entrepreneur
 * individuel n'a jamais de fiche, inutile de tenir la liste de ceux qui se sont
 * opposés.
 */
async function appliquerDiffusion(tx: Tx, lignes: UniteLegale[]) {
  const oppositions = lignes.filter((l) => l.oppose);
  if (oppositions.length) {
    const existantes = await tx.entreprise.findMany({ where: { siren: { in: oppositions.map((l) => l.siren) } }, select: { siren: true, sireneTraiteLe: true } });
    for (const l of oppositions) {
      const connue = existantes.find((e) => e.siren === l.siren);
      // Une opposition plus ancienne que ce que nous savons a été levée depuis.
      if (connue?.sireneTraiteLe && l.sireneTraiteLe && connue.sireneTraiteLe > new Date(`${l.sireneTraiteLe}T23:59:59Z`)) continue;
      await retirer(tx, {
        type: "ENTREPRISE", cle: l.siren, origine: "SIRENE", motif: "Opposition à la diffusion exercée auprès de l’Insee",
        effetLe: l.sireneTraiteLe ? new Date(`${l.sireneTraiteLe}T00:00:00Z`) : undefined,
      });
    }
  }
  const diffusibles = lignes.filter((l) => !l.oppose);
  const poses = await tx.retraitDiffusion.findMany({
    where: { sujetType: "ENTREPRISE", sujetCle: { in: diffusibles.map((l) => l.siren) }, portee: "FICHE", origine: "SIRENE", leveLe: null },
    select: { sujetCle: true, effetLe: true },
  });
  for (const r of poses) {
    const l = diffusibles.find((x) => x.siren === r.sujetCle)!;
    if (l.sireneTraiteLe && new Date(`${l.sireneTraiteLe}T00:00:00Z`) > r.effetLe) {
      await lever(tx, { type: "ENTREPRISE", cle: l.siren, origine: "SIRENE" }, "De nouveau diffusible dans Sirene");
    }
  }
}

/**
 * Apprend la correspondance entre anciens et nouveaux codes d'activité.
 *
 * Jusqu'en janvier 2027 les fichiers portent les deux codes. Les paires réelles
 * valent mieux qu'une table théorique : elles disent aussi combien d'entreprises
 * suivent chaque chemin.
 */
export async function apprendreCorrespondances(client: PrismaClient) {
  await client.$executeRawUnsafe(`
    INSERT INTO "CorrespondanceNaf" (ancien, nouveau, effectif, millesime, "calculeLe")
    SELECT naf, naf25, count(*), max(coalesce("sireneMillesime", '')), now() FROM "Entreprise"
    WHERE naf IS NOT NULL AND naf25 IS NOT NULL AND coalesce("nafNomenclature", 'NAFRev2') = 'NAFRev2' GROUP BY 1, 2
    ON CONFLICT (ancien, nouveau) DO UPDATE SET effectif = EXCLUDED.effectif, millesime = EXCLUDED.millesime, "calculeLe" = now()`);
  // Une société créée après la bascule n'a qu'un nouveau code. On lui donne le
  // secteur de l'ancien code le plus fréquent pour ce nouveau.
  const paires = await client.$queryRawUnsafe<{ nouveau: string; ancien: string }[]>(
    `SELECT DISTINCT ON (nouveau) nouveau, ancien FROM "CorrespondanceNaf" ORDER BY nouveau, effectif DESC, ancien`,
  );
  const secteurs = paires.map((p) => ({ nouveau: p.nouveau, secteur: secteurDepuisNaf(p.ancien) ?? "autre" }));
  await client.$executeRawUnsafe(
    `UPDATE "Entreprise" e SET secteur = s.secteur FROM jsonb_to_recordset($1::jsonb) AS s(nouveau text, secteur text)
     WHERE e.secteur IS NULL AND e.naf IS NULL AND e.naf25 = s.nouveau`,
    JSON.stringify(secteurs),
  );
}

export type EtablissementSirene = {
  siret: string;
  siren: string;
  estSiege: boolean;
  oppose: boolean;
  enseignes: string[];
  adresse: string | null;
  codePostal: string | null;
  commune: string | null;
  communeSlug: string | null;
  departement: string | null;
  naf: string | null;
  naf25: string | null;
  actif: boolean;
  dateCreation: string | null;
  dateFermeture: string | null;
  sireneTraiteLe: string | null;
};

/** Par le code commune : la Corse s'écrit 2A et 2B, l'outre-mer sur trois chiffres. */
export function departementDe(codeCommune: string, codePostal = ""): string | null {
  const c = codeCommune.trim().toUpperCase();
  if (/^[0-9][0-9AB][0-9]{3}$/.test(c)) return /^9[78]/.test(c) ? c.slice(0, 3) : c.slice(0, 2);
  if (!/^\d{5}$/.test(codePostal) || codePostal.startsWith("20")) return null;
  return /^9[78]/.test(codePostal) ? codePostal.slice(0, 3) : codePostal.slice(0, 2);
}

const slugCommune = (c: string): string =>
  c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);

/** Au-delà, une page n'en montre plus davantage et la base grossit pour rien. */
const ETABLISSEMENTS_MAX = reglage("ETABLISSEMENTS_MAX", 200, { min: 1 });

export const etablissements: Connecteur<EtablissementSirene> = {
  nom: "sirene-etablissements",
  titre: "Sirene, établissements",
  complet: true,
  tailleLot: 5_000,
  obligatoires: [
    "siren", "siret", "statutDiffusionEtablissement", "etablissementSiege", "etatAdministratifEtablissement", "codePostalEtablissement",
    "libelleCommuneEtablissement", "codeCommuneEtablissement", "dateCreationEtablissement", "dateDernierTraitementEtablissement",
  ],
  lire(b) {
    const siret = b.v("siret");
    const siren = b.v("siren");
    if (!SIREN.test(siren)) return { rejet: motifSiren(siren) };
    if (!/^\d{14}$/.test(siret) || !siret.startsWith(siren)) return { rejet: "SIRET invalide ou étranger au SIREN" };
    const oppose = b.v("statutDiffusionEtablissement").toUpperCase() === "P";
    const cp = vide(b.v("codePostalEtablissement"));
    // Hors de France, la ville et le pays sont dans deux autres colonnes. Le lieu n'a alors ni département ni page de commune.
    const francaise = vide(b.v("libelleCommuneEtablissement"));
    const commune = francaise ?? villeEtrangere(vide(b.v("libelleCommuneEtrangerEtablissement")), vide(b.v("libellePaysEtrangerEtablissement")));
    const voie = [b.v("numeroVoieEtablissement"), b.v("indiceRepetitionEtablissement"), b.v("typeVoieEtablissement"), b.v("libelleVoieEtablissement")]
      .map(vide).filter(Boolean).join(" ");
    const actif = b.v("etatAdministratifEtablissement") !== "F";
    const a = rangerActivite(vide(b.v("activitePrincipaleEtablissement")), b.v("nomenclatureActivitePrincipaleEtablissement"), vide(b.v("activitePrincipaleNAF25Etablissement")));
    return {
      siret, siren, oppose,
      estSiege: b.v("etablissementSiege").toLowerCase() === "true",
      enseignes: oppose ? [] : [...new Set(["enseigne1Etablissement", "enseigne2Etablissement", "enseigne3Etablissement", "denominationUsuelleEtablissement"].map((c) => vide(b.v(c))).filter((e): e is string => e !== null))],
      adresse: oppose ? null : voie || null,
      codePostal: cp,
      commune,
      communeSlug: francaise ? slugCommune(francaise) : null,
      departement: departementDe(b.v("codeCommuneEtablissement"), cp ?? ""),
      naf: a.naf, naf25: a.naf25, actif,
      dateCreation: jourValide(b.v("dateCreationEtablissement")),
      dateFermeture: actif ? null : jourValide(b.v("dateDebut")),
      sireneTraiteLe: jourValide(b.v("dateDernierTraitementEtablissement")),
    };
  },
  cle: (l) => l.siret,
  groupe: (l) => l.siren,
  couverture: (l) => ({ departement: l.departement, annee: l.dateCreation?.slice(0, 4) ?? null }),
  async appliquer(tx, lignes, ctx) {
    const societes = new Map(
      (await tx.entreprise.findMany({ where: { siren: { in: [...new Set(lignes.map((l) => l.siren))] } }, select: { id: true, siren: true } })).map((e) => [e.siren, e.id]),
    );
    const connues = lignes.filter((l) => societes.has(l.siren));
    const parSociete = new Map<string, EtablissementSirene[]>();
    for (const l of connues) parSociete.set(l.siren, [...(parSociete.get(l.siren) ?? []), l]);

    // Un seul lieu sans enseigne n'apprend rien que l'adresse du siège ne dise
    // déjà. On garde les lignes utiles : plusieurs lieux, ou une enseigne.
    const utiles = [...parSociete.values()].flatMap((l) =>
      l.length > 1 || l[0].enseignes.length || !ctx.trie || !ctx.complet
        ? [...l].sort((a, b) => Number(b.estSiege) - Number(a.estSiege) || Number(b.actif) - Number(a.actif) || a.siret.localeCompare(b.siret)).slice(0, ETABLISSEMENTS_MAX)
        : [],
    );
    const { crees, modifies } = await fusionner(
      tx,
      {
        table: "Etablissement",
        cle: ["siret"],
        colonnes: {
          siret: "text", entrepriseId: "text", estSiege: "boolean", enseigne: "text", enseignes: "text[]", adresse: "text", codePostal: "text", commune: "text",
          departement: "text", naf: "text", naf25: "text", actif: "boolean", dateCreation: "date", dateFermeture: "date", statutDiffusion: "text",
          sireneTraiteLe: "timestamp", lotId: "text", source: '"Source"',
        },
        garder: ["naf", "naf25", "dateCreation"],
        suivi: ["sireneTraiteLe", "lotId", "source"],
        calculees: { id: `'c' || md5('etablissement:' || s.siret)` },
        aChaqueFois: { verifieLe: "now()" },
        condition: `"Etablissement"."sireneTraiteLe" IS NULL OR EXCLUDED."sireneTraiteLe" IS NULL OR EXCLUDED."sireneTraiteLe" >= "Etablissement"."sireneTraiteLe"`,
        retour: "siret",
      },
      utiles.map((l) => ({ ...l, entrepriseId: societes.get(l.siren)!, enseigne: l.enseignes[0] ?? null, statutDiffusion: l.oppose ? "P" : "O", lotId: ctx.lotId, source: "SIRENE" })),
    );
    const changees = await ecrireSieges(tx, [...parSociete.values()], ctx);
    await toucherPlusieurs(tx, "ENTREPRISE", [...[...crees, ...modifies].map((s) => s.slice(0, 9)), ...changees], "Sirene : établissements", ctx.lotId, 50, A_DES_FAITS);
    await toucherNommantes(tx, changees, CITEE, { lotId: ctx.lotId });
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length, rapproches: connues.length };
  },
};

/** L'adresse du siège et le nombre de lieux, reportés sur la fiche de la société. */
async function ecrireSieges(tx: Tx, societes: EtablissementSirene[][], ctx: ContexteLot): Promise<string[]> {
  const lignes = societes.map((l) => {
    const siege = l.filter((e) => e.estSiege).sort((a, b) => Number(b.actif) - Number(a.actif) || (b.sireneTraiteLe ?? "").localeCompare(a.sireneTraiteLe ?? ""))[0];
    return {
      siren: l[0].siren, aSiege: Boolean(siege), situe: Boolean(siege?.commune), siretSiege: siege?.siret ?? null, adresse: siege?.adresse ?? null, codePostal: siege?.codePostal ?? null,
      commune: siege?.commune ?? null, communeSlug: siege?.communeSlug ?? null, departement: siege?.departement ?? null, enseigne: siege?.enseignes[0] ?? null,
      // Les nouveautés quotidiennes ne montrent qu'une partie des lieux : compter
      // sur elles ferait passer un réseau de cent magasins à deux.
      total: ctx.trie && ctx.complet ? l.length : null,
      ouverts: ctx.trie && ctx.complet ? l.filter((e) => e.actif).length : null,
    };
  });
  const r = await tx.$queryRawUnsafe<{ siren: string }[]>(
    `UPDATE "Entreprise" e SET
       "siretSiege" = CASE WHEN s."aSiege" THEN s."siretSiege" ELSE e."siretSiege" END,
       "adresseSiege" = CASE WHEN s."aSiege" THEN s.adresse ELSE e."adresseSiege" END,
       "codePostal" = CASE WHEN s.situe THEN s."codePostal" ELSE e."codePostal" END,
       commune = CASE WHEN s.situe THEN s.commune ELSE e.commune END,
       "communeSlug" = CASE WHEN s.situe THEN s."communeSlug" ELSE e."communeSlug" END,
       departement = CASE WHEN s.situe THEN s.departement ELSE e.departement END,
       enseigne = coalesce(s.enseigne, e.enseigne),
       "nombreEtablissements" = coalesce(s.total, e."nombreEtablissements"),
       "nombreEtablissementsOuverts" = coalesce(s.ouverts, e."nombreEtablissementsOuverts"),
       "syncSirene" = now(), "majLe" = now()
     FROM jsonb_to_recordset($1::jsonb) AS s(siren text, "aSiege" boolean, situe boolean, "siretSiege" text, adresse text, "codePostal" text, commune text,
       "communeSlug" text, departement text, enseigne text, total int, ouverts int)
     WHERE e.siren = s.siren AND (
       (s."aSiege" AND (e."siretSiege", e."adresseSiege") IS DISTINCT FROM (s."siretSiege", s.adresse))
       OR (s.situe AND (e."codePostal", e.commune, e.departement) IS DISTINCT FROM (s."codePostal", s.commune, s.departement))
       OR (e.enseigne, e."nombreEtablissements", e."nombreEtablissementsOuverts")
          IS DISTINCT FROM (coalesce(s.enseigne, e.enseigne), coalesce(s.total, e."nombreEtablissements"), coalesce(s.ouverts, e."nombreEtablissementsOuverts")))
     RETURNING e.siren`,
    JSON.stringify(lignes),
  );
  return r.map((x) => x.siren);
}

export type Succession = { siretPrecedent: string; siretSuivant: string; date: string; transfertSiege: boolean; continuite: boolean };

export const successions: Connecteur<Succession> = {
  nom: "sirene-successions",
  titre: "Sirene, successions d’établissements",
  complet: true,
  obligatoires: ["siretEtablissementPredecesseur", "siretEtablissementSuccesseur", "dateLienSuccession", "transfertSiege", "continuiteEconomique"],
  lire(b) {
    const [p, s] = [b.v("siretEtablissementPredecesseur"), b.v("siretEtablissementSuccesseur")];
    const date = jourValide(b.v("dateLienSuccession"));
    if (!/^\d{14}$/.test(p) || !/^\d{14}$/.test(s)) return { rejet: "SIRET invalide" };
    if (!date) return { rejet: "date de succession illisible" };
    return { siretPrecedent: p, siretSuivant: s, date, transfertSiege: b.v("transfertSiege") === "true", continuite: b.v("continuiteEconomique") === "true" };
  },
  cle: (l) => `${l.siretPrecedent}>${l.siretSuivant}@${l.date}`,
  couverture: (l) => ({ annee: l.date.slice(0, 4) }),
  async appliquer(tx, lignes, ctx): Promise<Compteur> {
    const { crees, modifies } = await fusionner(
      tx,
      {
        table: "SuccessionEtablissement",
        cle: ["siretPrecedent", "siretSuivant", "date"],
        colonnes: { siretPrecedent: "text", siretSuivant: "text", date: "date", transfertSiege: "boolean", continuite: "boolean", lotId: "text" },
        suivi: ["lotId"],
        filtre: `EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren IN (left(s."siretPrecedent", 9), left(s."siretSuivant", 9)))`,
        retour: `"siretPrecedent" || '>' || "siretSuivant"`,
      },
      lignes.map((l) => ({ ...l, lotId: ctx.lotId })),
    );
    // Un déménagement au sein de la même société ne change pas d'interlocuteur.
    const reprises = [...crees, ...modifies].map((c) => c.split(">").map((x) => x.slice(0, 9))).filter(([a, b]) => a !== b).flat();
    await toucherPlusieurs(tx, "ENTREPRISE", reprises, "Sirene : succession", ctx.lotId, 30, A_DES_FAITS);
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length };
  },
};

/** Les nouveautés du jour : mêmes règles, sans attendre la France entière. */
export const uniteLegalesJour: Connecteur<UniteLegale> = { ...uniteLegales, nom: "sirene-unites-jour", titre: "Sirene, nouveautés des unités légales", complet: false, finir: undefined };
export const etablissementsJour: Connecteur<EtablissementSirene> = { ...etablissements, nom: "sirene-etablissements-jour", titre: "Sirene, nouveautés des établissements", complet: false };
