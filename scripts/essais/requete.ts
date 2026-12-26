/**
 * Un visiteur, sans serveur : ses témoins de connexion et ses en-têtes.
 *
 * Les actions du tunnel et quelques pages lisent les cookies, que Next ne donne
 * qu'à l'intérieur d'une requête. On lui en ouvre une ici. Ce fichier s'appuie
 * sur des parties internes de Next : si une mise à jour le casse, seuls les
 * essais sont touchés. Il se charge avant tout autre module de Next.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestCookies } from "next/dist/server/web/spec-extension/cookies";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

export type Visiteur = { temoins: RequestCookies; /** Ce que le site a remis à plus tard, une fois la réponse partie. */ ensuite: (() => unknown)[] };

export async function nouveauVisiteur(): Promise<Visiteur> {
  const { RequestCookies } = await import("next/dist/server/web/spec-extension/cookies");
  return { temoins: new RequestCookies(new Headers()), ensuite: [] };
}

export async function enTantQue<T>(v: Visiteur, faire: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
  const travail = { route: "/essai", incrementalCache: {}, afterContext: { after: (t: () => unknown) => { v.ensuite.push(t); } } };
  const requete = { type: "request", phase: "action", cookies: v.temoins, userspaceMutableCookies: v.temoins, headers: new Headers({ "user-agent": "essai" }) };
  return workAsyncStorage.run(travail as never, () => workUnitAsyncStorage.run(requete as never, faire));
}
