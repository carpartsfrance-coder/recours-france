import Link from "next/link";
import type { Metadata } from "next";
import { Page } from "@/components/chrome";
import { prisma } from "@/lib/db";
import { suivisEnCours } from "@/lib/suivis";
import { FormulaireArret } from "./formulaire";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Arrêter un suivi", robots: { index: false, follow: false } };

/**
 * Où mène « Ne plus suivre », dans les courriels de suivi.
 *
 * Ouvrir cette page n'arrête rien : c'est le formulaire qui le fait. Voir
 * `formulaire.tsx`.
 */
export default async function NePlusSuivre({ params, searchParams }: {
  params: Promise<{ jeton: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { jeton } = await params;
  const { entreprise, tout } = await searchParams;
  const siren = typeof entreprise === "string" && /^\d{9}$/.test(entreprise) ? entreprise : null;
  const { vise, autres } = await suivisEnCours(prisma, jeton, siren);

  return (
    <Page fil={[{ libelle: "Arrêter un suivi" }]} entete={{ sansCta: true }}>
      <div className="rf-conteneur" style={{ padding: "36px 32px 56px", maxWidth: 760 }}>
        <h1 className="rf-h1 rf-h1--moyen">{vise ? `Ne plus suivre ${vise}` : "Arrêter mes suivis"}</h1>
        <div className="rf-carte rf-mt-24" style={{ padding: 24 }}>
          {vise ? null : autres > 0 ? (
            siren ? <p className="rf-texte" style={{ marginBottom: 14 }}>Vous ne suivez plus l’entreprise de ce lien.</p> : null
          ) : (
            <p className="rf-texte">
              Ce lien ne correspond plus à aucun suivi. Si vous l’avez déjà ouvert, c’est arrêté. Si vous recevez encore nos emails, ouvrez le
              lien du plus récent, ou <Link href="/contact">écrivez-nous</Link>.
            </p>
          )}
          <FormulaireArret jeton={jeton} vise={vise && siren ? { siren, nom: vise } : null} autres={autres} tout={tout === "oui"} />
        </div>
      </div>
    </Page>
  );
}
