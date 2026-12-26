/**
 * Ce que la page affiche.
 *
 * Une fiche publiée se lit en une requête. Les autres se composent à la lecture,
 * avec la même fonction : une société dont on ne connaît que l'identité a donc
 * sa page, sans occuper la base. Un retrait est vérifié à chaque lecture : il
 * s'applique avant même que la fiche soit reconstruite.
 *
 * Une fiche entre sur Google par une publication, jamais au hasard d'une
 * lecture. Le plan de site, les listes et la page disent ainsi la même chose, et
 * une publication annulée emporte vraiment les fiches qu'elle avait ajoutées.
 */
import { versJour } from "../dates";
import type { Client } from "../faits/retraits";
import { masquesDe } from "./commun";
import { deciderPublication, selonRegleOrigine, type Decision } from "./decider";
import { composer, contexteCourant, precedentes, type TypeSuivi } from "./reconstruire";
import { FORME, type ContenuBoutique, type ContenuEntreprise } from "./types";

export type Lecture<C> = {
  contenu: C;
  decision: Pick<Decision, "etat" | "motifs" | "services" | "robots" | "dansPlan" | "modifieeLe" | "version" | "raisons" | "sursisJusquau" | "aEnrichir">;
  /** Donne et reçoit les liens complémentaires. Faux dans deux des groupes d'essai. */
  liee: boolean;
  /** Lue telle que publiée, ou composée à l'instant. */
  origine: "version" | "direct";
};

type Enregistree = {
  etat: "INDEXABLE" | "CONSULTABLE" | "RETIREE"; indexable: boolean; dansPlan: boolean; liee: boolean; motifs: string[]; services: string[]; numero: number; modifieeLe: Date; sursisJusquau: Date | null;
  contenu: ContenuEntreprise | ContenuBoutique | null; raisons: string[] | null; retraits: { cle: string; portee: string; champ: string }[];
};

async function lireVersion(client: Client, type: TypeSuivi, cle: string): Promise<Enregistree | null> {
  const [l] = await client.$queryRawUnsafe<Enregistree[]>(
    `SELECT f.etat::text AS etat, f.indexable, f."dansPlan", f.liee, f.motifs, f.services, f.numero, f."modifieeLe", f."sursisJusquau", v.contenu, v.decision->'raisons' AS raisons,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('cle', r."sujetCle", 'portee', r.portee, 'champ', r.champ)), '[]') FROM "RetraitDiffusion" r
         WHERE r."leveLe" IS NULL AND r."sujetType" IN ('ENTREPRISE', 'BOUTIQUE') AND r."sujetCle" IN (SELECT f.cle UNION ALL SELECT jsonb_array_elements_text(v.contenu->'cites'))) AS retraits
     FROM "FichePublique" f LEFT JOIN "VersionFiche" v ON v.id = f."versionId" WHERE f.type = $1::"TypeFiche" AND f.cle = $2`,
    type, cle,
  );
  return l ?? null;
}

/** La version publiée est-elle encore montrable telle quelle ? */
function valable(l: Enregistree, cle: string): boolean {
  if (!l.contenu || l.contenu.forme !== FORME) return false;
  // La sienne, ou celle d'une société qu'elle cite : une adresse masquée chez la voisine ne change rien ici.
  if (l.retraits.some((r) => r.portee === "FICHE")) return false;
  const siens = l.retraits.filter((r) => r.cle === cle);
  const masques = masquesDe({ adresse: siens.some((r) => r.portee === "ADRESSE"), champs: new Set(siens.filter((r) => r.portee === "CHAMP").map((r) => r.champ)) });
  return masques.join() === (l.contenu.masques ?? []).join();
}

/** Un contact dont la date de contrôle est dépassée n'est plus montré, même si la fiche n'a pas été refaite. */
function auJour<C extends ContenuEntreprise | ContenuBoutique>(c: C, maintenant: Date): C {
  const jour = versJour(maintenant)!;
  return c.contacts.some((x) => x.echeanceLe <= jour) ? { ...c, contacts: c.contacts.filter((x) => x.echeanceLe > jour) } : c;
}

export async function lireFiche(client: Client, type: "ENTREPRISE", cle: string, maintenant?: Date): Promise<Lecture<ContenuEntreprise> | null>;
export async function lireFiche(client: Client, type: "BOUTIQUE", cle: string, maintenant?: Date): Promise<Lecture<ContenuBoutique> | null>;
export async function lireFiche(client: Client, type: TypeSuivi, cle: string, maintenant = new Date()): Promise<Lecture<ContenuEntreprise | ContenuBoutique> | null> {
  const l = await lireVersion(client, type, cle);
  if (l && valable(l, cle)) {
    return {
      contenu: auJour(l.contenu!, maintenant), liee: l.liee, origine: "version",
      decision: { etat: l.etat, motifs: l.motifs, services: l.services as Decision["services"], robots: { index: l.indexable, follow: true }, dansPlan: l.dansPlan, modifieeLe: l.modifieeLe, version: l.numero, raisons: l.raisons ?? [], sursisJusquau: l.sursisJusquau, aEnrichir: false },
    };
  }
  const [fiches, avant, contexte] = await Promise.all([composer(client, type, [cle], maintenant), l ? precedentes(client, type, [cle]) : null, contexteCourant(client, maintenant)]);
  const fiche = fiches.get(cle) ?? null;
  const jugee = deciderPublication(fiche, { ...contexte, precedente: avant?.get(cle) ?? null });
  if (!fiche || jugee.statutHttp !== 200) return null;
  // Déjà proposée, ou montrée par l'ancienne règle : elle garde sa place sans attendre.
  const attend = jugee.robots.index && !(l ? l.indexable : selonRegleOrigine(fiche));
  const decision: Decision = attend ? { ...jugee, etat: "CONSULTABLE", motifs: ["a-publier"], robots: { index: false, follow: true }, dansAnnuaire: false, dansPlan: false, sursisJusquau: null } : jugee;
  return { contenu: fiche.contenu, decision, liee: fiche.liee !== false, origine: "direct" };
}
