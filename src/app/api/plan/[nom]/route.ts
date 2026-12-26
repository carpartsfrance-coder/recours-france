import { gunzipSync } from "node:zlib";
import { prisma } from "@/lib/db";
import { lireFichier } from "@/lib/publication/plan";

/**
 * Sert `/sitemap-<nom>.xml` (voir les réécritures de next.config.ts).
 *
 * Le fichier est rendu en clair et le serveur le compresse lui-même. Next retire
 * l'en-tête « Content-Encoding » posé ici : envoyer nos octets déjà compressés
 * les faisait compresser une seconde fois, et le plan devenait illisible.
 */
export const dynamic = "force-dynamic";

export async function GET(requete: Request, { params }: { params: Promise<{ nom: string }> }) {
  const { nom } = await params;
  const f = /^[a-z]+(?:-[01]+)?$/.test(nom) ? await lireFichier(prisma, nom) : null;
  if (!f) return new Response("Introuvable\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const etag = `W/"${f.empreinte}"`;
  const entetes = { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=600", ETag: etag };
  if (requete.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: entetes });
  return new Response(new Uint8Array(f.compresse ? gunzipSync(f.contenu) : f.contenu), { headers: entetes });
}
