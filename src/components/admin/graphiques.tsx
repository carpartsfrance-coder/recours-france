import type { ReactNode } from "react";
import { reperes } from "@/lib/analyse/graphique";
import { jourLong } from "@/lib/dates";
import type { Serie } from "@/lib/mesure/tableau";
import { typo } from "@/lib/typographie";

/**
 * Les graphiques de la page « Mesure », dessinés sur le serveur.
 *
 * Chaque valeur survolée est aussi dans le tableau qui suit. Un jour non mesuré
 * coupe la courbe : la prolonger ferait croire qu'on savait.
 */

const COULEURS = ["#1152C4", "#B4690E"];
const court = (v: number): string => (Math.abs(v) >= 10_000 ? new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(v) : v.toLocaleString("fr-FR"));
const entier = (v: number): string => v.toLocaleString("fr-FR");

export function Chiffres({ children }: { children: ReactNode }) {
  return (
    <details className="rfm-chiffres">
      <summary>Voir les chiffres</summary>
      <div className="rf-tableau__defilement" tabIndex={0}>{children}</div>
    </details>
  );
}

/** Une ou deux séries de même unité, jour par jour. */
export function Courbe({ titre, aide, jours, series }: { titre: string; aide: string; jours: string[]; series: Serie[] }) {
  const connues = series.filter((s) => s.valeurs.some((v) => v !== null));
  const max = Math.max(0, ...connues.flatMap((s) => s.valeurs.map((v) => v ?? 0)));
  if (!connues.length || max === 0) return (
    <figure className="rfm-graphe"><figcaption><strong>{typo(titre)}</strong><span>{typo(aide)}</span></figcaption><p className="rfm-vide">Pas encore de mesure.</p></figure>
  );
  const axe = reperes(0, max);
  // Un repère de plus au-dessus de la courbe, pour qu'elle ne sorte pas de l'échelle.
  if (max > axe.at(-1)! && axe.length > 1) axe.push(axe.at(-1)! + axe[1] - axe[0]);
  const haut = axe.at(-1)!;
  const x = (i: number) => ((i + 0.5) / jours.length) * 100;
  const y = (v: number) => 100 - (v / haut) * 100;
  /** Des segments séparés : un trou dans les mesures reste un trou. */
  const segments = (s: Serie): string[] => {
    const l: string[] = [];
    let courant = "";
    s.valeurs.forEach((v, i) => { if (v === null) { if (courant) l.push(courant); courant = ""; } else courant += `${courant ? " L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`; });
    return courant ? [...l, courant] : l;
  };
  const couleur = (s: Serie) => COULEURS[series.indexOf(s)];
  const mesures = jours.map((j, i) => ({ j, i, v: connues.map((s) => s.valeurs[i]) })).filter((m) => m.v.some((v) => v !== null));
  const repereX = [0, Math.floor((jours.length - 1) / 2), jours.length - 1];
  return (
    <figure className="rfm-graphe">
      <figcaption>
        <strong>{typo(titre)}</strong><span>{typo(aide)}</span>
        {connues.length > 1 ? <span className="rfm-legende">{connues.map((s) => <span key={s.nom}><i style={{ background: couleur(s) }} />{typo(s.nom)}</span>)}</span> : null}
      </figcaption>
      <div className="rfm-graphe__z" role="img" aria-label={typo(`${titre}. ${connues.map((s) => { const i = s.valeurs.findLastIndex((v) => v !== null); return `${s.nom} : ${entier(s.valeurs[i]!)} le ${jourLong(jours[i])}`; }).join(" ; ")}.`)}>
        <div className="rfm-axe">{axe.map((r) => <span key={r} style={{ bottom: `${100 - y(r)}%` }}>{court(r)}</span>)}</div>
        <div className="rfm-plan">
          {axe.map((r) => <i key={r} className={r === 0 ? "rfm-ligne rfm-ligne--zero" : "rfm-ligne"} style={{ bottom: `${100 - y(r)}%` }} />)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {connues.flatMap((s) => segments(s).map((d) => <path key={s.nom + d.slice(0, 20)} d={d.includes("L") ? d : `${d} l0.01 0`} stroke={couleur(s)} vectorEffect="non-scaling-stroke" />))}
          </svg>
          {connues.map((s) => { const i = s.valeurs.findLastIndex((v) => v !== null); return <b key={s.nom} className="rfm-point" style={{ left: `${x(i)}%`, top: `${y(s.valeurs[i]!)}%`, background: couleur(s) }} />; })}
          <div className="rfm-zones">
            {jours.map((j, i) => {
              const v = connues.map((s) => s.valeurs[i]);
              return (
                <div key={j} className={i > jours.length / 2 ? "rfm-zone rfm-zone--gauche" : "rfm-zone"}>
                  <span className="rfm-bulle">
                    {v.map((n, k) => <span key={connues[k].nom}>{connues.length > 1 ? <i style={{ background: couleur(connues[k]) }} /> : null}<strong>{n === null ? "pas mesuré" : entier(n)}</strong>{connues.length > 1 ? ` ${typo(connues[k].nom)}` : ""}</span>)}
                    <em>{jourLong(j)}</em>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="rfm-axe-x">{repereX.map((i) => <span key={i} style={{ left: `${x(i)}%` }}>{jourLong(jours[i]).replace(/ \d{4}$/, "")}</span>)}</div>
      </div>
      <Chiffres>
        <table className="rf-tableau"><thead><tr><th>Jour</th>{connues.map((s) => <th key={s.nom}>{typo(s.nom)}</th>)}</tr></thead>
          <tbody>{[...mesures].reverse().map((m) => <tr key={m.j}><td>{jourLong(m.j)}</td>{m.v.map((v, k) => <td key={k} className="rf-nombres">{v === null ? "—" : entier(v)}</td>)}</tr>)}</tbody>
        </table>
      </Chiffres>
    </figure>
  );
}

export type LigneIntervalle = { cle: string; nom: string; detail?: string; valeur: number | null; bas: number; haut: number; etiquette: string; bulle: string; forte?: boolean };

/** Un point et son intervalle par ligne, sur une échelle commune. `seuil` : un repère nommé. */
export function Intervalles({ titre, aide, lignes, min, max, format, seuil }: { titre: string; aide: string; lignes: LigneIntervalle[]; min: number; max: number; format: (v: number) => string; seuil?: { valeur: number; nom: string } }) {
  const x = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const axe = reperes(min, max);
  return (
    <figure className="rfm-graphe rfm-graphe--large">
      <figcaption><strong>{typo(titre)}</strong><span>{typo(aide)}</span></figcaption>
      <div className="rfm-forets">
        <div className="rfm-foret rfm-foret--axe" aria-hidden="true">
          <span />
          <div className="rfm-foret__p">
            {axe.map((r) => <span key={r} className="rfm-gradue" style={{ left: `${x(r)}%` }}>{format(r)}</span>)}
            {seuil ? <span className="rfm-seuil__n" style={{ left: `${x(seuil.valeur)}%` }}>{typo(seuil.nom)}</span> : null}
          </div>
          <span />
        </div>
        {lignes.map((l) => (
          <div key={l.cle} className="rfm-foret">
            <span className={l.forte ? "rfm-foret__n rfm-foret__n--forte" : "rfm-foret__n"}>{typo(l.nom)}{l.detail ? <small>{typo(l.detail)}</small> : null}</span>
            <div className="rfm-foret__p" tabIndex={0} role="img" aria-label={typo(`${l.nom} : ${l.bulle}`)}>
              {axe.map((r) => <i key={r} className={r === 0 ? "rfm-trait rfm-trait--zero" : "rfm-trait"} style={{ left: `${x(r)}%` }} />)}
              {seuil ? <i className="rfm-seuil" style={{ left: `${x(seuil.valeur)}%` }} /> : null}
              {l.valeur === null ? <span className="rfm-absent">{typo("pas mesuré")}</span> : (
                <>
                  <i className="rfm-etendue" style={{ left: `${x(l.bas)}%`, width: `${Math.max(0.4, x(l.haut) - x(l.bas))}%` }} />
                  <b className="rfm-point" style={{ left: `${x(l.valeur)}%`, top: "50%", background: COULEURS[0] }} />
                </>
              )}
              <span className="rfm-bulle"><span>{typo(l.bulle)}</span></span>
            </div>
            <span className="rfm-foret__v">{typo(l.etiquette)}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}
