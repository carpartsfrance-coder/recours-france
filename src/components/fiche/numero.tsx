"use client";

import { useState } from "react";
import { comparerNumero, type Comparaison, type SocieteConnue } from "@/lib/referentiels/siren";
import { typo } from "@/lib/typographie";

/**
 * « Est-ce bien ce vendeur ? »
 *
 * La comparaison se fait ici, dans le navigateur. Le numéro tapé n'est envoyé à
 * personne et n'apparaît dans aucune adresse : c'est une recherche privée.
 */
export function ComparerNumero({ siren, nom, connues }: { siren: string | null; nom: string; connues: SocieteConnue[] }) {
  const [saisie, setSaisie] = useState("");
  const [r, setR] = useState<Comparaison | null>(null);
  const bon = r?.etat === "meme";

  return (
    <form
      className="rff-numero"
      onSubmit={(e) => {
        e.preventDefault();
        setR(comparerNumero(saisie, siren ?? "", connues));
      }}
    >
      <label htmlFor="rff-numero">{typo("SIREN, SIRET ou TVA écrit sur votre facture")}</label>
      <div className="rff-numero__l">
        <input id="rff-numero" name="numero" inputMode="text" autoComplete="off" spellCheck={false} placeholder="Ex. 123 456 789" value={saisie} onChange={(e) => { setSaisie(e.target.value); setR(null); }} />
        <button type="submit" className="rff-btn">Comparer</button>
      </div>
      <p className="rff-source">{typo("La comparaison se fait sur votre appareil : rien n’est envoyé.")}</p>
      <div aria-live="polite">
        {r ? (
          <p className={`rff-numero__r${bon ? " rff-numero__r--bon" : r.etat === "autre" || r.etat === "connue" ? " rff-numero__r--autre" : ""}`}>
            {r.etat === "meme" ? typo(`C’est bien ${nom} : le numéro correspond.`) : null}
            {r.etat === "connue" ? <>{typo(r.texte)} <a href={`/entreprises/${r.siren}`} rel="nofollow">Voir sa fiche</a></> : null}
            {r.etat === "autre" ? <>{typo(siren || connues.length ? "Ce numéro désigne une autre entreprise : c’est à elle qu’il faut écrire." : "Ce numéro désigne votre vendeur : c’est à lui qu’il faut écrire.")} <a href={`/entreprises/${r.siren}`} rel="nofollow">Voir sa fiche</a></> : null}
            {r.etat === "invalide" ? typo("Ce numéro n’est pas valide. Vérifiez chaque chiffre : le SIREN en a neuf, le SIRET quatorze.") : null}
            {r.etat === "incomplet" || r.etat === "vide" ? typo("Il manque des chiffres : le SIREN en a neuf, le SIRET quatorze.") : null}
          </p>
        ) : null}
      </div>
    </form>
  );
}
