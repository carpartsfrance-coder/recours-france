import { LienSortant } from "@/components/fiche/commun";
import { jourLong, moisLong } from "@/lib/dates";
import { formatNombre } from "@/lib/format";
import type { Tendance as Donnees } from "@/lib/tendances";
import { typo } from "@/lib/typographie";

/** Une tendance nationale, avec ce qu'elle ne dit pas écrit à côté. */
export function Tendance({ t }: { t: Donnees | null }) {
  if (!t) return null;
  const evolution = t.evolution === null ? "" : t.evolution === 0 ? ", autant que l’année précédente" : `, ${Math.abs(t.evolution)} % de ${t.evolution > 0 ? "plus" : "moins"} que l’année précédente`;
  return (
    <section className="rfa-bloc rfa-tendance">
      <h2>{typo("Ce que les clients signalent à l’État")}</h2>
      <p>{typo(`De ${moisLong(`${t.du}-01`)} à ${moisLong(`${t.au}-01`)}, SignalConso a reçu ${formatNombre(t.recus)} signalements en France dans la rubrique « ${t.domaine} »${evolution}.${
        t.reponse ? ` Quand un signalement a été transmis au professionnel, celui-ci a répondu ${t.reponse.pourcent} fois sur 100.` : ""}`)}</p>
      {t.objets.length ? (
        <>
          <h3>{typo("Les problèmes les plus signalés")}</h3>
          <ol>{t.objets.map((o) => <li key={o.libelle}><span>{typo(o.libelle)}</span><span>{formatNombre(o.nombre)}</span></li>)}</ol>
        </>
      ) : null}
      <p className="rfa-note">
        {typo("Chiffres nationaux et anonymes : ils ne disent rien d’une entreprise en particulier, et un signalement n’est pas une infraction constatée. ")}
        <LienSortant href="https://www.data.gouv.fr/datasets/signalconso">{typo(`Données publiques lues le ${jourLong(t.vuLe)}`)}</LienSortant>{". "}
        <LienSortant href="https://signal.conso.gouv.fr/">{typo("Signaler un problème à l’État")}</LienSortant>
      </p>
    </section>
  );
}
