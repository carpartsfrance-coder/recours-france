/**
 * Qui a le droit d'écrire, et où.
 *
 * Une base locale est libre. Une autre base demande un accord explicite, posé
 * dans l'environnement de la machine qui exécute la tâche et jamais dans une
 * ligne de commande que l'on recopie. Sans lui, seule la simulation est permise.
 */
const LOCAUX = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function baseLocale(url = process.env.DATABASE_URL): boolean {
  if (!url) throw new Error("DATABASE_URL absente.");
  return LOCAUX.has(new URL(url).hostname);
}

export function autoriserEcriture(simulation: boolean): void {
  if (simulation || baseLocale() || process.env.COLLECTE_ECRITURE === "oui") return;
  const { hostname } = new URL(process.env.DATABASE_URL!);
  throw new Error(`Écriture refusée sur « ${hostname} » : ajoutez --simulation, ou posez COLLECTE_ECRITURE=oui sur la machine qui exécute la tâche.`);
}

export function options(args = process.argv.slice(2)): { libres: string[]; o: Record<string, string | true> } {
  const libres: string[] = [];
  const o: Record<string, string | true> = {};
  for (const a of args) {
    const m = a.match(/^--([a-zéè0-9-]+)(?:=(.*))?$/i);
    if (m) o[m[1]] = m[2] ?? true;
    else libres.push(a);
  }
  return { libres, o };
}

export const nombre = (n: number | null | undefined): string => (n ?? 0).toLocaleString("fr-FR");
export const duree = (ms: number | null | undefined): string => {
  const s = Math.round((ms ?? 0) / 1000);
  return s < 60 ? `${((ms ?? 0) / 1000).toFixed(1).replace(".", ",")} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
