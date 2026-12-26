import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Page } from "@/components/chrome";
import { SEUIL_COMPARABLES } from "@/lib/analyse/comparaison";
import { CE_QUE_LA_PLATEFORME_NE_FAIT_PAS, DATE_METHODOLOGIE, DROITS_ET_RECTIFICATION, INDICATEURS, SOURCES_PUBLIQUES, STATUTS_EXPLIQUES, VERSION_METHODOLOGIE } from "@/lib/contenus";
import { SEUIL_TAUX } from "@/lib/publication/commun";
import { AGENT } from "@/lib/robot/robots-txt";
import { POLITIQUE } from "@/lib/robot/visite";
import { typo } from "@/lib/typographie";

export const metadata: Metadata = {
  title: "Méthode : d’où viennent les informations d’une fiche",
  description: "Les sources de Recours France, le fonctionnement de son robot, la façon dont chaque chiffre est calculé, ses limites, et comment faire corriger une erreur.",
  alternates: { canonical: "/methodologie" },
};

const PARTIES: { id: string; titre: string; intro?: string; contenu: ReactNode }[] = [
  {
    id: "m1", titre: "D’où viennent les informations", intro: "Chaque information d’une fiche porte sa source et la date à laquelle nous l’avons lue.",
    contenu: (
      <>
        <Liste lignes={SOURCES_PUBLIQUES.map((s) => ({ titre: s.nom, texte: s.role, cote: s.producteur }))} />
        <Note>{typo("Une information absente veut dire que nous ne l’avons pas trouvée. Elle ne veut jamais dire « non déposé », « aucun risque » ou « aucun problème ». Quand deux sources se contredisent, nous gardons l’information de côté le temps de vérifier.")}</Note>
      </>
    ),
  },
  {
    id: "robot", titre: "Notre robot", intro: "Un programme lit quelques pages des sites professionnels, pour relever ce qu’ils y publient eux-mêmes.",
    contenu: (
      <>
        <Liste
          lignes={[
            { titre: "Ce qu’il lit", texte: `L’accueil, les mentions légales, la page de contact, les conditions de vente, les pages de retour et d’aide. ${POLITIQUE.maxDocuments} documents au plus par visite, un seul à la fois, avec au moins ${POLITIQUE.delaiMs / 1000} secondes entre deux.` },
            { titre: "Ce qu’il ne fait pas", texte: "Il n’envoie aucun formulaire, ne passe aucune commande, n’ouvre aucun compte, ne contourne aucune protection et ne lit aucune page réservée. Un refus est un refus." },
            { titre: "Ce qu’il garde", texte: "Les contacts du service client, les règles de vente, le vendeur et le médiateur annoncés, avec l’adresse de la page et la date. Un contact trop ancien disparaît de la fiche tant qu’il n’a pas été relu." },
            { titre: "Lui interdire votre site", texte: `Il s’annonce sous le nom ${AGENT} et respecte votre fichier robots.txt. Deux lignes suffisent : « User-agent: ${AGENT} » puis « Disallow: / ».` },
          ]}
        />
        <Note><Link href="/contact">{typo("Écrivez à l’équipe")}</Link>{typo(" si une visite vous gêne ou si une information relevée est fausse.")}</Note>
      </>
    ),
  },
  {
    id: "m2", titre: "Les dossiers des clients", intro: "Un dossier est déclaré par un client, sous sa responsabilité. Nous ne vérifions pas le récit des faits.",
    contenu: (
      <>
        <Liste
          lignes={[
            { titre: "Ce qui est public", texte: "Le motif, la date des faits, la demande, l’étape et, si le client l’accepte, le montant." },
            { titre: "Ce qui reste privé", texte: "Son nom, son email, son récit et ses pièces. Rien de tout cela n’apparaît sur une fiche, dans un fichier destiné aux moteurs de recherche ou dans un chiffre." },
            { titre: "Avec ou sans justificatif", texte: "Le dossier indique si une pièce a été déposée. Une personne ne l’examine que si l’entreprise conteste : elle regarde si le dossier est réel, pas qui a raison." },
          ]}
        />
        <h3 className="rf-mt-24" style={{ fontSize: 15.5, fontWeight: 700 }}>{typo("Les étapes d’un dossier")}</h3>
        <div className="rf-grille rf-grille--260 rf-mt-14" style={{ gap: "14px 32px" }}>
          {STATUTS_EXPLIQUES.map((s) => (
            <div key={s.libelle} className="rf-item" style={{ gap: 11 }}>
              <span style={{ width: 8, height: 8, background: s.ton, display: "block", marginTop: 7, flex: "none" }} aria-hidden="true" />
              <div className="rf-min0">
                <div style={{ fontSize: 14, fontWeight: 700 }}>{typo(s.libelle)}</div>
                <div className="rf-legende" style={{ marginTop: 2 }}>{typo(s.description)}</div>
              </div>
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    id: "indicateurs", titre: "Comment les chiffres sont calculés", intro: "Aucune note, aucune étoile, aucun score, aucun classement des entreprises.",
    contenu: (
      <>
        <Liste lignes={INDICATEURS.map((i) => ({ titre: i.nom, texte: i.regle }))} />
        <Note>
          {typo(`Un pourcentage ou un délai n’apparaît qu’à partir de ${SEUIL_TAUX} dossiers comparables sur douze mois, avec son effectif. En dessous, la fiche donne seulement le nombre de dossiers. Ces chiffres décrivent les personnes venues sur Recours France, pas tous les clients : une grande entreprise en a davantage, sans être pire. Une fiche sans dossier ne garantit rien.`)}
        </Note>
      </>
    ),
  },
  {
    id: "comptes", titre: "Les comptes et les comparaisons", intro: "Ils disent comment va une société, pas si son service client est bon.",
    contenu: (
      <Liste
        lignes={[
          { titre: "Chiffres affichés", texte: "Ceux que l’entreprise a déposés, avec leur exercice. « Confidentiel » n’est écrit que si une source le prouve. Un dépôt annoncé sans montant est signalé comme tel. Les comptes de la société et ceux de son groupe ne sont jamais mélangés." },
          { titre: "Évolution", texte: "En pourcentage quand les deux années sont comparables et que la première est positive. Sinon en euros, ou rien. Nous ne devinons jamais une année manquante." },
          { titre: "Comparaison", texte: `Avec au moins ${SEUIL_COMPARABLES} autres sociétés de même activité, même année et même taille, qui publient leurs comptes. L’entreprise n’est pas comparée à elle-même. Sous ce nombre, il n’y a pas de comparaison. Celles qui gardent leurs comptes confidentiels n’y sont pas : le groupe ne représente pas tout le métier.` },
        ]}
      />
    ),
  },
  {
    id: "m6", titre: "Corriger, contester, retirer",
    contenu: (
      <>
        <Liste lignes={DROITS_ET_RECTIFICATION.map((d) => ({ titre: d.title, texte: d.desc }))} />
        <Note>{typo("Chaque fiche porte un lien « Signaler une erreur ». Pour toute autre demande, ")}<Link href="/contact">{typo("écrivez à l’équipe")}</Link>.</Note>
      </>
    ),
  },
  { id: "m7", titre: "Ce que nous ne faisons pas", contenu: <ul className="rf-pile" style={{ gap: 10 }}>{CE_QUE_LA_PLATEFORME_NE_FAIT_PAS.map((n) => <li key={n} style={{ fontSize: 14.5, lineHeight: 1.55 }}>{typo(n)}</li>)}</ul> },
];

function Liste({ lignes }: { lignes: { titre: string; texte: string; cote?: string }[] }) {
  return (
    <dl>
      {lignes.map((l, i) => (
        <div key={l.titre} style={{ padding: "13px 0", borderTop: i ? "1px solid var(--rf-ligne-carte)" : undefined, display: "flex", flexWrap: "wrap", gap: "2px 20px", justifyContent: "space-between" }}>
          <dt style={{ fontSize: 15, fontWeight: 700 }}>{typo(l.titre)}</dt>
          {l.cote ? <dd className="rf-legende">{typo(l.cote)}</dd> : null}
          <dd className="rf-texte" style={{ flex: "1 1 100%", fontSize: 14.5, lineHeight: 1.6 }}>{typo(l.texte)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rf-encart rf-encart--doux rf-mt-18">{children}</p>;
}

export default function Methodologie() {
  return (
    <Page fil={[{ libelle: "Méthode" }]}>
      <div className="rf-conteneur" style={{ padding: "36px 32px 28px" }}>
        <div style={{ maxWidth: 780 }}>
          <h1 className="rf-h1 rf-h1--moyen">{typo("D’où viennent les informations d’une fiche")}</h1>
          <p className="rf-chapo rf-mt-14" style={{ fontSize: 17, lineHeight: 1.6 }}>
            {typo("Nos sources, notre robot, nos calculs et leurs limites. Tout ce qui est affiché sur le site suit ces règles.")}
          </p>
          <p className="rf-legende rf-mt-10">Version {VERSION_METHODOLOGIE}, {DATE_METHODOLOGIE}</p>
        </div>
      </div>

      <div className="rf-conteneur rf-deux-colonnes--etroite" style={{ padding: "0 32px 48px" }}>
        <div className="rf-pile rf-min0" style={{ gap: 20 }}>
          {PARTIES.map((p, i) => (
            <section key={p.id} id={p.id} className="rf-carte" style={{ padding: "22px 24px", scrollMarginTop: 110 }} aria-labelledby={`${p.id}-titre`}>
              <h2 id={`${p.id}-titre`} className="rf-h2 rf-h2--secondaire">{i + 1}. {typo(p.titre)}</h2>
              {p.intro ? <p className="rf-texte rf-mt-6">{typo(p.intro)}</p> : null}
              <div className="rf-mt-10">{p.contenu}</div>
            </section>
          ))}
        </div>

        <aside className="rf-rail" style={{ position: "sticky", top: 110 }}>
          <nav className="rf-carte" aria-label="Sommaire" style={{ padding: "16px 18px", display: "grid", gap: 10 }}>
            {PARTIES.map((p, i) => <a key={p.id} href={`#${p.id}`} style={{ fontSize: 14 }}>{i + 1}. {typo(p.titre)}</a>)}
          </nav>
        </aside>
      </div>
    </Page>
  );
}
