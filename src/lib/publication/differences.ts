/**
 * Ce qui a changé entre deux versions d'une fiche, en lignes lisibles.
 *
 * On compare des phrases, pas des positions : une annonce ajoutée en tête d'un
 * historique donne une ligne en plus, et non un historique entier « modifié ».
 */
import { autonomie, etatExercice, nomExercice, taux, type Exercice, type Poste } from "../analyse/finances";
import { jourLong } from "../dates";
import { LIBELLES_CATEGORIE, LIBELLES_DEMANDE, LIBELLES_ETAT_PRO, LIBELLES_STATUT, LIBELLES_VERIFICATION_COURTS } from "../format";
import { stable } from "./commun";
import { SOURCES_DU_LIEN } from "./composer-entreprise";

export type Difference = { bloc: string; moins: string[]; plus: string[] };

const BLOCS: Record<string, string> = {
  nom: "Nom", raisonSociale: "Nom officiel", titre: "Titre dans Google", description: "Description dans Google", reponse: "Réponse immédiate", evenement: "Événement important", contacts: "Contacts", services: "Services du site",
  offre: "Offre", mediateur: "Médiateur", dossiers: "Dossiers", identite: "Identité", sites: "Sites", finances: "Comptes", procedures: "Procédures", chronologie: "Historique", etablissements: "Établissements", qualifications: "Qualifications",
  rappels: "Rappels de produits", decisions: "Décisions de justice", sanctions: "Décisions administratives", questions: "Questions", sources: "Sources", vendeur: "Vendeur", choix: "Vendeurs possibles", precedents: "Anciens vendeurs",
  conditions: "Conditions de vente", regles: "Règles de vente", anciensNoms: "Anciens noms", autresNoms: "Autres noms", successions: "Reprises", relais: "Interlocuteur de la procédure", chemin: "Adresse de la page", enControle: "Messages de contrôle",
  adresse: "Adresse du site", domaine: "Nom de domaine", derniereActivite: "Dernière activité", autreNumero: "Autre numéro à l’Insee", qualificationsAutres: "Qualifications non détaillées", rappelsAutres: "Rappels non détaillés",
};
/** Dans un bloc qui a plusieurs champs, le nom de chacun. */
const CHAMPS: Record<string, string> = {
  total: "Publics", etayes: "Étayés", resolus: "Résolus", sansRetour: "Sans retour", avecPiece: "Avec une pièce", motifs: "Motif", reponse30j: "Réponse en trente jours", solutions: "Avec une solution",
  delaiReponse: "Délai de réponse connu", delaiSolution: "Délai de solution connu", montants: "Montant demandé, au milieu", derniers: "Dossier",
  siren: "SIREN", siretSiege: "SIRET du siège", formeJuridique: "Forme", activite: "Activité", activiteDeclaree: "Activité déclarée", naf: "Code d’activité", naf25: "Code d’activité 2025", adresse: "Adresse", codePostal: "Code postal",
  commune: "Commune", departement: "Département", creeeLe: "Création", cesseeLe: "Cessation", effectif: "Effectif", capital: "Capital", immatriculation: "Immatriculation", tva: "TVA", greffe: "Greffe",
  phrases: "En clair", exercices: "Exercice", consolide: "Comptes du groupe", ouverts: "Ouverts", fermes: "Fermés", liste: "Établissement",
  nom: "Nom", role: "Rôle", source: "Source", siteWeb: "Site", delaiInstruction: "Délai", urlSource: "Lu sur", url: "Adresse", versionDu: "Version du", du: "Depuis le", au: "Jusqu’au",
  qui: "Qui répond", precision: "Précision", titre: "Titre", texte: "Texte", consequence: "Ce que cela change", le: "Date", lien: "Lien",
};
/** Utile au programme, ou déjà dit par un autre champ. */
const MUETTES = new Set(["type", "cle", "famille", "secteur", "preuve"]);
const REDITES = new Set([...MUETTES, "chemin", "phase", "communeSlug", "nomenclature", "categorieJuridique", "devise", "perimetre", "dernier", "dernierChiffre", "evolutions", "marge", "positions", "beneficiaires", "deficitaires"]);
/** Un nombre ou une date seuls ne disent rien. */
const AVEC: Record<string, (x: string) => string> = {
  pourcent: (x) => `${x} %`, sur: (x) => `sur ${x} dossiers`, demandeMedian: (x) => `${x} €`, montant: (x) => `${x} €`, effectif: (x) => `${x} dossiers`, nombre: (x) => `${x} dossiers`, relances: (x) => `relances : ${x}`,
  du: (x) => `depuis le ${x}`, au: (x) => `jusqu’au ${x}`, jusquAu: (x) => `jusqu’au ${x}`, creeLe: (x) => `créé le ${x}`, fermeLe: (x) => `fermé le ${x}`, faitsLe: (x) => `faits du ${x}`, versionDu: (x) => `version du ${x}`,
};
const ROLES = { VENDEUR: "vendeur", EDITEUR: "éditeur du site", EXPLOITANT: "exploitant", FRANCHISE: "franchisé" };
const CODES: Record<string, Record<string, string>> = {
  categorie: LIBELLES_CATEGORIE, motifs: LIBELLES_CATEGORIE, demande: LIBELLES_DEMANDE, etatProfessionnel: LIBELLES_ETAT_PRO, niveau: LIBELLES_VERIFICATION_COURTS, statut: LIBELLES_STATUT, role: ROLES,
  service: { tous: "" }, source: { ...SOURCES_DU_LIEN, SITE: "Mentions du site" }, sens: { repris: "a repris", cede: "a cédé à" },
};
/** Les montants que la page affiche, avec ses mots. */
const POSTES: [Poste, string][] = [["chiffreAffaires", "ventes"], ["resultatNet", "résultat net"], ["tresorerie", "trésorerie"], ["dettesFinancieres", "emprunts"], ["capitauxPropres", "fonds propres"]];
const estExercice = (o: object): o is Exercice => "cloture" in o && "valeurs" in o;

function exercice(e: Exercice): string {
  const part = autonomie(e);
  return [nomExercice(e), etatExercice(e), ...POSTES.map(([p, nom]) => (typeof e.valeurs[p] === "number" ? `${nom} ${e.valeurs[p].toLocaleString("fr-FR")} €` : null)), part === null ? null : `part des fonds propres ${taux(part)}`].filter(Boolean).join(" · ");
}

function enTexte(v: unknown, cle = ""): string {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return "";
  if (typeof v === "number") return v.toLocaleString("fr-FR");
  if (typeof v === "string") return CODES[cle]?.[v] ?? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? jourLong(v) : v);
  if (Array.isArray(v)) return v.map((x) => enTexte(x, cle)).filter(Boolean).join(", ");
  if (estExercice(v)) return exercice(v);
  return Object.entries(v).filter(([k]) => !REDITES.has(k)).map(([k, x]) => { const t = enTexte(x, k); return t && AVEC[k] && typeof x !== "object" ? AVEC[k](t) : t; }).filter(Boolean).join(" · ");
}

function lignes(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => enTexte(x)).filter(Boolean);
  if (v && typeof v === "object") return Object.entries(v).filter(([k]) => !REDITES.has(k)).flatMap(([k, x]) => (Array.isArray(x) ? x : [x]).map((y) => enTexte(y, k)).filter(Boolean).map((y) => `${CHAMPS[k] ?? k} : ${y}${k === "capital" ? " €" : ""}`));
  const t = enTexte(v);
  return t ? [t] : [];
}

const court = (s: string) => (s.length > 260 ? `${s.slice(0, 257)}…` : s);

/** Ce qui bouge chaque jour sans rien changer pour le lecteur (dates de contrôle, fenêtres glissantes) est laissé de côté. */
export function differences(avant: unknown, apres: unknown): Difference[] {
  const [a, b] = [stable(avant ?? {}), stable(apres ?? {})] as Record<string, unknown>[];
  const blocs = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !MUETTES.has(k));
  return blocs.flatMap((k) => {
    const [x, y] = [lignes(a[k]), lignes(b[k])];
    const moins = x.filter((l) => !y.includes(l)).map(court);
    const plus = y.filter((l) => !x.includes(l)).map(court);
    return moins.length || plus.length ? [{ bloc: BLOCS[k] ?? k, moins, plus }] : [];
  });
}
