import { FormulaireAction, type EtatAction } from "@/components/formulaire-action";
import { typo } from "@/lib/typographie";

/** « Cette information est fausse » : le même formulaire pour une société et pour une boutique. */
export function FormulaireErreur({ slug, donnees, action }: { slug: string; donnees: string[]; action: (etat: EtatAction, donnees: FormData) => Promise<EtatAction> }) {
  const facultatif = <span className="rf-champ__label-facultatif">(facultatif)</span>;
  const deux = { gap: 18, gridTemplateColumns: "repeat(auto-fit,minmax(min(230px,100%),1fr))" };
  return (
    <div className="rf-carte rf-mt-24" style={{ padding: 24 }}>
      <FormulaireAction action={action} libelle="Envoyer">
        <input type="hidden" name="slug" value={slug} />

        <div>
          <label className="rf-champ__label" htmlFor="champ">{typo("Quelle information est fausse ?")}</label>
          <select id="champ" name="champ" className="rf-select" required defaultValue="">
            <option value="" disabled>Choisir</option>
            {donnees.map((d) => <option key={d} value={d}>{typo(d)}</option>)}
          </select>
        </div>

        <div className="rf-grille rf-mt-18" style={deux}>
          <div>
            <label className="rf-champ__label" htmlFor="valeurActuelle">{typo("Ce qui est affiché ")}{facultatif}</label>
            <input id="valeurActuelle" name="valeurActuelle" className="rf-input" maxLength={300} />
          </div>
          <div>
            <label className="rf-champ__label" htmlFor="valeurProposee">{typo("Ce qui est exact ")}{facultatif}</label>
            <input id="valeurProposee" name="valeurProposee" className="rf-input" maxLength={300} />
          </div>
        </div>

        <div className="rf-mt-18">
          <label className="rf-champ__label" htmlFor="explication">Explication</label>
          <textarea id="explication" name="explication" rows={5} required minLength={20} maxLength={1500} className="rf-textarea" aria-describedby="explication-aide" />
          <p id="explication-aide" className="rf-legende rf-mt-6">
            {typo("Dites où l’on peut le vérifier : une page du site, une annonce officielle, un registre. N’écrivez aucune donnée privée, ni la vôtre ni celle d’un tiers.")}
          </p>
        </div>

        <div className="rf-grille rf-mt-18" style={deux}>
          <div>
            <label className="rf-champ__label" htmlFor="email">Votre email</label>
            <input id="email" name="email" type="email" required autoComplete="email" className="rf-input" placeholder="vous@courriel.fr" />
          </div>
          <div>
            <label className="rf-champ__label" htmlFor="qualite">{typo("Vous êtes ")}{facultatif}</label>
            <input id="qualite" name="qualite" className="rf-input" maxLength={120} placeholder="ex. client, dirigeant" />
          </div>
        </div>
      </FormulaireAction>
    </div>
  );
}
