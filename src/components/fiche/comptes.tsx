import { eurosCourts, tracer, type Barre, type Trace } from "@/lib/analyse/graphique";
import { aDesMontants, etatExercice, margeNette, nomExercice, points, pourcent, taux, type Evolution, type Exercice, type Position, type Poste, type SyntheseFinances } from "@/lib/analyse/finances";
import { annee, jourLong } from "@/lib/dates";
import { typo } from "@/lib/typographie";
import { LienSortant, Repli, pluriel } from "./commun";

/**
 * Les comptes, dits simplement puis montrés.
 *
 * D'abord des phrases, puis deux graphiques séparés — ventes et résultat n'ont
 * pas la même échelle —, puis le tableau qui contient tous les montants. Un
 * montant qui n'est pas public reste un blanc expliqué, jamais un zéro.
 */

function pct(v: number, t: Trace): number {
  return ((v - t.min) / (t.max - t.min)) * 100;
}

function Colonne({ b, t, derniere }: { b: Barre; t: Trace; derniere: boolean }) {
  const zero = pct(0, t);
  const haut = b.valeur === null ? zero : pct(b.valeur, t);
  const bas = Math.min(zero, haut);
  return (
    <div className="rff-col">
      {b.valeur === null ? (
        <span className="rff-col__vide" style={{ bottom: `${zero}%` }}>{typo("non publié")}</span>
      ) : (
        <>
          <i className={b.valeur < 0 ? "rff-col__b rff-col__b--moins" : "rff-col__b"} style={{ bottom: `${bas}%`, height: `${Math.max(Math.abs(haut - zero), 0.8)}%` }} />
          {derniere ? <span className="rff-col__v" style={{ bottom: `${Math.max(haut, zero)}%` }}>{eurosCourts(b.valeur)}</span> : null}
        </>
      )}
      <span className="rff-bulle">
        <strong>{b.valeur === null ? typo(b.manque ?? "montant non publié") : eurosCourts(b.valeur)}</strong>
        {typo(`${b.nom}${b.duree ? `, ${b.duree}` : ""}`)}
      </span>
    </div>
  );
}

function Graphe({ titre, aide, t }: { titre: string; aide: string; t: Trace }) {
  const derniere = t.barres.findLastIndex((b) => b.valeur !== null);
  const resume = t.barres.map((b) => `${b.nom} : ${b.valeur === null ? "non publié" : eurosCourts(b.valeur)}`).join(" ; ");
  return (
    <figure className="rff-graphe">
      <figcaption>
        <strong>{typo(titre)}</strong>
        <span>{typo(aide)}</span>
      </figcaption>
      <div className="rff-graphe__z" role="img" aria-label={typo(`${titre}. ${resume}. Les montants sont repris dans le tableau.`)}>
        <div className="rff-graphe__axe">
          {t.reperes.map((r) => <span key={r} style={{ bottom: `${pct(r, t)}%` }}>{r === 0 ? "0" : eurosCourts(r)}</span>)}
        </div>
        <div className="rff-graphe__plan">
          {t.reperes.map((r) => <i key={r} className={r === 0 ? "rff-graphe__l rff-graphe__l--zero" : "rff-graphe__l"} style={{ bottom: `${pct(r, t)}%` }} />)}
          {t.barres.map((b, i) => <Colonne key={b.cle} b={b} t={t} derniere={i === derniere} />)}
        </div>
        <div className="rff-graphe__x">
          {t.barres.map((b) => <span key={b.cle}>{b.etiquette}</span>)}
        </div>
      </div>
    </figure>
  );
}

const COLONNES: [Poste, string][] = [["chiffreAffaires", "Ventes"], ["resultatNet", "Résultat net"], ["tresorerie", "Trésorerie"], ["dettesFinancieres", "Emprunts"], ["capitauxPropres", "Fonds propres"]];
const montant = (e: Exercice, p: Poste): string => { const v = e.valeurs[p]; return typeof v === "number" ? eurosCourts(v) : "non publié"; };

function Tableau({ lignes, titre, colonnes }: { lignes: Exercice[]; titre: string; colonnes: [Poste, string][] }) {
  return (
    <div className="rff-tableau rff-tableau--chiffres" tabIndex={0} role="region" aria-label={typo(titre)}>
      <table>
        <caption>{typo(titre)}</caption>
        <thead>
          <tr><th scope="col">Exercice</th>{colonnes.map(([p, l]) => <th key={p} scope="col">{typo(l)}</th>)}</tr>
        </thead>
        <tbody>
          {lignes.map((e) => (
            <tr key={`${e.cloture}${e.perimetre}`}>
              <th scope="row">{nomExercice(e)}</th>
              {aDesMontants(e) ? colonnes.map(([p]) => <td key={p} className={typeof e.valeurs[p] === "number" ? undefined : "rff-manque"}>{typo(montant(e, p))}</td>) : (
                <td colSpan={colonnes.length} className="rff-manque">
                  <span>{typo(`${(etatExercice(e) ?? "Montants indisponibles").replace(/ pour l’exercice [^,]+/, "")}${e.publicationLe ? `, annonce du ${jourLong(e.publicationLe)}` : ""}`)}</span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Les postes qu'un client ne cherche pas, mais qu'il a le droit de lire : tous publiés, tous dits en clair. */
const DETAIL: [Poste, string, string | null][] = [
  ["margeBrute", "Marge brute", "les ventes, moins l’achat de ce qui est vendu"],
  ["ebe", "Excédent brut d’exploitation", "ce que l’activité rapporte avant intérêts, impôts et amortissements"],
  ["resultatExploitation", "Résultat d’exploitation", "ce que l’activité rapporte avant intérêts et impôts"],
  ["caf", "Capacité d’autofinancement", "l’argent dégagé dans l’année"],
  ["totalBilan", "Total du bilan", "tout ce que possède la société"],
  ["stocks", "Stocks", null],
  ["creancesClients", "Créances clients", "ce que ses clients lui doivent"],
  ["dettesFournisseurs", "Dettes fournisseurs", "ce qu’elle doit à ses fournisseurs"],
  ["bfr", "Besoin en fonds de roulement", "l’argent immobilisé par l’activité"],
];
const DELAIS: [string, string][] = [["creditFournisseursJours", "Délai pour payer ses fournisseurs"], ["creditClientsJours", "Délai pour être payée par ses clients"]];
/** Au-delà de deux ans, ou en dessous de zéro, c'est une erreur de calcul de la source, pas un délai. */
const jours = (e: Exercice, cle: string): number | null => { const v = e.ratios?.[cle]; return typeof v === "number" && v >= 0 && v <= 730 ? Math.round(v) : null; };

function Detail({ exercices }: { exercices: Exercice[] }) {
  const l = exercices.filter((e) => aDesMontants(e) || DELAIS.some(([d]) => jours(e, d) !== null)).slice(0, 5);
  const postes = DETAIL.filter(([p]) => l.some((e) => typeof e.valeurs[p] === "number"));
  const delais = DELAIS.filter(([d]) => l.some((e) => jours(e, d) !== null));
  if (!postes.length && !delais.length) return null;
  const titre = "Tous les montants publiés";
  return (
    <Repli titre={`Voir ${postes.length + delais.length > 1 ? "les autres montants publiés" : "l’autre montant publié"}`}>
      <div className="rff-tableau rff-tableau--chiffres rff-tableau--postes" tabIndex={0} role="region" aria-label={typo(titre)}>
        <table>
          <caption>{typo(titre)}</caption>
          <thead><tr><th scope="col">Poste</th>{l.map((e) => <th key={e.cloture} scope="col">{nomExercice(e)}</th>)}</tr></thead>
          <tbody>
            {postes.map(([p, nom, aide]) => (
              <tr key={p}>
                <th scope="row">{typo(nom)}{aide ? <span className="rff-petit">{typo(aide)}</span> : null}</th>
                {l.map((e) => <td key={e.cloture} className={typeof e.valeurs[p] === "number" ? undefined : "rff-manque"}>{typo(montant(e, p))}</td>)}
              </tr>
            ))}
            {delais.map(([d, nom]) => (
              <tr key={d}>
                <th scope="row">{typo(nom)}</th>
                {l.map((e) => { const n = jours(e, d); return <td key={e.cloture} className={n === null ? "rff-manque" : undefined}>{typo(n === null ? "non publié" : pluriel(n, "jour"))}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Repli>
  );
}

const SUIVIS: [Poste, string][] = [["chiffreAffaires", "Ventes"], ["resultatNet", "Résultat net"], ["tresorerie", "Trésorerie"], ["dettesFinancieres", "Emprunts"], ["capitauxPropres", "Fonds propres"]];
/** Un pourcentage entre deux montants positifs ; sinon l'écart en euros, qui garde un sens. */
const varie = (e: Evolution | undefined): string => (!e ? "—" : e.pourcent !== null ? pourcent(e.pourcent) : `${e.ecart > 0 ? "+" : ""}${eurosCourts(e.ecart)}`);

function Evolutions({ f }: { f: SyntheseFinances }) {
  const lignes = SUIVIS.filter(([p]) => f.evolutions[p]);
  const durees = ([1, 3, 5] as const).filter((n) => lignes.some(([p]) => f.evolutions[p]?.[n]));
  if (!lignes.length || !durees.length || !f.dernierChiffre) return null;
  const negatif = lignes.some(([p]) => durees.some((n) => f.evolutions[p]?.[n] && f.evolutions[p]![n]!.pourcent === null));
  return (
    <>
      <div className="rff-tableau rff-tableau--chiffres">
        <table>
          <caption>{typo(`Évolution jusqu’à l’exercice ${nomExercice(f.dernierChiffre)}`)}</caption>
          <thead><tr><th scope="col">Poste</th>{durees.map((n) => <th key={n} scope="col">{typo(`Sur ${pluriel(n, "an")}`)}</th>)}</tr></thead>
          <tbody>
            {lignes.map(([p, l]) => (
              <tr key={p}><th scope="row">{typo(l)}</th>{durees.map((n) => <td key={n}>{typo(varie(f.evolutions[p]?.[n]))}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {negatif ? <p className="rff-source">{typo("En euros quand l’un des deux montants est négatif : un pourcentage n’aurait pas de sens.")}</p> : null}
    </>
  );
}

const INDICATEURS: Record<Position["indicateur"], { titre: string; aide: string; dire: (v: number) => string }> = {
  margeNette: { titre: "Marge nette", aide: "ce qui reste sur 100 € vendus", dire: (v) => taux(v) },
  autonomie: { titre: "Part des fonds propres", aide: "ce que l’entreprise finance sans emprunter", dire: (v) => taux(v) },
  evolutionCA: { titre: "Évolution des ventes", aide: "sur un an", dire: (v) => pourcent(v) },
};

function UnePosition({ p, nom }: { p: Position; nom: string }) {
  const i = INDICATEURS[p.indicateur];
  const bas = Math.min(p.q1, p.valeur);
  const haut = Math.max(p.q3, p.valeur);
  const marge = (haut - bas || 1) * 0.12;
  const x = (v: number) => ((v - bas + marge) / (haut - bas + 2 * marge)) * 100;
  const place = p.valeur > p.q3 ? "au-dessus de la plupart" : p.valeur < p.q1 ? "en dessous de la plupart" : "dans la moyenne du groupe";
  return (
    <li>
      <p className="rff-fort">{typo(i.titre)} <span className="rff-petit">{typo(i.aide)}</span></p>
      <div className="rff-situe" role="img" aria-label={typo(`${i.titre} : ${i.dire(p.valeur)} pour ${nom}, ${i.dire(p.mediane)} au milieu du groupe, la moitié du groupe est entre ${i.dire(p.q1)} et ${i.dire(p.q3)}.`)}>
        <i className="rff-situe__b" style={{ left: `${x(p.q1)}%`, width: `${x(p.q3) - x(p.q1)}%` }} />
        <i className="rff-situe__m" style={{ left: `${x(p.mediane)}%` }} />
        <i className="rff-situe__p" style={{ left: `${x(p.valeur)}%` }} />
      </div>
      <p>{typo(`${i.dire(p.valeur)}, ${place}. Le milieu du groupe est à ${i.dire(p.mediane)}, et la moitié des sociétés se trouve entre ${i.dire(p.q1)} et ${i.dire(p.q3)}.`)}</p>
    </li>
  );
}

function Positions({ liste, nom }: { liste: Position[]; nom: string }) {
  if (!liste.length) return null;
  const p = liste[0];
  return (
    <>
      <h3 className="rff-h3">{typo("Par rapport aux sociétés comparables")}</h3>
      <ul className="rff-positions">{liste.map((x) => <UnePosition key={x.indicateur} p={x} nom={nom} />)}</ul>
      <p className="rff-legende" aria-hidden="true">
        <span><i className="rff-legende__p" />{nom}</span><span><i className="rff-legende__m" />{typo("Milieu du groupe")}</span><span><i className="rff-legende__b" />{typo("La moitié des sociétés")}</span>
      </p>
      <p className="rff-source">{typo(`Groupe : ${p.comparables} ${p.groupe}, sans compter ${nom}. Limite : seules les sociétés dont les comptes sont publics y figurent.`)}</p>
    </>
  );
}

export function Comptes({ f, nom }: { f: SyntheseFinances; nom: string }) {
  const ventes = tracer(f.exercices, "chiffreAffaires");
  const resultat = tracer(f.exercices, "resultatNet");
  const colonnes = COLONNES.filter(([p]) => f.exercices.some((e) => typeof e.valeurs[p] === "number"));
  const connus = f.beneficiaires + f.deficitaires;
  const m = f.dernierChiffre ? margeNette(f.dernierChiffre) : null;
  return (
    <>
      <div className="rff-phrases">
        {f.phrases.map((p) => <p key={p}>{typo(p)}</p>)}
        {connus > 2 ? <p>{typo(`Sur ${connus} exercices publiés, ${f.beneficiaires === connus ? "tous sont bénéficiaires" : f.beneficiaires === 0 ? "tous sont déficitaires" : `${f.beneficiaires} ${f.beneficiaires > 1 ? "sont bénéficiaires" : "est bénéficiaire"} et ${f.deficitaires} ${f.deficitaires > 1 ? "sont déficitaires" : "est déficitaire"}`}.`)}</p> : null}
        {f.perimetre === "CONSOLIDE" ? <p>{typo(`Ces comptes sont ceux du groupe : ils additionnent plusieurs sociétés, pas ${nom} seule.`)}</p> : null}
      </div>
      {ventes || resultat ? (
        <div className="rff-graphes">
          {ventes ? <Graphe titre="Chiffre d’affaires" aide="ce qui a été vendu dans l’année" t={ventes} /> : null}
          {resultat ? <Graphe titre="Résultat net" aide="ce qui reste une fois tout payé" t={resultat} /> : null}
        </div>
      ) : null}
      {colonnes.length ? <Tableau lignes={f.exercices.slice(0, 5)} titre="Les cinq derniers exercices" colonnes={colonnes} /> : null}
      {f.exercices.length > 5 ? (
        <Repli titre={`Voir ${pluriel(f.exercices.length - 5, "exercice plus ancien", "exercices plus anciens")}`}>
          <Tableau lignes={f.exercices.slice(5)} titre={`Exercices de ${annee(f.exercices.at(-1)!.cloture)} à ${annee(f.exercices[5].cloture)}`} colonnes={colonnes} />
        </Repli>
      ) : null}
      <Detail exercices={f.exercices} />
      {m !== null && f.marge?.points ? <p className="rff-mt">{typo(`Marge nette : ${taux(m)}, soit ${points(f.marge.points)} en un an.`)}</p> : null}
      <Evolutions f={f} />
      <Positions liste={f.positions} nom={nom} />
      {f.consolide.length ? (
        <Repli titre="Voir les comptes du groupe (consolidés)">
          <p>{typo(`Ils additionnent toutes les sociétés du groupe et ne décrivent pas ${nom} seule.`)}</p>
          <Tableau lignes={f.consolide.slice(0, 5)} titre="Comptes consolidés" colonnes={COLONNES.filter(([p]) => f.consolide.some((e) => typeof e.valeurs[p] === "number"))} />
        </Repli>
      ) : null}
      <Depots f={f} />
    </>
  );
}

function Depots({ f }: { f: SyntheseFinances }) {
  const l = f.exercices.filter((e) => e.depotLe || (e.depotUrl && e.publicationLe)).slice(0, 3);
  const vu = f.dernierChiffre?.montantsLe;
  if (!l.length && !vu) return null;
  return (
    <p className="rff-source">
      {vu ? typo(`Montants : comptes déposés à l’INPI, lus le ${jourLong(vu)}. `) : null}
      {l.length ? typo("Dépôts : ") : null}
      {/* Le dépôt au registre et l'annonce au BODACC sont deux dates : on dit laquelle est laquelle. */}
      {l.map((e, i) => (
        <span key={e.cloture}>
          {i ? " ; " : ""}
          {typo(`exercice ${nomExercice(e)}${e.depotLe ? `, déposé le ${jourLong(e.depotLe)}` : ""}`)}
          {e.depotUrl && e.publicationLe ? <>{", "}<LienSortant href={e.depotUrl}>{typo(`annonce parue au BODACC le ${jourLong(e.publicationLe)}`)}</LienSortant></> : null}
        </span>
      ))}
      {l.length ? "." : null}
    </p>
  );
}
