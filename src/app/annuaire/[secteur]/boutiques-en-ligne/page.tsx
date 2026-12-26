import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { laPageDe, leLieu, metaListe, numeroDe, propositionDe, redresserVers, secteurDe, type Recherche } from "@/components/annuaire/lecture";
import { GuidesDuSecteur, Lieux, ListeFiches, PageAnnuaire, PiedDeListe } from "@/components/annuaire/listes";
import { Pagination } from "@/components/annuaire/pagination";
import { ChercherBoutique } from "@/components/annuaire/chercher-boutique";
import { prisma } from "@/lib/db";
import { formatNombre } from "@/lib/format";
import { cheminSecteur, libelleSecteur } from "@/lib/maillage";
import { cheminBoutiques, lesBoutiques } from "@/lib/publication/annuaire";
import { typo } from "@/lib/typographie";

/** Les sites marchands d'un secteur, rangés par adresse. Un site sans vendeur connu est dans « vente à distance ». */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secteur: string }>; searchParams: Recherche };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { code } = secteurDe((await params).secteur);
  const chemin = cheminBoutiques(code);
  const page = await numeroDe(chemin, searchParams);
  const [lieu, liste] = await Promise.all([leLieu(chemin), laPageDe("BOUTIQUE", code, "", null, page)]);
  if (!liste) return {};
  const libelle = libelleSecteur(code);
  return metaListe({
    titre: `Boutiques en ligne : ${libelle}`, chemin, page, pages: liste.pages, index: await propositionDe("boutiques", lieu, { recensees: 0, proposees: liste.total }),
    description: `Les sites marchands du secteur « ${libelle} » : qui vend, comment joindre le service client, quelles conditions de retour et de garantie.`,
  });
}

export default async function BoutiquesDuSecteur({ params, searchParams }: Props) {
  const { code, redresser } = secteurDe((await params).secteur);
  const chemin = cheminBoutiques(code);
  if (redresser) await redresserVers(chemin, searchParams);
  const page = await numeroDe(chemin, searchParams);
  const [liste, autres] = await Promise.all([laPageDe("BOUTIQUE", code, "", null, page), lesBoutiques(prisma)]);
  if (!liste || liste.total === 0) notFound();
  const libelle = libelleSecteur(code);

  return (
    <PageAnnuaire fil={[{ libelle: "Annuaire", href: "/annuaire" }, { libelle, href: cheminSecteur(code) }, { libelle: "Boutiques en ligne", href: chemin }]} titre={`Boutiques en ligne : ${libelle}`} page={page} nav="boutiques">
      {page === 1 ? (
        <p className="rfa-chapo">
          {typo(`${formatNombre(liste.total)} ${liste.total > 1 ? "sites marchands ont une fiche documentée" : "site marchand a une fiche documentée"} dans ce secteur : le vendeur identifié, le service client relevé sur le site, ou un dossier public.`)}
        </p>
      ) : null}
      <ChercherBoutique />
      <section className="rfa-bloc">
        <h2>{typo("Par adresse de site")}</h2>
        <ListeFiches entrees={liste.entrees} />
        <Pagination chemin={chemin} page={page} pages={liste.pages} quoi="boutiques" />
      </section>
      <div className="rfa-suite">
        <Lieux titre="Boutiques des autres secteurs" liens={autres.filter((l) => l.secteur !== code).map((l) => ({ chemin: l.chemin, libelle: l.libelle, nombre: l.proposees }))} />
        <GuidesDuSecteur secteur="vente-distance" />
      </div>
      <PiedDeListe />
    </PageAnnuaire>
  );
}
