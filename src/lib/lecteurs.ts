/**
 * Qui lit le site : une personne, un moteur de recherche, ou un robot qui
 * ramasse des pages pour son propre compte ?
 *
 * Le 27 décembre 2026, soixante mille pages partaient chaque heure, presque
 * toutes vers des robots. Google en lisait une trentaine et attendait derrière
 * eux, comme les visiteurs. Personne n'est refusé ici : on décide seulement qui
 * passe en premier (`lib/affluence.ts`) et ce que dit robots.txt.
 *
 * Un robot qui ne se présente pas se reconnaît à son allure. Son adresse est
 * comptée en mémoire, une minute ou deux, jamais écrite ni affichée.
 */
import type { IncomingMessage } from "node:http";
import { adresseDuLecteur } from "./mesure/comptages";

export type Lecteur = "visiteur" | "moteur" | "robot" | "presse";

/** Les moteurs de recherche, sous le nom qu'ils cherchent dans robots.txt. */
export const MOTEURS = ["Googlebot", "Bingbot", "Applebot", "DuckDuckBot", "Qwantbot", "YandexBot", "SeznamBot"] as const;
const MOTEUR = new RegExp(`${MOTEURS.join("|")}|Google-InspectionTool|AdsBot-Google|BingPreview|Qwantify`, "i");
/** Quelqu'un attend la réponse : l'aperçu d'un lien partagé, ou un assistant qui lit une page à sa demande (« ChatGPT-User »). */
const POUR_QUELQU_UN = /-User\b|facebookexternalhit|Twitterbot|LinkedInBot|WhatsApp|TelegramBot|Slackbot|Discordbot/i;
/** « Cubot » est une marque de téléphones. */
const ROBOT = /(?<!cu)bot\b|crawl|spider|scrap|externalagent|webindexer|headless|python|curl\/|wget|okhttp|go-http|libwww|java\//i;

/** Une page, au sens du visiteur : ni ce que le navigateur va chercher d'avance, ni un fichier, ni un appel de l'application. */
export function demandeUnePage(d: Pick<IncomingMessage, "method" | "url" | "headers">): boolean {
  if ((d.method !== "GET" && d.method !== "HEAD") || d.headers.rsc !== undefined || d.headers["next-router-prefetch"] !== undefined) return false;
  const chemin = (d.url ?? "").split("?", 1)[0];
  return !/^\/(_next|api)(\/|$)/.test(chemin) && !/\.[a-z0-9]{2,5}$/i.test(chemin);
}

/** Vrai quand une adresse a demandé plus de `parMinute` pages dans la minute en cours ou la précédente. */
export function allure(parMinute: number, maintenant: () => number = Date.now, adressesMax = 5_000) {
  let minute = -1;
  let avant = new Map<string, number>();
  let ici = new Map<string, number>();
  return (adresse: string): boolean => {
    const m = Math.floor(maintenant() / 60_000);
    if (m !== minute) { avant = m === minute + 1 ? ici : new Map(); ici = new Map(); minute = m; }
    const n = (ici.get(adresse) ?? 0) + 1;
    if (n > 1 || ici.size < adressesMax) ici.set(adresse, n);
    return n > parMinute || (avant.get(adresse) ?? 0) > parMinute;
  };
}

/** Une page par seconde pendant une minute entière : personne ne lit à cette vitesse, même à plusieurs derrière la même connexion. */
export const PAGES_PAR_MINUTE = 60;

export function reconnaitre(pressee = allure(PAGES_PAR_MINUTE)): (d: Pick<IncomingMessage, "method" | "url" | "headers">) => Lecteur {
  return (d) => {
    const nom = String(d.headers["user-agent"] ?? "");
    if (MOTEUR.test(nom)) return "moteur";
    if (!POUR_QUELQU_UN.test(nom) && ROBOT.test(nom)) return "robot";
    const adresse = adresseDuLecteur(d.headers);
    return adresse && demandeUnePage(d) && pressee(adresse) ? "presse" : "visiteur";
  };
}
