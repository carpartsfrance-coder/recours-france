import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { departementDe, laPageDe, leLieu, metaListe, numeroDe, propositionDe, redresserVers, secteurDe, type Recherche } from "@/components/annuaire/lecture";
import { ChercherIci, GuidesDuSecteur, Lieux, ListeParCommune, PageAnnuaire, Perimetre, PiedDeListe } from "@/components/annuaire/listes";
import { Pagination } from "@/components/annuaire/pagination";
import { prisma } from "@/lib/db";
import { cheminDepartement, cheminSecteur, libelleSecteur } from "@/lib/maillage";
import { lesCommunes, lireLieux, memeLieu, societeAuDepartement } from "@/lib/publication/annuaire";
import { regionDe } from "@/lib/referentiels/voisinage";
import { typo } from "@/lib/typographie";

/** Un secteur dans un département : ses communes, puis toutes ses fiches documentées, page après page. */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secteur: string; departement: string }>; searchParams: Recherche };

async function resoudre(params: Props["params"]) {
  const p = await params;
  const s = secteurDe(p.secteur);
  const d = departementDe(p.departement);
  return { secteur: s.code, libelle: libelleSecteur(s.code), code: d.code, nom: d.nom, chemin: cheminDepartement(s.code, d.code)!, redresser: s.redresser || d.redresser };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const r = await resoudre(params);
  const page = await numeroDe(r.chemin, searchParams);
  const [lieu, liste] = await Promise.all([leLieu(r.chemin), laPageDe("ENTREPRISE", r.secteur, r.code, null, page)]);
  if (!liste) return {};
  return metaListe({
    titre: `${r.libelle} — ${r.nom} (${r.code})`, chemin: r.chemin, page, pages: liste.pages, index: await propositionDe("departement", lieu, { recensees: 1, proposees: liste.total }),
    description: `Entreprises du secteur « ${r.libelle} » dans le département ${r.nom} (${r.code}), commune par commune : contacts vérifiés, dossiers publics et démarches en cas de litige.`,
  });
}

export default async function Departement({ params, searchParams }: Props) {
  const r = await resoudre(params);
  if (r.redresser) await redresserVers(r.chemin, searchParams);
  const page = await numeroDe(r.chemin, searchParams);
  const premiere = page === 1;
  const region = regionDe(r.code);
  const [lieu, liste, communes, ailleurs, autour, avant] = await Promise.all([
    leLieu(r.chemin),
    laPageDe("ENTREPRISE", r.secteur, r.code, null, page),
    premiere ? lesCommunes(prisma, r.secteur, r.code) : [],
    memeLieu(prisma, r.secteur, r.code),
    lireLieux(prisma, (region?.departements ?? []).filter((d) => d !== r.code).map((d) => cheminDepartement(r.secteur, d)!)),
    premiere ? null : laPageDe("ENTREPRISE", r.secteur, r.code, null, page - 1),
  ]);
  if (!liste) notFound();
  // Un département sans une seule société dans ce secteur n'a pas de page.
  if (!lieu && liste.total === 0 && !(await societeAuDepartement(prisma, r.secteur, r.code))) notFound();

  return (
    <PageAnnuaire fil={[{ libelle: "Annuaire", href: "/annuaire" }, { libelle: r.libelle, href: cheminSecteur(r.secteur) }, { libelle: r.nom, href: r.chemin }]} titre={`${r.libelle} — ${r.nom}`} page={page}>
      {premiere && lieu ? <Perimetre recensees={lieu.recensees} proposees={lieu.proposees} ou={`avec leur siège dans ce département (${r.code})`} /> : null}
      <ChercherIci secteur={r.secteur} departement={r.code} ou="dans ce département" />
      {communes.length > 1 ? <Lieux titre="Par commune" id="communes" liens={communes.map((l) => ({ chemin: l.chemin, libelle: l.libelle, nombre: l.proposees }))} /> : null}
      {liste.entrees.length ? (
        <section className="rfa-bloc" id="fiches">
          <h2>{typo(premiere ? "Les fiches documentées, commune par commune" : "Suite des fiches, commune par commune")}</h2>
          <ListeParCommune entrees={liste.entrees} secteur={r.secteur} departement={r.code} suite={avant?.entrees.at(-1)?.communeSlug ?? null} />
          <Pagination chemin={r.chemin} page={page} pages={liste.pages} quoi={`${r.libelle}, ${r.nom}`} />
        </section>
      ) : null}
      <div className="rfa-suite">
        {/* Un secteur à côté, un département à côté : les deux façons de s'être trompé de page. */}
        <Lieux titre={`${r.nom} : autres secteurs`} liens={ailleurs.filter((l) => l.proposees > 0).map((l) => ({ chemin: l.chemin, libelle: libelleSecteur(l.secteur), nombre: l.proposees }))} />
        <Lieux titre={region ? `Même secteur : ${region.nom}` : "Même secteur"} liens={autour.filter((l) => l.proposees > 0).map((l) => ({ chemin: l.chemin, libelle: `${l.libelle} (${l.departement})`, nombre: l.proposees }))} />
        <GuidesDuSecteur secteur={r.secteur} />
      </div>
      <PiedDeListe />
    </PageAnnuaire>
  );
}
