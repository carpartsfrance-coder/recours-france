import Link from "next/link";
import { Alerte, Fleche, Info } from "@/components/refonte/icones";
import { jourLong } from "@/lib/dates";
import type { EvenementImportant, FaitCourt } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";
import { LienSortant, Source } from "./commun";

const TITRES: Record<string, string> = {
  site: "Site de vente", editeur: "Site internet", vendeur: "Vendeur", choix: "Vendeurs", piste: "Vendeur à confirmer", plateforme: "Place de marché", partenaire: "Qui facture",
  regle: "Conditions", dossiers: "Dossiers publics", comptes: "Derniers comptes", depot: "Comptes", rge: "Qualification", etablissements: "Établissements", anciennete: "Ancienneté",
};

/** La réponse immédiate : deux ou trois faits que cette fiche est seule à donner, chacun avec sa source. */
export function Faits({ faits }: { faits: FaitCourt[] }) {
  if (!faits.length) return null;
  return (
    <ul className="rff-faits" data-n={faits.length}>
      {faits.map((f) => (
        <li key={f.cle} className="rff-fait">
          <span className="rff-k">{typo(TITRES[f.cle] ?? "À savoir")}</span>
          <p>{typo(f.texte)}</p>
          <Source preuve={f.preuve} sansPrefixe />
        </li>
      ))}
    </ul>
  );
}

/** Ce qui change l'interlocuteur, avec sa date. Une annonce ancienne ou sans effet n'est pas ici. */
export function Evenement({ e }: { e: EvenementImportant }) {
  const grave = ["liquidation", "redressement", "cloture", "cessation", "rappel"].includes(e.cle);
  const Icone = grave ? Alerte : Info;
  return (
    <aside className={`rff-evenement${grave ? " rff-evenement--grave" : ""}`} aria-label="À savoir avant d’écrire">
      <Icone taille={20} />
      <div>
        <p className="rff-evenement__t">
          {typo(e.titre)} {e.le ? <time dateTime={e.le}>{jourLong(e.le)}</time> : null}
        </p>
        <p>{typo(e.texte)}</p>
        <p className="rff-evenement__c">{typo(e.consequence)}</p>
        <div className="rff-evenement__pied">
          {e.lien ? (
            e.lien.url.startsWith("/") ? (
              <Link href={e.lien.url}>{typo(e.lien.libelle)} <Fleche taille={13} /></Link>
            ) : (
              <LienSortant href={e.lien.url}>{typo(e.lien.libelle)}</LienSortant>
            )
          ) : null}
          <Source preuve={e.preuve} />
        </div>
      </div>
    </aside>
  );
}
