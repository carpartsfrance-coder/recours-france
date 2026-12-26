/** Lancé une fois au démarrage du serveur. Voir `lib/indisponibilite.ts`, `lib/redirection.ts`, `lib/affluence.ts`, `lib/extinction.ts` et `lib/mesure/comptages.ts`. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installerReponse503 } = await import("./lib/indisponibilite");
  installerReponse503();
  const { uneSeuleDestination } = await import("./lib/redirection");
  uneSeuleDestination();
  const { reglerLesEntrees } = await import("./lib/affluence");
  reglerLesEntrees();
  const { eteindreSansTrainer } = await import("./lib/extinction");
  eteindreSansTrainer();
  const { allumee } = await import("./lib/options");
  if (!allumee("COMPTAGES")) return;
  const [{ observerLeServeur }, { prisma }] = await Promise.all([import("./lib/mesure/comptages"), import("./lib/db")]);
  observerLeServeur(() => prisma);
}
