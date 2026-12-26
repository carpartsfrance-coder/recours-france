/**
 * Éteindre le site sans traîner.
 *
 * L'hébergeur garde ses connexions ouvertes et les réutilise. Le site doit donc
 * les laisser ouvertes plus longtemps que lui (`--keepAliveTimeout`, dans
 * « npm start ») : au bout des cinq secondes habituelles, il pouvait en fermer
 * une à l'instant où une demande y arrivait, et le visiteur recevait une 502.
 *
 * Revers de la médaille : à l'arrêt, Node ferme les connexions qui dorment, puis
 * attend que les autres s'endorment et expirent. Remplacer une version prenait
 * deux minutes (mesuré), et l'hébergeur coupe net au bout de trente secondes. On
 * ferme donc chaque connexion dès que sa réponse est partie.
 */
import { Server } from "node:http";

const pose = globalThis as unknown as { __extinction?: boolean };

/** À appeler une fois, au démarrage du serveur. */
export function eteindreSansTrainer(): void {
  if (pose.__extinction) return;
  pose.__extinction = true;
  const fermer = Server.prototype.close;
  Server.prototype.close = function (this: Server, ...suite: Parameters<typeof fermer>) {
    const veille = setInterval(() => this.closeIdleConnections(), 50);
    this.once("close", () => clearInterval(veille));
    return fermer.apply(this, suite);
  };
}
