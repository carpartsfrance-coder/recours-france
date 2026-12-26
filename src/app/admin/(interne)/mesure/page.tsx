import { arreterEssaiEnCours } from "../../actions-fiches";
import { FormulaireAdmin } from "@/components/admin/formulaire-admin";
import { Courbe, Intervalles } from "@/components/admin/graphiques";
import { jourLong } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { formatDate, formatNombre } from "@/lib/format";
import { pct, points, SEUILS, type EtatDecision, type LigneDecision } from "@/lib/mesure/decisions";
import { ETATS_DECISION, part, type Rapport } from "@/lib/mesure/rapport";
import { JALONS, type Part } from "@/lib/mesure/statistiques";
import { chargerTableau } from "@/lib/mesure/tableau";
import { typo } from "@/lib/typographie";

export const dynamic = "force-dynamic";

const BADGES: Record<EtatDecision, string> = { arreter: "rf-badge--erreur", geler: "rf-badge--erreur", verifier: "rf-badge--alerte", avancer: "rf-badge--succes", rien: "rf-badge--verifie-doux", inconnu: "rf-badge--non-verifie" };
const FAMILLES: Record<string, string> = { accueil: "Accueil", entreprise: "Fiches entreprises", boutique: "Fiches boutiques", annuaire: "Annuaire", guide: "Guides", demarche: "Démarches", plan: "Plan de site", autre: "Autres pages" };
const GESTES: Record<string, string> = { telephone: "Téléphone", courriel: "Courriel", formulaire: "Formulaire du professionnel", "espace-client": "Espace client", suivi: "Suivi de commande", resiliation: "Résiliation", aide: "Page d’aide", mediateur: "Médiateur", demarche: "Commencer un courrier" };
const nommer = (jalon: string) => (jalon === "J0" ? "Avant le départ" : jalon.replace("J", "J+"));
const mesure = (n: number | null) => (n === null ? <span className="rf-micro" style={{ whiteSpace: "nowrap" }}>pas mesuré</span> : formatNombre(n));

export default async function Mesure() {
  const t = await chargerTableau(prisma);
  const { courbes: c, google } = t;
  return (
    <div>
      <h1 className="rf-h1 rf-h1--petit">Mesure</h1>
      <p className="rf-texte rf-mt-8" style={{ maxWidth: 820 }}>{typo("Combien de fiches Google connaît, et si nos changements y sont pour quelque chose. Ce qui n’a pas été relevé est écrit « pas mesuré ».")}</p>

      <div className="rf-tuiles rf-mt-20">
        <Tuile valeur={formatNombre(t.fiches.proposees)} libelle="fiches proposées à Google" base={`comptées aujourd’hui ; ${formatNombre(t.fiches.avecService)} rendent un service vérifié${t.fiches.enSursis ? `, ${formatNombre(t.fiches.enSursis)} attendent des données` : ""}`} />
        <Tuile valeur={google.indexees ? formatNombre(google.indexees.nombre) : null} libelle="pages dans l’index de Google" base={google.indexees ? `selon Google, le ${jourLong(google.indexees.le)}` : "importer l’export « Indexation des pages »"} />
        <Tuile valeur={t.relues7 === null ? null : formatNombre(t.relues7)} libelle="pages relues par Googlebot en 7 jours" base={t.relues7 === null ? "aucun passage vérifié pour l’instant" : `passages vérifiés${t.nonVerifies7 ? ` ; ${formatNombre(t.nonVerifies7)} visiteurs se disaient Googlebot sans preuve` : ""}`} />
        <Tuile valeur={google.clics28 === null ? null : formatNombre(google.clics28)} libelle="clics depuis Google en 28 jours" base={google.jusquau ? `${formatNombre(google.affichages28 ?? 0)} affichages, jusqu’au ${jourLong(google.jusquau)}` : "importer l’export « Performances »"} />
      </div>

      <Titre aide="Ces règles ont été écrites avant l’essai. Elles ne changent pas selon le résultat.">Que faire ?</Titre>
      <Decisions lignes={t.decisions} />

      {t.essai ? <Essai r={t.essai} /> : (
        <>
          <Titre>L’essai</Titre>
          <p className="rf-carte rf-mt-12 rf-texte" style={{ padding: "18px 20px", maxWidth: 820 }}>{typo("Aucun essai préparé. Un essai compare quatre groupes de fiches semblables pour savoir ce qui aide vraiment : c’est la seule façon de ne pas confondre l’effet de nos changements avec celui de Google. Marche à suivre : docs/seo/PROTOCOLE.md.")}</p>
        </>
      )}

      <Titre aide="Une courbe qui monte après un changement ne prouve pas que le changement en est la cause.">Jour après jour, sur 90 jours</Titre>
      <div className="rfm-graphes rf-mt-12">
        <Courbe titre="Fiches proposées et pages indexées" aide="Nos fiches sont comptées chaque nuit. Les pages indexées viennent de Google." jours={c.jours} series={[c.proposees, c.indexees]} />
        <Courbe titre="Passages de Googlebot" aide="Pages lues par jour, robot vérifié." jours={c.jours} series={[c.googlebot]} />
        <Courbe titre="Affichages dans Google" aide="Selon la Search Console, avec trois jours de retard." jours={c.jours} series={[c.affichages]} />
        <Courbe titre="Clics depuis Google" aide="Selon la Search Console, avec trois jours de retard." jours={c.jours} series={[c.clics]} />
      </div>

      <div className="rfm-deux rf-mt-28">
        <div>
          <Titre serre aide={t.technique.actuelle?.pages ? `Sur 7 jours. 95 % des pages partent en moins de ${formatNombre(t.technique.actuelle.p95 ?? 0)} ms${t.technique.initiale?.p95 ? `, contre ${formatNombre(t.technique.initiale.p95)} ms ${t.technique.initialeEst === "avant" ? "avant l’essai" : "la première semaine"}` : ""}.` : "Le serveur n’a encore rien compté."}>Santé du site</Titre>
          {t.familles.length ? (
            <Tableau entetes={["Pages", "Servies", "En erreur"]}>
              {t.familles.map((f) => <tr key={f.famille}><td>{FAMILLES[f.famille] ?? f.famille}</td><td className="rf-nombres">{formatNombre(f.pages)}</td><td className="rf-nombres">{f.erreurs ? `${formatNombre(f.erreurs)} (${pct(f.erreurs / f.pages, 2)})` : "0"}</td></tr>)}
            </Tableau>
          ) : null}
        </div>
        <div>
          <Titre serre aide={t.gestes.length ? "Clics sur 28 jours, comptés sans savoir par qui." : "Aucun clic compté sur 28 jours."}>Ce que les visiteurs utilisent</Titre>
          {t.gestes.length ? <Tableau entetes={["Lien", "Clics"]}>{t.gestes.map((g) => <tr key={g.detail}><td>{GESTES[g.detail] ?? g.detail}</td><td className="rf-nombres">{formatNombre(g.nombre)}</td></tr>)}</Tableau> : null}
        </div>
      </div>
    </div>
  );
}

function Decisions({ lignes }: { lignes: LigneDecision[] }) {
  return (
    <div className="rf-carte rf-mt-12 rf-tableau__defilement" tabIndex={0}>
      <table className="rf-tableau rf-admin-empile">
        <thead><tr><th>Ce qu’on regarde</th><th>État</th><th>Constat</th><th>À faire</th></tr></thead>
        <tbody>
          {lignes.map((d) => (
            <tr key={d.cle}>
              <td style={{ minWidth: 200 }}>{typo(d.observation)}</td>
              <td><span className={`rf-badge rf-badge--xs ${BADGES[d.etat]}`}>{ETATS_DECISION[d.etat]}</span></td>
              <td>{typo(d.constat)}</td><td>{typo(d.action)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Le critère principal dès qu'il se lit, sinon le dernier jalon relevé. */
function aMontrer(r: Rapport): { titre: string; aide: string; de: (g: Rapport["groupes"][number]) => Part } | null {
  const groupes = r.groupes.filter((g) => "ABCD".includes(g.groupe));
  if (groupes.some((g) => g.bilan.observees)) return { titre: "Dans l’index à J+30 et encore à J+60", aide: "C’est le critère choisi avant l’essai.", de: (g) => g.bilan };
  const jalon = [...JALONS].reverse().find((j) => groupes.some((g) => g.jalons[j].observees));
  return jalon ? { titre: `Dans l’index de Google, ${jalon === "J0" ? "avant le départ" : `à ${nommer(jalon)}`}`, aide: jalon === "J0" ? "Le point de départ de chaque groupe." : "Un point d’étape : le critère se lit à J+60.", de: (g) => g.jalons[jalon] } : null;
}

function Essai({ r }: { r: Rapport }) {
  const groupes = r.groupes.filter((g) => "ABCD".includes(g.groupe));
  const montre = aMontrer(r);
  const bornes = r.comparaisons.flatMap((c) => [c.bas, c.haut]);
  const enCours = Boolean(r.departLe && !r.arreteLe);
  return (
    <>
      <Titre aide={[`Liste tirée au sort et figée le ${jourLong(r.figeLe)}`, r.departLe ? `parti le ${jourLong(r.departLe)}${enCours ? `, il y a ${r.jour} jour${r.jour! > 1 ? "s" : ""}` : ""}` : "pas encore parti", r.arreteLe ? `arrêté le ${jourLong(r.arreteLe)} : ${r.motifArret}` : null].filter(Boolean).join(" ; ") + "."}>{`L’essai « ${r.nom} »`}</Titre>

      {montre ? (
        <div className="rfm-graphes rf-mt-12">
          <Intervalles titre={montre.titre} aide={`${montre.aide} La barre montre ce que les fiches sans relevé pourraient changer.`} min={0} max={1} format={(v) => pct(v)}
            lignes={groupes.map((g) => { const p = montre.de(g); return { cle: g.groupe, nom: g.groupe, detail: g.role, valeur: p.part, bas: p.basse, haut: p.haute, etiquette: p.part === null ? "—" : pct(p.part), bulle: part(p) }; })} />
          {r.comparaisons.length ? (
            <Intervalles titre="Écart entre deux groupes" aide="À secteurs et point de départ égaux. Le point est l’écart observé, la barre l’intervalle à 95 % : si elle touche zéro, il n’y a pas de gagnant." min={Math.min(-0.1, Math.floor(Math.min(...bornes) * 20) / 20)} max={Math.max(0.2, Math.ceil(Math.max(...bornes) * 20) / 20)} format={(v) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${formatNombre(Math.round(Math.abs(v) * 100))}`)} seuil={{ valeur: SEUILS.gain, nom: "objectif +10" }}
              lignes={r.comparaisons.map((c) => ({ cle: `${c.essai}${c.temoin}`, nom: `${c.essai} contre ${c.temoin}`, detail: c.libelle, valeur: c.ecart, bas: c.bas, haut: c.haut, etiquette: points(c.ecart), forte: c.principale, bulle: `${points(c.ecart)}, entre ${points(c.bas)} et ${points(c.haut)}` }))} />
          ) : null}
        </div>
      ) : <p className="rf-legende rf-mt-12">{typo("Aucun relevé d’indexation du panel pour l’instant.")}</p>}

      <div className="rf-mt-20" />
      <Tableau entetes={["Groupe", "Fiches", "Suivies", ...JALONS.map(nommer)]} titre="Part du panel dans l’index, à chaque relevé">
        {r.groupes.map((g) => (
          <tr key={g.groupe}>
            <td style={{ minWidth: 190 }}><strong>{g.groupe}</strong> <span className="rf-micro">{typo(g.role)}</span></td>
            <td className="rf-nombres">{formatNombre(g.fiches)}</td><td className="rf-nombres">{formatNombre(g.panel)}</td>
            {JALONS.map((j) => { const p = g.jalons[j]; return <td key={j} className="rf-nombres">{p.part === null ? <span className="rf-micro">—</span> : <>{pct(p.part)}<span className="rf-micro" style={{ display: "block" }}>{typo(`sur ${formatNombre(p.observees)}${p.au ? `, le ${formatDate(p.au)}` : ""}`)}</span></>}</td>; })}
          </tr>
        ))}
      </Tableau>

      <div className="rf-mt-20" />
      <Tableau entetes={["Groupe", "Proposées", "Sorties", "Gagnées", "Perdues", "Relues", "1er passage", "Contacts", "Courriers", "Réglés", "Affichages", "Clics"]} titre="Le reste, depuis le départ">
        {r.groupes.map((g) => {
          const e = g.exhaustifs;
          return (
            <tr key={g.groupe}>
              <td><strong>{g.groupe}</strong></td><td className="rf-nombres">{formatNombre(e.proposees)}</td><td className="rf-nombres">{formatNombre(e.sorties)}</td>
              <td className="rf-nombres">{g.bilan.observees ? formatNombre(g.bilan.gagnees) : "—"}</td><td className="rf-nombres">{g.bilan.observees ? formatNombre(g.bilan.perdues) : "—"}</td>
              <td className="rf-nombres">{e.visitees !== null ? formatNombre(e.visitees) : g.relues.part === null ? "—" : `${pct(g.relues.part)} du panel`}</td>
              <td className="rf-nombres">{g.delaiMedianJours === null ? "—" : `${formatNombre(Math.round(g.delaiMedianJours))} j`}</td>
              <td className="rf-nombres">{formatNombre(e.contacts)}</td><td className="rf-nombres">{formatNombre(e.courriers)}</td><td className="rf-nombres">{formatNombre(e.terminees)}</td>
              <td className="rf-nombres">{mesure(g.estimations?.impressions ?? null)}</td><td className="rf-nombres">{mesure(g.estimations?.clics ?? null)}</td>
            </tr>
          );
        })}
      </Tableau>
      <p className="rf-micro rf-mt-8" style={{ maxWidth: 900 }}>{typo("Gagnées et perdues se comptent sur le panel suivi. Relues : fiches où Googlebot est repassé, avec le délai médian. Contacts : clics sur un contact affiché. Les affichages et les clics sont des estimations de Google ; le reste est compté en entier dans notre base.")}</p>

      <div className="rfm-deux rf-mt-20">
        <div className="rf-carte" style={{ padding: "18px 20px" }}>
          <strong style={{ fontSize: 14.5 }}>Ce que cet essai ne dit pas</strong>
          <ul className="rfm-liste">{[...r.limites, ...r.comparaisons.filter((c) => c.principale).flatMap((c) => c.avertissements)].map((x) => <li key={x}>{typo(x)}</li>)}</ul>
        </div>
        {enCours ? (
          <div className="rf-carte" style={{ padding: "18px 20px" }}>
            <strong style={{ fontSize: 14.5 }}>Arrêter l’essai</strong>
            <p className="rf-legende rf-mt-4">{typo("Toutes les fiches retrouvent la page complète la nuit suivante. Un essai arrêté ne se relance pas.")}</p>
            <FormulaireAdmin action={arreterEssaiEnCours} champsCaches={{ nom: r.nom }} boutons={[{ valeur: "arreter", libelle: "Arrêter l’essai", variante: "danger" }]}>
              <label className="rf-etiquette rf-mt-12" style={{ display: "block" }}>Pourquoi
                <input name="motif" required minLength={5} maxLength={300} autoComplete="off" className="rf-input" style={{ width: "100%", marginTop: 6 }} />
              </label>
            </FormulaireAdmin>
          </div>
        ) : null}
      </div>
    </>
  );
}

const Tuile = ({ valeur, libelle, base }: { valeur: string | null; libelle: string; base: string }) => (
  <div className="rf-tuile"><div className={valeur === null ? "rf-tuile__valeur rfm-inconnu" : "rf-tuile__valeur"}>{valeur ?? "pas mesuré"}</div><div className="rf-tuile__libelle">{typo(libelle)}</div><div className="rf-tuile__base">{typo(base)}</div></div>
);
const Titre = ({ children, aide, serre }: { children: string; aide?: string; serre?: boolean }) => (
  <>
    <h2 className={serre ? undefined : "rf-mt-28"} style={{ fontSize: 17, fontWeight: 700 }}>{typo(children)}</h2>
    {aide ? <p className="rf-legende rf-mt-4" style={{ maxWidth: 820 }}>{typo(aide)}</p> : null}
  </>
);
const Tableau = ({ entetes, titre, children }: { entetes: string[]; titre?: string; children: React.ReactNode }) => (
  <div className="rf-carte rf-mt-12 rf-tableau__defilement" tabIndex={0} role="region" aria-label={titre ?? entetes[0]}>
    <table className="rf-tableau rfm-tableau">
      {titre ? <caption className="rfm-legende-tableau">{typo(titre)}</caption> : null}
      <thead><tr>{entetes.map((e) => <th key={e}>{typo(e)}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
