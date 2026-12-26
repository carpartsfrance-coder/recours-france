/**
 * Tant de demandes par minute et par visiteur, pas plus.
 *
 * Tenu en mémoire : un redémarrage remet à zéro, et deux serveurs compteraient
 * chacun de leur côté. C'est assez contre un robot pressé, et rien n'est gardé
 * de l'adresse IP que son empreinte, une minute.
 */
import { empreinteIp } from "./auth";

export function cadence(parMinute: number): (entetes: Pick<Headers, "get">) => boolean {
  const appels = new Map<string, number[]>();
  return (entetes) => {
    const cle = empreinteIp(entetes.get("x-forwarded-for")?.split(",")[0]) ?? "inconnu";
    const maintenant = Date.now();
    const recents = (appels.get(cle) ?? []).filter((t) => maintenant - t < 60_000);
    if (recents.length >= parMinute) return false;
    if (appels.size > 5_000) appels.clear();
    appels.set(cle, [...recents, maintenant]);
    return true;
  };
}
