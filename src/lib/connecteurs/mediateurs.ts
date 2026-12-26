/**
 * La liste officielle des médiateurs de la consommation (CECMC).
 *
 * Elle associe un médiateur à des secteurs, jamais à une entreprise. Elle sert
 * donc à contrôler ce qu'un professionnel déclare, et à rien d'autre : aucun
 * médiateur n'est attribué par le secteur ou le code d'activité.
 *
 * Contrat : jeu « mediation-consommation-annuaire-des-mediateurs », une ligne
 * par médiateur et par secteur.
 */
import type { Brut } from "../collecte/fichiers";
import { toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Connecteur } from "../collecte/import";
import { versDate, versJour } from "../dates";
import { relireDesignations } from "../mediateurs";

export type LigneMediateur = { nom: string; url: string | null; secteur: string | null; categorie: string | null };

const slugMediateur = (nom: string): string => nom.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);
/** Seules des adresses http(s) sont gardées : elles deviendront des liens. */
const adresseSure = (v: string): string | null => {
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") && !u.username ? u.toString() : null;
  } catch { return null; }
};

export const mediateursOfficiels: Connecteur<LigneMediateur> = {
  nom: "mediateurs-cecmc",
  titre: "Médiateurs de la consommation référencés (CECMC)",
  complet: true,
  // La liste tient en un paquet : elle remplace la précédente en une seule fois.
  tailleLot: 20_000,
  obligatoires: ["mediateur", "url"],
  // Une ligne par secteur : le même médiateur revient, ce ne sont pas des doublons.
  seuils: { doublons: 0.2, minimum: 20 },
  lire(b: Brut) {
    const nom = b.v("mediateur").replace(/\s+/g, " ");
    if (nom.length < 3) return { rejet: "médiateur sans nom" };
    return { nom: nom.slice(0, 200), url: b.v("url") ? adresseSure(b.v("url")) : null, secteur: b.v("libelle_secteur") || null, categorie: b.v("categorie") || null };
  },
  cle: (l) => `${l.nom}|${l.categorie ?? ""}|${l.secteur ?? ""}`,
  async appliquer(tx: Tx, lignes, ctx) {
    const parSlug = new Map<string, { nom: string; url: string | null; secteurs: Set<string> }>();
    for (const l of lignes) {
      const s = slugMediateur(l.nom);
      const m = parSlug.get(s) ?? { nom: l.nom, url: null, secteurs: new Set<string>() };
      m.url ??= l.url;
      if (l.secteur) m.secteurs.add(l.secteur);
      parSlug.set(s, m);
    }
    const verifieLe = ctx.millesime && /^\d{4}-\d{2}-\d{2}$/.test(ctx.millesime) ? versDate(ctx.millesime) : versDate(versJour(new Date())!);
    const connus = new Map((await tx.mediateur.findMany()).map((m) => [m.slug, m]));
    const n = { crees: 0, modifies: 0, inchanges: 0 };
    for (const [slug, m] of [...parSlug].sort(([a], [b]) => a.localeCompare(b))) {
      const deja = connus.get(slug);
      const secteurs = [...m.secteurs].sort();
      const memes = deja && !deja.retireLe && deja.nom === m.nom && (deja.siteWeb ?? null) === (m.url ?? deja.siteWeb ?? null) && deja.secteurs.join("|") === secteurs.join("|");
      if (memes) n.inchanges++;
      else if (deja) n.modifies++;
      else n.crees++;
      const donnees = { nom: m.nom, siteWeb: m.url ?? deja?.siteWeb ?? null, secteurs, agrementCecmc: true, cecmcVerifieLe: verifieLe, verifieLe, retireLe: null, source: "MEDIATEURS" as const };
      if (deja) await tx.mediateur.update({ where: { id: deja.id }, data: donnees });
      else await tx.mediateur.create({ data: { slug, ...donnees } });
    }
    // Absent de la liste : il n'est plus proposé comme voie de recours.
    const partis = [...connus.values()].filter((m) => !m.retireLe && !parSlug.has(m.slug));
    if (partis.length) await tx.mediateur.updateMany({ where: { id: { in: partis.map((m) => m.id) } }, data: { retireLe: verifieLe, agrementCecmc: false } });
    n.modifies += partis.length;

    const domaines = await relireDesignations(tx, new Date(), "liste officielle");
    if (domaines.length) {
      const b = await tx.boutique.findMany({ where: { domaine: { in: domaines } }, select: { domaine: true, entreprise: { select: { siren: true } } } });
      await toucherPlusieurs(tx, "BOUTIQUE", b.map((x) => x.domaine), "médiateur : liste officielle", ctx.lotId, 15);
      await toucherPlusieurs(tx, "ENTREPRISE", b.flatMap((x) => (x.entreprise ? [x.entreprise.siren] : [])), "médiateur : liste officielle", ctx.lotId, 15);
    }
    return { ...n, rapproches: domaines.length };
  },
  async confirmer(client, ctx) {
    const verifieLe = versDate(ctx.millesime!);
    await client.$transaction([
      client.mediateur.updateMany({ where: { retireLe: null, cecmcVerifieLe: { not: null } }, data: { cecmcVerifieLe: verifieLe, verifieLe } }),
      client.designationMediateur.updateMany({ where: { remplaceLe: null, mediateurId: { not: null } }, data: { referenceLe: verifieLe } }),
    ]);
  },
};
