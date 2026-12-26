/**
 * Un calcul qui ne peut pas durer toute la nuit.
 *
 * Une page de quatre mégaoctets suffit à occuper un analyseur pendant des
 * heures : quatre cent mille titres emboîtés l'obligent à relire la page entière
 * à chacun. Pendant ce temps, plus rien d'autre ne tourne dans le programme. Node
 * sait interrompre un calcul où qu'il en soit : la page est alors abandonnée, et
 * la visite continue.
 */
import vm from "node:vm";

/**
 * Le double de ce que demande, dans une machine de 512 Mo et un demi-processeur, la
 * plus lourde des pages acceptées : quatre mégaoctets de vrai texte, six secondes.
 * Une page normale ne doit pas être perdue parce que la machine est lente ou occupée.
 */
export const CALCUL_MS = 12_000;

/** Lancée par un calcul qui se sait déjà hors de proportion. */
export class TropComplexe extends Error {}

const appel = new vm.Script("travail()");
let contexte: vm.Context | undefined;

/**
 * Fait le travail, ou rend `null` s'il était trop long ou trop lourd. Aucun code
 * extérieur n'est exécuté : seul le chronomètre de ce module de Node sert ici.
 */
export function chronometrer<T>(travail: () => T, ms = CALCUL_MS): T | null {
  contexte ??= vm.createContext({});
  let rendu: T | null = null;
  contexte.travail = () => { rendu = travail(); };
  try {
    appel.runInContext(contexte, { timeout: ms });
    return rendu;
  } catch (e) {
    if (e instanceof TropComplexe || (e as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null;
    throw e;
  } finally {
    // Sinon la page resterait en mémoire jusqu'à la suivante.
    contexte.travail = undefined;
  }
}
