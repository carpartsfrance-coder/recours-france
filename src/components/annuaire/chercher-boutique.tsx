import { typo } from "@/lib/typographie";

/** Les gens connaissent l'adresse du site, rarement le nom de la société : c'est elle qu'on demande. */
export function ChercherBoutique({ valeur = "" }: { valeur?: string }) {
  return (
    <form action="/boutiques" className="rfa-chercher" role="search" aria-labelledby="rfa-site-titre">
      <label id="rfa-site-titre" htmlFor="rfa-site">{typo("Chercher un site marchand par son adresse")}</label>
      <div>
        <input id="rfa-site" name="q" type="search" className="rf-input" defaultValue={valeur} placeholder="exemple-boutique.fr" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={2} />
        <button type="submit" className="rf-btn rf-btn--primaire">Chercher</button>
      </div>
    </form>
  );
}
