import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { numeroDe, type Recherche } from "@/components/annuaire/lecture";
import { ChercherIci, Lieux, PageAnnuaire, PiedDeListe, Selection } from "@/components/annuaire/listes";
import { prisma } from "@/lib/db";
import { formatNombre } from "@/lib/format";
import { SECTEURS, cheminSecteur } from "@/lib/maillage";
import { lesBoutiques, lesSecteurs } from "@/lib/publication/annuaire";
import { DEMARCHES, lireSelections } from "@/lib/publication/selections";
import { typo } from "@/lib/typographie";

/** L'entrée de l'annuaire : chercher, ou choisir un secteur. Les nombres viennent du calcul de nuit. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Annuaire des entreprises par secteur et par ville",
  description: "Trouvez une entreprise par son nom, ou parcourez les fiches documentées par secteur, département et commune : contacts vérifiés, comptes, procédures, dossiers publics.",
  alternates: { canonical: "/annuaire" },
};

export default async function AnnuaireRacine({ searchParams }: { searchParams: Recherche }) {
  if ((await numeroDe("/annuaire", searchParams)) > 1) notFound();
  const [secteurs, boutiques, selections] = await Promise.all([lesSecteurs(prisma), lesBoutiques(prisma), lireSelections(prisma, [DEMARCHES])]);
  const lignes = new Map(secteurs.map((l) => [l.secteur, l]));
  const montres = secteurs.length ? SECTEURS.filter((s) => lignes.has(s.code)) : SECTEURS;
  const total = secteurs.reduce((n, l) => n + l.proposees, 0);

  return (
    <PageAnnuaire fil={[{ libelle: "Annuaire", href: "/annuaire" }]} titre="Annuaire des entreprises">
      <p className="rfa-chapo">
        {typo(`Cherchez une entreprise par son nom, ou choisissez un secteur puis un département.${total ? ` Les listes montrent ${formatNombre(total)} fiches documentées ; toutes les autres sociétés du répertoire se trouvent par la recherche.` : ""}`)}
      </p>
      <ChercherIci ou="par son nom" />
      <section className="rfa-bloc">
        <h2>Par secteur</h2>
        <ul className="rfa-secteurs">
          {montres.map((s) => {
            const l = lignes.get(s.code);
            return (
              <li key={s.code}>
                <Link href={cheminSecteur(s.code)}>{typo(s.libelle)}</Link>
                {l ? <p>{typo([l.proposees ? `${formatNombre(l.proposees)} ${l.proposees > 1 ? "fiches documentées" : "fiche documentée"}` : null, l.recensees ? `${formatNombre(l.recensees)} ${l.recensees > 1 ? "sociétés recensées" : "société recensée"}` : null].filter(Boolean).join(" · "))}</p> : null}
              </li>
            );
          })}
        </ul>
      </section>
      <Selection titre="Contacts vérifiés récemment" lignes={selections.get(DEMARCHES)} note="Le service client a été relevé sur le site du professionnel, à la date indiquée." />
      <Lieux titre="Boutiques en ligne, par secteur" liens={boutiques.map((l) => ({ chemin: l.chemin, libelle: l.libelle, nombre: l.proposees }))} tout={{ href: "/boutiques", libelle: "Chercher une boutique par son adresse" }} />
      <PiedDeListe />
    </PageAnnuaire>
  );
}
