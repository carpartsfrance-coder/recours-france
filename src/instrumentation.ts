/** Lancé une fois au démarrage du serveur. Voir `lib/indisponibilite.ts`, `lib/affluence.ts` et `lib/mesure/comptages.ts`. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installerReponse503 } = await import("./lib/indisponibilite");
  installerReponse503();
  const { reglerLesEntrees } = await import("./lib/affluence");
  reglerLesEntrees();
  const { allumee } = await import("./lib/options");
  if (!allumee("COMPTAGES")) return;
  const [{ observerLeServeur }, { prisma }] = await Promise.all([import("./lib/mesure/comptages"), import("./lib/db")]);
  observerLeServeur(() => prisma);
}
