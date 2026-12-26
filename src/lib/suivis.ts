/**
 * « Suivre une entreprise » : un courriel quand une annonce légale paraît.
 *
 * La page enregistre une demande ; la chaîne de la nuit (`nuit.ts`, étape
 * « suivis ») envoie ce qui est paru depuis. Ce qui la tient :
 *
 * – une annonce n'est notée envoyée qu'après son départ. Une panne la retarde
 *   d'une nuit, elle ne la perd pas ;
 * – une adresse reçoit un courriel par jour au plus, quel que soit le nombre
 *   d'entreprises qu'elle suit, et la nuit s'arrête à `SUIVIS_PAR_NUIT` ;
 * – le courriel ne dit rien que la fiche publique ne montre : une entreprise
 *   retirée du site n'en fait plus partir, et aucun nom de personne n'y figure ;
 * – arrêter efface la demande, adresse comprise.
 *
 * La demande n'est pas confirmée par un premier courriel : il partirait vers
 * n'importe quelle adresse, à la commande de n'importe qui. Celui qu'on aurait
 * inscrit à sa place reçoit au pire un message par jour, et l'arrête d'un clic.
 */
import { randomBytes } from "node:crypto";
import type { AnnonceLegale, PrismaClient } from "@prisma/client";
import { aCommune } from "./accords";
import { LIBELLES_FAMILLE_BODACC, type Contenu } from "./connecteurs/bodacc";
import { courrielValide } from "./courriel";
import { jourLong, versJour } from "./dates";
import { composerSuivi, type SocieteSuivie } from "./emails";
import { communeEnTitre } from "./format";
import type { Message } from "./mailer";
import { lireFiche } from "./publication/lire";

/** Entreprises suivies par une même adresse. Au-delà, le courriel ne se lirait plus. */
export const SUIVIS_PAR_ADRESSE = 30;
/** Annonces énumérées par entreprise : une grande enseigne en a des dizaines par semaine. */
const ANNONCES_ENUMEREES = 10;
const HEURE = 3_600_000;
/** Moins d'un jour : la chaîne de la nuit ne finit pas toujours à la même heure. */
const REPOS = 20 * HEURE;
/** Au troisième, ce n'est plus l'adresse qui est en cause, c'est le service d'envoi. */
const ECHECS_TOLERES = 3;

const nouveauJeton = (): string => randomBytes(24).toString("base64url");
/** Un jeton vide ou tronqué ne doit jamais devenir « toutes les lignes ». */
const jetonLisible = (jeton: string): boolean => /^[\w-]{20,64}$/.test(jeton);

// ── Demander, arrêter ────────────────────────────────────────────────────────

/** Rend faux si cette adresse suit déjà le nombre d'entreprises permis. */
export async function enregistrerSuivi(client: PrismaClient, entrepriseId: string, email: string): Promise<boolean> {
  const siens = await client.suiviEntreprise.findMany({ where: { email }, select: { entrepriseId: true, jeton: true } });
  if (siens.some((s) => s.entrepriseId === entrepriseId)) return true;
  if (siens.length >= SUIVIS_PAR_ADRESSE) return false;
  await client.suiviEntreprise.upsert({
    where: { entrepriseId_email: { entrepriseId, email } },
    create: { entrepriseId, email, jeton: siens.find((s) => s.jeton)?.jeton ?? nouveauJeton() },
    update: {},
  });
  return true;
}

async function adresseDuJeton(client: PrismaClient, jeton: string): Promise<string | null> {
  if (!jetonLisible(jeton)) return null;
  return (await client.suiviEntreprise.findFirst({ where: { jeton }, select: { email: true } }))?.email ?? null;
}

/** Ce que le lien d'arrêt désigne encore : l'entreprise nommée par le lien, et combien d'autres. */
export async function suivisEnCours(client: PrismaClient, jeton: string, siren: string | null): Promise<{ vise: string | null; autres: number }> {
  const email = await adresseDuJeton(client, jeton);
  if (!email) return { vise: null, autres: 0 };
  const sirens = (await client.suiviEntreprise.findMany({ where: { email }, select: { entreprise: { select: { siren: true } } } })).map((s) => s.entreprise.siren);
  if (!siren || !sirens.includes(siren)) return { vise: null, autres: sirens.length };
  return { vise: (await lireFiche(client, "ENTREPRISE", siren))?.contenu.nom ?? "cette entreprise", autres: sirens.length - 1 };
}

/** Efface une demande, ou toutes celles de l'adresse. Rend combien sont arrêtées et combien il en reste. */
export async function arreterSuivis(client: PrismaClient, jeton: string, quoi: "tout" | { siren: string }): Promise<{ arretes: number; restants: number }> {
  const email = await adresseDuJeton(client, jeton);
  if (!email) return { arretes: 0, restants: 0 };
  const { count } = await client.suiviEntreprise.deleteMany({ where: quoi === "tout" ? { email } : { email, entreprise: { siren: quoi.siren } } });
  return { arretes: count, restants: await client.suiviEntreprise.count({ where: { email } }) };
}

/** Pour la personne qui écrit au lieu d'ouvrir le lien de ses courriels. Rend combien de demandes sont effacées. */
export async function effacerSuivisDe(client: PrismaClient, email: string): Promise<number> {
  return (await client.suiviEntreprise.deleteMany({ where: { email: email.trim().toLowerCase() } })).count;
}

/**
 * Les courriels partent-ils vraiment en ce moment ?
 *
 * Jugé sur ce qui s'est passé, pas sur les réglages : un réglage peut être posé
 * et la nuit ne pas tourner. Il faut un envoi qui a abouti depuis deux jours, et
 * une lecture du BODACC depuis cinq, le temps d'un long week-end en panne.
 */
export async function suivisEnService(client: PrismaClient, maintenant = new Date()): Promise<boolean> {
  const depuis = (heures: number) => ({ gt: new Date(maintenant.getTime() - heures * HEURE) });
  const [envoi, lecture] = await Promise.all([
    client.executionTache.findFirst({ where: { nom: "suivis", statut: "SUCCES", finLe: depuis(48) }, select: { id: true } }),
    client.lot.findFirst({ where: { source: "bodacc", etat: "APPLIQUE", simulation: false, finLe: depuis(5 * 24) }, select: { id: true } }),
  ]);
  return Boolean(envoi && lecture);
}

// ── Dire une annonce ─────────────────────────────────────────────────────────

/** Citer une société sans son rôle ferait d'un acheteur un vendeur. */
const ROLES: Record<string, string> = { ACQUEREUR: "Cette entreprise est l’acheteur", VENDEUR: "Cette entreprise est le vendeur", PRECEDENT_EXPLOITANT: "Cette entreprise est l’ancien exploitant" };
const maj = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const min = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

type AnnonceLue = Pick<AnnonceLegale, "famille" | "typeAvis" | "tribunal" | "contenu">;

/**
 * Une annonce en clair, avec les mots de la fiche. Le complément d'un jugement
 * n'est pas repris : il nomme souvent des personnes. Le lien officiel le donne.
 */
export function direAnnonce(a: AnnonceLue, roles: string[]): { titre: string; detail: string | null } {
  const c = a.contenu as unknown as Contenu;
  const titre = a.famille === "collective" && c.jugement ? maj(c.jugement.nature) : (LIBELLES_FAMILLE_BODACC[a.famille] ?? c.titre);
  const details = [
    a.typeAvis === "ANNULATION" ? "Il ne faut plus tenir compte de l’annonce annulée" : a.typeAvis === "RECTIFICATIF" ? "Cette annonce en corrige une précédente" : null,
    a.famille !== "dpc" ? null : c.depot ? `Exercice clos le ${jourLong(c.depot.cloture)}` : "Exercice non précisé par l’annonce",
    a.famille === "modification" && c.texte ? maj(c.texte) : null,
    c.jugement ? [c.jugement.date ? `Décision du ${jourLong(c.jugement.date)}` : null, a.tribunal].filter(Boolean).join(", ") : null,
    a.famille === "vente" && c.vente?.commune ? maj(aCommune(communeEnTitre(c.vente.commune))) : null,
    ...roles.map((r) => ROLES[r]),
  ].filter(Boolean);
  const devant = a.typeAvis === "ANNULATION" ? "Annulation d’une annonce : " : a.typeAvis === "RECTIFICATIF" ? "Rectificatif : " : "";
  return { titre: devant ? `${devant}${min(titre)}` : titre, detail: details.length ? details.join(". ") : null };
}

// ── Envoyer ──────────────────────────────────────────────────────────────────

/**
 * Parues depuis la demande, encore valables, pas encore envoyées. Une annonce
 * annulée ou corrigée entre-temps ne part pas : celle qui la remplace, si.
 */
const A_ENVOYER = `
  FROM "SuiviEntreprise" s JOIN "Entreprise" e ON e.id = s."entrepriseId"
  JOIN "PartieAnnonce" p ON p.siren = e.siren JOIN "AnnonceLegale" a ON a.id = p."annonceId"
  WHERE a.etat = 'ACTIVE' AND a."datePublication" >= s."creeLe"::date AND NOT a.id = ANY (coalesce(s."annoncesEnvoyees", '{}'))
    AND NOT EXISTS (SELECT 1 FROM "RetraitDiffusion" r WHERE r."sujetType" = 'ENTREPRISE' AND r."sujetCle" = e.siren AND r.portee = 'FICHE' AND r."leveLe" IS NULL)`;

/**
 * Les adresses à servir. Celle dont le dernier essai est le plus ancien passe la
 * première : aucune n'attend toujours. Une adresse mal tapée, d'avant le contrôle
 * du formulaire, reste en base sans être servie : `envoyer` la refuserait, et trois
 * d'entre elles passeraient pour une panne.
 */
async function adressesAServir(client: PrismaClient, repos: Date): Promise<string[]> {
  const lignes = await client.$queryRawUnsafe<{ email: string; essai: Date | null }[]>(
    `SELECT s.email, (SELECT max(x."dernierEssaiLe") FROM "SuiviEntreprise" x WHERE x.email = s.email) AS essai ${A_ENVOYER}
     GROUP BY s.email ORDER BY essai ASC NULLS FIRST, min(a."datePublication"), s.email`);
  return lignes.filter((l) => courrielValide(l.email) && (!l.essai || l.essai <= repos)).map((l) => l.email);
}

/** Où en sont les demandes : de quoi choisir le jour d'allumer les courriels, et leur plafond. */
export async function etatSuivis(client: PrismaClient, maintenant = new Date()): Promise<{ demandes: number; personnes: number; entreprises: number; aServir: number; enService: boolean }> {
  const [lignes, aServir, enService] = await Promise.all([
    client.suiviEntreprise.findMany({ select: { email: true, entrepriseId: true } }),
    adressesAServir(client, new Date(maintenant.getTime() - REPOS)),
    suivisEnService(client, maintenant),
  ]);
  const compter = (valeurs: string[]) => new Set(valeurs).size;
  return { demandes: lignes.length, personnes: compter(lignes.map((l) => l.email)), entreprises: compter(lignes.map((l) => l.entrepriseId)), aServir: aServir.length, enService };
}

type Ligne = AnnonceLue & { suivi: string; id: string; datePublication: Date; url: string | null; roles: string[] };
type Prepare = { message: Message; jeton: string; envoyees: { suivi: string; annonces: string[] }[] };

async function preparer(client: PrismaClient, email: string, maintenant: Date): Promise<Prepare | null> {
  const [suivis, lignes] = await Promise.all([
    client.suiviEntreprise.findMany({ where: { email }, orderBy: { creeLe: "asc" }, select: { id: true, jeton: true, creeLe: true, entreprise: { select: { siren: true } } } }),
    client.$queryRawUnsafe<Ligne[]>(
      `SELECT s.id AS suivi, a.id, a.famille, a."typeAvis"::text AS "typeAvis", a.tribunal, a.contenu, a."datePublication", a.url, array_agg(DISTINCT p.role) AS roles ${A_ENVOYER} AND s.email = $1
       GROUP BY s.id, a.id ORDER BY a."datePublication" DESC, a.id DESC`, email),
  ]);
  const societes: SocieteSuivie[] = [];
  const envoyees: Prepare["envoyees"] = [];
  for (const s of suivis) {
    const siennes = lignes.filter((l) => l.suivi === s.id);
    // Le nom et le lien viennent de la fiche publique. Pas de fiche, pas de courriel.
    const fiche = siennes.length ? await lireFiche(client, "ENTREPRISE", s.entreprise.siren, maintenant) : null;
    if (!fiche) continue;
    societes.push({
      siren: s.entreprise.siren, nom: fiche.contenu.nom, chemin: fiche.contenu.chemin, demandeLe: s.creeLe, autres: Math.max(0, siennes.length - ANNONCES_ENUMEREES),
      annonces: siennes.slice(0, ANNONCES_ENUMEREES).map((l) => ({ ...direAnnonce(l, l.roles), publieeLe: versJour(l.datePublication)!, url: l.url })),
    });
    envoyees.push({ suivi: s.id, annonces: siennes.map((l) => l.id) });
  }
  if (!societes.length) return null;
  // Les demandes d'avant n'avaient pas de jeton : elles prennent celui de l'adresse.
  const jeton = suivis.find((s) => s.jeton)?.jeton ?? nouveauJeton();
  return { message: composerSuivi({ email, jeton, societes }), jeton, envoyees };
}

type ErreurEnvoi = Error & { code?: string; command?: string };
/** Le service d'envoi répond, et refuse cette adresse-là. Le même code sert quand c'est l'expéditeur qui est refusé : une panne, elle. */
const adresseRefusee = (e: ErreurEnvoi): boolean => e.code === "EENVELOPE" && e.command === "RCPT TO";
/** Le motif va dans le journal et à l'exploitant : l'adresse de la personne, non. */
const sansAdresse = (motif: string): string => motif.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "(adresse)").replace(/\s+/g, " ").trim().slice(0, 200);

export type BilanSuivis = {
  envoyes: number;
  echecs: number;
  /** Pourquoi le service d'envoi ne suit pas. Vide quand seule une adresse est fautive. */
  motif: string | null;
  /** Adresses qui attendront la nuit prochaine, et ce qui a arrêté la nuit. */
  enAttente: number;
  arret: "plafond" | "panne" | null;
};

export async function envoyerSuivis(client: PrismaClient, o: { maintenant: Date; plafond: number; envoyer: (m: Message) => Promise<{ envoye: boolean }> }): Promise<BilanSuivis> {
  const repos = new Date(o.maintenant.getTime() - REPOS);
  const adresses = await adressesAServir(client, repos);
  // Une nuit relancée à la main n'ajoute rien au plafond.
  const deja = (await client.suiviEntreprise.groupBy({ by: ["email"], where: { dernierEssaiLe: { gt: repos } } })).length;
  const b: BilanSuivis = { envoyes: 0, echecs: 0, motif: null, enAttente: 0, arret: null };
  let place = Math.max(0, o.plafond - deja);
  let pannesDeSuite = 0;
  let refusees = 0;
  for (const [i, email] of adresses.entries()) {
    if (place === 0 || pannesDeSuite === ECHECS_TOLERES) {
      b.enAttente = adresses.length - i;
      b.arret = place === 0 ? "plafond" : "panne";
      break;
    }
    const p = await preparer(client, email, o.maintenant);
    if (!p) continue;
    place--;
    // Avant l'envoi : le lien d'arrêt doit répondre dès que le message arrive.
    await client.suiviEntreprise.updateMany({ where: { email }, data: { dernierEssaiLe: o.maintenant, jeton: p.jeton } });
    try {
      if (!(await o.envoyer(p.message)).envoye) throw new Error("envoi de courriels éteint (MAIL_ENABLED)");
    } catch (e) {
      b.echecs++;
      const refus = adresseRefusee(e as ErreurEnvoi);
      if (refus) refusees++; else pannesDeSuite++;
      if (!refus || refusees >= ECHECS_TOLERES) b.motif = sansAdresse(String((e as Error).message ?? e));
      continue;
    }
    b.envoyes++;
    pannesDeSuite = 0;
    for (const x of p.envoyees) await client.suiviEntreprise.updateMany({ where: { id: x.suivi }, data: { annoncesEnvoyees: { push: x.annonces } } });
  }
  return b;
}
