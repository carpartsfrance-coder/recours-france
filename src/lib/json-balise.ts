/**
 * Du JSON que l'on peut poser dans une page.
 *
 * Une raison sociale ou un texte relevé sur un site peut contenir
 * « </script> ». Écrit tel quel, il fermerait la balise et le reste serait
 * exécuté. Les caractères sensibles sont donc remplacés par leur code, ce que
 * tout lecteur de JSON comprend.
 */
const CODES: Record<string, string> = { "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" };

export const jsonPourBalise = (donnees: unknown): string => JSON.stringify(donnees).replace(/[<>&\u2028\u2029]/g, (c) => CODES[c]);
