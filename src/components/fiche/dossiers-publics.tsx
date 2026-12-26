import Link from "next/link";
import { Fleche } from "@/components/refonte/icones";
import { jourLong } from "@/lib/dates";
import { LIBELLES_CATEGORIE, LIBELLES_DEMANDE, LIBELLES_ETAT_PRO, LIBELLES_STATUT, LIBELLES_VERIFICATION_COURTS, formatMontant } from "@/lib/format";
import type { DossierPublic, Dossiers } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";
import { pluriel } from "./commun";

/**
 * Ce que des clients ont déclaré sur Recours France.
 *
 * Aucun taux sans son effectif et sa période, aucune note, aucun récit : des
 * choix fermés, une date, une étape. Sans dossier, une seule phrase — l'absence
 * de plainte ne prouve rien, ni dans un sens ni dans l'autre.
 */

type Mesure = { cle: string; valeur: string; libelle: string; sur: string };

function mesures(d: Dossiers): Mesure[] {
  const m: Mesure[] = [{ cle: "nombre", valeur: d.douzeMois.toLocaleString("fr-FR"), libelle: d.douzeMois > 1 ? "dossiers en douze mois" : "dossier en douze mois", sur: `${pluriel(d.trenteJours, "dossier")} ces trente derniers jours, ${d.total.toLocaleString("fr-FR")} en tout` }];
  if (d.reponse30j) m.push({ cle: "reponse", valeur: `${d.reponse30j.pourcent} %`, libelle: "ont eu une réponse en trente jours", sur: `sur ${d.reponse30j.sur} dossiers envoyés à l’entreprise il y a plus de trente jours` });
  if (d.delaiReponse) m.push({ cle: "delai", valeur: pluriel(Math.round(d.delaiReponse.mediane), "jour"), libelle: "pour répondre, le plus souvent", sur: `délai médian, ${d.delaiReponse.effectif} réponses en douze mois` });
  if (d.solutions) m.push({ cle: "solution", valeur: `${d.solutions.pourcent} %`, libelle: "ont abouti à une solution", sur: `sur ${d.solutions.sur} dossiers dont le client a donné l’issue` });
  else if (d.resolus) m.push({ cle: "resolus", valeur: d.resolus.toLocaleString("fr-FR"), libelle: d.resolus > 1 ? "dossiers résolus" : "dossier résolu", sur: "selon les clients eux-mêmes" });
  if (d.delaiSolution && m.length < 4) m.push({ cle: "delai-solution", valeur: pluriel(Math.round(d.delaiSolution.mediane), "jour"), libelle: "pour trouver une solution", sur: `délai médian, ${d.delaiSolution.effectif} dossiers résolus` });
  return m.slice(0, 4);
}

function Ligne({ d }: { d: DossierPublic }) {
  const suite = [
    d.demande ? `demande : ${(LIBELLES_DEMANDE[d.demande] ?? "autre").toLowerCase()}` : null,
    d.etatProfessionnel ? `professionnel : ${(LIBELLES_ETAT_PRO[d.etatProfessionnel] ?? "non précisé").toLowerCase()}` : null,
    d.relances ? pluriel(d.relances, "relance") : null,
    d.montant !== null ? formatMontant(d.montant) : null,
    LIBELLES_VERIFICATION_COURTS[d.niveau]?.toLowerCase() ?? null,
  ].filter(Boolean).join(" · ");
  const resolu = d.resolutionConfirmee || d.statut === "RESOLU_CONFIRME";
  return (
    <li>
      <div>
        <p className="rff-fort">{typo(LIBELLES_CATEGORIE[d.categorie] ?? "Autre motif")} <span className="rff-petit">{typo(`Faits du ${jourLong(d.faitsLe)}`)}</span></p>
        <p>{typo(suite.charAt(0).toUpperCase() + suite.slice(1))}</p>
      </div>
      <span className={`rff-etat${resolu ? " rff-etat--sur" : ""}`}>{typo(resolu ? "Résolu selon le client" : LIBELLES_STATUT[d.statut] ?? "En cours")}</span>
    </li>
  );
}

export function DossiersPublics({ d, nom, tunnel, tous }: { d: Dossiers; nom: string; tunnel: string; tous: { href: string; libelle: string } | null }) {
  if (!d.total) {
    return (
      <p>
        {typo(`Aucun dossier public sur ${nom} pour l’instant. Cela ne dit rien de sa fiabilité.`)}{" "}
        <Link href={tunnel} rel="nofollow">{typo("Ouvrir un dossier")}</Link>
      </p>
    );
  }
  const max = Math.max(...d.motifs.map((m) => m.nombre), 1);
  return (
    <>
      <dl className="rff-mesures">
        {mesures(d).map((m) => (
          <div key={m.cle}>
            <dt>{typo(m.libelle)}</dt>
            <dd className="rff-mesure">{m.valeur}</dd>
            <dd className="rff-petit">{typo(m.sur)}</dd>
          </div>
        ))}
      </dl>
      {d.evolution ? <p className="rff-mt">{typo(`Douze derniers mois : ${d.evolution.apres} dossiers, contre ${d.evolution.avant} les douze mois d’avant. Ce nombre suit aussi la taille de l’entreprise et la fréquentation de notre site.`)}</p> : null}
      {d.motifs.length > 1 ? (
        <div className="rff-mt">
          <h3 className="rff-k">{typo("Motifs déclarés")}</h3>
          <ul className="rff-barres">
            {d.motifs.map((m) => (
              <li key={m.categorie}>
                <span>{typo(LIBELLES_CATEGORIE[m.categorie] ?? "Autre motif")}</span>
                <span className="rff-barres__p" aria-hidden="true"><i style={{ width: `${(m.nombre / max) * 100}%` }} /></span>
                <span className="rff-barres__n">{m.nombre.toLocaleString("fr-FR")}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <h3 className="rff-k rff-mt">{typo("Derniers dossiers")}</h3>
      <ul className="rff-lignes">{d.derniers.map((x) => <Ligne key={x.reference} d={x} />)}</ul>
      <div className="rff-suite">
        {tous && d.total > d.derniers.length ? <Link href={tous.href} className="rff-lien">{typo(tous.libelle)} <Fleche taille={13} /></Link> : null}
        <p className="rff-source">
          {typo("Chaque dossier est déclaré par un client, sous sa responsabilité. L’entreprise peut répondre ou contester.")} <Link href="/methodologie#indicateurs">{typo("Comment ces chiffres sont calculés")}</Link>
        </p>
      </div>
    </>
  );
}
