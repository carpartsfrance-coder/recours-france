import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { communeDe, departementDe, laPageDe, leLieu, metaListe, numeroDe, propositionDe, redresserVers, secteurDe, type Recherche } from "@/components/annuaire/lecture";
import { ChercherIci, GuidesDuSecteur, Lieux, ListeFiches, PageAnnuaire, Perimetre, PiedDeListe } from "@/components/annuaire/listes";
import { Pagination } from "@/components/annuaire/pagination";
import { aCommune } from "@/lib/accords";
import { prisma } from "@/lib/db";
import { communeEnTitre, formatSiren } from "@/lib/format";
import { cheminCommune, cheminDepartement, cheminSecteur, libelleSecteur } from "@/lib/maillage";
import { SEUIL_LISTE, autresRecensees, communesSuivantes, lesCommunes, memeLieu, recenserCommune } from "@/lib/publication/annuaire";
import { typo } from "@/lib/typographie";

/**
 * Un secteur dans une commune.
 *
 * Il y a plus de deux cent mille couples possibles. Tous répondent, pour ne casser
 * aucune adresse déjà connue ; seuls ceux qui listent assez de fiches utiles se
 * proposent à Google, et la page comme le plan de site lisent cette décision au
 * même endroit. Les autres restent en `noindex, follow`.
 */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secteur: string; departement: string; commune: string }>; searchParams: Recherche };

const compteDirect = cache((secteur: string, departement: string, communeSlug: string) => recenserCommune(prisma, { secteur, departement, communeSlug }));

async function resoudre(params: Props["params"]) {
  const p = await params;
  const s = secteurDe(p.secteur);
  const d = departementDe(p.departement);
  const c = communeDe(p.commune);
  return { secteur: s.code, libelle: libelleSecteur(s.code), code: d.code, nomDept: d.nom, commune: c.slug, chemin: cheminCommune(s.code, d.code, c.slug)!, redresser: s.redresser || d.redresser || c.redresser };
}

/** Le nom vient des registres, jamais de l'adresse : « fos-sur-mer » s'écrit « Fos-sur-Mer ». */
async function laCommune(r: Awaited<ReturnType<typeof resoudre>>): Promise<{ nom: string; recensees: number; index: boolean } | null> {
  const lieu = await leLieu(r.chemin);
  if (lieu) return { nom: lieu.libelle, recensees: lieu.recensees, index: lieu.indexable };
  const direct = await compteDirect(r.secteur, r.code, r.commune);
  return direct ? { nom: communeEnTitre(direct.nom), recensees: direct.recensees, index: await propositionDe("commune", null, { recensees: direct.recensees, proposees: 0 }) } : null;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const r = await resoudre(params);
  const page = await numeroDe(r.chemin, searchParams);
  const [c, liste] = await Promise.all([laCommune(r), laPageDe("ENTREPRISE", r.secteur, r.code, r.commune, page)]);
  if (!c || !liste) return {};
  return metaListe({
    titre: `${r.libelle} ${aCommune(c.nom)} (${r.code})`, chemin: r.chemin, page, pages: liste.pages, index: c.index,
    description: `Entreprises du secteur « ${r.libelle} » ${aCommune(c.nom)} (${r.code}) : contacts vérifiés, dossiers publics et démarches en cas de litige.`,
  });
}

export default async function Commune({ params, searchParams }: Props) {
  const r = await resoudre(params);
  if (r.redresser) await redresserVers(r.chemin, searchParams);
  const page = await numeroDe(r.chemin, searchParams);
  const [c, liste, voisines, ailleurs] = await Promise.all([
    laCommune(r),
    laPageDe("ENTREPRISE", r.secteur, r.code, r.commune, page),
    lesCommunes(prisma, r.secteur, r.code),
    memeLieu(prisma, r.secteur, r.code, r.commune),
  ]);
  if (!c || !liste) notFound();
  const premiere = page === 1;
  const autres = premiere && liste.total < SEUIL_LISTE ? await autresRecensees(prisma, { secteur: r.secteur, departement: r.code, communeSlug: r.commune }) : [];
  const dept = cheminDepartement(r.secteur, r.code)!;

  return (
    <PageAnnuaire
      fil={[{ libelle: "Annuaire", href: "/annuaire" }, { libelle: r.libelle, href: cheminSecteur(r.secteur) }, { libelle: r.nomDept, href: dept }, { libelle: c.nom, href: r.chemin }]}
      titre={`${r.libelle} ${aCommune(c.nom)}`} page={page}
    >
      {premiere ? <Perimetre recensees={c.recensees} proposees={liste.total} ou={`avec leur siège ${aCommune(c.nom)} (${r.nomDept})`} /> : null}
      <ChercherIci secteur={r.secteur} departement={r.code} ou="dans ce département" />
      {liste.entrees.length ? (
        <section className="rfa-bloc" id="fiches">
          <h2>{typo("Les fiches documentées")}</h2>
          <ListeFiches entrees={liste.entrees} />
          <Pagination chemin={r.chemin} page={page} pages={liste.pages} quoi={`${r.libelle} ${aCommune(c.nom)}`} />
        </section>
      ) : null}
      {autres.length ? (
        <section className="rfa-bloc">
          <h2>{typo("D’autres sociétés recensées ici")}</h2>
          <p className="rfa-note">{typo("De celles-ci, nous ne connaissons que l’identité inscrite au répertoire Sirene.")}</p>
          <ul className="rfa-simples">
            {/* Rien d'utile à proposer à un moteur sur ces fiches : les liens servent au lecteur. */}
            {autres.map((e) => <li key={e.siren}><Link href={e.chemin} rel="nofollow" prefetch={false}>{e.nom}</Link> <span>{formatSiren(e.siren)}</span></li>)}
          </ul>
        </section>
      ) : null}
      <div className="rfa-suite">
        <Lieux titre={`Même secteur, autres communes`} liens={communesSuivantes(voisines, r.commune).map((l) => ({ chemin: l.chemin, libelle: l.libelle, nombre: l.proposees }))} tout={{ href: dept, libelle: `Tout le département : ${r.nomDept}` }} />
        <Lieux titre={`Autres secteurs ${aCommune(c.nom)}`} liens={ailleurs.map((l) => ({ chemin: l.chemin, libelle: libelleSecteur(l.secteur), nombre: l.proposees }))} />
        <GuidesDuSecteur secteur={r.secteur} />
      </div>
      <PiedDeListe />
    </PageAnnuaire>
  );
}
