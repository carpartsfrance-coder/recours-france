import Link from "next/link";
import { de } from "@/lib/accords";
import { jourLong } from "@/lib/dates";
import type { ContenuEntreprise, DecisionPublique, Etape, ProcedurePublique } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";
import { LienSortant, Repli, Source, pluriel } from "./commun";

/**
 * L'histoire légale, dans l'ordre, la plus utile d'abord.
 *
 * Les annonces qui changent quelque chose pour un client sont visibles ; les
 * autres restent accessibles d'un clic. Une annonce rectifiée ou annulée
 * n'arrive pas jusqu'ici.
 */

const maj = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function Frise({ etapes, liens }: { etapes: Etape[]; liens: Map<string, { chemin: string; nom: string }> }) {
  return (
    <ol className="rff-frise">
      {etapes.map((e, i) => {
        const l = e.preuve.texte ? liens.get(e.preuve.texte) : undefined;
        return (
          <li key={`${e.le}${e.titre}${i}`}>
            <time dateTime={e.le}>{jourLong(e.le)}</time>
            <div>
              <p className="rff-fort">{typo(e.titre)}</p>
              {e.texte ? <p>{typo(e.texte)}</p> : null}
              {l ? <p><Link href={l.chemin}>{typo(`Voir la fiche ${de(l.nom)}`)}</Link></p> : null}
              <Source preuve={e.preuve} sansPrefixe />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Procedures({ liste }: { liste: ProcedurePublique[] }) {
  return (
    <ul className="rff-lignes">
      {liste.map((p) => (
        <li key={`${p.phase}${p.derniereEtapeLe}`}>
          <div>
            <p className="rff-fort">{typo(maj(p.libelle))}</p>
            <p>
              {typo([p.ouverteLe ? `ouverte le ${jourLong(p.ouverteLe)}` : null, `dernière étape publiée le ${jourLong(p.derniereEtapeLe)}`, p.tribunal].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase()))}
            </p>
            {p.professionnels.filter((x) => x.nom).map((x) => <p key={`${x.role}${x.nom}`}>{typo(`${maj(x.role)} : ${x.nom}`)}</p>)}
            {p.sansNouvelle ? <p>{typo("Aucune annonce depuis longtemps : son état actuel n’est pas connu.")}</p> : null}
            {!p.suiviComplet ? <p>{typo("L’annonce d’ouverture ne figure pas dans nos données.")}</p> : null}
          </div>
          <div>
            <span className="rff-etat">{typo(p.sansNouvelle ? "Sans nouvelle" : p.enCours ? "En cours" : "Terminée")}</span>
            <Source preuve={p.preuve} sansPrefixe />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Decisions({ liste, note }: { liste: DecisionPublique[]; note: string }) {
  return (
    <>
      <ul className="rff-lignes">
        {liste.map((d, i) => (
          <li key={`${d.le}${d.objet}${i}`}>
            <div>
              <p className="rff-fort">{typo(maj(d.juridiction))} <span className="rff-petit">{typo([d.le ? jourLong(d.le) : null, d.objet].filter(Boolean).join(", "))}</span></p>
              <p>{typo(`L’entreprise ${d.role}. Issue : ${d.issue}.`)}</p>
              {d.suites ? <p>{typo(d.suites)}</p> : null}
            </div>
            <div>{d.url ? <p className="rff-source"><LienSortant href={d.url}>Lire la décision</LienSortant></p> : null}</div>
          </li>
        ))}
      </ul>
      <p className="rff-source">{typo(note)}</p>
    </>
  );
}

export function aUneHistoire(c: ContenuEntreprise): boolean {
  return c.procedures.length > 0 || c.decisions.length > 0 || c.sanctions.length > 0 || c.chronologie.some((e) => e.famille !== "sirene");
}

const VISIBLES = 6;

export function Histoire({ c }: { c: ContenuEntreprise }) {
  // Ce qui compte d'abord ; s'il n'y a rien de marquant, les plus récentes.
  const marquantes = c.chronologie.filter((e) => e.significative);
  const visibles = c.chronologie.length <= VISIBLES ? c.chronologie : (marquantes.length ? marquantes : c.chronologie).slice(0, VISIBLES);
  const autres = c.chronologie.filter((e) => !visibles.includes(e));
  const liens = new Map(c.successions.flatMap((s) => (s.preuve.texte && s.societe.chemin && s.societe.nom ? [[s.preuve.texte, { chemin: s.societe.chemin, nom: s.societe.nom }] as const] : [])));
  return (
    <>
      {c.procedures.length ? (
        <>
          <h3 className="rff-h3">{typo(c.procedures.length > 1 ? "Procédures devant le tribunal" : "Procédure devant le tribunal")}</h3>
          <Procedures liste={c.procedures} />
        </>
      ) : null}
      {c.sanctions.length ? (
        <>
          <h3 className="rff-h3">{typo("Décisions administratives")}</h3>
          <Decisions liste={c.sanctions} note="Décisions publiées par une autorité, rattachées par le numéro SIREN." />
        </>
      ) : null}
      {c.decisions.length ? (
        <>
          <h3 className="rff-h3">{typo("Décisions de justice")}</h3>
          <Decisions liste={c.decisions} note="Une société citée dans une décision n’est pas forcément condamnée." />
        </>
      ) : null}
      {visibles.length ? (
        <>
          <h3 className="rff-h3">{typo("Annonces légales")}</h3>
          <Frise etapes={visibles} liens={liens} />
          {autres.length ? (
            <Repli titre={`Voir ${pluriel(autres.length, "autre annonce", "autres annonces")}`}>
              <Frise etapes={autres} liens={liens} />
            </Repli>
          ) : null}
        </>
      ) : null}
    </>
  );
}
