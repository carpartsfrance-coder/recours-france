import { NextResponse } from "next/server";
import { absolu } from "@/lib/adresse";
import { prisma } from "@/lib/db";
import { adressesDeTranche } from "@/lib/plan-de-site";
import { ecrireFichier, indexActif } from "@/lib/publication/plan";

/**
 * Les anciennes tranches numérotées, que Google connaît encore.
 *
 * Quand le nouvel ensemble est en ligne, elles renvoient toutes vers l'index :
 * leurs numéros ne désignent plus rien. Sinon elles répondent comme avant.
 */
export const dynamic = "force-dynamic";

export async function GET(_requete: Request, { params }: { params: Promise<{ tranche: string }> }) {
  const m = (await params).tranche.match(/^(\d{1,4})\.xml$/);
  if (m && (await indexActif(prisma))) return NextResponse.redirect(absolu("/sitemap-index.xml"), 308);
  const adresses = m ? await adressesDeTranche(Number(m[1])) : [];
  if (!adresses.length) return new Response("Introuvable\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(ecrireFichier(adresses.map((chemin) => ({ chemin, modifieeLe: null }))), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
