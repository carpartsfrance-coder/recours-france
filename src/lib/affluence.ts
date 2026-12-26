/**
 * Un jour d'affluence, les visiteurs attendent à l'entrée, pas dans la mémoire.
 *
 * Next commence toutes les pages qu'on lui demande, sans limite. Six cents à la
 * fois remplissaient une machine de 512 Mo : elle arrêtait le site, et tout le
 * monde recevait une erreur (mesuré, avec l'ancien site comme avec celui-ci). Un
 * robot pressé y suffit.
 *
 * Quelques pages se préparent donc à la fois, et les autres attendent leur tour.
 * On n'y perd rien : le processeur n'en calcule qu'une à chaque instant, et la
 * sonde de l'hébergeur n'est plus noyée dans la foule.
 *
 * Deux files. Une page gardée en mémoire ne patiente pas derrière celles qu'il
 * faut composer, encore moins derrière celles qu'une base en panne retient.
 */
import { AsyncResource } from "node:async_hooks";
import { Server, type IncomingMessage, type ServerResponse } from "node:http";
import { REESSAYER_APRES_S } from "./indisponibilite";
import { reglage } from "./options";

export type Limites = {
  /** Pages en préparation à la fois. */
  places: number;
  /** Une page plus longue que cela attend la base, elle ne calcule plus : elle rend sa place. Aucune place ne peut donc se perdre. */
  occupationMs: number;
  /** Au-delà, on dit de repasser plutôt que de faire attendre encore. */
  attenteMs: number;
  longueur: number;
};
export const LIMITES: Omit<Limites, "places"> = { occupationMs: 4_000, attenteMs: 30_000, longueur: 1_000 };

/** Un guichet : `commencer` est appelé tout de suite, à son tour, ou jamais si le visiteur est parti entre-temps. */
export function guichet({ places, occupationMs, attenteMs, longueur }: Limites) {
  let occupees = 0;
  const file = new Set<{ servir: () => void }>();
  const servir = (reponse: ServerResponse, commencer: () => void) => {
    occupees++;
    let rendue = false;
    const rendre = () => {
      if (rendue) return;
      rendue = true;
      clearTimeout(limite);
      occupees--;
      const [suivant] = file;
      if (suivant && occupees < places) suivant.servir();
    };
    const limite = setTimeout(rendre, occupationMs);
    reponse.once("finish", rendre).once("close", rendre);
    commencer();
  };
  return {
    entrer(reponse: ServerResponse, commencer: () => void, refuser: () => void): void {
      if (occupees < places) return servir(reponse, commencer);
      if (file.size >= longueur) return refuser();
      const quitter = () => { clearTimeout(limite); file.delete(place); reponse.off("close", quitter); };
      const place = { servir: () => { quitter(); servir(reponse, commencer); } };
      const limite = setTimeout(() => { quitter(); refuser(); }, attenteMs);
      file.add(place);
      reponse.once("close", quitter);
    },
    etat: () => ({ occupees, attendent: file.size }),
  };
}

/** Ce que l'hébergeur demande pour savoir si le site vit, un retrait à appliquer, un fichier tout prêt : jamais d'attente. */
const SANS_ATTENDRE = /^\/(api\/(vivant|interne)(\/|\?|$)|_next\/static\/)/;

const PLEIN = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Un instant</title><body style="font:17px/1.6 system-ui;max-width:34em;margin:15vh auto;padding:0 1.2em"><h1 style="font-size:1.5em">Beaucoup de monde en ce moment</h1><p>Votre page n’a pas pu être préparée. Réessayez dans une minute ou deux.</p>`;
function refuser(reponse: ServerResponse): void {
  if (reponse.headersSent || reponse.destroyed) return;
  reponse.writeHead(503, { "content-type": "text/html; charset=utf-8", "retry-after": String(REESSAYER_APRES_S), "cache-control": "no-store" });
  reponse.end(PLEIN);
}

/** Rempli par `publication/memoire-pages.js`, que Next charge à part. */
const memoire = globalThis as unknown as { __pagePrete?: (chemin: string) => boolean; __affluence?: boolean };

/** Douze pages à la fois : assez pour occuper le processeur pendant que d’autres attendent la base. À vingt-quatre, la sonde de l’hébergeur attendait déjà cinq secondes. `0` retire la file. */
export const pagesALaFois = (): number => (/^\s*non\s*$/i.test(process.env.PAGES_A_LA_FOIS ?? "") ? 0 : Math.floor(reglage("PAGES_A_LA_FOIS", 12)));

/** À appeler une fois, au démarrage du serveur. */
export function reglerLesEntrees(places = pagesALaFois(), limites = LIMITES): void {
  if (memoire.__affluence || places < 1) return;
  memoire.__affluence = true;
  const pretes = guichet({ places, ...limites });
  const aPreparer = guichet({ places, ...limites });
  const emettre = Server.prototype.emit as (this: Server, evenement: string | symbol, ...suite: unknown[]) => boolean;
  Server.prototype.emit = function (this: Server, evenement: string | symbol, ...suite: unknown[]): boolean {
    const [demande, reponse] = suite as [IncomingMessage, ServerResponse];
    const adresse = evenement === "request" ? demande.url ?? "" : null;
    if (adresse === null || SANS_ATTENDRE.test(adresse)) return emettre.call(this, evenement, ...suite);
    // Son tour vient quand une autre finit. Sans cela, elle hériterait de ce que Next retient de l'autre demande.
    const commencer = AsyncResource.bind(() => { emettre.call(this, evenement, ...suite); });
    const file = memoire.__pagePrete?.(adresse.split("?", 1)[0]) ? pretes : aPreparer;
    file.entrer(reponse, commencer, () => refuser(reponse));
    return true;
  };
}
