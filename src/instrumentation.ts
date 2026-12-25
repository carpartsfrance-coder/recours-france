/** Lancé une fois au démarrage du serveur. Voir `lib/indisponibilite.ts`. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installerReponse503 } = await import("./lib/indisponibilite");
  installerReponse503();
}
