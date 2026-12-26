import { Children, Fragment, type ReactNode } from "react";
import { jourLong } from "@/lib/dates";
import type { Geste } from "@/lib/mesure/comptages";
import type { Preuve } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";

/**
 * Les petites pièces que toutes les parties d'une fiche partagent.
 *
 * Chaque affirmation d'une fiche porte sa source et sa date : c'est ce qui la
 * distingue d'un avis. La mention est donc écrite une seule fois, ici, et de la
 * même façon partout.
 */

const OFFICIELS = /(^|\.)(bodacc\.fr|sirene\.fr|inpi\.fr|gouv\.fr|courdecassation\.fr|justice\.fr|insee\.fr)$/;
const hote = (url: string): string => { try { return new URL(url).hostname; } catch { return ""; } };

/**
 * Une adresse sortante : un site marchand ne reçoit pas de recommandation de
 * notre part, un registre public si. `geste` compte le clic, sans dire de qui.
 */
export function LienSortant({ href, children, className, geste }: { href: string; children: ReactNode; className?: string; geste?: Geste }) {
  if (!/^https?:\/\//.test(href)) return <>{children}</>;
  const officiel = OFFICIELS.test(hote(href));
  return (
    <a href={href} className={className} target="_blank" rel={officiel ? "noopener" : "noopener nofollow"} data-geste={geste}>
      {children}
      <span className="rff-sr"> (nouvel onglet)</span>
    </a>
  );
}

/**
 * De courtes mentions sur une ligne, séparées par un point. Le séparateur est
 * écrit dans la page, avec ses espaces : la ligne se coupe là où il faut sur un
 * téléphone, et ses mots restent séparés pour qui la lit, la copie ou l'indexe.
 */
export function Mentions({ children }: { children: ReactNode }) {
  return <p className="rff-ligne">{Children.toArray(children).map((m, k) => <Fragment key={k}>{k ? " · " : null}{m}</Fragment>)}</p>;
}

/** « Source : BODACC, 28 juin 2026 ». Le lien mène au document lui-même quand il existe. */
export function Source({ preuve, sansPrefixe = false }: { preuve: Preuve | null; sansPrefixe?: boolean }) {
  if (!preuve) return null;
  const quand = preuve.le ? `, ${jourLong(preuve.le)}` : preuve.vuLe ? `, vu le ${jourLong(preuve.vuLe)}` : "";
  return (
    <p className="rff-source">
      {sansPrefixe ? null : typo("Source : ")}
      {preuve.url ? <LienSortant href={preuve.url}>{typo(preuve.source)}</LienSortant> : typo(preuve.source)}
      {quand}
    </p>
  );
}

/** Une partie de fiche : son titre à gauche, son contenu à droite. */
export function Section({ id, numero, titre, intro, children }: { id: string; numero?: string; titre: string; intro?: string | null; children: ReactNode }) {
  return (
    <section id={id} className="rfe-section" aria-labelledby={`${id}-titre`}>
      <div className="rfe-section__t">
        {numero ? (
          <div className="rfe-section__n" aria-hidden="true">
            {numero}
          </div>
        ) : null}
        <h2 id={`${id}-titre`} className="rfe-h2">
          {typo(titre)}
        </h2>
        {intro ? <p>{typo(intro)}</p> : null}
      </div>
      <div className="rfe-section__c">{children}</div>
    </section>
  );
}

/** Un repli natif : fonctionne sans JavaScript, et son contenu reste dans la page. */
export function Repli({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <details className="rff-repli">
      <summary>{typo(titre)}</summary>
      <div className="rff-repli__c">{children}</div>
    </details>
  );
}

export const pluriel = (n: number, un: string, plusieurs = `${un}s`): string => `${n.toLocaleString("fr-FR")} ${n > 1 ? plusieurs : un}`;
