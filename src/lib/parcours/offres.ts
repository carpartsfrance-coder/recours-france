/**
 * Ce que vend un site, dans les mots du client.
 *
 * Liste fermée : le robot compte ces mots sur les pages publiques d'un site et
 * retient le plus présent. « Je n'ai pas reçu mes pneus » parle à quelqu'un ;
 * « Commande non reçue » parle à une administration. Un produit absent de la
 * liste retombe sur « ma commande », qui n'est jamais faux.
 */
export type Offre = { cle: string; motif: RegExp; mien: string; le: string; pluriel: boolean; feminin?: boolean };

export const OFFRES: Offre[] = [
  { cle: "pneus", motif: /\bpneus?\b/gi, mien: "mes pneus", le: "les pneus", pluriel: true },
  { cle: "pieces-auto", motif: /\bpi[eè]ces? (?:auto|automobiles?|d[ée]tach[ée]es)\b/gi, mien: "ma pièce", le: "la pièce", pluriel: false, feminin: true },
  { cle: "meubles", motif: /\b(?:meubles?|canap[ée]s?|mobilier)\b/gi, mien: "mon meuble", le: "le meuble", pluriel: false },
  { cle: "literie", motif: /\b(?:matelas|sommiers?|literie)\b/gi, mien: "mon matelas", le: "le matelas", pluriel: false },
  { cle: "electromenager", motif: /\b(?:[ée]lectrom[ée]nager|lave-linge|lave-vaisselle|r[ée]frig[ée]rateurs?)\b/gi, mien: "mon appareil", le: "l’appareil", pluriel: false },
  { cle: "telephonie", motif: /\b(?:smartphones?|t[ée]l[ée]phones? (?:portables?|mobiles?|reconditionn[ée]s?))\b/gi, mien: "mon téléphone", le: "le téléphone", pluriel: false },
  { cle: "vetements", motif: /\b(?:v[êe]tements?|pr[êe]t-[àa]-porter|robes?|pantalons?)\b/gi, mien: "mes vêtements", le: "les vêtements", pluriel: true },
  { cle: "chaussures", motif: /\b(?:chaussures?|baskets|sneakers)\b/gi, mien: "mes chaussures", le: "les chaussures", pluriel: true, feminin: true },
  { cle: "livres", motif: /\b(?:livres?|librairie|manuels)\b/gi, mien: "mes livres", le: "les livres", pluriel: true },
  { cle: "fleurs", motif: /\b(?:fleurs?|bouquets?|fleuristes?)\b/gi, mien: "mon bouquet", le: "le bouquet", pluriel: false },
  { cle: "billets", motif: /\b(?:billets?|billetterie|concerts?|spectacles?)\b/gi, mien: "mes billets", le: "les billets", pluriel: true },
  { cle: "lunettes", motif: /\b(?:lunettes|lentilles de contact|opticiens?)\b/gi, mien: "mes lunettes", le: "les lunettes", pluriel: true, feminin: true },
  { cle: "velos", motif: /\b(?:v[ée]los?|trottinettes?)\b/gi, mien: "mon vélo", le: "le vélo", pluriel: false },
];

export const offreParCle = (cle: string | null | undefined): Offre | null => OFFRES.find((o) => o.cle === cle) ?? null;

/**
 * Le produit dominant d'un texte, ou rien.
 *
 * Il faut au moins trois occurrences et une nette avance : un généraliste qui
 * vend de tout n'a pas de produit dominant, et c'est la bonne réponse.
 */
export function offreDominante(texte: string): { cle: string; occurrences: number } | null {
  const comptes = OFFRES.map((o) => ({ cle: o.cle, occurrences: (texte.match(o.motif) ?? []).length })).sort((a, b) => b.occurrences - a.occurrences);
  const [premier, second] = comptes;
  return premier.occurrences >= 3 && premier.occurrences >= second.occurrences * 2 ? premier : null;
}
