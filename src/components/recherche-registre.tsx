"use client";

import { useActionState } from "react";
import { chercherAuRegistre, ouvrirDepuisRegistre, type EtatRegistre } from "@/app/entreprises/actions-registre";
import { typo } from "@/lib/typographie";

/** Recherche dans le registre public, à la demande du visiteur. */
export function RechercheRegistre({ requete }: { requete: string }) {
  const [etat, chercher, enCours] = useActionState<EtatRegistre, FormData>(chercherAuRegistre, {});
  return (
    <section className="rf-carte rf-carte--teintee rf-mt-20" style={{ padding: "22px 24px" }} aria-labelledby="registre-t">
      <h2 id="registre-t" style={{ fontSize: 17, fontWeight: 700 }}>Vous ne trouvez pas l’entreprise&nbsp;?</h2>
      <p className="rf-texte rf-mt-6" style={{ fontSize: 14, maxWidth: 680 }}>
        Une société créée récemment peut manquer ici. Nous pouvons la chercher dans le registre public. Si c’est une
        boutique sans société connue, déclarez-la directement avec l’adresse de son site.
      </p>
      <form action={chercher} className="rf-ligne rf-mt-14" style={{ gap: 10, flexWrap: "wrap" }}>
        <input type="hidden" name="q" value={requete} />
        {requete ? (
          <button type="submit" className="rf-btn rf-btn--primaire rf-btn--sm" disabled={enCours}>
            {enCours ? "Recherche en cours…" : typo(`Chercher « ${requete} » au registre`)}
          </button>
        ) : null}
        <a href="/signaler/autre" className="rf-btn rf-btn--neutre rf-btn--sm">Déclarer sans la trouver</a>
      </form>
      <div role="status" aria-live="polite">
        {etat.erreur ? <p className="rf-encart rf-encart--alerte rf-mt-14">{etat.erreur}</p> : null}
        {etat.resultats && etat.resultats.length === 0 ? (
          <p className="rf-texte rf-mt-14">Le registre ne connaît aucune entreprise de ce nom.</p>
        ) : null}
        {etat.resultats && etat.resultats.length > 0 ? (
          <ul className="rf-mt-14" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {etat.resultats.map((r) => (
              <li key={r.siren} className="rf-carte" style={{ padding: "12px 16px", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ flex: "1 1 260px", minWidth: 0 }}>
                  <strong>{r.nom}</strong>
                  <span className="rf-micro" style={{ display: "block" }}>
                    {[r.detail, `SIREN ${r.sirenLisible}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {r.slug ? (
                  <a href={`/entreprises/${r.slug}`} className="rf-btn rf-btn--secondaire rf-btn--sm">Voir la fiche</a>
                ) : (
                  <form action={ouvrirDepuisRegistre}>
                    <input type="hidden" name="siren" value={r.siren} />
                    <button type="submit" className="rf-btn rf-btn--secondaire rf-btn--sm">Faire une réclamation</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
