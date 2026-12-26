import { PrismaClient } from "@prisma/client";
import { attendreLaBase, borner, entendreLaBase, estConnexionPerimee, estPanneBase, estTropLong, signalerPanne } from "./indisponibilite";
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

/**
 * Le silence au bout duquel la base passe pour muette. Dans le site, une seconde
 * de plus que la requête la plus longue. Dans une tâche de fond, une heure :
 * aucune requête ne dure autant, et sans cela une nuit resterait pendue.
 */
const SILENCE_MS = DELAI_MAX_MS ? DELAI_MAX_MS + 1_000 : 60 * 60_000;
/** Dix secondes pour obtenir une connexion, quinze pour la réponse : au-delà, Prisma lui-même a oublié cette requête. */
const AU_PLUS_MS = DELAI_MAX_MS ? DELAI_MAX_MS + 18_000 : Infinity;

/** Un seul client pour tout le programme : Next charge ce module en plusieurs exemplaires, et chacun ouvrait ses propres connexions. */
const partage = globalThis as unknown as { __clientDeLaBase?: PrismaClient };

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
  const surveille = brut.$extends({
    query: {
      async $allOperations({ operation, args, query }) {
        const debut = performance.now();
        for (let essai = 0; ; essai++) {
          try {
            const reponse = await patienter(surveille, Promise.resolve(query(args)));
            entendreLaBase();
            return reponse;
          } catch (e) {
            if (!estPanneBase(e) || estTropLong(e)) entendreLaBase();
            // Une base qui se tait ferme aussi ses connexions, mais une par une et au bout du délai.
            const vite = !DELAI_MAX_MS || performance.now() - debut < DELAI_MAX_MS;
            if (vite && essai < CONNEXIONS_PERIMEES_MAX && estConnexionPerimee(e) && LECTURES.test(operation)) continue;
            if (estPanneBase(e)) signalerPanne();
            throw e;
          }
        }
      },
    },
  }) as unknown as PrismaClient;
  return surveille;
}

const patienter = <T>(c: PrismaClient, promesse: Promise<T>, enPlusMs = 0): Promise<T> =>
  attendreLaBase(promesse, { silenceMs: SILENCE_MS + enPlusMs, auPlusMs: AU_PLUS_MS + enPlusMs, renoncer: () => remplacer(c) });

/**
 * Une connexion muette reste prise pour toujours dans le client qui l'a ouverte.
 * On en prend un neuf : ses connexions sont neuves aussi. L'ancien finit ce qu'il
 * peut encore finir, puis s'en va.
 */
function remplacer(muet: PrismaClient): void {
  if (partage.__clientDeLaBase !== muet) return;
  partage.__clientDeLaBase = undefined;
  muet.$disconnect().catch(() => {});
}

/**
 * Après un redémarrage de la base, chaque connexion gardée ouverte est morte et
 * ne s'en aperçoit qu'en servant : autant de visiteurs recevaient une erreur
 * qu'il y avait de connexions. Une lecture se rejoue donc sur la suivante. Une
 * écriture, jamais : on ignore si elle est passée.
 */
const LECTURES = /^(find|count|aggregate|groupBy|\$queryRaw)/;
const CONNEXIONS_PERIMEES_MAX = 20;

const enService = (): PrismaClient => (partage.__clientDeLaBase ??= client());

/** Le client en service, quel qu'il soit : le reste du code le garde sans savoir qu'il peut être remplacé. */
export const prisma = new Proxy({} as PrismaClient, {
  get(_, nom) {
    const c = enService();
    // Une transaction se referme par la connexion qui l'a ouverte. Si elle s'est tue, il faut aussi renoncer à la refermer.
    if (nom === "$transaction") {
      const ouvrir = c.$transaction.bind(c) as (quoi: unknown, options?: { maxWait?: number; timeout?: number }) => Promise<unknown>;
      return (quoi: unknown, options?: { maxWait?: number; timeout?: number }) => patienter(c, ouvrir(quoi, options), (options?.maxWait ?? 10_000) + (options?.timeout ?? 5_000));
    }
    const v: unknown = Reflect.get(c, nom);
    return typeof v === "function" ? v.bind(c) : v;
  },
  has: (_, nom) => nom in enService(),
});
