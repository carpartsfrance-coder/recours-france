import Link from "next/link";
import type { ReactNode } from "react";
import { Page, type MailleFil } from "@/components/chrome";
import { DonneesStructurees, filAlianeJsonLd } from "@/components/donnees-structurees";
import { formatNombre, formatSiren } from "@/lib/format";
import { cheminCommune } from "@/lib/maillage";
import type { Entree } from "@/lib/publication/annuaire";
import type { LigneSelection } from "@/lib/publication/selections";
import { GUIDES_DU_SECTEUR } from "@/lib/referentiels/voisinage";
import { typo } from "@/lib/typographie";
import { libelleGuide } from "@/components/fiche/agir";

/**
 * Les pièces des pages de l'annuaire.
 *
 * Ces pages servent à trouver une entreprise, donc : chercher d'abord, choisir un
 * lieu ensuite, parcourir la liste enfin. Tout est dans le HTML envoyé, rien ne
 * se déplie avec du JavaScript.
 */

type Fil = (MailleFil & { href: string })[];

export function PageAnnuaire({ fil, titre, page = 1, nav = "annuaire", children }: { fil: Fil; titre: string; page?: number; nav?: "annuaire" | "boutiques"; children: ReactNode }) {
  // Sur la page 2, le dernier maillon mène à la première : c'est un vrai lien.
  const mailles: MailleFil[] = [...fil.slice(0, -1), page > 1 ? fil.at(-1)! : { libelle: fil.at(-1)!.libelle }, ...(page > 1 ? [{ libelle: `Page ${page}` }] : [])];
  return (
    <Page fil={mailles} entete={{ navActive: nav }}>
      <DonneesStructurees donnees={filAlianeJsonLd([{ libelle: "Accueil", href: "/" }, ...fil])} />
      <div className="rf-conteneur rfa">
        <h1 className="rf-h1 rf-h1--moyen">{typo(titre)}{page > 1 ? <span className="rfa-page-n">{`, page ${page}`}</span> : null}</h1>
        {children}
      </div>
    </Page>
  );
}

const pluriel = (n: number, un: string, plusieurs = `${un}s`): string => (n > 1 ? plusieurs : un);

/**
 * Trois nombres, trois sens : ce qui existe, ce qui est documenté et listé ici,
 * et ce qui se trouve en cherchant. Jamais une soustraction : une fiche
 * documentée peut parler d'une société fermée, qui n'est plus recensée.
 */
export function Perimetre({ recensees, proposees, ou, parDepartement = false }: { recensees: number; proposees: number; ou: string; parDepartement?: boolean }) {
  const listees = parDepartement ? (proposees > 1 ? "Elles sont rangées par département" : "Elle est dans la liste de son département") : proposees > 1 ? "Elles sont toutes dans la liste" : "Elle est dans la liste";
  return (
    <div className="rfa-perimetre">
      <dl>
        {recensees ? <div><dt>{typo("Sociétés recensées")}</dt><dd>{formatNombre(recensees)}</dd></div> : null}
        <div><dt>{typo("Fiches documentées")}</dt><dd>{formatNombre(proposees)}</dd></div>
      </dl>
      <p>
        {typo(
          `${recensees ? `Le répertoire Sirene compte ${formatNombre(recensees)} ${pluriel(recensees, "société active", "sociétés actives")} de ce secteur ${ou}. ` : ""}${
            proposees === 0
              ? "Aucune n’a encore de fiche documentée : cherchez la vôtre par son nom."
              : `${proposees > 1 ? "Les fiches documentées donnent" : "La fiche documentée donne"} au moins un élément utile à vos démarches : un contact vérifié, des comptes, une procédure, un dossier public. ${listees}. Les autres sociétés se trouvent par la recherche.`
          }`,
        )}
      </p>
    </div>
  );
}

export function ChercherIci({ secteur, departement, ou }: { secteur?: string; departement?: string; ou: string }) {
  return (
    <form action="/entreprises" className="rfa-chercher" role="search" aria-labelledby="rfa-q-titre">
      <label id="rfa-q-titre" htmlFor="rfa-q">{typo(`Trouver une entreprise ${ou}`)}</label>
      <div>
        <input id="rfa-q" name="q" type="search" className="rf-input" placeholder="Nom, SIREN ou site internet" autoComplete="off" required minLength={2} />
        {secteur ? <input type="hidden" name="secteur" value={secteur} /> : null}
        {departement ? <input type="hidden" name="departement" value={departement} /> : null}
        <button type="submit" className="rf-btn rf-btn--primaire">Chercher</button>
      </div>
    </form>
  );
}

function Fiche({ e, avecCommune }: { e: Entree; avecCommune: boolean }) {
  const societe = /^\d{9}$/.test(e.cle);
  return (
    <li>
      <p className="rfa-fiche__nom">
        <Link href={e.chemin} prefetch={false}>{e.libelle}</Link>
        {e.demarche ? <span className="rfa-verifie">{typo("Contact vérifié")}</span> : null}
      </p>
      <p className="rfa-fiche__d">
        {/* Un numéro ne se coupe pas en fin de ligne. */}
        {[avecCommune ? e.commune : null, e.resume, societe ? `SIREN ${formatSiren(e.cle)}`.replace(/ /g, "\u00a0") : null].filter(Boolean).join(" · ")}
      </p>
    </li>
  );
}

/** Les fiches de la page, dans l'ordre de la base. */
export function ListeFiches({ entrees, avecCommune = false }: { entrees: Entree[]; avecCommune?: boolean }) {
  return <ul className="rfa-fiches">{entrees.map((e) => <Fiche key={e.cle} e={e} avecCommune={avecCommune} />)}</ul>;
}

/** Les mêmes, sous le nom de leur commune. Une commune coupée par la fin de page le dit à la suivante. */
export function ListeParCommune({ entrees, secteur, departement, suite }: { entrees: Entree[]; secteur: string; departement: string; suite: string | null }) {
  const groupes: Entree[][] = [];
  for (const e of entrees) {
    const dernier = groupes.at(-1);
    if (dernier && dernier[0].communeSlug === e.communeSlug) dernier.push(e); else groupes.push([e]);
  }
  return groupes.map((g) => {
    const { commune, communeSlug } = g[0];
    const chemin = communeSlug ? cheminCommune(secteur, departement, communeSlug) : null;
    const nom = commune ?? "Commune non précisée";
    return (
      <section key={communeSlug || "sans"} className="rfa-groupe">
        <h3>{chemin ? <Link href={chemin} prefetch={false}>{nom}</Link> : nom}{suite === communeSlug ? <span className="rfa-page-n"> (suite)</span> : null}</h3>
        <ListeFiches entrees={g} />
      </section>
    );
  });
}

export type LienCompte = { chemin: string; libelle: string; nombre?: number | null };

/** Des lieux ou des secteurs où aller, avec le nombre de fiches que chacun liste. */
export function Lieux({ titre, liens, tout, id, niveau = 2 }: { titre: string; liens: LienCompte[]; tout?: { href: string; libelle: string } | null; id?: string; niveau?: 2 | 3 }) {
  if (!liens.length) return null;
  const T = niveau === 2 ? "h2" : "h3";
  return (
    <nav className="rfa-lieux" aria-label={titre} id={id}>
      <T>{typo(titre)}</T>
      <ul>
        {liens.map((l) => (
          <li key={l.chemin}>
            <Link href={l.chemin} prefetch={false}>{typo(l.libelle)}</Link>
            {l.nombre ? <span title={`${formatNombre(l.nombre)} ${pluriel(l.nombre, "fiche documentée", "fiches documentées")}`}>{formatNombre(l.nombre)}</span> : null}
          </li>
        ))}
      </ul>
      {tout ? <p><Link href={tout.href} prefetch={false}>{typo(tout.libelle)}</Link></p> : null}
    </nav>
  );
}

export function Selection({ titre, lignes, note, niveau = 2 }: { titre: string; lignes: LigneSelection[] | undefined; note?: string; niveau?: 2 | 3 }) {
  if (!lignes?.length) return null;
  const T = niveau === 2 ? "h2" : "h3";
  return (
    <section className="rfa-selection">
      <T>{typo(titre)}</T>
      {note ? <p className="rfa-note">{typo(note)}</p> : null}
      <ul>
        {lignes.map((l) => (
          <li key={l.chemin}>
            <Link href={l.chemin} prefetch={false}>{typo(l.libelle)}</Link>
            {l.detail ? <span>{typo(l.detail)}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function GuidesDuSecteur({ secteur }: { secteur: string }) {
  return <Lieux titre="Les démarches qui servent ici" liens={(GUIDES_DU_SECTEUR[secteur] ?? []).map((chemin) => ({ chemin, libelle: libelleGuide(chemin) }))} />;
}

/** Ce que cette liste est, et ce qu'elle n'est pas. */
export function PiedDeListe() {
  return (
    <div className="rfa-pied">
      <div>
        <h2>{typo("Un litige avec l’une de ces entreprises ?")}</h2>
        <p>{typo("La déclaration est gratuite et prend quelques minutes. Elle garde une trace datée de votre réclamation, utile si vous saisissez ensuite un médiateur ou le tribunal.")}</p>
        <Link href="/signaler" className="rf-btn rf-btn--primaire">Signaler un litige</Link>
      </div>
      <p className="rfa-note">
        {typo("Fiches établies à partir des registres publics, des sites des professionnels et des dossiers publiés. L’ordre est alphabétique. Figurer dans cette liste ne constitue ni un signalement ni une constatation de faute. ")}
        <Link href="/methodologie">{typo("Comment nous établissons les fiches")}</Link>
      </p>
    </div>
  );
}
