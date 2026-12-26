import Link from "next/link";
import { BoutonCopier } from "@/components/fiche-entreprise/copier";
import { jourLong, type Jour } from "@/lib/dates";
import { formatSiren, formatSiret } from "@/lib/format";
import type { ExploitantBoutique, QualificationPublique, RappelPublic, RegleVente, SiteLie } from "@/lib/publication/types";
import type { SocieteConnue } from "@/lib/referentiels/siren";
import { typo } from "@/lib/typographie";
import { LienSortant, Repli, Source } from "./commun";
import { ComparerNumero } from "./numero";

/** Le numéro à retrouver sur la facture, et de quoi le comparer. */
export function BonVendeur({ siren, nom, officiel, connues }: { siren: string; nom: string; officiel: string; connues: SocieteConnue[] }) {
  return (
    <div className="rff-vendeur">
      <div>
        <p>{typo("Un site, une enseigne et une société peuvent porter trois noms différents. Le numéro écrit sur votre facture tranche.")}</p>
        <p className="rff-vendeur__n">
          <span className="rff-k">SIREN</span>
          <strong>{formatSiren(siren)}</strong>
          <BoutonCopier valeur={siren} libelle="le SIREN" />
        </p>
        <p className="rff-source">{typo(`Nom officiel : ${officiel}`)}</p>
      </div>
      <ComparerNumero siren={siren} nom={nom} connues={connues} />
    </div>
  );
}

export const ROLES: Record<string, string> = { VENDEUR: "Vendeur", EDITEUR: "Éditeur du site", EXPLOITANT: "Exploitant du site", FRANCHISE: "Vendeur en franchise" };
const periode = (du: Jour | null, au: Jour | null): string | null =>
  du && au ? `du ${jourLong(du)} au ${jourLong(au)}` : au ? `jusqu’au ${jourLong(au)}` : du ? `depuis le ${jourLong(du)}` : null;

export function Sites({ sites }: { sites: SiteLie[] }) {
  return (
    <ul className="rff-lignes">
      {sites.map((s) => {
        const quand = periode(s.du, s.au);
        return (
          <li key={s.domaine}>
            <div>
              <p className="rff-fort">{s.chemin ? <Link href={s.chemin}>{s.domaine}</Link> : <LienSortant href={`https://${s.domaine}/`}>{s.domaine}</LienSortant>}</p>
              <p>{typo([ROLES[s.role] ?? "Site lié", quand].filter(Boolean).join(", "))}</p>
            </div>
            <div>
              <span className={`rff-etat${s.prouve && !s.au ? " rff-etat--sur" : ""}`}>{typo(s.au ? "Période terminée" : s.prouve ? "Confirmé par le site" : "À confirmer")}</span>
              <Source preuve={s.preuve} sansPrefixe />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Plusieurs vendeurs, ou plusieurs dans le temps : la date et la facture départagent. */
export function Exploitants({ liste, titre }: { liste: ExploitantBoutique[]; titre: string }) {
  if (!liste.length) return null;
  return (
    <div className="rff-tableau rff-tableau--pile">
      <table>
        <caption>{typo(titre)}</caption>
        <thead>
          <tr><th scope="col">Société</th><th scope="col">SIREN</th><th scope="col">Période</th></tr>
        </thead>
        <tbody>
          {liste.map((x, i) => (
            <tr key={x.siren || i}>
              <th scope="row">{x.chemin && x.nom ? <Link href={x.chemin}>{x.nom}</Link> : typo(x.nom ?? "Société qui a demandé à ne pas être nommée")} <span className="rff-petit">{typo([ROLES[x.role], x.commune].filter(Boolean).join(", "))}</span></th>
              <td data-l="SIREN : ">{x.siren ? formatSiren(x.siren) : "—"}</td>
              <td data-l={typo("Période : ")}>{typo(periode(x.du, x.au) ?? (x.vuAu ? `vu le ${jourLong(x.vuAu)}` : "non datée"))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const VISIBLES = 8;

/** Une qualification vaut pour des travaux, un établissement et des dates : les trois sont écrits. */
export function Qualifications({ liste, autres = 0, aujourdhui }: { liste: QualificationPublique[]; autres?: number; aujourdhui: Jour }) {
  const suite = liste.slice(VISIBLES);
  return (
    <>
      <TableauQualifications liste={liste.slice(0, VISIBLES)} aujourdhui={aujourdhui} titre="Qualifications RGE publiées par l’ADEME" />
      {suite.length ? <Repli titre={`Voir ${suite.length} autre${suite.length > 1 ? "s" : ""} qualification${suite.length > 1 ? "s" : ""}`}><TableauQualifications liste={suite} aujourdhui={aujourdhui} titre="Suite des qualifications" /></Repli> : null}
      {autres ? <p className="rff-source">{typo(`${autres.toLocaleString("fr-FR")} autre${autres > 1 ? "s" : ""}, plus ancienne${autres > 1 ? "s" : ""} ou d’autres établissements : `)}<LienSortant href="https://france-renov.gouv.fr/annuaire-rge">{typo("annuaire officiel France Rénov’")}</LienSortant>.</p> : null}
    </>
  );
}

function TableauQualifications({ liste, titre, aujourdhui }: { liste: QualificationPublique[]; titre: string; aujourdhui: Jour }) {
  return (
    <div className="rff-tableau rff-tableau--pile">
      <table>
        <caption>{typo(titre)}</caption>
        <thead>
          <tr><th scope="col">Travaux couverts</th><th scope="col">Valable</th><th scope="col">Établissement</th></tr>
        </thead>
        <tbody>
          {liste.map((q) => {
            const finie = q.au < aujourdhui;
            return (
              <tr key={`${q.siret}${q.nom}${q.domaine}${q.du}`}>
                <th scope="row">{typo(q.domaine)} <span className="rff-petit">{q.url ? <LienSortant href={q.url}>{typo(`${q.nom}, ${q.organisme}`)}</LienSortant> : typo(`${q.nom}, ${q.organisme}`)}</span></th>
                <td data-l={typo("Valable : ")}>{typo(`du ${jourLong(q.du)} au ${jourLong(q.au)}`)}{finie ? <span className="rff-petit">{typo("Terminée")}</span> : null}</td>
                <td>{q.commune ?? typo("Commune non précisée")} <span className="rff-petit">{formatSiret(q.siret)}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Un rappel est une consigne de sécurité, pas un reproche : la fiche officielle passe avant tout commentaire. */
export function Rappels({ liste, autres = 0, aujourdhui }: { liste: RappelPublic[]; autres?: number; aujourdhui: Jour }) {
  return (
    <>
      <ul className="rff-lignes">
        {liste.map((r) => (
          <li key={r.reference}>
            <div>
              <p className="rff-fort">{r.url ? <LienSortant href={r.url}>{typo(r.libelle)}</LienSortant> : typo(r.libelle)}</p>
              {r.marque || r.modeles ? <p className="rff-source">{typo([r.marque, r.modeles].filter(Boolean).join(" · "))}</p> : null}
              <p>{typo([r.motif, r.risques].filter(Boolean).join(" · "))}</p>
              {r.consigne ? <p>{typo(r.consigne)}</p> : null}
            </div>
            <div>
              <p className="rff-source">{typo(`Fiche ${r.reference}, ${r.publieLe ? jourLong(r.publieLe) : "date non précisée"}`)}</p>
              {r.finLe ? <p className="rff-source">{typo(r.finLe < aujourdhui ? `Procédure terminée le ${jourLong(r.finLe)}` : `Procédure ouverte jusqu’au ${jourLong(r.finLe)}`)}</p> : null}
            </div>
          </li>
        ))}
      </ul>
      {autres ? <p className="rff-source">{typo(`${autres.toLocaleString("fr-FR")} autre${autres > 1 ? "s" : ""} rappel${autres > 1 ? "s" : ""} plus ancien${autres > 1 ? "s" : ""} : `)}<LienSortant href="https://rappel.conso.gouv.fr/">{typo("tous les rappels, sur le site officiel")}</LienSortant>.</p> : null}
    </>
  );
}

/** Ce que le site écrit, sans jugement sur sa légalité. Une règle lue ailleurs que dans les conditions citées plus bas donne sa page. */
export function Regles({ regles, conditions }: { regles: RegleVente[]; conditions: string | null }) {
  return (
    <dl className="rff-regles">
      {regles.map((r) => (
        <div key={r.cle}>
          <dt className="rff-k">{typo(r.libelle)}</dt>
          <dd>
            {typo(r.valeur.charAt(0).toUpperCase() + r.valeur.slice(1))}
            {r.url === conditions ? null : <span className="rff-source"><LienSortant href={r.url}>{typo("lu sur cette page du site")}</LienSortant></span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
