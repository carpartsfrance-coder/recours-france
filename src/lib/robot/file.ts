/**
 * Quels sites visiter, et dans quel ordre.
 *
 * Les domaines viennent de ce que l'on sait déjà : boutiques connues, sites
 * relevés dans les registres et sur Wikidata. Une adresse proposée par un
 * internaute n'est qu'une piste, jamais une vérité.
 *
 * Quatre places sur cinq vont aux fiches les plus utiles — un litige déclaré,
 * des visites, un exploitant qui change. La cinquième va aux oubliées : sans
 * elle, une petite entreprise attendrait toujours derrière une grande.
 *
 * Un site dont les contacts vont bientôt périmer passe devant ceux que l'on n'a
 * jamais lus. Avec cent mille sites en attente, le contraire laisserait partir
 * de Google, au bout de quatre mois, les premières fiches enrichies.
 */
import type { PrismaClient } from "@prisma/client";
import { normaliserDomaine } from "../boutiques";
import { avecVerrou, VerrouPerdu } from "../collecte/verrou";
import { versJour, type Jour } from "../dates";
import { enregistrerVisite, type BilanVisite } from "./enregistrer";
import { extraire, type Extraction } from "./extraire";
import { MARGE_RELECTURE_JOURS } from "./validite";
import { visiter, type Connu, type OptionsVisite, type Visite } from "./visite";

/**
 * Sites qui hébergent des milliers de vendeurs. L'adresse de l'un d'eux ne dit
 * rien du vendeur, et leurs mentions légales encore moins.
 */
const PARTAGES = [
  "amazon.fr", "amazon.com", "ebay.fr", "ebay.com", "etsy.com", "leboncoin.fr", "vinted.fr", "facebook.com", "instagram.com", "tiktok.com", "x.com", "twitter.com", "linkedin.com",
  "youtube.com", "pinterest.fr", "pinterest.com", "google.com", "google.fr", "goo.gl", "linktr.ee", "pagesjaunes.fr", "tripadvisor.fr", "booking.com", "airbnb.fr", "airbnb.com",
  "wikipedia.org", "wikidata.org", "societe.com", "pappers.fr", "infogreffe.fr", "doctolib.fr", "planity.com", "wa.me", "bit.ly", "sites.google.com", "ubereats.com", "deliveroo.fr",
];
export const sitePartage = (domaine: string): boolean => PARTAGES.some((p) => domaine === p || (domaine.endsWith(`.${p}`) && p !== "google.com"));

/** Ajoute à la file les domaines connus qui n'y sont pas. Ne visite rien. */
export async function alimenter(client: PrismaClient, { limite = 500_000 } = {}): Promise<number> {
  let ajoutes = 0;
  const poser = async (lignes: { domaine: string; origine: string; priorite: number }[]) => {
    const propres = [...new Map(lignes.map((l) => ({ ...l, domaine: normaliserDomaine(l.domaine) })).filter((l): l is typeof l & { domaine: string } => l.domaine !== null && !sitePartage(l.domaine)).map((l) => [l.domaine, l])).values()];
    for (let i = 0; i < propres.length; i += 5_000) {
      ajoutes += await client.$executeRawUnsafe(
        `INSERT INTO "DomaineWeb" (domaine, origine, priorite) SELECT s.domaine, s.origine, s.priorite FROM jsonb_to_recordset($1::jsonb) AS s(domaine text, origine text, priorite int)
         ON CONFLICT (domaine) DO UPDATE SET priorite = least("DomaineWeb".priorite, EXCLUDED.priorite) WHERE "DomaineWeb".priorite > EXCLUDED.priorite`,
        JSON.stringify(propres.slice(i, i + 5_000)),
      );
    }
  };
  let curseur = "";
  for (let lus = 0; lus < limite; ) {
    const b = await client.$queryRawUnsafe<{ domaine: string; priorite: number }[]>(
      `SELECT b.domaine, CASE WHEN EXISTS (SELECT 1 FROM "Signalement" s WHERE s."boutiqueId" = b.id) THEN 10 WHEN b.vues > 0 THEN 25 WHEN b."entrepriseId" IS NOT NULL THEN 40 ELSE 70 END AS priorite
       FROM "Boutique" b WHERE b.domaine > $1 ORDER BY b.domaine LIMIT 5000`, curseur,
    );
    if (b.length === 0) break;
    await poser(b.map((x) => ({ ...x, origine: "boutique" })));
    curseur = b[b.length - 1].domaine;
    lus += b.length;
  }
  curseur = "";
  for (let lus = 0; lus < limite; ) {
    const s = await client.siteConnu.findMany({ where: { siren: { gt: curseur } }, orderBy: { siren: "asc" }, take: 5_000 });
    if (s.length === 0) break;
    await poser(s.map((x) => ({ domaine: x.site, origine: x.origine, priorite: 50 })));
    curseur = s[s.length - 1].siren;
    lus += s.length;
  }
  return ajoutes;
}

/** Demande une visite rapide d'un domaine. Faux si le site n'est pas à un seul vendeur. */
export async function mettreEnFile(client: Pick<PrismaClient, "domaineWeb">, domaine: string, origine: string, priorite = 10): Promise<boolean> {
  if (sitePartage(domaine)) return false;
  const deja = await client.domaineWeb.findUnique({ where: { domaine } });
  if (!deja) await client.domaineWeb.create({ data: { domaine, origine, priorite } });
  // Visité dans la journée, ou en pause : on n'insiste pas.
  else if ((!deja.dernierPassageLe || Date.now() - deja.dernierPassageLe.getTime() > 86_400_000) && (!deja.suspenduJusquau || deja.suspenduJusquau <= new Date()))
    await client.domaineWeb.update({ where: { domaine }, data: { prochainPassageLe: null, priorite: Math.min(deja.priorite, priorite) } });
  return true;
}

const DU = `("prochainPassageLe" IS NULL OR "prochainPassageLe" <= now()) AND ("suspenduJusquau" IS NULL OR "suspenduJusquau" <= now())`;
const BIENTOT_PERIME = `"dernierPassageLe" IS NOT NULL AND EXISTS (SELECT 1 FROM "CanalContact" k WHERE k.domaine = x.domaine AND k."remplaceLe" IS NULL AND k."echeanceLe" < now() + interval '${MARGE_RELECTURE_JOURS} days')`;

/** Sites à relire avant que leurs contacts ne s'effacent. S'il en reste après un passage, le robot ne suit plus. */
export async function bientotPerimes(client: Pick<PrismaClient, "$queryRawUnsafe">): Promise<number> {
  return (await client.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "DomaineWeb" x WHERE ${DU} AND ${BIENTOT_PERIME}`))[0].n;
}

/** Réserve des domaines dont l'heure est venue. Deux machines n'auront pas les mêmes. */
export async function prendre(client: PrismaClient, n: number): Promise<{ domaine: string; delaiMs: number; maxDocuments: number; profondeur: number }[]> {
  const oubliees = Math.floor(n / 5);
  const lot = (ordre: string) => `UPDATE "DomaineWeb" d SET "prochainPassageLe" = now() + interval '1 day' FROM (
      SELECT x.domaine FROM "DomaineWeb" x WHERE ${DU}
      ORDER BY ${ordre} LIMIT $1 FOR UPDATE SKIP LOCKED) c WHERE d.domaine = c.domaine
     RETURNING d.domaine, d."delaiMs", d."maxDocuments", d.profondeur`;
  const utiles = await client.$queryRawUnsafe<{ domaine: string; delaiMs: number; maxDocuments: number; profondeur: number }[]>(lot(`CASE WHEN x.priorite <= 10 THEN 0 WHEN ${BIENTOT_PERIME} THEN 1 ELSE 2 END, x.priorite, x."prochainPassageLe" NULLS FIRST, x.domaine`), n - oubliees);
  const reste = oubliees ? await client.$queryRawUnsafe<typeof utiles>(lot(`x."dernierPassageLe" NULLS FIRST, md5(x.domaine)`), oubliees) : [];
  return [...utiles, ...reste];
}

export async function connusDe(client: PrismaClient, domaine: string): Promise<Map<string, Connu>> {
  const d = await client.documentPublic.findMany({ where: { domaine, remplaceLe: null }, select: { url: true, etag: true, modifieLeHttp: true, empreinte: true, type: true, lisible: true } });
  // Une page que l'on n'a pas su lire se redemande en entier : la sauter parce
  // qu'elle n'a pas changé la ferait passer pour lue.
  return new Map(d.map((x) => [x.url, { etag: x.lisible ? x.etag : null, modifieLe: x.lisible ? x.modifieLeHttp : null, empreinte: x.empreinte, type: x.type }]));
}

/** Une visite complète : lire, extraire, garder. */
export async function traiterDomaine(client: PrismaClient, domaine: string, o: OptionsVisite & { simulation?: boolean; maintenant?: Date; lotId?: string | null } = {}): Promise<{ visite: Visite; extraction: Extraction | null; bilan: BilanVisite | null }> {
  const maintenant = o.maintenant ?? new Date();
  const visite = await visiter(domaine, { ...o, connus: o.connus ?? (await connusDe(client, normaliserDomaine(domaine) ?? domaine)) });
  const extraction = visite.resultat === "LUE" ? extraire(visite, versJour(maintenant) as Jour) : null;
  if (o.simulation) return { visite, extraction, bilan: null };
  return { visite, extraction, bilan: await enregistrerVisite(client, visite, extraction, maintenant, o.lotId ?? null) };
}

export type BilanPassage = { visites: number; lues: number; refusees: number; injoignables: number; occupees: number; documents: number; octets: number; requetes: number; canaux: number; verifications: number; erreurs: number; dureeMs: number };

/**
 * Un passage du robot sur la file.
 *
 * Plusieurs sites à la fois, mais une seule requête à la fois par site : c'est
 * ce qui permet d'aller vite sans peser sur personne.
 */
export async function passer(client: PrismaClient, { limite = 50, parallele = 6, dureeMaxMs = 25 * 60_000, surVisite, ...o }: OptionsVisite & { limite?: number; parallele?: number; dureeMaxMs?: number; surVisite?: (d: string, b: BilanVisite | null, e: Error | null) => void } = {}): Promise<BilanPassage> {
  return avecVerrou(client, "robot:passage", async (verrou) => {
    const debut = Date.now();
    const b: BilanPassage = { visites: 0, lues: 0, refusees: 0, injoignables: 0, occupees: 0, documents: 0, octets: 0, requetes: 0, canaux: 0, verifications: 0, erreurs: 0, dureeMs: 0 };
    const file = await prendre(client, limite);
    let tenuLe = Date.now();
    const garder = async () => {
      if (Date.now() - tenuLe < 60_000) return;
      tenuLe = Date.now();
      try { await verrou.prolonger(); } catch (e) {
        // Le verrou tient une heure : une base un instant trop occupée pour le
        // noter n'arrête pas la tournée. Repris par une autre machine, si.
        if (e instanceof VerrouPerdu) { file.length = 0; throw e; }
      }
    };
    const ouvrier = async () => {
      for (let d = file.shift(); d && Date.now() - debut < dureeMaxMs; d = file.shift()) {
        try {
          const { visite, bilan } = await traiterDomaine(client, d.domaine, { ...o, politique: { delaiMs: d.delaiMs, maxDocuments: d.maxDocuments, profondeur: d.profondeur, ...o.politique } });
          b.visites++;
          b.documents += visite.documents.length; b.octets += visite.octets; b.requetes += visite.requetes;
          if (visite.resultat === "LUE") b.lues++; else if (visite.resultat === "OCCUPEE") b.occupees++; else if (visite.resultat === "INJOIGNABLE") b.injoignables++; else b.refusees++;
          b.canaux += bilan?.canaux ?? 0; b.verifications += bilan?.verifications ?? 0;
          surVisite?.(d.domaine, bilan, null);
        } catch (e) {
          b.erreurs++;
          surVisite?.(d.domaine, null, e as Error);
        }
        await garder();
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallele, limite) }, ouvrier));
    // Le temps a manqué : on rend les sites réservés et non visités.
    if (file.length) await client.domaineWeb.updateMany({ where: { domaine: { in: file.map((d) => d.domaine) } }, data: { prochainPassageLe: null } });
    b.dureeMs = Date.now() - debut;
    return b;
  }, 3_600);
}
