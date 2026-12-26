import { PrismaClient } from "@prisma/client";
import { estConnexionPerimee, estPanneBase, signalerPanne, signalerReprise } from "./indisponibilite";
import { reglage } from "./options";

/**
 * Toute requête est bornée dans le temps.
 *
 * Sans limite, une requête mal servie ne ralentit pas la page : elle la bloque.
 * Mesuré en production, une recherche a occupé une connexion trois cents
 * secondes sans jamais répondre, pendant que les autres visiteurs attendaient
 * leur tour sur un pool saturé.
 *
 * Dix secondes : au-delà, la page a de toute façon perdu son lecteur, et mieux
 * vaut une erreur franche qu'une attente sans fin. La limite ne vaut que dans le
 * serveur web : les tâches planifiées ont besoin de longues requêtes.
 *
 * Cette limite était écrite mais jamais transmise au client : aucune requête
 * n'était bornée.
 */
const DELAI_MAX_MS = process.env.NEXT_RUNTIME ? reglage("DELAI_REQUETE_MS", 10_000) : 0;

function avecDelai(url: string | undefined): string | undefined {
  if (!url || DELAI_MAX_MS <= 0) return url;
  try {
    const u = new URL(url);
    // `options` est transmis tel quel au serveur ; on ne l'écrase pas s'il
    // porte déjà un réglage voulu.
    if (!u.searchParams.has("options")) {
      u.searchParams.set("options", `-c statement_timeout=${DELAI_MAX_MS}`);
    }
    return u.toString();
  } catch {
    return url;
  }
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Chaque requête note si la base répond.
 *
 * C'est ce qui permet de distinguer une page fautive (500) d'une base en panne
 * (503) sans l'écrire dans chaque page.
 */
function client(): PrismaClient {
  const url = avecDelai(process.env.DATABASE_URL);
  const brut = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    ...(url ? { datasourceUrl: url } : {}),
  });
  return brut.$extends({
    query: {
      async $allOperations({ operation, args, query }) {
        for (let essai = 0; ; essai++) {
          try {
            const resultat = await query(args);
            signalerReprise();
            return resultat;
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
