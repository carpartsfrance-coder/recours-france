/**
 * Un import, du fichier à la base.
 *
 * Deux passages. Le premier lit tout et n'écrit rien : colonnes attendues,
 * lignes rejetées, doublons, couverture par département et par année comparée à
 * l'import précédent. Un fichier tronqué ou mal formé est refusé là, avant
 * d'avoir touché une fiche. Le second écrit par petites transactions ; chacune
 * enregistre dans la même opération les données, le point de reprise et les
 * fiches à reconstruire. Une coupure n'importe où se reprend donc sans perte ni
 * doublon, et un import refusé ou incomplet ne vide jamais le catalogue.
 */
import type { Lot, Prisma, PrismaClient } from "@prisma/client";
import { estPanneBase } from "../indisponibilite";
import { empreinteFichier, FichierInvalide, lireFichier, type Brut } from "./fichiers";
import type { Tx } from "./fusion";
import { avecVerrou, VerrouPerdu, type Verrou } from "./verrou";

export type Compteur = { crees: number; modifies: number; inchanges: number; rapproches?: number };
export type ContexteLot = {
  lotId: string;
  millesime: string | null;
  simulation: boolean;
  /** La source entière, et non ses seules nouveautés. */
  complet: boolean;
  /** Le fichier est trié par groupe : on peut compter par société sans tout garder. */
  trie: boolean;
};

export type Connecteur<L> = {
  nom: string;
  titre: string;
  /** Colonnes sans lesquelles ce fichier n'est pas celui qu'on attend. */
  obligatoires: string[];
  /** La source entière, et non ses seules nouveautés. */
  complet: boolean;
  tailleLot?: number;
  /** `null` : hors périmètre, ce n'est pas une erreur. */
  lire(b: Brut): L | { rejet: string } | null;
  cle(l: L): string;
  groupe?(l: L): string;
  couverture?(l: L): { departement?: string | null; annee?: string | null };
  appliquer(tx: Tx, lignes: L[], ctx: ContexteLot): Promise<Compteur>;
  finir?(client: PrismaClient, ctx: ContexteLot): Promise<void>;
  /** La source republie le même contenu à une date plus récente : seules les dates de contrôle avancent. */
  confirmer?(client: PrismaClient, ctx: ContexteLot): Promise<void>;
  seuils?: Partial<typeof SEUILS>;
};

/** Au-delà, le fichier est refusé et une personne regarde. */
const SEUILS = { rejets: 0.02, chute: 0.1, chuteDepartement: 0.3, doublons: 0.01, minimum: 1 };

export type OptionsImport = {
  millesime?: string | null;
  /** Compte ce qui changerait, sans rien garder. */
  simulation?: boolean;
  /** Nombre de lignes annoncé par la source. */
  attendues?: number | null;
  fenetre?: { debut: Date; fin: Date } | null;
  url?: string | null;
  /** Réapplique un fichier déjà appliqué ou refusé, après examen. */
  forcer?: boolean;
  surProgression?: (p: { passage: 1 | 2; lues: number }) => void;
};

export type BilanImport = { lot: Lot; dejaApplique: boolean };

export class ImportRefuse extends Error {
  constructor(public readonly lot: Lot) {
    super(`Import refusé : ${lot.motif}`);
    this.name = "ImportRefuse";
  }
}

export type Controles = {
  colonnes: string[];
  lignes: number;
  retenues: number;
  horsPerimetre: number;
  rejets: Record<string, number>;
  doublons: number | null;
  trie: boolean;
  departements: Record<string, number>;
  annees: Record<string, number>;
  alertes: string[];
};

/**
 * Repère les clés déjà vues.
 *
 * Un numéro à neuf chiffres tient sur un bit : treize millions de SIREN n'en
 * demandent guère plus de cent mégaoctets. Les autres clés sont réduites à une
 * empreinte de huit octets, sans quoi une année d'annonces légales prendrait à
 * elle seule toute la mémoire d'une petite machine. Dans un fichier trié, deux
 * doublons se suivent et l'on n'a rien à garder.
 */
export class DejaVu {
  private pages = new Map<number, Uint8Array>();
  private autres = new Float64Array(1 << 12);
  private gardees = 0;
  private toutNote = true;
  private precedente = "";
  private croissant = true;
  mesurable = true;

  /** Vrai si la clé a déjà été rencontrée. */
  vu(cle: string): boolean {
    if (cle === this.precedente) return true;
    const suite = this.croissant && cle > this.precedente;
    this.precedente = cle;
    if (!suite) this.croissant = false;
    if (/^\d{9}$/.test(cle)) return this.bit(Number(cle));
    if (suite) {
      if (this.toutNote && this.gardees < 200_000) this.noter(cle);
      else if (this.toutNote) { this.toutNote = false; this.autres = new Float64Array(1); }
      return false;
    }
    if (!this.toutNote || this.gardees >= 12_000_000) { this.mesurable = false; return false; }
    return this.noter(cle);
  }

  /** Vrai si l'empreinte était déjà là. Parmi quatre millions de clés, une chance sur mille d'en confondre deux. */
  private noter(cle: string): boolean {
    if (this.gardees * 10 > this.autres.length * 7) {
      const avant = this.autres;
      this.autres = new Float64Array(avant.length * 2);
      for (const e of avant) if (e) this.autres[this.place(e)] = e;
    }
    const e = empreinte53(cle);
    const i = this.place(e);
    if (this.autres[i]) return true;
    this.autres[i] = e;
    this.gardees++;
    return false;
  }

  /** La case de cette empreinte, ou la première libre après la sienne. */
  private place(e: number): number {
    const n = this.autres.length;
    let i = e % n;
    while (this.autres[i] && this.autres[i] !== e) i = (i + 1) % n;
    return i;
  }

  private bit(n: number): boolean {
    let bits = this.pages.get(n >>> 16);
    if (!bits) this.pages.set(n >>> 16, (bits = new Uint8Array(8192)));
    const [octet, masque] = [(n & 0xffff) >>> 3, 1 << (n & 7)];
    const deja = (bits[octet] & masque) !== 0;
    bits[octet] |= masque;
    return deja;
  }
}

/** Cinquante-trois bits, jamais nuls : ce qu'un nombre JavaScript garde exactement. */
function empreinte53(s: string): number {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x9e3779b1); b = Math.imul(b ^ c, 0x5f356495); }
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b) ^ Math.imul(b ^ (b >>> 13), 0xc2b2ae35);
  b = Math.imul(b ^ (b >>> 16), 0x85ebca6b) ^ Math.imul(a ^ (a >>> 13), 0xc2b2ae35);
  return 4_294_967_296 * (b & 0x1fffff) + (a >>> 0) || 1;
}

async function controler<L>(c: Connecteur<L>, chemin: string, surProgression?: OptionsImport["surProgression"]): Promise<Controles> {
  const { entete, lots } = await lireFichier(chemin);
  const manquantes = entete.length ? c.obligatoires.filter((o) => !entete.includes(o)) : [];
  if (manquantes.length) throw new FichierInvalide(`colonne(s) absente(s) ou renommée(s) : ${manquantes.join(", ")}`);
  const r: Controles = { colonnes: entete, lignes: 0, retenues: 0, horsPerimetre: 0, rejets: {}, doublons: 0, trie: true, departements: {}, annees: {}, alertes: [] };
  const deja = new DejaVu();
  let groupe = "";
  let premiere = true;
  for await (const lot of lots) {
    for (const b of lot) {
      r.lignes++;
      if (premiere && !entete.length && b.json) {
        // Pas d'en-tête en JSON : c'est la première ligne qui en tient lieu.
        const absentes = c.obligatoires.filter((o) => !(o in b.json!));
        if (absentes.length) throw new FichierInvalide(`champ(s) absent(s) ou renommé(s) : ${absentes.join(", ")}`);
        r.colonnes = Object.keys(b.json);
      }
      premiere = false;
      const l = lireUne(c, b, entete.length);
      if (l === null) { r.horsPerimetre++; continue; }
      if (estRejet(l)) { r.rejets[l.rejet] = (r.rejets[l.rejet] ?? 0) + 1; continue; }
      r.retenues++;
      const cle = c.cle(l);
      if (deja.vu(cle)) r.doublons!++;
      const g = c.groupe?.(l) ?? cle;
      if (g < groupe) r.trie = false;
      groupe = g;
      const { departement, annee } = c.couverture?.(l) ?? {};
      if (departement) r.departements[departement] = (r.departements[departement] ?? 0) + 1;
      if (annee) r.annees[annee] = (r.annees[annee] ?? 0) + 1;
    }
    surProgression?.({ passage: 1, lues: r.lignes });
  }
  if (!deja.mesurable) { r.doublons = null; r.alertes.push("Doublons non mesurés : fichier non trié et trop grand"); }
  return r;
}

function lireUne<L>(c: Connecteur<L>, b: Brut, largeur: number): L | { rejet: string } | null {
  if (b.colonnes === -1) return { rejet: "JSON illisible" };
  if (largeur && b.colonnes !== largeur) return { rejet: "nombre de colonnes inattendu" };
  try {
    return c.lire(b);
  } catch (e) {
    return { rejet: `lecture impossible (${String((e as Error).message).slice(0, 80)})` };
  }
}
const estRejet = (l: unknown): l is { rejet: string } => typeof l === "object" && l !== null && "rejet" in l;

/** Ce qui interdit d'écrire, à partir du premier passage et de l'import précédent. */
export function jugerControles(
  k: Controles, avant: Controles | null, o: { complet: boolean; attendues?: number | null; seuils?: Partial<typeof SEUILS> },
): string[] {
  const s = { ...SEUILS, ...o.seuils };
  const motifs: string[] = [];
  const rejets = Object.values(k.rejets).reduce((a, b) => a + b, 0);
  if (k.lignes < s.minimum) motifs.push("fichier sans donnée");
  if (o.attendues && k.lignes < o.attendues) motifs.push(`${k.lignes} lignes lues sur ${o.attendues} annoncées : fichier tronqué`);
  if (rejets > 0 && rejets / k.lignes > s.rejets) {
    motifs.push(`${rejets} lignes illisibles sur ${k.lignes} (${Object.entries(k.rejets).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m, n]) => `${m} : ${n}`).join(" ; ")})`);
  }
  if (k.doublons && k.doublons / Math.max(1, k.retenues) > s.doublons) motifs.push(`${k.doublons} doublons`);
  if (o.complet && avant) {
    if (k.lignes < avant.lignes * (1 - s.chute)) motifs.push(`${k.lignes} lignes contre ${avant.lignes} au précédent import`);
    const chutes = Object.entries(avant.departements).filter(([d, n]) => n >= 200 && (k.departements[d] ?? 0) < n * (1 - s.chuteDepartement));
    if (chutes.length) motifs.push(`couverture anormale : ${chutes.slice(0, 5).map(([d, n]) => `département ${d}, ${k.departements[d] ?? 0} contre ${n}`).join(" ; ")}`);
    const annees = Object.entries(avant.annees).filter(([a, n]) => n >= 1000 && (k.annees[a] ?? 0) < n * (1 - s.chuteDepartement));
    if (annees.length) motifs.push(`couverture anormale : ${annees.slice(0, 5).map(([a, n]) => `année ${a}, ${k.annees[a] ?? 0} contre ${n}`).join(" ; ")}`);
  }
  return motifs;
}

/**
 * Un contenu déjà appliqué revient. Trois cas : c'est toujours lui qui est en
 * place, et la source le confirme ; il a été remplacé, et la source y revient ;
 * ou quelqu'un rejoue un vieux fichier, et il ne faut rien défaire.
 */
async function dejaConnu<L>(client: PrismaClient, c: Connecteur<L>, lot: Lot, millesime: string | null): Promise<Lot | "revenu"> {
  if (lot.simulation || !c.complet || !millesime) return lot;
  const enPlace = await client.lot.findFirst({ where: { source: c.nom, etat: "APPLIQUE", simulation: false }, orderBy: { finLe: "desc" } });
  if (!enPlace?.millesime || millesime <= enPlace.millesime) return lot;
  if (enPlace.id !== lot.id) return "revenu";
  // La source a donné de ses nouvelles : elle n'est pas en panne, et il est
  // inutile de retélécharger chaque nuit le même fichier.
  const confirme = await client.lot.update({ where: { id: lot.id }, data: { millesime, finLe: new Date() } });
  await c.confirmer?.(client, { lotId: lot.id, millesime, simulation: false, complet: true, trie: false });
  return confirme;
}

/** Un vieux stock appliqué après un récent ferait revivre ce que la source a corrigé. */
const plusAncien = (a: string | null, b: string | null | undefined): boolean => Boolean(a && b && /^\d{4}-\d{2}/.test(a) && /^\d{4}-\d{2}/.test(b) && a < b);

/** Annule la transaction d'une simulation, en gardant ses décomptes. */
class Simulation extends Error {
  constructor(public readonly compteur: Compteur) { super("simulation"); }
}

const REJETS_GARDES = 500;

export async function importer<L>(client: PrismaClient, c: Connecteur<L>, chemin: string, o: OptionsImport = {}): Promise<BilanImport> {
  return avecVerrou(client, `import:${c.nom}`, async (verrou) => {
    const { empreinte, taille } = await empreinteFichier(chemin);
    const simulation = o.simulation ?? false;
    const cle = `${c.nom}:${empreinte}${simulation ? ":simulation" : ""}`;
    let lot = await client.lot.findUnique({ where: { cle } });
    let reprendre = o.forcer ?? false;
    if (lot && lot.etat === "APPLIQUE" && !reprendre) {
      const suite = await dejaConnu(client, c, lot, o.millesime ?? null);
      if (suite !== "revenu") return { lot: suite, dejaApplique: true };
      reprendre = true;
    }
    if (lot && lot.etat === "REFUSE" && !o.forcer) throw new ImportRefuse(lot);
    const neuf = { curseur: 0, lues: 0, rejetees: 0, rapprochees: 0, creees: 0, modifiees: 0, inchangees: 0, motif: null, finLe: null, dureeMs: null };
    if (!lot) {
      lot = await client.lot.create({
        data: {
          source: c.nom, cle, empreinte, taille, simulation, millesime: o.millesime ?? null, url: o.url ?? null, attendues: o.attendues ?? null,
          fenetreDebut: o.fenetre?.debut ?? null, fenetreFin: o.fenetre?.fin ?? null,
        },
      });
    } else {
      const recommencer = simulation || lot.etat === "APPLIQUE" || lot.etat === "REFUSE";
      lot = await client.lot.update({ where: { id: lot.id }, data: { ...(recommencer ? neuf : {}), ...(o.millesime ? { millesime: o.millesime } : {}), etat: "EN_COURS", motif: null, battementLe: new Date() } });
    }
    const depart = Date.now();
    try {
      lot = await derouler(client, verrou, c, chemin, lot, { ...o, forcer: reprendre });
      return { lot, dejaApplique: false };
    } catch (e) {
      if (e instanceof ImportRefuse) throw e;
      // Le point de reprise est déjà en base : on note seulement l'arrêt.
      const invalide = e instanceof FichierInvalide;
      const arret = await client.lot
        .update({ where: { id: lot.id }, data: { etat: invalide ? "REFUSE" : "INTERROMPU", motif: String((e as Error).message ?? e).slice(0, 500), finLe: new Date(), dureeMs: (lot.dureeMs ?? 0) + Date.now() - depart } })
        .catch(() => null);
      if (invalide && arret) throw new ImportRefuse(arret);
      throw e;
    }
  });
}

async function derouler<L>(client: PrismaClient, verrou: Verrou, c: Connecteur<L>, chemin: string, lot: Lot, o: OptionsImport): Promise<Lot> {
  const depart = Date.now();
  const maj = (data: Prisma.LotUpdateInput) => client.lot.update({ where: { id: lot.id }, data: { ...data, battementLe: new Date() } });

  let controles = lot.controles as Controles | null;
  if (!controles) {
    controles = await controler(c, chemin, o.surProgression);
    const precedent = c.complet
      ? await client.lot.findFirst({ where: { source: c.nom, etat: "APPLIQUE", id: { not: lot.id } }, orderBy: { finLe: "desc" }, select: { controles: true, millesime: true } })
      : null;
    const motifs = jugerControles(controles, (precedent?.controles as Controles | null) ?? null, { complet: c.complet, attendues: o.attendues, seuils: c.seuils });
    if (plusAncien(lot.millesime, precedent?.millesime)) motifs.unshift(`fichier du ${lot.millesime}, plus ancien que celui déjà en place (${precedent!.millesime})`);
    const accepte = motifs.length === 0 || o.forcer;
    lot = await maj({ controles: { ...controles, alertes: [...controles.alertes, ...motifs] }, etat: accepte ? "EN_COURS" : "REFUSE", motif: accepte ? null : motifs.join(" — ").slice(0, 500) });
    if (!accepte) throw new ImportRefuse(await maj({ finLe: new Date(), dureeMs: Date.now() - depart }));
    await verrou.prolonger();
  }

  const ctx: ContexteLot = { lotId: lot.id, millesime: lot.millesime, simulation: lot.simulation, complet: c.complet, trie: controles.trie };
  const taille = c.tailleLot ?? 2_000;
  type Ligne = { l: L; rang: number };

  const ecrire = async (lignes: Ligne[], jusquau: number): Promise<void> => {
    const appliquer = async (tx: Tx) => {
      await verrou.prolonger(tx);
      const n = lignes.length ? await c.appliquer(tx, lignes.map((x) => x.l), ctx) : { crees: 0, modifies: 0, inchanges: 0 };
      const data = {
        curseur: jusquau, lues: jusquau, battementLe: new Date(), creees: { increment: n.crees }, modifiees: { increment: n.modifies },
        inchangees: { increment: n.inchanges }, rapprochees: { increment: n.rapproches ?? 0 },
      };
      if (ctx.simulation) throw new Simulation(n);
      await tx.lot.update({ where: { id: lot.id }, data });
      return n;
    };
    try {
      await client.$transaction(appliquer, { timeout: 180_000, maxWait: 20_000 });
    } catch (e) {
      if (e instanceof Simulation) {
        const n = e.compteur;
        await maj({ curseur: jusquau, lues: jusquau, creees: { increment: n.crees }, modifiees: { increment: n.modifies }, inchangees: { increment: n.inchanges }, rapprochees: { increment: n.rapproches ?? 0 } });
        return;
      }
      if (estPanneBase(e) || e instanceof VerrouPerdu || lignes.length === 0) throw e;
      // Une ligne fautive ne doit pas faire perdre ses voisines : on coupe le
      // paquet en deux jusqu'à l'isoler, puis on la met de côté.
      if (lignes.length > 1) {
        const milieu = lignes.length >> 1;
        await ecrire(lignes.slice(0, milieu), lignes[milieu - 1].rang);
        await ecrire(lignes.slice(milieu), jusquau);
        return;
      }
      await noterErreur(client, lot, `ligne ${lignes[0].rang}`, lignes[0].rang, String((e as Error).message ?? e), lignes[0].l);
      await maj({ curseur: jusquau, lues: jusquau, rejetees: { increment: 1 } });
    }
  };

  let rang = 0;
  let rejetsGardes = await client.erreurCollecte.count({ where: { lotId: lot.id } });
  let rejets = 0;
  let tampon: Ligne[] = [];
  const { entete, lots } = await lireFichier(chemin);
  const vider = async (jusquau: number) => {
    if (tampon.length === 0 && jusquau === lot.curseur) return;
    const aEcrire = tampon;
    tampon = [];
    await ecrire(aEcrire, jusquau);
    if (rejets) { await maj({ rejetees: { increment: rejets } }); rejets = 0; }
    o.surProgression?.({ passage: 2, lues: jusquau });
  };
  for await (const paquet of lots) {
    for (const b of paquet) {
      rang++;
      if (rang <= lot.curseur) continue;
      const l = lireUne(c, b, entete.length);
      if (l === null) continue;
      if (estRejet(l)) {
        rejets++;
        if (rejetsGardes++ < REJETS_GARDES) await noterErreur(client, lot, `ligne ${rang}`, rang, l.rejet, null);
        continue;
      }
      const dernier = tampon.at(-1);
      if (tampon.length >= taille && !(c.groupe && ctx.trie && dernier && c.groupe(l) === c.groupe(dernier.l))) await vider(rang - 1);
      tampon.push({ l, rang });
    }
  }
  await vider(rang);
  if (!ctx.simulation) await c.finir?.(client, ctx);
  return maj({ etat: ctx.simulation ? "VALIDE" : "APPLIQUE", finLe: new Date(), dureeMs: (lot.dureeMs ?? 0) + Date.now() - depart });
}

async function noterErreur(client: PrismaClient, lot: Lot, cle: string, ligne: number, motif: string, donnees: unknown) {
  if (lot.simulation) return;
  await client.erreurCollecte
    .upsert({
      where: { lotId_cle: { lotId: lot.id, cle } },
      create: {
        source: lot.source, lotId: lot.id, cle, ligne, motif: motif.slice(0, 500), rejouable: donnees !== null,
        donnees: donnees === null ? undefined : (donnees as Prisma.InputJsonValue), prochaineTentativeLe: donnees === null ? null : new Date(Date.now() + 3_600_000),
      },
      update: { motif: motif.slice(0, 500) },
    })
    .catch(() => undefined);
}

/** Espacement des nouvelles tentatives, en heures. Ensuite, une personne regarde. */
const ATTENTES_H = [1, 6, 24, 72, 168];

/** Rejoue les lignes mises de côté. Chacune dans sa transaction. */
export async function rejouerErreurs(client: PrismaClient, connecteurs: Connecteur<never>[], { source, tout = false }: { source?: string; tout?: boolean } = {}) {
  const enAttente = await client.erreurCollecte.findMany({
    where: { resolueLe: null, rejouable: true, ...(source ? { source } : {}), ...(tout ? {} : { prochaineTentativeLe: { lte: new Date() } }) },
    orderBy: { creeLe: "asc" },
    take: 1000,
  });
  let resolues = 0;
  for (const e of enAttente) {
    const c = connecteurs.find((x) => x.nom === e.source);
    if (!c) continue;
    try {
      await client.$transaction(async (tx) => {
        await c.appliquer(tx, [e.donnees as never], { lotId: e.lotId, millesime: null, simulation: false, complet: false, trie: false });
        await tx.erreurCollecte.update({ where: { id: e.id }, data: { resolueLe: new Date(), tentatives: { increment: 1 }, prochaineTentativeLe: null } });
      }, { timeout: 60_000 });
      resolues++;
    } catch (err) {
      const n = e.tentatives + 1;
      await client.erreurCollecte.update({
        where: { id: e.id },
        data: { tentatives: n, motif: String((err as Error).message ?? err).slice(0, 500), rejouable: n < ATTENTES_H.length + 1, prochaineTentativeLe: n <= ATTENTES_H.length ? new Date(Date.now() + ATTENTES_H[n - 1] * 3_600_000) : null },
      });
    }
  }
  return { examinees: enAttente.length, resolues };
}
