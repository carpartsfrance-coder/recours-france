import Link from "next/link";
import type { ReactNode } from "react";
import { EnteteSite } from "@/components/entete-site";
import { Logo } from "@/components/logo";
import { EDITEUR, siegeSocial } from "@/lib/editeur";
import { typo } from "@/lib/typographie";

/** L'habillage de la fiche entreprise : filet, en-tête, fil d'Ariane, pied, barre d'action. */

export function Tricolore() {
  return (
    <div className="rfe-tricolore" aria-hidden="true">
      <i style={{ background: "var(--e-navy)" }} />
      <i style={{ background: "var(--e-bleu)" }} />
      <i style={{ background: "var(--e-rouge)" }} />
    </div>
  );
}

export type Maille = { libelle: string; href?: string };

export function Fil({ mailles }: { mailles: Maille[] }) {
  return (
    <nav className="rfe-fil" aria-label="Fil d’Ariane">
      <div className="rfe-conteneur rfe-fil__piste rfe-scroll">
        {mailles.map((m, i) => (
          <span key={`${m.libelle}${i}`} style={{ display: "contents" }}>
            {i ? <span aria-hidden="true">/</span> : null}
            {m.href ? <Link href={m.href}>{m.libelle}</Link> : <strong aria-current="page">{m.libelle}</strong>}
          </span>
        ))}
      </div>
    </nav>
  );
}

export function Coque({ fil, cta, barre, pied, children }: { fil: Maille[]; cta: string; barre: { href: string; libelle: string } | null; pied: string; children: ReactNode }) {
  return (
    <div className="rfe">
      <Tricolore />
      <EnteteSite cta={cta} />
      <Fil mailles={fil} />
      <main id="contenu">{children}</main>
      <Pied mention={pied} />
      {barre ? (
        <nav className="rfe-barre" aria-label="Accès rapide">
          <Link href={barre.href} rel="nofollow" className="rfe-btn rfe-btn--plein">{typo(barre.libelle)}</Link>
        </nav>
      ) : null}
    </div>
  );
}

const COLONNES: { titre: string; liens: [string, string][] }[] = [
  { titre: "Plateforme", liens: [["/methodologie", "Comment ça marche"], ["/annuaire", "Annuaire des entreprises"], ["/boutiques", "Boutiques en ligne"], ["/a-propos", "À propos et indépendance"]] },
  { titre: "Ressources", liens: [["/aide", "Guides et démarches"], ["/charte-de-moderation", "Règles de publication"], ["/mon-espace", "Retrouver mon signalement"], ["/demarches-officielles", "Démarches officielles"]] },
  { titre: "Liens légaux", liens: [["/mentions-legales", "Mentions légales"], ["/donnees-personnelles", "Confidentialité"], ["/contact", "Contact"]] },
];

/**
 * Les deux mentions du pied distinguent l'éditeur du site de la société dont
 * parle la fiche : sur des millions de fiches, la confusion se produira, et
 * elles seules l'écartent.
 */
function Pied({ mention }: { mention: string }) {
  const annee = new Date().getFullYear();
  return (
    <footer className="rfe-pied">
      <div className="rfe-conteneur">
        <div className="rfe-pied__cols">
          <div className="rfe-pied__ident">
            <Logo taille={34} fonce />
            <p style={{ marginTop: 14, fontSize: 13, lineHeight: 1.6, maxWidth: "42ch" }}>{typo(mention)}</p>
            <p className="rfe-pied__faible" style={{ marginTop: 10, maxWidth: "42ch" }}>
              {typo(`Recours France est édité par ${EDITEUR.raisonSociale}${EDITEUR.siren ? `, SIREN ${EDITEUR.siren}` : ""}${siegeSocial() ? ` — ${siegeSocial()}` : ""}.`)}
            </p>
          </div>
          {COLONNES.map((c) => (
            <div key={c.titre} className="rfe-pied__col">
              <div className="rfe-pied__t">{typo(c.titre)}</div>
              <div className="rfe-pied__liens">
                {c.liens.map(([href, libelle]) => <Link key={href} href={href}>{typo(libelle)}</Link>)}
              </div>
            </div>
          ))}
        </div>
        <div className="rfe-pied__barre">
          <span>{typo(`© ${annee} Recours France — Tous droits réservés.`)}</span>
          <span>{typo("Plateforme privée et indépendante, sans lien avec l’État.")}</span>
        </div>
      </div>
      <Tricolore />
    </footer>
  );
}
