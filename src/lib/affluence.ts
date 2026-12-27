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
 *
 * Encore faut-il entrer. Node n'accepte qu'une connexion par tour de boucle, et
 * un tour qui prépare plusieurs pages dure un quart de seconde sur la petite
 * machine. La foule restait à la porte, où ni la file ni sa limite ne la voient :
 * on y attendait cinquante secondes, la sonde de l'hébergeur avec les autres.
 * Avant de commencer une page, on laisse donc entrer tous ceux qui frappent.
 *
 * Les robots qui ramassent des pages ont leur propre file, avec deux places. Ils
 * prennent tout le temps que les autres laissent, mais ni une personne ni Google
 * n'attendent plus derrière eux.
 */
import { AsyncResource } from "node:async_hooks";
import { Server, type IncomingMessage, type ServerResponse } from "node:http";
import { REESSAYER_APRES_S } from "./indisponibilite";
import { demandeUnePage, reconnaitre } from "./lecteurs";
import { compter } from "./mesure/comptages";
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

/**
 * La porte : une page commence quand plus personne n'attend dehors.
 *
 * Un tour de boucle qui n'a que des connexions à recevoir en prend un dixième de
 * milliseconde ; six cents arrivants sont dedans avant qu'on ait eu le temps de
 * composer trois pages. `patienceMs` borne l'attente si la foule ne tarit pas.
 */
export function porte(patienceMs = 1_000) {
  let entrees = 0;
  let vues = -1;
  let depuis = 0;
  let pretsAPartir: (() => void)[] = [];
  const tour = () => {
    if (entrees !== vues && performance.now() - depuis < patienceMs) { vues = entrees; setImmediate(tour); return; }
    const partent = pretsAPartir;
    pretsAPartir = [];
    for (const commencer of partent) commencer();
  };
  return {
    entrer(): void { entrees++; },
    puis(commencer: () => void): void {
      if (pretsAPartir.push(commencer) > 1) return;
      // Le premier tour regarde toujours dehors, même si rien n'a encore bougé.
      vues = -1;
      depuis = performance.now();
      setImmediate(tour);
    },
  };
}

/** Ce que l'hébergeur demande pour savoir si le site vit, un retrait à appliquer, un fichier tout prêt, les consignes aux robots : jamais d'attente. */
const SANS_ATTENDRE = /^\/(api\/(vivant|interne)(\/|\?|$)|_next\/static\/|robots\.txt(\?|$))/;

const PLEIN = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Un instant</title><body style="font:17px/1.6 system-ui;max-width:34em;margin:15vh auto;padding:0 1.2em"><h1 style="font-size:1.5em">Beaucoup de monde en ce moment</h1><p>Votre page n’a pas pu être préparée. Réessayez dans une minute ou deux.</p>`;
/** 503 : le site est plein. 429 : à ce robot-là, d'aller moins vite. */
function refuser(reponse: ServerResponse, statut: 503 | 429 = 503): void {
  if (reponse.headersSent || reponse.destroyed) return;
  reponse.writeHead(statut, { "content-type": "text/html; charset=utf-8", "retry-after": String(REESSAYER_APRES_S), "cache-control": "no-store" });
  reponse.end(PLEIN);
}

/** Rempli par `publication/memoire-pages.js`, que Next charge à part. */
const memoire = globalThis as unknown as { __pagePrete?: (chemin: string) => boolean; __affluence?: boolean };

const places = (nom: string, defaut: number): number => (/^\s*non\s*$/i.test(process.env[nom] ?? "") ? 0 : Math.floor(reglage(nom, defaut)));
/** Douze pages à la fois : assez pour occuper le processeur pendant que d’autres attendent la base. À vingt-quatre, la sonde de l’hébergeur attendait déjà cinq secondes. `0` retire la file. */
export const pagesALaFois = (): number => places("PAGES_A_LA_FOIS", 12);
/** Deux pour les robots : assez pour que l'un calcule pendant que l'autre attend la base. `0` les remet avec tout le monde. */
export const pagesAuxRobots = (): number => places("PAGES_ROBOTS", 2);

/** À appeler une fois, au démarrage du serveur. */
export function reglerLesEntrees(aLaFois = pagesALaFois(), limites = LIMITES, auxRobots = pagesAuxRobots()): void {
  if (memoire.__affluence || aLaFois < 1) return;
  memoire.__affluence = true;
  const pretes = guichet({ places: aLaFois, ...limites });
  const aPreparer = guichet({ places: aLaFois, ...limites });
  const robots = auxRobots > 0 ? guichet({ places: auxRobots, ...limites }) : null;
  const lecteurDe = reconnaitre();
  const entree = porte();
  const emettre = Server.prototype.emit as (this: Server, evenement: string | symbol, ...suite: unknown[]) => boolean;
  Server.prototype.emit = function (this: Server, evenement: string | symbol, ...suite: unknown[]): boolean {
    if (evenement === "connection") entree.entrer();
    const [demande, reponse] = suite as [IncomingMessage, ServerResponse];
    const adresse = evenement === "request" ? demande.url ?? "" : null;
    if (adresse === null || SANS_ATTENDRE.test(adresse)) return emettre.call(this, evenement, ...suite);
    // Son tour vient quand une autre finit. Sans cela, elle hériterait de ce que Next retient de l'autre demande.
    const commencer = AsyncResource.bind(() => { emettre.call(this, evenement, ...suite); });
    const lecteur = robots ? lecteurDe(demande) : "visiteur";
    if (robots && demandeUnePage(demande)) compter({ nom: "lecteur", famille: lecteur, detail: "" });
    const patient = lecteur === "robot" || lecteur === "presse";
    const file = memoire.__pagePrete?.(adresse.split("?", 1)[0]) ? pretes : patient && robots ? robots : aPreparer;
    // Parti pendant qu'on lui ouvrait : rien à préparer.
    file.entrer(reponse, () => entree.puis(() => { if (!reponse.destroyed) commencer(); }), () => refuser(reponse, patient ? 429 : 503));
    return true;
  };
}
