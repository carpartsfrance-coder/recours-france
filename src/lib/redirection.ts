/**
 * Une redirection ne donne qu'une destination.
 *
 * Quand une ancienne adresse de fiche est ouverte pour la première fois, Next
 * écrit l'en-tête « Location » deux fois : en composant la page, puis en la
 * relisant pour l'envoyer (constaté sur la version 16.4.6). Un navigateur s'en
 * accommode. Un programme qui colle les deux valeurs, comme `fetch` de Node,
 * demande une adresse qui n'existe pas et reçoit une 404. Un moteur ne repassant
 * souvent qu'une fois sur une ancienne adresse, c'est cette fois-là qui compte.
 */
import { ServerResponse } from "node:http";

const pose = globalThis as unknown as { __redirection?: boolean };

/** À appeler une fois, au démarrage du serveur. */
export function uneSeuleDestination(): void {
  if (pose.__redirection) return;
  pose.__redirection = true;
  const ecrire = ServerResponse.prototype.writeHead as (...a: unknown[]) => ServerResponse;
  ServerResponse.prototype.writeHead = function (this: ServerResponse, ...suite: unknown[]) {
    const destinations = this.getHeader("location");
    if (Array.isArray(destinations) && !this.headersSent) this.setHeader("location", destinations[0]);
    return ecrire.apply(this, suite);
  } as typeof ServerResponse.prototype.writeHead;
}
