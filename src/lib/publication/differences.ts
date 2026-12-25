/**
 * Ce qui a changé entre deux versions d'une fiche, en lignes lisibles.
 *
 * On compare des phrases, pas des positions : une annonce ajoutée en tête d'un
 * historique donne une ligne en plus, et non un historique entier « modifié ».
 */
import { jourLong } from "../dates";
import { stable } from "./commun";

export type Difference = { bloc: string; moins: string[]; plus: string[] };

const BLOCS: Record<string, string> = {
  nom: "Nom", raisonSociale: "Nom officiel", titre: "Titre dans Google", description: "Description dans Google", reponse: "Réponse immédiate", evenement: "Événement important", contacts: "Contacts", services: "Services du site",
  offre: "Offre", mediateur: "Médiateur", dossiers: "Dossiers", identite: "Identité", sites: "Sites", finances: "Comptes", procedures: "Procédures", chronologie: "Historique", etablissements: "Établissements", qualifications: "Qualifications",
  rappels: "Rappels de produits", decisions: "Décisions de justice", sanctions: "Décisions administratives", questions: "Questions", sources: "Sources", vendeur: "Vendeur", choix: "Vendeurs possibles", precedents: "Anciens vendeurs",
  conditions: "Conditions de vente", regles: "Règles de vente", anciensNoms: "Anciens noms", autresNoms: "Autres noms", successions: "Reprises", relais: "Interlocuteur de la procédure", chemin: "Adresse de la page", enControle: "Messages de contrôle",
};
/** Des clés utiles au programme, muettes pour une personne. */
const MUETTES = new Set(["type", "cle", "famille", "secteur", "preuve"]);

function enTexte(v: unknown): string {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return "";
  if (typeof v === "number") return v.toLocaleString("fr-FR");
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}$/.test(v) ? jourLong(v) : v;
  if (Array.isArray(v)) return v.map(enTexte).filter(Boolean).join(", ");
  return Object.entries(v as object).filter(([k]) => !MUETTES.has(k)).map(([, x]) => enTexte(x)).filter(Boolean).join(" · ");
}

function lignes(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(enTexte).filter(Boolean);
  if (v && typeof v === "object") return Object.entries(v).filter(([k]) => !MUETTES.has(k)).flatMap(([k, x]) => (Array.isArray(x) ? x.map((y) => enTexte(y)).filter(Boolean).map((y) => `${k} : ${y}`) : enTexte(x) ? [`${k} : ${enTexte(x)}`] : []));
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
