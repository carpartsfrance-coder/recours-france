import type { Metadata } from "next";
import { laPageDe, leLieu, metaListe, numeroDe, propositionDe, redresserVers, secteurDe, type Recherche } from "@/components/annuaire/lecture";
import { ChercherIci, GuidesDuSecteur, Lieux, ListeFiches, PageAnnuaire, Perimetre, PiedDeListe, Selection } from "@/components/annuaire/listes";
import { Pagination } from "@/components/annuaire/pagination";
import { Tendance } from "@/components/annuaire/tendance";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { DEPARTEMENTS, cheminDepartement, cheminSecteur, libelleSecteur } from "@/lib/maillage";
import { cheminBoutiques, lesDepartements } from "@/lib/publication/annuaire";
import { demarchesDuSecteur, lireSelections } from "@/lib/publication/selections";
import { SECTEURS_VOISINS } from "@/lib/referentiels/voisinage";
import { tendanceDuSecteur } from "@/lib/tendances";
import { typo } from "@/lib/typographie";

/**
 * Un secteur : ses départements, et les fiches qu'aucun département ne liste.
 *
 * Les fiches d'un département sont dans la liste de ce département. Ici ne
 * paraissent que celles dont le siège est inconnu ou hors de France : sans cette
 * liste, elles n'auraient aucun lien.
 */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secteur: string }>; searchParams: Recherche };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { code } = secteurDe((await params).secteur);
  const chemin = cheminSecteur(code);
  const page = await numeroDe(chemin, searchParams);
  const [lieu, liste] = await Promise.all([leLieu(chemin), laPageDe("ENTREPRISE", code, "", null, page)]);
  if (!liste) return {};
  const libelle = libelleSecteur(code);
  return metaListe({
    titre: `${libelle} : trouver une entreprise et la contacter`, chemin, page, pages: liste.pages, index: await propositionDe("secteur", lieu, { recensees: 1, proposees: liste.total }),
    description: `Les entreprises du secteur « ${libelle} », par département : fiches documentées, contacts vérifiés, dossiers publics et démarches en cas de litige.`,
  });
}

export default async function Secteur({ params, searchParams }: Props) {
  const { code, redresser } = secteurDe((await params).secteur);
  const chemin = cheminSecteur(code);
  if (redresser) await redresserVers(chemin, searchParams);
  const page = await numeroDe(chemin, searchParams);
  const [lieu, liste] = await Promise.all([leLieu(chemin), laPageDe("ENTREPRISE", code, "", null, page)]);
  if (!liste) notFound();
  const libelle = libelleSecteur(code);
  const premiere = page === 1;
  const [departements, boutiques, selections, tendance] = await Promise.all([
    lesDepartements(prisma, code), leLieu(cheminBoutiques(code)), lireSelections(prisma, premiere ? [demarchesDuSecteur(code)] : []), premiere ? tendanceDuSecteur(prisma, code) : null,
  ]);
  // Avant le premier calcul de nuit, les départements sont montrés sans nombre.
  const liens = departements.length
    ? departements.map((l) => ({ chemin: l.chemin, libelle: `${l.libelle} (${l.departement})`, nombre: l.proposees }))
    : DEPARTEMENTS.map((d) => ({ chemin: cheminDepartement(code, d.code)!, libelle: `${d.nom} (${d.code})` }));

  return (
    <PageAnnuaire fil={[{ libelle: "Annuaire", href: "/annuaire" }, { libelle, href: chemin }]} titre={libelle} page={page}>
      {premiere && lieu ? <Perimetre recensees={lieu.recensees} proposees={lieu.proposees} ou="en France" parDepartement /> : null}
      <ChercherIci secteur={code} ou="de ce secteur" />
      {premiere ? (
        <>
          <Selection titre="Contacts vérifiés récemment" lignes={selections.get(demarchesDuSecteur(code))} />
          <Lieux titre="Par département" id="departements" liens={liens} />
        </>
      ) : null}
      {liste.entrees.length ? (
        <section className="rfa-bloc" id="fiches">
          <h2>{typo(premiere ? "Siège à l’étranger ou département non précisé" : "Fiches, dans l’ordre alphabétique")}</h2>
          <ListeFiches entrees={liste.entrees} avecCommune />
          <Pagination chemin={chemin} page={page} pages={liste.pages} quoi={libelle} />
        </section>
      ) : null}
      <Tendance t={tendance} />
      <div className="rfa-suite">
        <Lieux
          titre="Secteurs proches"
          liens={[
            ...(boutiques?.proposees ? [{ chemin: boutiques.chemin, libelle: "Boutiques en ligne de ce secteur", nombre: boutiques.proposees }] : []),
            ...SECTEURS_VOISINS[code].map((s) => ({ chemin: cheminSecteur(s), libelle: libelleSecteur(s) })),
          ]}
        />
        <GuidesDuSecteur secteur={code} />
      </div>
      <PiedDeListe />
    </PageAnnuaire>
  );
}
