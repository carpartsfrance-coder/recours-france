import { prisma } from "@/lib/db";
import { nombreDeTranches } from "@/lib/plan-de-site";
import { ecrireIndex, indexActif } from "@/lib/publication/plan";

/**
 * L'index du plan de site : la seule adresse que robots.txt désigne.
 *
 * Il décrit l'ensemble en ligne, préparé et contrôlé à l'avance. Tant qu'il n'y
 * en a pas, il rend l'ancienne liste de tranches.
 *
 * Produit à l'exécution : pré-rendu pendant la compilation, il réclamait la
 * base là où elle n'existe pas encore, et le déploiement échouait.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const actif = await indexActif(prisma);
  const fichiers = actif?.fichiers ?? Array.from({ length: await nombreDeTranches() }, (_, i) => ({ chemin: `/sitemap/${i}.xml`, modifieLe: null }));
  return new Response(ecrireIndex(fichiers), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=600" } });
}
