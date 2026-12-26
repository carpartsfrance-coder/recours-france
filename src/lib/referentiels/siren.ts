/**
 * Lire le numéro écrit sur une facture, et dire s'il désigne le bon vendeur.
 *
 * Tout se passe dans le navigateur : le numéro tapé n'est ni envoyé, ni
 * enregistré, ni écrit dans une adresse. Une faute de frappe est reconnue comme
 * telle, elle ne doit pas faire croire que le vendeur est quelqu'un d'autre.
 */

/** Contrôle de Luhn : écarte un numéro de téléphone, un capital ou une faute de frappe. */
function luhn(chiffres: string): boolean {
  let somme = 0;
  for (let i = 0; i < chiffres.length; i++) {
    const c = Number(chiffres[chiffres.length - 1 - i]) * (i % 2 ? 2 : 1);
    somme += c > 9 ? c - 9 : c;
  }
  return somme % 10 === 0;
}

export const sirenPlausible = (siren: string): boolean => /^\d{9}$/.test(siren) && !/^(\d)\1{8}$/.test(siren) && luhn(siren);

export type SocieteConnue = { siren: string; texte: string };
export type Comparaison =
  | { etat: "vide" | "incomplet" | "invalide" }
  | { etat: "meme"; siren: string }
  | { etat: "connue"; siren: string; texte: string }
  | { etat: "autre"; siren: string };

/** Accepte un SIREN, un SIRET ou un numéro de TVA français, espaces compris. */
export function lireNumero(saisie: string): { etat: "vide" | "incomplet" | "invalide" } | { etat: "lu"; siren: string } {
  const s = saisie.toUpperCase().replace(/[\s.\u00a0\u202f-]/g, "");
  if (!s) return { etat: "vide" };
  const tva = s.match(/^FR[0-9A-Z]{2}(\d{9})$/);
  const chiffres = tva ? tva[1] : s.replace(/^(SIREN|SIRET|RCS|N°|NO)+:?/, "");
  if (!/^\d+$/.test(chiffres)) return { etat: /^FR/.test(s) && s.length < 13 ? "incomplet" : "invalide" };
  if (chiffres.length < 9 || (chiffres.length > 9 && chiffres.length < 14)) return { etat: "incomplet" };
  if (chiffres.length > 14) return { etat: "invalide" };
  const siren = chiffres.slice(0, 9);
  // Les établissements de La Poste ne suivent pas la clé habituelle : seul leur SIREN la respecte.
  const juste = sirenPlausible(siren) && (chiffres.length === 9 || luhn(chiffres) || siren === "356000000");
  return juste ? { etat: "lu", siren } : { etat: "invalide" };
}

export function comparerNumero(saisie: string, siren: string, connues: SocieteConnue[] = []): Comparaison {
  const n = lireNumero(saisie);
  if (n.etat !== "lu") return { etat: n.etat };
  if (n.siren === siren) return { etat: "meme", siren };
  const c = connues.find((x) => x.siren === n.siren);
  return c ? { etat: "connue", ...c } : { etat: "autre", siren: n.siren };
}
