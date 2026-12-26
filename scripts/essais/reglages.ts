/**
 * Les essais ne lisent pas les réglages de cet ordinateur.
 *
 * Un fichier .env rempli pour travailler changerait leur résultat : la règle
 * « origine » suffit à faire échouer la démonstration. Pire, un vrai serveur de
 * courriel ferait partir de vrais messages.
 *
 * Chaque réglage nommé dans .env.example est donc posé vide, ce qui vaut
 * « absent » partout dans le code. Ni Prisma ni Next ne remplacent une variable
 * déjà posée, même vide. Ce qui est tapé devant la commande compte toujours ;
 * ce qui dort dans .env, non. Seule l'adresse de la base y est encore lue.
 *
 * À importer en premier : le simple fait de l'importer suffit.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const exemple = readFileSync(path.resolve(__dirname, "../../.env.example"), "utf8");
export const REGLAGES = [...exemple.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]).filter((nom) => nom !== "DATABASE_URL");

for (const nom of REGLAGES) process.env[nom] ??= "";
