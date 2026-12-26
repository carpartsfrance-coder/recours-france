/**
 * SignalConso : des tendances, jamais une entreprise.
 *
 * L'État publie ces signalements sans nom, ni adresse, ni SIREN. On n'en garde
 * que des comptes nationaux par domaine, et seulement au-dessus de cent
 * signalements. La table qui les reçoit n'a pas de place pour un SIREN : le
 * rapprochement avec une fiche est impossible, et non seulement interdit.
 *
 * Les comptes se font dans une série de travail, dans la même transaction que
 * le point de reprise, puis remplacent d'un coup ceux qui sont montrés.
 *
 * Colonnes à confirmer sur le fichier réel : `category`, `subcategories`,
 * `creationdate`, `dep_code`, `signalement_transmis`, `signalement_reponse`.
 */
import type { PrismaClient } from "@prisma/client";
import type { Connecteur, ContexteLot } from "../collecte/import";
import { jourValide } from "../dates";
import { domaineDe, type Domaine } from "../referentiels/signalconso";

export const COLONNES_SIGNALCONSO = ["id", "creationdate", "category", "subcategories", "dep_code", "signalement_transmis", "signalement_reponse"];
export const EFFECTIF_MINIMUM = 100;
export const SOURCE_TENDANCES = "signalconso";
const travail = (lotId: string) => `${SOURCE_TENDANCES}/${lotId}`;

export type SignalementAnonyme = { cle: string; mois: string; departement: string | null; domaine: Domaine | null; objet: string | null; transmis: boolean; repondu: boolean };

const oui = (s: string): boolean => /^(1|true|oui|vrai|t)$/i.test(s.trim());
/** Le premier niveau choisi dans le formulaire : une phrase de l'État, pas du consommateur. */
function objetDe(s: string): string | null {
  let t = s.trim();
  if (t.startsWith("[")) try { t = String((JSON.parse(t) as unknown[])[0] ?? ""); } catch { return null; }
  t = t.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return t.length > 3 && t.length <= 140 ? t : null;
}
/** Un identifiant ramené à neuf chiffres : de quoi voir un fichier doublé sans garder deux millions de textes. */
const cleCourte = (id: string): string => String(parseInt(id.replace(/[^0-9a-f]/gi, "").slice(0, 12) || "0", 16) % 1_000_000_000).padStart(9, "0");

export const signalconso: Connecteur<SignalementAnonyme> = {
  nom: SOURCE_TENDANCES,
  titre: "SignalConso, tendances nationales",
  complet: true,
  tailleLot: 10_000,
  obligatoires: ["creationdate", "category"],
  lire(b) {
    const jour = jourValide(b.v("creationdate").slice(0, 10));
    if (!jour) return { rejet: "date illisible" };
    if (!b.v("category")) return { rejet: "catégorie absente" };
    return {
      cle: cleCourte(b.v("id") || `${b.v("creationdate")}${b.v("category")}${b.v("subcategories")}`), mois: jour.slice(0, 7), departement: b.v("dep_code") || null,
      domaine: domaineDe(b.v("category")), objet: objetDe(b.v("subcategories")), transmis: oui(b.v("signalement_transmis")), repondu: oui(b.v("signalement_reponse")),
    };
  },
  cle: (l) => l.cle,
  couverture: (l) => ({ departement: l.departement, annee: l.mois.slice(0, 4) }),
  seuils: { doublons: 0.05 },
  async appliquer(tx, lignes, ctx) {
    const comptes = new Map<string, number>();
    const un = (cle: string, mois: string) => comptes.set(`${cle}\u0001${mois}`, (comptes.get(`${cle}\u0001${mois}`) ?? 0) + 1);
    for (const l of lignes) {
      if (!l.domaine) continue;
      un(`${l.domaine}|recus`, l.mois);
      if (l.transmis) un(`${l.domaine}|transmis`, l.mois);
      if (l.transmis && l.repondu) un(`${l.domaine}|reponses`, l.mois);
      if (l.objet) un(`${l.domaine}|objet|${l.objet}`, l.mois);
    }
    const lots = [...comptes].map(([k, valeur]) => { const [cle, periode] = k.split("\u0001"); return { cle, periode, valeur }; });
    if (lots.length) await tx.$executeRawUnsafe(
      `INSERT INTO "IndicateurAgrege" (source, cle, periode, valeur, unite, "lotId", "collecteLe") SELECT $2, s.cle, s.periode, s.valeur, 'signalements', $3, now() FROM jsonb_to_recordset($1::jsonb) AS s(cle text, periode text, valeur int)
       ON CONFLICT (source, cle, periode) DO UPDATE SET valeur = "IndicateurAgrege".valeur + EXCLUDED.valeur`, JSON.stringify(lots), travail(ctx.lotId), ctx.lotId);
    return { crees: 0, modifies: 0, inchanges: lignes.length };
  },
  finir: publierTendances,
};

const moisSuivant = (m: string, n: number): string => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

/** Douze mois entiers, et les douze d'avant quand le fichier remonte assez loin. */
async function publierTendances(client: PrismaClient, ctx: ContexteLot): Promise<void> {
  const source = travail(ctx.lotId);
  const lignes = (await client.indicateurAgrege.findMany({ where: { source }, select: { cle: true, periode: true, valeur: true } })).map((l) => ({ ...l, valeur: Number(l.valeur) }));
  if (lignes.length === 0) return;
  const mois = lignes.map((l) => l.periode).sort();
  // Le dernier mois du fichier est toujours entamé : on s'arrête à celui d'avant.
  const fin = moisSuivant(mois.at(-1)!, -1);
  const debut = moisSuivant(fin, -11);
  const periodes = [{ du: debut, au: fin }, { du: moisSuivant(debut, -12), au: moisSuivant(fin, -12) }].filter((p) => p.du >= mois[0]);
  const publiees = periodes.flatMap(({ du, au }, rang) => {
    const total = new Map<string, number>();
    for (const l of lignes) if (l.periode >= du && l.periode <= au) total.set(l.cle, (total.get(l.cle) ?? 0) + l.valeur);
    const periode = `${du}/${au}`;
    return [...total].filter(([cle, n]) => cle.endsWith("|recus") && n >= EFFECTIF_MINIMUM).flatMap(([cle, recus]) => {
      const domaine = cle.split("|")[0];
      const base = { source: SOURCE_TENDANCES, periode, lotId: ctx.lotId };
      const transmis = total.get(`${domaine}|transmis`) ?? 0;
      const objets = [...total].filter(([c, n]) => c.startsWith(`${domaine}|objet|`) && n >= EFFECTIF_MINIMUM).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
      return [
        { ...base, cle: domaine, valeur: recus, effectif: recus, unite: "signalements" },
        ...(rang === 0 && transmis >= EFFECTIF_MINIMUM ? [{ ...base, cle: `${domaine}|reponse`, valeur: Math.round((1000 * (total.get(`${domaine}|reponses`) ?? 0)) / transmis) / 10, effectif: transmis, unite: "%" }] : []),
        ...(rang === 0 ? objets.map(([c, n]) => ({ ...base, cle: c, valeur: n, effectif: recus, unite: "signalements" })) : []),
      ];
    });
  });
  await client.$transaction([
    client.indicateurAgrege.deleteMany({ where: { OR: [{ source: SOURCE_TENDANCES }, { source: { startsWith: `${SOURCE_TENDANCES}/` } }] } }),
    client.indicateurAgrege.createMany({ data: publiees }),
  ]);
}
