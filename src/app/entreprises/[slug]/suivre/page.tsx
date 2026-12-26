import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Page } from "@/components/chrome";
import { FormulaireAction } from "@/components/formulaire-action";
import { prisma } from "@/lib/db";
import { chargerEntreprise } from "@/lib/fiche";
import { suivreEntreprise } from "../actions";
import { formatSiren } from "@/lib/format";
import { suivisEnService } from "@/lib/suivis";
import { typo } from "@/lib/typographie";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const entreprise = await chargerEntreprise(slug);
  return {
    title: entreprise ? `Suivre ${entreprise.denomination}` : "Suivre une entreprise",
    robots: { index: false, follow: true },
  };
}

/**
 * Demander un courriel quand une annonce paraît.
 *
 * La page promet ce que la chaîne de la nuit fait vraiment, et rien avant : tant
 * que le BODACC n'est pas lu ou que les courriels ne partent pas, elle le dit.
 */
export default async function SuivreFiche({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entreprise = await chargerEntreprise(slug);
  if (!entreprise) notFound();
  const enService = await suivisEnService(prisma);

  return (
    <Page
      fil={[
        { libelle: "Annuaire des entreprises", href: "/entreprises" },
        { libelle: entreprise.denomination, href: `/entreprises/${slug}` },
        { libelle: "Suivre la fiche" },
      ]}
    >
      <div className="rf-conteneur" style={{ padding: "36px 32px 56px", maxWidth: 760 }}>
        <h1 className="rf-h1 rf-h1--moyen">Suivre {entreprise.denomination}</h1>
        <p className="rf-texte rf-texte--fort rf-mt-12">
          {enService ? "Recevez un email" : "Demandez à recevoir un email"} quand une annonce légale paraît sur cette entreprise ({typo(`SIREN ${formatSiren(entreprise.siren)}`)}) : dépôt de comptes, vente,
          changement de siège ou de dirigeants, procédure devant le tribunal, radiation du registre.
        </p>

        {enService ? null : (
          <div className="rf-encart rf-encart--alerte rf-mt-20" role="note">
            <strong>Ces emails ne partent pas en ce moment.</strong> Vous pouvez quand même laisser votre adresse : votre demande est gardée et
            servira dès qu’ils partiront.
          </div>
        )}

        <div className="rf-carte rf-mt-24" style={{ padding: 24 }}>
          <FormulaireAction
            action={suivreEntreprise}
            libelle={enService ? "Suivre cette entreprise" : "Enregistrer ma demande"}
            note={
              <>
                Aucun compte n’est créé. Votre adresse ne sert qu’à ce suivi. Chaque email contient un lien pour tout arrêter en un clic : votre
                adresse est alors effacée de nos suivis. Voir nos <Link href="/donnees-personnelles">règles sur vos données</Link>.
              </>
            }
          >
            <input type="hidden" name="slug" value={slug} />
            <label className="rf-champ__label" htmlFor="email">
              Votre adresse email
            </label>
            <input id="email" name="email" type="email" autoComplete="email" required className="rf-input" placeholder="vous@courriel.fr" />
          </FormulaireAction>
        </div>

        <div className="rf-encart rf-encart--doux rf-mt-20">
          Les annonces viennent du BODACC, le bulletin officiel. Une entreprise peut rester des mois sans qu’il en paraisse une. Vous recevez
          au plus un email par jour, même si vous suivez plusieurs entreprises. Il ne contient rien sur les clients qui ont ouvert un dossier.
        </div>

        <p className="rf-mt-20">
          <Link href={`/entreprises/${slug}`} style={{ fontSize: 14, fontWeight: 600 }}>
            Revenir à la fiche
          </Link>
        </p>
      </div>
    </Page>
  );
}
