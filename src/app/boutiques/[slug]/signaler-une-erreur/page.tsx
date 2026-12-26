import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/components/chrome";
import { FormulaireErreur } from "@/components/fiche/formulaire-erreur";
import { boutiqueParSlug, nomAffiche } from "@/lib/boutiques";
import { DONNEES_BOUTIQUE } from "@/lib/corrections";
import { typo } from "@/lib/typographie";
import { signalerErreurBoutique } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Signaler une erreur sur une boutique", robots: { index: false, follow: true } };

export default async function SignalerUneErreurBoutique({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const boutique = await boutiqueParSlug(slug);
  if (!boutique) notFound();
  const nom = nomAffiche(boutique.domaine);

  return (
    <Page entete={{ navActive: "boutiques" }} fil={[{ libelle: "Boutiques en ligne", href: "/boutiques" }, { libelle: nom, href: `/boutiques/${slug}` }, { libelle: "Signaler une erreur" }]}>
      <div className="rf-conteneur" style={{ padding: "36px 32px 56px" }}>
        <div style={{ maxWidth: 760 }}>
          <h1 className="rf-h1 rf-h1--moyen">Signaler une erreur sur cette fiche</h1>
          <p className="rf-texte rf-texte--fort rf-mt-12">
            {typo("Fiche concernée : ")}<strong>{nom}</strong>. {typo("Une information fausse est corrigée après examen, sous 15 jours.")}
          </p>
          <p className="rf-encart rf-encart--doux rf-mt-18">
            {typo("Vous avez un litige avec cette boutique ? Ce formulaire n’est pas le bon : ")}
            <Link href={`/boutiques/${slug}/signaler`} rel="nofollow">{typo("préparez une réclamation")}</Link>.
          </p>
          <FormulaireErreur slug={slug} donnees={DONNEES_BOUTIQUE} action={signalerErreurBoutique} />
        </div>
      </div>
    </Page>
  );
}
