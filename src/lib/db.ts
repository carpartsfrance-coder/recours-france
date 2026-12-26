import { PrismaClient } from "@prisma/client";
import { borner, estConnexionPerimee, estPanneBase, signalerPanne } from "./indisponibilite";
import { reglage } from "./options";

/**
 * Toute requête du site est bornée dans le temps.
 *
 * Mesuré en production, une recherche a occupé une connexion trois cents
 * secondes sans jamais répondre, pendant que les autres visiteurs attendaient
 * leur tour sur un pool saturé.
 *
 * Dix secondes : au-delà, la page a de toute façon perdu son lecteur, et mieux
 * vaut une erreur franche qu'une attente sans fin. La limite ne vaut que dans le
 * serveur web : les tâches planifiées ont besoin de longues requêtes.
 */
const DELAI_MAX_MS = process.env.NEXT_RUNTIME ? reglage("DELAI_REQUETE_MS", 10_000) : 0;

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Chaque requête note si la base répond.
 *
 * C'est ce qui permet de distinguer une page fautive (500) d'une base en panne
 * (503) sans l'écrire dans chaque page.
 */
function client(): PrismaClient {
  const url = borner(process.env.DATABASE_URL, DELAI_MAX_MS);
  const brut = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    ...(url ? { datasourceUrl: url } : {}),
    // Un retrait décidé dans l'administration attend son tour comme une page,
    // au lieu d'échouer au bout de deux secondes un jour d'affluence.
    transactionOptions: { maxWait: 10_000 },
  });
  return brut.$extends({
    query: {
      async $allOperations({ operation, args, query }) {
        for (let essai = 0; ; essai++) {
          try {
            return await query(args);
          } catch (e) {
            if (essai < CONNEXIONS_PERIMEES_MAX && estConnexionPerimee(e) && LECTURES.test(operation)) continue;
            if (estPanneBase(e)) signalerPanne();
            throw e;
          }
        }
      },
    },
  }) as unknown as PrismaClient;
}

/**
 * Après un redémarrage de la base, chaque connexion gardée ouverte est morte et
 * ne s'en aperçoit qu'en servant : autant de visiteurs recevaient une erreur
 * qu'il y avait de connexions. Une lecture se rejoue donc sur la suivante. Une
 * écriture, jamais : on ignore si elle est passée.
 */
const LECTURES = /^(find|count|aggregate|groupBy|\$queryRaw)/;
const CONNEXIONS_PERIMEES_MAX = 20;

export const prisma = globalForPrisma.prisma ?? client();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
