import Link from "next/link";
import { Fleche } from "@/components/refonte/icones";
import { jourLong } from "@/lib/dates";
import type { Question, SourceCitee } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";
import { LienSortant } from "./commun";

/** Des questions auxquelles cette fiche répond vraiment, avec leur réponse visible. */
export function Questions({ questions }: { questions: Question[] }) {
  if (!questions.length) return null;
  return (
    <div className="rff-questions">
      {questions.map((q) => (
        <div key={q.question}>
          <h3>{typo(q.question)}</h3>
          <p>{typo(q.reponse)}</p>
        </div>
      ))}
    </div>
  );
}

export function Sources({ sources, officiel, erreur, modifieeLe }: { sources: SourceCitee[]; officiel: { libelle: string; url: string } | null; erreur: string; modifieeLe: string | null }) {
  return (
    <>
      {sources.length ? <div className="rff-tableau rff-tableau--pile">
        <table>
          <caption>{typo("D’où viennent les informations de cette fiche")}</caption>
          <thead>
            <tr><th scope="col">Source</th><th scope="col">Ce qu’elle apporte</th><th scope="col">Dernière lecture</th></tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.nom}>
                <th scope="row">{s.url ? <LienSortant href={s.url}>{typo(s.nom)}</LienSortant> : typo(s.nom)}</th>
                <td>{typo(s.objet)}</td>
                <td data-l={typo("Dernière lecture : ")}>{s.vuLe ? jourLong(s.vuLe) : typo("non datée")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div> : <p>{typo("Nous ne savons encore rien de vérifié sur ce site. Cette page donne les règles générales.")}</p>}
      <p className="rff-suite rff-suite--ligne">
        {officiel ? <LienSortant href={officiel.url} className="rff-lien">{typo(officiel.libelle)}</LienSortant> : null}
        <Link href="/methodologie" className="rff-lien">{typo("Notre méthode")}</Link>
        <Link href={erreur} rel="nofollow" className="rff-lien">{typo("Signaler une erreur sur cette fiche")}</Link>
      </p>
      {modifieeLe ? <p className="rff-source">{typo(`Contenu modifié pour la dernière fois le ${jourLong(modifieeLe)}.`)}</p> : null}
    </>
  );
}

export type Renvoi = { href: string; libelle: string };
export function Renvois({ titre, liens }: { titre: string; liens: Renvoi[] }) {
  if (!liens.length) return null;
  return (
    <div className="rff-renvois">
      <h3 className="rff-k">{typo(titre)}</h3>
      <ul>
        {liens.map((l) => <li key={l.href}><Link href={l.href} className="rff-lien">{typo(l.libelle)} <Fleche taille={13} /></Link></li>)}
      </ul>
    </div>
  );
}
