import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { cheminPublic, secretValable } from "@/lib/publication/purge";

/**
 * Efface du cache les pages demandées par une tâche planifiée.
 *
 * Réservé au service : le secret partagé est exigé, et seuls des chemins de
 * fiches ou d'annuaire sont acceptés. Sans secret configuré, la route n'existe pas.
 */
export const dynamic = "force-dynamic";

export async function POST(requete: Request) {
  if (!process.env.SECRET_INTERNE) return NextResponse.json({ erreur: "introuvable" }, { status: 404 });
  if (!secretValable(requete.headers.get("authorization"))) return NextResponse.json({ erreur: "refusé" }, { status: 401 });
  const corps = (await requete.json().catch(() => null)) as { chemins?: unknown } | null;
  if (!Array.isArray(corps?.chemins) || corps.chemins.length > 500) return NextResponse.json({ erreur: "demande illisible" }, { status: 400 });
  const chemins = corps.chemins.filter(cheminPublic);
  for (const c of chemins) revalidatePath(c);
  return NextResponse.json({ effacees: chemins.length, refusees: corps.chemins.length - chemins.length });
}
