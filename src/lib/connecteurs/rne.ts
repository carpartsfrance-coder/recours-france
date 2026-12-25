/**
 * Le registre national des entreprises (RNE), tenu par l'INPI.
 *
 * Il donne ce que Sirene n'a pas : le capital, l'activité telle que l'entreprise
 * l'a écrite, les actes déposés, et les comptes ligne à ligne. Il donne aussi le
 * nom, la date de naissance et l'adresse des dirigeants : rien de cela n'entre
 * ici, pas même dans un fichier de passage.
 *
 * Contrat : la réponse de `GET /companies/{siren}`, à laquelle on joint sous
 * `pieces` celle de `GET /companies/{siren}/attachments`. Le même lecteur sert
 * à l'API et aux fichiers remis en bloc par l'INPI.
 */
import type { PrismaClient } from "@prisma/client";
import type { Poste } from "../analyse/finances";
import { normaliserDomaine } from "../boutiques";
import type { Brut } from "../collecte/fichiers";
import { fusionner, NON_RETIREE, toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Connecteur } from "../collecte/import";
import { jourLong, jourValide, type Jour } from "../dates";
import { ouvrirVerification } from "../faits/verifications";
import { formatMontant } from "../format";
import { resumerModification } from "./bodacc";
import { TYPES_BILAN } from "./comptes";

export type ActeRne = { id: string; le: Jour; nature: string };
export type ComptesRne = {
  cloture: Jour; perimetre: "SOCIAL" | "CONSOLIDE"; typeBilan: string; dureeMois: number | null; devise: string; confidentialite: "PUBLIC" | "RESULTAT_CONFIDENTIEL" | "CONFIDENTIEL" | "INCONNUE";
  depotLe: Jour | null; ref: string; valeurs: Partial<Record<Poste, number>> | null; incoherent: boolean; /** Actif et passif d'un bilan faux, pour la personne qui vérifie. */ totaux?: string | null;
};
export type SocieteRne = {
  siren: string;
  /** Associations, communes, professions libérales : elles n'y sont pas inscrites. */
  absente: boolean;
  capital: number | null; devise: string | null; capitalVariable: boolean;
  nomCommercial: string | null; activite: string | null; domaines: string[];
  registre: string | null; immatriculeeLe: Jour | null;
  piecesLues: boolean; actes: ActeRne[]; comptes: ComptesRne[];
};

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Objet) : {});
const tableau = (v: unknown): Objet[] => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) as Objet[] : []);
const chaine = (v: unknown): string | null => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim() || null : null);
const nombre = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
/** « 2025-12-31 », « 2025-12-31T00:00:00Z » ou « 20251231 », selon la rubrique. */
const jour = (v: unknown): Jour | null => { const s = chaine(v); return s ? jourValide(s.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3").slice(0, 10)) : null; };

/**
 * Les seules rubriques gardées, à quelque profondeur qu'elles soient. Une
 * rubrique nouvelle de la source reste donc dehors tant qu'une personne ne l'a
 * pas lue : dirigeants, bénéficiaires, contacts et adresses n'y figurent pas.
 */
const RUBRIQUES = new Set((
  "siren absente luLe formality content diffusionINSEE natureCreation natureCessation registreAnterieur rncs rnm raa rseirl rsac estPresent dateImmatriculation "
  + "personneMorale personnePhysique exploitation identite description montantCapital deviseCapital capitalVariable etablissementPrincipal descriptionEtablissement nomCommercial activites indicateurPrincipal descriptionDetaillee nomsDeDomaine nomDomaine "
  + "pieces actes bilans bilansSaisis id dateDepot libelle typeRdd typeActe decision confidentiality deleted dateCloture typeBilan bilanSaisi bilan codeTypeBilan codeConfidentialite dateClotureExercice dureeExerciceN codeDevise detail pages liasses code m1 m2 m3 m4"
).split(" "));
export function expurger(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(expurger);
  if (typeof v !== "object" || v === null) return v;
  // Une liasse a trois cents cases ; vingt-cinq servent. Le reste pèserait des centaines de mégaoctets par nuit.
  return Object.fromEntries(Object.entries(v).filter(([k]) => RUBRIQUES.has(k)).map(([k, x]) => [k, expurger(k === "liasses" ? tableau(x).filter((l) => CODES_LUS.has(chaine(l.code) ?? "")) : x)]));
}

// ── La société ───────────────────────────────────────────────────────────────

const REGISTRES: [string, string][] = [["rncs", "registre du commerce"], ["rnm", "répertoire des métiers"], ["raa", "registre des actifs agricoles"], ["rsac", "registre des agents commerciaux"]];

export function lireSociete(json: unknown): SocieteRne | { rejet: string } | null {
  const racine = objet(expurger(json));
  const f = objet(racine.formality);
  const siren = chaine(f.siren) ?? chaine(racine.siren) ?? "";
  if (!/^\d{9}$/.test(siren)) return { rejet: "SIREN absent ou amputé" };
  const vide: SocieteRne = { siren, absente: true, capital: null, devise: null, capitalVariable: false, nomCommercial: null, activite: null, domaines: [], registre: null, immatriculeeLe: null, piecesLues: false, actes: [], comptes: [] };
  if (racine.absente === true) return vide;
  // « N » : opposition à la diffusion. On ne garde rien, Sirene dira le retrait.
  if (chaine(f.diffusionINSEE) === "N") return null;
  const contenu = objet(f.content);
  const morale = objet(contenu.personneMorale);
  const corps = Object.keys(morale).length ? morale : { ...objet(contenu.exploitation), ...objet(contenu.personnePhysique) };
  if (Object.keys(corps).length === 0) return { rejet: "aucune rubrique d’identité" };
  const description = objet(objet(corps.identite).description);
  const principal = objet(corps.etablissementPrincipal);
  const activites = tableau(principal.activites);
  const activite = chaine((activites.find((a) => a.indicateurPrincipal === true) ?? activites[0])?.descriptionDetaillee);
  const montant = nombre(description.montantCapital);
  // D'un entrepreneur individuel, on ne garde que le métier : son nom
  // commercial est souvent le sien, et son adresse souvent son domicile.
  if (corps !== morale) return { ...vide, absente: false, activite: activite && activite.length > 3 ? couper(activite, 240) : null };
  const inscrit = REGISTRES.map(([cle, nom]) => ({ nom, r: objet(objet(contenu.registreAnterieur)[cle]) })).find((x) => x.r.estPresent === true && jour(x.r.dateImmatriculation));
  const pieces = objet(racine.pieces);
  return {
    siren, absente: false,
    capital: montant !== null && montant > 0 && montant < 1e13 ? montant : null, devise: chaine(description.deviseCapital), capitalVariable: description.capitalVariable === true,
    nomCommercial: chaine(objet(principal.descriptionEtablissement).nomCommercial)?.slice(0, 120) ?? null,
    activite: activite && activite.length > 3 ? couper(activite, 240) : null,
    domaines: [...new Set(tableau(principal.nomsDeDomaine ?? corps.nomsDeDomaine).map((x) => normaliserDomaine(chaine(x.nomDomaine) ?? "")).filter((x): x is string => x !== null))].slice(0, 10),
    registre: inscrit?.nom ?? null, immatriculeeLe: inscrit ? jour(inscrit.r.dateImmatriculation) : null,
    piecesLues: Object.keys(pieces).length > 0, actes: lireActes(pieces), comptes: lireComptes(pieces),
  };
}
const couper = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, s.lastIndexOf(" ", max - 1) || max - 1).replace(/[\s,;:.-]+$/, "")}…`);

/** Ce qui change pour un client. Un changement de dirigeant n'en fait pas partie, et ses noms encore moins. */
function lireActes(pieces: Objet): ActeRne[] {
  return tableau(pieces.actes).filter((a) => a.deleted !== true && /^public$/i.test(chaine(a.confidentiality) ?? "Public")).flatMap((a) => {
    const le = jour(a.dateDepot);
    const id = chaine(a.id);
    const textes = [chaine(a.libelle), ...tableau(a.typeRdd).flatMap((r) => [chaine(r.typeActe), chaine(r.decision)])].filter((x): x is string => x !== null);
    const natures = [...new Set(textes.flatMap((t) => resumerModification(t)?.split(", ") ?? []))]
      .filter((n) => n !== "changement de dirigeants" && (n !== "transfert du siège" || textes.some((t) => /si[eè]ge/i.test(t))));
    return le && id && natures.length ? [{ id, le, nature: natures.slice(0, 4).join(", ") }] : [];
  }).sort((a, b) => b.le.localeCompare(a.le) || a.id.localeCompare(b.id)).slice(0, 30);
}

// ── Les comptes ──────────────────────────────────────────────────────────────

type Case = [Poste, string[], "m1" | "m3"];
/**
 * Les cases de la liasse fiscale, formulaires 2050 et suivants : l'actif net et
 * le compte de résultat sont en troisième colonne, le passif en première.
 */
const CASES_COMPLET: Case[] = [
  ["chiffreAffaires", ["FJ"], "m3"], ["resultatExploitation", ["GG"], "m3"], ["resultatNet", ["HN"], "m1"], ["capitauxPropres", ["DL"], "m1"], ["totalBilan", ["EE"], "m1"],
  ["tresorerie", ["CF"], "m3"], ["creancesClients", ["BX"], "m3"], ["stocks", ["BL", "BN", "BP", "BR", "BT"], "m3"], ["dettesFinancieres", ["DS", "DT", "DU", "DV"], "m1"], ["dettesFournisseurs", ["DX"], "m1"],
];
/**
 * Formulaires simplifiés 2033. Seules les cases décrites par la documentation
 * de l'INPI sont lues ; l'égalité de l'actif et du passif confirme, dépôt par
 * dépôt, que les colonnes sont bien celles-là.
 */
const CASES_SIMPLIFIE: Case[] = [["chiffreAffaires", ["210", "214", "218"], "m1"], ["resultatExploitation", ["270"], "m1"], ["resultatNet", ["310"], "m1"], ["capitauxPropres", ["142"], "m3"], ["totalBilan", ["180"], "m3"]];
const CODES_LUS = new Set([...CASES_COMPLET, ...CASES_SIMPLIFIE].flatMap(([, codes]) => codes).concat("CO", "110"));
const RESULTAT: Poste[] = ["chiffreAffaires", "margeBrute", "ebe", "resultatExploitation", "resultatNet", "caf"];

/** « -000000002197350 » : un texte à taille fixe. Un texte vide n'est pas zéro. */
export function montantLiasse(v: unknown): number | null {
  const t = chaine(v);
  return t && /^-?\d{1,18}$/.test(t) ? Number(t) : null;
}
const CONFIDENTIALITES: Record<string, ComptesRne["confidentialite"]> = { "0": "PUBLIC", "1": "CONFIDENTIEL", "2": "RESULTAT_CONFIDENTIEL", "3": "PUBLIC", "4": "RESULTAT_CONFIDENTIEL" };
const confidentialiteDe = (t: string | null): ComptesRne["confidentialite"] =>
  t === null || /^public$/i.test(t) ? "PUBLIC" : /partiel|r[ée]sultat/i.test(t) ? "RESULTAT_CONFIDENTIEL" : /confidentiel/i.test(t) ? "CONFIDENTIEL" : "INCONNUE";

const RESTRICTIONS: ComptesRne["confidentialite"][] = ["CONFIDENTIEL", "RESULTAT_CONFIDENTIEL", "PUBLIC"];
function montrables(valeurs: ComptesRne["valeurs"], c: ComptesRne["confidentialite"]): ComptesRne["valeurs"] {
  const l = c === "CONFIDENTIEL" ? [] : Object.entries(valeurs ?? {}).filter(([poste]) => c !== "RESULTAT_CONFIDENTIEL" || !RESULTAT.includes(poste as Poste));
  return l.length ? Object.fromEntries(l) : null;
}

function lireComptes(pieces: Objet): ComptesRne[] {
  const parExercice = new Map<string, ComptesRne>();
  const garder = (c: ComptesRne) => {
    const cle = `${c.cloture}|${c.perimetre}`;
    const deja = parExercice.get(cle);
    if (!deja) return void parExercice.set(cle, c);
    const [a, b] = [deja.depotLe ?? "", c.depotLe ?? ""];
    // Un second dépôt pour le même exercice corrige le premier.
    if (a !== b) return void (b > a && parExercice.set(cle, c));
    // Le même dépôt, vu deux fois : le document, puis sa saisie. La mention la
    // plus restrictive l'emporte, et ses montants avec elle.
    const confidentialite = RESTRICTIONS.find((x) => x === deja.confidentialite || x === c.confidentialite) ?? "INCONNUE";
    const chiffre = c.valeurs ? c : deja;
    parExercice.set(cle, { ...chiffre, confidentialite, incoherent: deja.incoherent || c.incoherent, dureeMois: chiffre.dureeMois ?? c.dureeMois, valeurs: montrables(chiffre.valeurs, confidentialite) });
  };
  const demain = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  for (const b of tableau(pieces.bilans)) {
    const cloture = jour(b.dateCloture);
    const type = TYPES_BILAN[(chaine(b.typeBilan) ?? "").toUpperCase()];
    if (b.deleted === true || !cloture || cloture > demain || !type) continue;
    garder({ cloture, perimetre: type[0], typeBilan: type[1], dureeMois: null, devise: "EUR", confidentialite: confidentialiteDe(chaine(b.confidentiality)), depotLe: jour(b.dateDepot), ref: `RNE ${chaine(b.id) ?? ""}`.trim(), valeurs: null, incoherent: false });
  }
  for (const s of tableau(pieces.bilansSaisis)) {
    const bilan = objet(objet(s.bilanSaisi).bilan);
    const i = objet(bilan.identite);
    const cloture = jour(i.dateClotureExercice) ?? jour(s.dateCloture);
    const code = (chaine(i.codeTypeBilan) ?? chaine(s.typeBilan) ?? "").toUpperCase();
    const type = TYPES_BILAN[code];
    if (s.deleted === true || !cloture || cloture > demain || !type) continue;
    const confidentialite = CONFIDENTIALITES[chaine(i.codeConfidentialite) ?? "0"] ?? "INCONNUE";
    const cases = new Map(tableau(objet(bilan.detail).pages).flatMap((p) => tableau(p.liasses)).map((l) => [chaine(l.code) ?? "", l]));
    const lire = (codes: string[], colonne: string): number | null => {
      const v = codes.map((c) => montantLiasse(cases.get(c)?.[colonne])).filter((x): x is number => x !== null);
      return v.length ? v.reduce((a, b) => a + b, 0) : null;
    };
    const lisibles = code === "C" || code === "K" ? CASES_COMPLET : code === "S" ? CASES_SIMPLIFIE : [];
    const valeurs = montrables(Object.fromEntries(lisibles.flatMap(([poste, codes, colonne]) => { const v = lire(codes, colonne); return v === null ? [] : [[poste, v]]; })), confidentialite);
    // Un bilan est équilibré par construction. S'il ne l'est pas, la saisie est
    // fautive : on ne publie aucun de ses montants.
    const [actif, passif] = code === "S" ? [lire(["110"], "m3"), lire(["180"], "m3")] : [lire(["CO"], "m3"), lire(["EE"], "m1")];
    const incoherent = actif !== null && passif !== null && Math.abs(actif - passif) > 2;
    const mois = nombre(i.dureeExerciceN);
    const devise = chaine(i.codeDevise);
    garder({
      cloture, perimetre: type[0], typeBilan: type[1], dureeMois: mois !== null && mois > 0 && mois <= 24 ? mois : null, devise: devise && /^[A-Z]{3}$/.test(devise) ? devise : "EUR", confidentialite, incoherent,
      totaux: incoherent && confidentialite === "PUBLIC" ? `Actif ${formatMontant(actif!)}, passif ${formatMontant(passif!)}` : null,
      depotLe: jour(i.dateDepot) ?? jour(s.dateDepot), ref: `RNE ${chaine(s.id) ?? ""}`.trim(), valeurs: incoherent ? null : valeurs,
    });
  }
  return [...parExercice.values()].sort((a, b) => b.cloture.localeCompare(a.cloture)).slice(0, 40);
}

// ── Écrire ───────────────────────────────────────────────────────────────────

const POSTES_LUS = CASES_COMPLET.map(([p]) => p);
const ECRITE = `${NON_RETIREE} AND EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = s.siren AND coalesce(e."statutDiffusion", 'O') = 'O')`;

/** Le même chemin pour l'import de la nuit et pour une fiche demandée à la main. */
export async function enregistrerSocietes(tx: Tx, lignes: SocieteRne[], lotId: string | null): Promise<{ modifiees: Set<string>; inconnues: number }> {
  const sirens = lignes.map((l) => l.siren);
  // Un statut de diffusion restreint ne se contourne pas par un autre registre.
  const connues = new Set((await tx.$queryRawUnsafe<{ siren: string }[]>(`SELECT s.siren FROM unnest($1::text[]) AS s(siren) WHERE ${ECRITE}`, sirens)).map((x) => x.siren));
  const utiles = lignes.filter((l) => connues.has(l.siren));
  const modifiees = new Set<string>();
  const noter = (l: { siren: string }[] | string[]) => l.forEach((x) => modifiees.add(typeof x === "string" ? x : x.siren));
  const presentes = utiles.filter((l) => !l.absente);

  noter(await tx.$queryRawUnsafe<{ siren: string }[]>(
    `UPDATE "Entreprise" e SET capital = s.capital, devise = coalesce(s.devise, 'EUR') FROM jsonb_to_recordset($1::jsonb) AS s(siren text, capital numeric, devise text)
     WHERE e.siren = s.siren AND s.capital IS NOT NULL AND (e.capital, e.devise) IS DISTINCT FROM (s.capital::numeric(16,2), coalesce(s.devise, 'EUR')) RETURNING e.siren`,
    JSON.stringify(presentes.map(({ siren, capital, devise }) => ({ siren, capital, devise })))));
  await tx.$executeRawUnsafe(`UPDATE "Entreprise" SET "syncRne" = now() WHERE siren = ANY($1::text[])`, utiles.map((l) => l.siren));

  noter(await ecrireFaits(tx, presentes, lotId));
  noter(await ecrireComptes(tx, presentes.filter((l) => l.piecesLues), lotId));
  const sites = presentes.filter((l) => l.domaines.length).map((l) => ({ siren: l.siren, site: l.domaines[0] }));
  // Le site déclaré au registre : une piste pour le robot, pas une preuve.
  if (sites.length) await tx.$executeRawUnsafe(`INSERT INTO "SiteConnu" (siren, site, origine, "importeLe") SELECT s.siren, s.site, 'rne', now() FROM jsonb_to_recordset($1::jsonb) AS s(siren text, site text) ON CONFLICT (siren) DO NOTHING`, JSON.stringify(sites));
  return { modifiees, inconnues: lignes.length - utiles.length };
}

async function ecrireFaits(tx: Tx, lignes: SocieteRne[], lotId: string | null): Promise<string[]> {
  const faits = lignes.flatMap((l) => {
    const valeurs: Record<string, unknown> = {
      nom_commercial: l.nomCommercial, activite_declaree: l.activite, capital_variable: l.capitalVariable || null,
      immatriculation: l.immatriculeeLe ? { registre: l.registre, le: l.immatriculeeLe } : null, actes: l.actes.length ? l.actes : null,
    };
    return Object.entries(valeurs).filter(([, v]) => v !== null).map(([champ, valeur]) => ({
      sujetType: "ENTREPRISE", sujetCle: l.siren, champ, perimetre: "", valeur, etat: "CONNU", source: "RNE", sourceRef: l.siren, urlSource: `https://data.inpi.fr/entreprises/${l.siren}`, extracteur: "rne-1", remplaceLe: null, lotId,
    }));
  });
  const { crees, modifies } = await fusionner(tx, {
    table: "Fait", cle: ["sujetType", "sujetCle", "champ", "perimetre", "source", "sourceRef"],
    colonnes: { sujetType: '"TypeSujet"', sujetCle: "text", champ: "text", perimetre: "text", valeur: "jsonb", etat: '"EtatFait"', source: "text", sourceRef: "text", urlSource: "text", extracteur: "text", remplaceLe: "timestamp", lotId: "text" },
    suivi: ["lotId", "extracteur"], calculees: { id: `'r' || md5('fait:' || s."sujetCle" || s.champ || s.source)` }, aChaqueFois: { verifieLe: "now()" }, retour: `"Fait"."sujetCle"`,
  }, faits);
  // Ce que le registre ne dit plus n'est plus dit ici ; l'ancienne valeur reste datée.
  const partis = await tx.$queryRawUnsafe<{ sujetCle: string }[]>(
    `UPDATE "Fait" SET "remplaceLe" = now() WHERE source = 'RNE' AND "sujetType" = 'ENTREPRISE' AND "sujetCle" = ANY($1::text[]) AND "remplaceLe" IS NULL AND NOT ("sujetCle" || '|' || champ = ANY($2::text[]))
       AND (champ <> 'actes' OR "sujetCle" = ANY($3::text[])) RETURNING "sujetCle"`,
    lignes.map((l) => l.siren), faits.map((f) => `${f.sujetCle}|${f.champ}`), lignes.filter((l) => l.piecesLues).map((l) => l.siren));
  return [...crees, ...modifies, ...partis.map((x) => x.sujetCle)];
}

async function ecrireComptes(tx: Tx, lignes: SocieteRne[], lotId: string | null): Promise<string[]> {
  const tous = lignes.flatMap((l) => l.comptes.map((c) => ({
    siren: l.siren, dateCloture: c.cloture, perimetre: c.perimetre, typeBilan: c.typeBilan, dureeMois: c.dureeMois, devise: c.devise, confidentialite: c.confidentialite, depotLe: c.depotLe,
    ...Object.fromEntries(POSTES_LUS.map((p) => [p, c.valeurs?.[p] ?? null])), chiffres: c.valeurs !== null, incoherent: c.incoherent, totaux: c.totaux, montantsRef: c.ref, sourceMontants: "INPI", montantsLe: new Date().toISOString(), lotMontantsId: lotId,
  })));
  const commun = { siren: "text", dateCloture: "date", perimetre: '"PerimetreComptes"', typeBilan: '"TypeBilan"', confidentialite: '"ConfidentialiteComptes"', depotLe: "date" };
  const base = { table: "ExerciceComptable", cle: ["siren", "dateCloture", "perimetre"], garder: ["depotLe", "dureeMois"], calculees: { id: `'c' || md5('exercice:' || s.siren || s."dateCloture" || s.perimetre)` }, aChaqueFois: { verifieLe: "now()" }, retour: "siren" };
  const depots = await fusionner(tx, { ...base, garder: ["depotLe"], colonnes: commun, proteger: { colonnes: ["confidentialite"], si: `EXCLUDED.confidentialite = 'INCONNUE'` } }, tous.filter((x) => !x.chiffres));
  const chiffres = await fusionner(tx, {
    ...base, suivi: ["montantsLe", "lotMontantsId", "montantsRef"],
    colonnes: { ...commun, dureeMois: "int", devise: "text", ...Object.fromEntries(POSTES_LUS.map((p) => [p, "numeric(20,2)"])), sourceMontants: "text", montantsRef: "text", montantsLe: "timestamp", lotMontantsId: "text" },
  }, tous.filter((x) => x.chiffres));
  // Des comptes rectifiés gardent leur date de clôture : on compte les versions.
  if (chiffres.modifies.length) await tx.$executeRawUnsafe(`UPDATE "ExerciceComptable" SET version = version + 1 WHERE "lotMontantsId" IS NOT DISTINCT FROM $1 AND siren = ANY($2::text[]) AND "collecteLe" < now() - interval '1 second' AND "montantsLe" > now() - interval '1 minute'`, lotId, chiffres.modifies);
  const sirens = lignes.map((l) => l.siren);
  const resultat = RESULTAT.map((p) => `"${p}" = NULL`).join(", ");
  const bilan = ["totalBilan", "capitauxPropres", "tresorerie", "stocks", "creancesClients", "dettesFinancieres", "dettesFournisseurs", "bfr"].map((p) => `"${p}" = NULL`).join(", ");
  const effaces = [
    // Le registre fait foi : ce qu'il tient confidentiel ne s'affiche pas, même lu ailleurs.
    ...(await tx.$queryRawUnsafe<{ siren: string }[]>(
      `UPDATE "ExerciceComptable" SET ${resultat}, ${bilan}, ratios = NULL, "sourceMontants" = NULL WHERE siren = ANY($1::text[]) AND "depotLe" IS NOT NULL AND confidentialite = 'CONFIDENTIEL' AND "sourceMontants" IS NOT NULL RETURNING siren`, sirens)),
    ...(await tx.$queryRawUnsafe<{ siren: string }[]>(
      `UPDATE "ExerciceComptable" SET ${resultat}, ratios = NULL WHERE siren = ANY($1::text[]) AND "depotLe" IS NOT NULL AND confidentialite = 'RESULTAT_CONFIDENTIEL' AND num_nonnulls("chiffreAffaires", "resultatNet", "resultatExploitation", ebe, "margeBrute", ratios) > 0 RETURNING siren`, sirens)),
    // Un dépôt annulé, ou dont le bilan ne s'équilibre pas : ses montants tombent.
    ...(await tx.$queryRawUnsafe<{ siren: string }[]>(
      `UPDATE "ExerciceComptable" x SET ${resultat}, ${bilan}, ratios = NULL, "sourceMontants" = NULL, "montantsRef" = NULL WHERE x.siren = ANY($1::text[]) AND x."montantsRef" LIKE 'RNE %'
         AND NOT (x.siren || '|' || x."dateCloture" || '|' || x.perimetre::text = ANY($2::text[])) RETURNING x.siren`, sirens, tous.filter((x) => x.chiffres).map((x) => `${x.siren}|${x.dateCloture}|${x.perimetre}`))),
  ];
  for (const x of tous.filter((y) => y.incoherent)) await ouvrirVerification(tx, {
    type: "COMPTES_INCOHERENTS", sujetType: "ENTREPRISE", sujetCle: x.siren, champ: `comptes:${x.dateCloture}`, cible: "ExerciceComptable", priorite: 70, cause: `Le bilan au ${jourLong(x.dateCloture)} n’est pas équilibré dans les données du registre : ses montants ne sont pas publiés.`,
    sources: [{ source: "INPI", valeur: x.totaux ?? x.montantsRef, url: `https://data.inpi.fr/entreprises/${x.siren}`, date: x.depotLe }],
  });
  return [...depots.crees, ...depots.modifies, ...chiffres.crees, ...chiffres.modifies, ...effaces.map((x) => x.siren)];
}

export const rne: Connecteur<SocieteRne> = {
  nom: "rne",
  titre: "Registre national des entreprises (INPI)",
  complet: false,
  tailleLot: 200,
  obligatoires: [],
  lire: (b: Brut) => (b.json ? lireSociete(b.json) : { rejet: "ligne illisible" }),
  cle: (l) => l.siren,
  // Associations et administrations n'y figurent pas, et l'on n'en sait rien avant d'avoir demandé.
  async appliquer(tx, lignes, ctx) {
    const { modifiees, inconnues } = await enregistrerSocietes(tx, lignes, ctx.lotId);
    await toucherPlusieurs(tx, "ENTREPRISE", modifiees, "registre national des entreprises", ctx.lotId, 40);
    return { crees: 0, modifies: modifiees.size, inchanges: lignes.length - modifiees.size - inconnues };
  },
};

/** Une société demandée à la main : mêmes règles, sans fichier. */
export async function enregistrerUne(client: PrismaClient, json: unknown): Promise<boolean> {
  const l = lireSociete(json);
  if (l === null || "rejet" in l) return false;
  return client.$transaction(async (tx) => (await enregistrerSocietes(tx, [l], null)).modifiees.size > 0, { timeout: 30_000 });
}
