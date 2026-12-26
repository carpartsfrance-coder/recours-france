"use client";

import { useEffect, useRef } from "react";
import { useFormulaire } from "@/components/saisie-gardee";
import { arreter, type EtatArret } from "./actions";

type Props = {
  jeton: string;
  /** L'entreprise nommée par le lien, si elle est encore suivie. */
  vise: { siren: string; nom: string } | null;
  autres: number;
  /** Le lien demandait de tout arrêter. */
  tout: boolean;
};

const compte = (n: number, autre = "") => `${n}${autre ? ` ${autre}${n > 1 ? "s" : ""}` : ""} entreprise${n > 1 ? "s" : ""}`;

/**
 * Le bouton qui arrête, et qui se presse tout seul.
 *
 * La personne a déjà cliqué une fois, dans son courriel : lui demander un second
 * clic démentirait « en un clic ». Ouvrir la page n'efface pourtant rien, car
 * les messageries ouvrent les liens pour les contrôler. C'est donc la page, une
 * fois affichée, qui envoie la demande ; un contrôle ordinaire ne va pas jusque-là.
 * Sans JavaScript, le bouton reste à presser.
 */
export function FormulaireArret({ jeton, vise, autres, tout }: Props) {
  const { etat, enCours, formulaire } = useFormulaire<EtatArret>(arreter, {});
  /** Posé sur le seul bouton que le lien demandait. */
  const voulu = useRef<HTMLButtonElement>(null);
  const presse = useRef(false);

  useEffect(() => {
    if (presse.current || !voulu.current || navigator.webdriver) return;
    presse.current = true;
    voulu.current.form?.requestSubmit(voulu.current);
  }, []);

  const aArreter = etat.succes ? null : vise;
  const restants = etat.restants ?? autres;
  return (
    <form {...formulaire}>
      <input type="hidden" name="jeton" value={jeton} />
      {etat.erreur ? <div className="rf-encart rf-encart--erreur" role="alert" style={{ marginBottom: 18 }}>{etat.erreur}</div> : null}
      {etat.message ? <div className="rf-encart rf-encart--succes" role="status">{etat.message}</div> : null}

      {aArreter ? (
        <>
          <p className="rf-texte">Pressez ce bouton pour ne plus recevoir d’email sur {aArreter.nom}.</p>
          <button ref={tout ? undefined : voulu} type="submit" name="quoi" value={aArreter.siren} className="rf-btn rf-btn--primaire rf-mt-14" disabled={enCours}>
            {enCours ? "Arrêt en cours…" : "Ne plus suivre cette entreprise"}
          </button>
        </>
      ) : null}

      {restants > 0 ? (
        <div className={aArreter || etat.message ? "rf-mt-24" : undefined}>
          <p className="rf-texte">Vous suivez {aArreter ? `aussi ${compte(restants, "autre")}` : `${etat.succes ? "encore " : ""}${compte(restants)}`}.</p>
          <button ref={tout ? voulu : undefined} type="submit" name="quoi" value="tout" className={`rf-btn ${tout ? "rf-btn--primaire" : "rf-btn--secondaire"} rf-mt-14`} disabled={enCours}>
            {tout && enCours ? "Arrêt en cours…" : "Arrêter tous mes suivis"}
          </button>
        </div>
      ) : null}
    </form>
  );
}
