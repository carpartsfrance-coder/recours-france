import { NextResponse } from "next/server";
import { adressePostale } from "@/lib/format";
import { chercherEntreprises } from "@/lib/recherche";
import { libelleNaf } from "@/lib/referentiels/naf";

export const dynamic = "force-dynamic";

export type Suggestion = { siren: string; denomination: string; adresse: string; activite: string; slug: string };

/** Recherche dans le catalogue. Aucun appel extérieur : une lecture reste une lecture. */
export async function GET(requete: Request) {
  const q = (new URL(requete.url).searchParams.get("q") ?? "").trim().slice(0, 120);
  const resultats: Suggestion[] = (await chercherEntreprises(q, { limite: 8 })).map((e) => ({
    siren: e.siren,
    denomination: e.denomination,
    adresse: adressePostale(e) ?? "",
    activite: libelleNaf(e.naf, e.nafNomenclature ?? "NAFRev2") ?? "",
    slug: e.slug,
  }));
  return NextResponse.json({ resultats }, { headers: { "X-Robots-Tag": "noindex" } });
}
