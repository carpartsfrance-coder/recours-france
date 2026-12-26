/**
 * Un hasard qu'on peut rejouer.
 *
 * Le tirage d'un essai doit pouvoir être refait à l'identique par quelqu'un qui
 * en doute : même graine, même suite, sur n'importe quelle machine.
 */
import { createHash } from "node:crypto";

export type Hasard = () => number;

/** Suite de nombres entre 0 et 1 (sfc32), amorcée par l'empreinte de la graine. */
export function hasard(graine: string): Hasard {
  const h = createHash("sha256").update(graine).digest();
  let [a, b, c, d] = [0, 4, 8, 12].map((i) => h.readUInt32LE(i) | 0);
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4_294_967_296;
  };
}

export function melanger<T>(liste: readonly T[], alea: Hasard): T[] {
  const l = [...liste];
  for (let i = l.length - 1; i > 0; i--) {
    const j = Math.floor(alea() * (i + 1));
    [l[i], l[j]] = [l[j], l[i]];
  }
  return l;
}

/**
 * `combien` éléments pris à intervalle régulier dans une liste déjà rangée, avec
 * un départ au hasard. Rangée par secteur puis par groupe, la liste donne un
 * échantillon réparti partout, sans choisir personne.
 */
export function prendreParPas<T>(liste: readonly T[], combien: number, alea: Hasard): T[] {
  if (combien >= liste.length) return [...liste];
  if (combien <= 0) return [];
  const pas = liste.length / combien;
  const depart = alea() * pas;
  return Array.from({ length: combien }, (_, i) => liste[Math.floor(depart + i * pas)]);
}
