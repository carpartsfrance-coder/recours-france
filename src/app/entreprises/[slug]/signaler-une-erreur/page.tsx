import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/components/chrome";
import { FormulaireErreur } from "@/components/fiche/formulaire-erreur";
import { DONNEES_ENTREPRISE } from "@/lib/corrections";
import { chargerEntreprise } from "@/lib/fiche";
import { formatSiren } from "@/lib/format";
import { typo } from "@/lib/typographie";
import { signalerErreur } from "../actions";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const entreprise = await chargerEntreprise(slug);
  return { title: entreprise ? `Signaler une erreur — ${entreprise.denomination}` : "Signaler une erreur", robots: { index: false, follow: true } };
}

export default async function SignalerUneErreur({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entreprise = await chargerEntreprise(slug);
  if (!entreprise) notFound();

  return (
    <Page fil={[{ libelle: "Annuaire des entreprises", href: "/entreprises" }, { libelle: entreprise.denomination, href: `/entreprises/${slug}` }, { libelle: "Signaler une erreur" }]}>
      <div className="rf-conteneur" style={{ padding: "36px 32px 56px" }}>
        <div className="rf-deux-colonnes--etroite">
          <div className="rf-min0">
            <h1 className="rf-h1 rf-h1--moyen">Signaler une erreur sur cette fiche</h1>
            <p className="rf-texte rf-texte--fort rf-mt-12" style={{ maxWidth: 680 }}>
              {typo("Fiche concernée : ")}<strong>{entreprise.denomination}</strong>, {typo(`SIREN ${formatSiren(entreprise.siren)}`)}. {typo("Une information fausse est corrigée après examen, sous 15 jours.")}
            </p>
            <p className="rf-encart rf-encart--doux rf-mt-18">
              {typo("L’identité, les comptes et les annonces viennent des registres publics. Une erreur dans Sirene, au registre des entreprises ou au BODACC doit aussi être corrigée auprès d’eux : la fiche suit à la mise à jour suivante. Nous corrigeons nous-mêmes le reste : site rattaché, contacts, médiateur, affichage.")}
            </p>
            <FormulaireErreur slug={slug} donnees={DONNEES_ENTREPRISE} action={signalerErreur} />
          </div>

          <aside className="rf-rail">
            <div className="rf-carte" style={{ padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{typo("Vous avez un litige avec cette entreprise ?")}</div>
              <p className="rf-texte rf-mt-8" style={{ fontSize: 13 }}>{typo("Ce formulaire n’est pas le bon : il sert à corriger la fiche.")}</p>
              <Link href={`/signaler/${slug}`} rel="nofollow" className="rf-btn rf-btn--secondaire rf-btn--bloc rf-mt-12">Préparer une réclamation</Link>
            </div>
            <div className="rf-carte" style={{ padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{typo("Vous représentez cette entreprise ?")}</div>
              <p className="rf-texte rf-mt-8" style={{ fontSize: 13 }}>{typo("Demandez l’accès à la fiche pour renseigner vous-même les coordonnées de votre service client, ou contestez un dossier public.")}</p>
              <Link href={`/entreprises/${slug}/revendiquer`} className="rf-btn rf-btn--secondaire rf-btn--bloc rf-mt-12">Revendiquer cette entreprise</Link>
              <p className="rf-mt-12"><Link href={`/entreprises/${slug}/contester`} style={{ fontSize: 13, fontWeight: 600 }}>Contester un dossier</Link></p>
            </div>
          </aside>
        </div>
      </div>
    </Page>
  );
}
