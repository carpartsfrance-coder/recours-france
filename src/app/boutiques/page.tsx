import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChercherBoutique } from "@/components/annuaire/chercher-boutique";
import { numeroDe, type Recherche } from "@/components/annuaire/lecture";
import { GuidesDuSecteur, Lieux, PageAnnuaire, Selection } from "@/components/annuaire/listes";
import { normaliserDomaine, nomAffiche } from "@/lib/boutiques";
import { prisma } from "@/lib/db";
import { formatNombre } from "@/lib/format";
import { lesBoutiques } from "@/lib/publication/annuaire";
import { BOUTIQUES, lireSelections } from "@/lib/publication/selections";
import { chercherBoutiques } from "@/lib/recherche";
import { typo } from "@/lib/typographie";

/**
 * Chercher une boutique en ligne par son adresse.
 *
 * Cette page montrait les quarante dernières fiches touchées, communes et lycées
 * compris, presque toutes sans la moindre déclaration : le tri suivait une date que
 * chaque visite repoussait. Elle ne montre plus que ce qui répond à une question :
 * le site cherché, les contacts vérifiés en dernier, ou les listes par secteur.
 */
export const dynamic = "force-dynamic";

const texte = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim().slice(0, 120) : "");

export async function generateMetadata({ searchParams }: { searchParams: Recherche }): Promise<Metadata> {
  const cherche = texte((await searchParams).q);
  return {
    title: "Boutiques en ligne : qui vend, comment les joindre",
    description: "Cherchez un site marchand par son adresse : le vendeur identifié, le service client à contacter, les conditions de retour, et la déclaration gratuite d’un litige.",
    alternates: { canonical: "/boutiques" },
    // Une recherche n'est pas une page : elle ne se propose pas.
    ...(cherche ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function Boutiques({ searchParams }: { searchParams: Recherche }) {
  if ((await numeroDe("/boutiques", searchParams)) > 1) notFound();
  const requete = texte((await searchParams).q);
  const domaine = requete ? normaliserDomaine(requete) : null;
  const [trouvees, secteurs, selections] = await Promise.all([requete ? chercherBoutiques(requete) : [], lesBoutiques(prisma), lireSelections(prisma, requete ? [] : [BOUTIQUES])]);
  const total = secteurs.reduce((n, l) => n + l.proposees, 0);
  // Le site cherché n'a pas de fiche : on propose de la créer, sans rien affirmer de lui.
  const aDeclarer = domaine && !trouvees.some((b) => b.domaine === domaine) ? domaine : null;

  return (
    <PageAnnuaire fil={[{ libelle: "Boutiques en ligne", href: "/boutiques" }]} titre="Boutiques en ligne" nav="boutiques">
      <p className="rfa-chapo">
        {typo("Cherchez un site marchand par son adresse : qui vend, comment joindre le service client, que faire en cas de litige. Vous pouvez déclarer un litige même si la société derrière le site n’est pas identifiée.")}
      </p>
      <ChercherBoutique valeur={requete} />

      {requete ? (
        <section className="rfa-bloc">
          <h2>{typo(trouvees.length ? `Sites correspondant à « ${requete} »` : `Aucun site ne correspond à « ${requete} »`)}</h2>
          {trouvees.length ? (
            <ul className="rfa-fiches">
              {trouvees.map((b) => (
                <li key={b.domaine}>
                  <p className="rfa-fiche__nom"><Link href={`/boutiques/${b.slug}`} prefetch={false}>{nomAffiche(b.domaine)}</Link>{b.demarche ? <span className="rfa-verifie">{typo("Contact vérifié")}</span> : null}</p>
                  <p className="rfa-fiche__d">{typo(b.resume ?? (b.vendeur ? `${b.commerce ? "Vendeur" : "Site de"} : ${b.vendeur}` : "Vendeur non identifié à ce jour"))}</p>
                </li>
              ))}
            </ul>
          ) : null}
          {aDeclarer ? (
            <div className="rfa-encart">
              <h3>{typo(`Nous n’avons pas de fiche pour ${aDeclarer}`)}</h3>
              <p>{typo("Si vous avez un litige avec ce site, vous pouvez le déclarer : la fiche sera créée à cette occasion.")}</p>
              <Link href={`/signaler/autre?q=${encodeURIComponent(aDeclarer)}`} rel="nofollow" className="rf-btn rf-btn--primaire">{typo(`Déclarer un litige avec ${aDeclarer}`)}</Link>
            </div>
          ) : null}
        </section>
      ) : (
        <>
          <Selection titre="Services clients vérifiés récemment" lignes={selections.get(BOUTIQUES)} note="Le contact a été relevé sur le site du marchand, à la date indiquée." />
          <Lieux titre={total ? `${formatNombre(total)} boutiques documentées, par secteur` : "Par secteur"} liens={secteurs.map((l) => ({ chemin: l.chemin, libelle: l.libelle, nombre: l.proposees }))} />
        </>
      )}

      <div className="rfa-suite">
        <GuidesDuSecteur secteur="vente-distance" />
        <Lieux titre="Vous cherchez une société ?" liens={[{ chemin: "/entreprises", libelle: "Chercher par nom ou par SIREN" }, { chemin: "/annuaire", libelle: "Parcourir l’annuaire par secteur" }]} />
      </div>
      <p className="rfa-note">
        {typo("Avoir une fiche ne constitue ni un signalement ni une constatation de faute. Un professionnel peut demander une correction ou contester une déclaration depuis sa fiche.")}
      </p>
    </PageAnnuaire>
  );
}
