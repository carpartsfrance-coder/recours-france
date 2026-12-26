import { ADRESSE } from "@/lib/adresse";
import { prisma } from "@/lib/db";
import { arreterSuivis } from "@/lib/suivis";

/**
 * Le bouton « Se désabonner » des messageries (RFC 8058).
 *
 * La messagerie envoie elle-même un POST, sans ouvrir de page : la réponse est
 * directe, jamais une redirection. Le courriel réunit plusieurs entreprises, le
 * bouton les arrête donc toutes.
 */
export const dynamic = "force-dynamic";

type Contexte = { params: Promise<{ jeton: string }> };
const ENTETES = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" };

export async function POST(_requete: Request, { params }: Contexte) {
  await arreterSuivis(prisma, (await params).jeton, "tout");
  // La même réponse pour un lien inconnu : elle ne dit pas qui est inscrit.
  return new Response("Suivi arrêté.", { headers: ENTETES });
}

/** Une messagerie plus ancienne ouvre l'adresse dans le navigateur : la page prend le relais, sans rien effacer d'ici là. */
export async function GET(_requete: Request, { params }: Contexte) {
  const jeton = encodeURIComponent((await params).jeton);
  return new Response(null, { status: 303, headers: { ...ENTETES, Location: `${ADRESSE}/ne-plus-suivre/${jeton}?tout=oui` } });
}
