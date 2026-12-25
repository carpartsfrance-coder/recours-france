/**
 * Les quatre groupes de l'essai (docs/seo/PROTOCOLE.md).
 *
 * A garde le service corrigé, B reçoit les nouvelles données, C les liens entre
 * fiches, D les deux. Hors essai, une fiche a tout. Le groupe est figé en base
 * avant le départ : il ne dépend ni du visiteur, ni du robot qui passe, et
 * n'apparaît nulle part sur la page.
 */
import type { Client } from "../faits/retraits";
import { empreinteDe } from "./commun";
import { titrer as titrerBoutique } from "./composer-boutique";
import { titrer as titrerEntreprise } from "./composer-entreprise";
import type { FicheComposee } from "./types";

export type Variante = { enrichie: boolean; liee: boolean };
export const COMPLETE: Variante = { enrichie: true, liee: true };
const GROUPES: Record<string, Variante> = { A: { enrichie: false, liee: false }, B: { enrichie: true, liee: false }, C: { enrichie: false, liee: true }, D: COMPLETE };

export const essaiActif = (): string | null => process.env.ESSAI_EN_COURS?.trim() || null;

export async function variantesDe(client: Client, type: "ENTREPRISE" | "BOUTIQUE", cles: string[], essai = essaiActif()): Promise<Map<string, Variante>> {
  if (!essai || cles.length === 0) return new Map();
  const lignes = await client.affectationEssai.findMany({ where: { essai, type, cle: { in: cles } }, select: { cle: true, groupe: true } });
  return new Map(lignes.map((l) => [l.cle, GROUPES[l.groupe] ?? COMPLETE]));
}

/**
 * La fiche du groupe témoin : identité, événements, comptes et dossiers
 * corrigés, sans les blocs ajoutés. Rien de faux n'y est maintenu, et un rappel
 * de produit dangereux ne se cache à personne pour une mesure.
 */
export function selonVariante(f: FicheComposee, v: Variante): FicheComposee {
  if (v.enrichie) return f;
  const c = f.contenu;
  const nu = c.type === "ENTREPRISE"
    ? { ...c, contacts: [], services: [], offre: null, qualifications: [], qualificationsAutres: 0, finances: c.finances && { ...c.finances, positions: [] }, questions: [], anciensNoms: [],
        identite: { ...c.identite, activiteDeclaree: null, immatriculation: null, capitalVariable: false }, chronologie: c.chronologie.filter((e) => e.famille !== "registre"), reponse: c.reponse.filter((r) => ["dossiers", "comptes", "depot", "anciennete", "etablissements"].includes(r.cle)) }
    : { ...c, contacts: [], services: [], offre: null, regles: [], conditions: null, questions: [], reponse: c.reponse.filter((r) => ["vendeur", "choix", "piste", "dossiers"].includes(r.cle)) };
  const contenu = { ...nu, ...(nu.type === "ENTREPRISE" ? titrerEntreprise(nu) : titrerBoutique(nu)) };
  return { ...f, contenu, empreinte: empreinteDe(contenu) };
}
