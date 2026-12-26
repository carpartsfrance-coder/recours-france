import Link from "next/link";
import type { ReactNode } from "react";
import { corrigerFiche, deciderContact, nommerVendeur, refaireFiche, remettreSurLeSite, retirerCorrection, retirerDuSite, revoirSite } from "../../actions-fiches";
import { FormulaireAdmin } from "@/components/admin/formulaire-admin";
import { normaliserDomaine } from "@/lib/boutiques";
import { versJour } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { CHAMPS_CORRIGEABLES, champCorrigeable, correctionsDe } from "@/lib/faits/corrections";
import { questionsAVoir, TYPES_QUESTION } from "@/lib/faits/decisions";
import { CHAMPS_MASQUABLES } from "@/lib/faits/retraits";
import type { TypeDeQuestion } from "@/lib/faits/verifications";
import { formatDate, formatNombre, formatSiren } from "@/lib/format";
import { LIBELLES_CANAL } from "@/lib/parcours/parcours";
import { differences } from "@/lib/publication/differences";
import { decisionEnClair, lignesDe, preuvesDesRegles } from "@/lib/publication/expliquer";
import { lireFiche } from "@/lib/publication/lire";
import type { TypeSuivi } from "@/lib/publication/reconstruire";

export const dynamic = "force-dynamic";

const ORIGINES: Record<string, string> = { SIRENE: "Diffusion restreinte à l’Insee", OPPOSITION: "Opposition de la personne", RECTIFICATION: "Rectification demandée", MODERATION: "Modération" };
const CONTROLES: Record<string, { libelle: string; classe: string }> = {
  AUTOMATIQUE: { libelle: "Lu par le robot", classe: "rf-badge--non-verifie" }, VALIDE: { libelle: "Vérifié à la main", classe: "rf-badge--succes" }, REFUSE: { libelle: "Caché", classe: "rf-badge--erreur" },
  EN_ATTENTE: { libelle: "En attente", classe: "rf-badge--alerte" }, EXPIRE: { libelle: "Expiré", classe: "rf-badge--alerte" },
};
const CHAMP = { fontSize: 13.5, minHeight: 38, padding: "8px 12px", marginTop: 4 } as const;

/** Un SIREN, un SIRET ou un nom de domaine. Le reste se cherche dans « Fiches entreprises ». */
function cleDe(q: string): { type: TypeSuivi; cle: string } | null {
  const chiffres = q.replace(/[\s\u00a0\u202f]/g, "");
  if (/^\d{9}(\d{5})?$/.test(chiffres)) return { type: "ENTREPRISE", cle: chiffres.slice(0, 9) };
  const domaine = q.includes(".") ? normaliserDomaine(q) : null;
  return domaine ? { type: "BOUTIQUE", cle: domaine } : null;
}

export default async function Atelier({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 253) : "";
  const cible = cleDe(q);
  return (
    <div>
      <h1 className="rf-h1 rf-h1--petit">Atelier d’une fiche</h1>
      <p className="rf-texte rf-mt-8" style={{ maxWidth: 820 }}>D’où vient chaque information, pourquoi Google voit la page ou non, et ce que vous pouvez corriger, cacher ou retirer.</p>
      <form method="get" className="rf-ligne rf-mt-16" style={{ gap: 8 }}>
        <input name="q" defaultValue={q} required aria-label="SIREN ou nom de domaine" placeholder="SIREN ou nom de domaine" className="rf-input" style={{ ...CHAMP, marginTop: 0, maxWidth: 360 }} />
        <button type="submit" className="rf-btn rf-btn--xs rf-btn--primaire">Ouvrir</button>
        <Link href="/admin/entreprises" style={{ fontSize: 13 }}>Chercher par nom</Link>
      </form>
      {q && !cible ? <p className="rf-encart rf-encart--alerte rf-mt-20">Écrivez un SIREN de neuf chiffres ou un nom de domaine. Pour un nom, passez par <Link href={`/admin/entreprises?q=${encodeURIComponent(q)}`}>Fiches entreprises</Link>.</p> : null}
      {cible ? <Fiche {...cible} demande={typeof params.demande === "string" ? params.demande : null} /> : null}
    </div>
  );
}

async function Fiche({ type, cle, demande }: { type: TypeSuivi; cle: string; demande: string | null }) {
  const entreprise = type === "ENTREPRISE";
  const societe = entreprise ? await prisma.entreprise.findUnique({ where: { siren: cle }, select: { id: true, denomination: true, boutiques: { select: { domaine: true } } } }) : null;
  const domaines = entreprise ? (societe?.boutiques ?? []).map((b) => b.domaine) : [cle];
  const [lue, retraits, corrections, contacts, versions, questions, journal, erreur] = await Promise.all([
    entreprise ? lireFiche(prisma, "ENTREPRISE", cle) : lireFiche(prisma, "BOUTIQUE", cle),
    prisma.retraitDiffusion.findMany({ where: { sujetType: type, sujetCle: cle, leveLe: null }, orderBy: { poseLe: "desc" } }),
    entreprise ? correctionsDe(prisma, cle) : [],
    prisma.canalContact.findMany({ where: { remplaceLe: null, ...(entreprise ? { siren: cle } : { domaine: cle }) }, orderBy: [{ domaine: "asc" }, { type: "asc" }, { valeur: "asc" }], take: 60 }),
    prisma.versionFiche.findMany({ where: { type, cle }, orderBy: { numero: "desc" }, take: 2 }),
    prisma.verification.findMany({ where: { AND: [questionsAVoir(), { OR: [{ sujetType: type, sujetCle: cle }, { sujetType: "DOMAINE", sujetCle: { in: domaines } }] }] }, orderBy: { priorite: "asc" }, take: 20 }),
    prisma.journalAction.findMany({ where: { cibleId: cle }, orderBy: { creeLe: "desc" }, take: 20, include: { admin: { select: { nom: true } } } }),
    demande ? (entreprise ? prisma.correction.findFirst({ where: { id: demande, entrepriseId: societe?.id ?? "" } }) : prisma.correctionBoutique.findFirst({ where: { id: demande, domaine: cle } })) : null,
  ]);
  const caches = { type, cle };
  if (!lue && !societe && retraits.length === 0) return <p className="rf-encart rf-encart--alerte rf-mt-20">{entreprise ? <>Aucune société ne porte ce numéro ici. Vous pouvez l’importer depuis <Link href="/admin/entreprises">Fiches entreprises</Link>.</> : "Aucune fiche pour ce site. Il en faut une preuve : des conditions de vente lues, ou une société nommée."}</p>;

  const c = lue?.contenu ?? null;
  const lignes = c ? lignesDe(c, await preuvesDesRegles(prisma, c)) : [];
  const changements = versions.length === 2 ? differences(versions[1].contenu, versions[0].contenu) : [];
  return (
    <div className="rf-pile rf-mt-20" style={{ gap: 14 }}>
      <section className="rf-carte" style={{ padding: "18px 20px" }}>
        <h2 style={{ fontSize: 19, fontWeight: 700, margin: 0 }}>{c?.nom ?? societe?.denomination ?? cle}</h2>
        <p className="rf-legende rf-mt-4">{entreprise ? `SIREN ${formatSiren(cle)}` : cle}{c ? <> · <Link href={c.chemin} target="_blank">voir la page publique ↗</Link></> : " · aucune page publique"}</p>
        {lue ? (
          <ul className="rf-texte rf-mt-12" style={{ paddingLeft: 18, fontSize: 14, margin: "12px 0 0" }}>
            {decisionEnClair(lue.decision).map((l) => <li key={l}>{l}</li>)}
            {lue.origine === "direct" ? <li>Composée à la lecture : rien d’autre que l’identité n’est enregistré pour elle</li> : null}
          </ul>
        ) : null}
        {retraits.map((r) => (
          <div key={r.id} className="rf-encart rf-encart--alerte rf-mt-12">
            <strong>{r.portee === "FICHE" ? "Fiche retirée du site" : r.portee === "ADRESSE" ? "Adresse retirée" : `Retiré : ${CHAMPS_MASQUABLES.find((x) => x.champ === r.champ)?.libelle.toLowerCase() ?? r.champ}`}</strong>
            <div>{ORIGINES[r.origine]}, le {formatDate(r.poseLe)}{r.auteur ? ` par ${r.auteur}` : ""} : {r.motif}</div>
            {r.origine === "SIRENE" ? <div className="rf-micro rf-mt-6">Seul l’Insee peut lever cette restriction.</div> : (
              <FormulaireAdmin action={remettreSurLeSite} champsCaches={{ id: r.id }} compact boutons={[{ valeur: "lever", libelle: "Remettre sur le site", variante: "neutre" }]}><Motif /></FormulaireAdmin>
            )}
          </div>
        ))}
        <div className="rf-ligne rf-mt-12" style={{ gap: 14, alignItems: "flex-start" }}>
          <FormulaireAdmin action={refaireFiche} champsCaches={caches} compact boutons={[{ valeur: "refaire", libelle: "Recalculer maintenant", variante: "neutre" }]} />
          {domaines.map((d) => <FormulaireAdmin key={d} action={revoirSite} champsCaches={{ domaine: d }} compact boutons={[{ valeur: "revoir", libelle: `Relire ${d}`, variante: "neutre" }]} />)}
        </div>
      </section>

      {questions.length ? (
        <section className="rf-carte" style={{ padding: "16px 20px" }}>
          <h2 className="rf-etiquette">Questions ouvertes</h2>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 14 }}>{questions.map((v) => <li key={v.id}><Link href={`/admin/verifications?type=${v.type}#${v.id}`}>{TYPES_QUESTION[v.type as TypeDeQuestion]?.titre ?? v.type}</Link> : {v.cause}</li>)}</ul>
        </section>
      ) : null}
      {erreur ? (
        <section className="rf-carte" style={{ padding: "16px 20px" }}>
          <h2 className="rf-etiquette">Erreur signalée le {formatDate(erreur.creeLe)}</h2>
          <p style={{ fontSize: 14, margin: "6px 0 0" }}><strong>{erreur.champ}</strong> : « {erreur.valeurActuelle ?? "—"} » devrait être « {erreur.valeurProposee ?? "—"} ».</p>
          <p className="rf-texte rf-mt-6" style={{ fontSize: 13.5 }}>{erreur.explication}</p>
          <p className="rf-micro rf-mt-8">Vérifiez à la source avant de corriger, puis <Link href="/admin/corrections">répondez à la personne</Link>.</p>
        </section>
      ) : null}

      {entreprise && societe ? (
        <Bloc titre={`Corriger une information${corrections.length ? ` · ${corrections.length} en vigueur` : ""}`} ouvert>
          {corrections.map((f) => (
            <div key={f.id} className="rf-tuile" style={{ border: "1px solid var(--rf-separateur)", padding: "12px 14px", marginBottom: 10 }}>
              <strong style={{ fontSize: 14 }}>{champCorrigeable(f.champ)?.libelle} : {String(f.valeur)}</strong>
              <div className="rf-micro rf-mt-4">La source disait : {String(f.avant ?? "rien")} · {f.controlePar}, le {formatDate(f.controleLe)} : {f.motif}{f.urlSource ? <> · <a href={f.urlSource} target="_blank" rel="noopener noreferrer nofollow">preuve ↗</a></> : null}</div>
              <FormulaireAdmin action={retirerCorrection} champsCaches={{ id: f.id }} compact boutons={[{ valeur: "retirer", libelle: "Revenir à la source", variante: "neutre" }]}><Motif /></FormulaireAdmin>
            </div>
          ))}
          <FormulaireAdmin action={corrigerFiche} champsCaches={{ siren: cle }} boutons={[{ valeur: "corriger", libelle: "Enregistrer la correction", variante: "primaire" }]}>
            <div className="rf-grille rf-grille--260" style={{ gap: 12 }}>
              <Libelle texte="Information"><select name="champ" className="rf-select" style={CHAMP}>{CHAMPS_CORRIGEABLES.map((x) => <option key={x.champ} value={x.champ}>{x.libelle}</option>)}</select></Libelle>
              <Libelle texte="Valeur juste"><input name="valeur" required maxLength={240} defaultValue={erreur?.valeurProposee ?? ""} className="rf-input" style={CHAMP} /></Libelle>
              <Libelle texte="Adresse de la preuve"><input name="urlSource" type="url" placeholder="https://" className="rf-input" style={CHAMP} /></Libelle>
              <Libelle texte="À relire le (un an par défaut)"><input name="revoirLe" type="date" min={versJour(new Date())!} className="rf-input" style={CHAMP} /></Libelle>
            </div>
            <Motif />
          </FormulaireAdmin>
          <p className="rf-micro rf-mt-8">{CHAMPS_CORRIGEABLES.map((x) => `${x.libelle} : ${x.aide.toLowerCase()}`).join(" · ")}</p>
          <p className="rf-micro rf-mt-8">La donnée du registre reste rangée telle quelle. Si elle change, la correction revient dans « Vérifications ».</p>
        </Bloc>
      ) : null}
      {!entreprise ? (
        <Bloc titre="Dire quelle société vend sur ce site" ouvert={!c || (c.type === "BOUTIQUE" && !c.vendeur)}>
          <FormulaireAdmin action={nommerVendeur} champsCaches={{ domaine: cle }} boutons={[{ valeur: "vendeur", libelle: "C’est cette société", variante: "primaire" }]}>
            <Libelle texte="SIREN de la société"><input name="vendeur" required inputMode="numeric" autoComplete="off" className="rf-input" style={{ ...CHAMP, display: "block", maxWidth: 260 }} /></Libelle>
            <Motif aide="Où l’avez-vous lu ?" />
          </FormulaireAdmin>
          <p className="rf-micro rf-mt-8">Le vendeur précédent garde ses dates, ses avis et ses dossiers. Le robot ne reviendra pas sur ce choix sans vous le demander.</p>
        </Bloc>
      ) : null}

      <Bloc titre={`Contacts lus sur les sites · ${contacts.length}`}>
        {contacts.length === 0 ? <p className="rf-legende">Aucun contact enregistré.</p> : (
          <div className="rf-tableau__defilement" tabIndex={0}><table className="rf-tableau rf-admin-empile"><thead><tr><th>Contact</th><th>Preuve</th><th>État</th><th>Décision</th></tr></thead><tbody>
            {contacts.map((k) => (
              <tr key={k.id}>
                <td><strong style={{ overflowWrap: "anywhere" }}>{k.valeur}</strong><span className="rf-micro" style={{ display: "block" }}>{LIBELLES_CANAL[k.type] ?? k.type}{k.service && k.service !== "tous" ? ` · ${k.service}` : ""}{k.destinataires === "PROFESSIONNELS" ? " · réservé aux professionnels, jamais montré" : ""}</span></td>
                <td style={{ maxWidth: 340 }}><span className="rf-micro">« {k.preuve.slice(0, 200)} »</span> <a href={k.urlSource} target="_blank" rel="noopener noreferrer nofollow" style={{ fontSize: 12.5 }}>page ↗</a></td>
                <td><span className={`rf-badge rf-badge--xs ${CONTROLES[k.controle].classe}`}>{CONTROLES[k.controle].libelle}</span><span className="rf-micro" style={{ display: "block", marginTop: 4 }}>jusqu’au {formatDate(k.echeanceLe)}</span></td>
                <td><FormulaireAdmin action={deciderContact} champsCaches={{ id: k.id }} compact boutons={k.controle === "REFUSE" ? [{ valeur: "montrer", libelle: "Montrer", variante: "neutre" }] : [{ valeur: "confirmer", libelle: "Toujours bon", variante: "neutre" }, { valeur: "cacher", libelle: "Cacher", variante: "danger" }]} /></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </Bloc>

      {c ? (
        <Bloc titre={`Ce que la page affiche, ligne par ligne · ${lignes.length}`}>
          <p className="rf-micro" style={{ marginBottom: 8 }}>Titre dans Google : {c.titre}<br />Description : {c.description}</p>
          <div className="rf-tableau__defilement" tabIndex={0}><table className="rf-tableau rf-admin-empile"><thead><tr><th>Bloc</th><th>Affiché</th><th>Source et preuve</th></tr></thead><tbody>
            {lignes.map((l, i) => (
              <tr key={i}>
                <td style={{ whiteSpace: "nowrap" }}>{l.bloc}</td><td style={{ overflowWrap: "anywhere" }}>{l.valeur}</td>
                <td><span className="rf-legende">{l.source}{l.le ? ` · ${l.le}` : ""}{l.url ? <> · <a href={l.url} target="_blank" rel="noopener noreferrer nofollow">voir ↗</a></> : null}</span>{l.preuve ? <span className="rf-micro" style={{ display: "block", marginTop: 3 }}>« {l.preuve.slice(0, 220)} »</span> : null}</td>
              </tr>
            ))}
          </tbody></table></div>
        </Bloc>
      ) : null}

      {versions.length ? (
        <Bloc titre={versions.length === 2 ? `Ce qui a changé entre les versions ${versions[1].numero} et ${versions[0].numero}` : `Une seule version, du ${formatDate(versions[0].creeLe)}`} ouvert={changements.length > 0}>
          {versions.length === 2 ? <p className="rf-micro" style={{ marginBottom: 8 }}>Du {formatDate(versions[1].creeLe)} au {formatDate(versions[0].creeLe)}.{changements.length === 0 ? " Rien de visible n’a changé : seul l’état de la page a bougé." : ""}</p> : null}
          {changements.map((d) => (
            <div key={d.bloc} style={{ marginBottom: 14 }}>
              <div className="rf-etiquette">{d.bloc}</div>
              {d.moins.length ? <ul className="rf-admin-difference"><li className="rf-micro">Avant</li>{d.moins.slice(0, 12).map((x) => <li key={x}>− {x}</li>)}{d.moins.length > 12 ? <li className="rf-micro">et {d.moins.length - 12} autres lignes</li> : null}</ul> : null}
              {d.plus.length ? <ul className="rf-admin-difference rf-admin-difference--plus"><li className="rf-micro">Après</li>{d.plus.slice(0, 12).map((x) => <li key={x}>+ {x}</li>)}{d.plus.length > 12 ? <li className="rf-micro">et {d.plus.length - 12} autres lignes</li> : null}</ul> : null}
            </div>
          ))}
        </Bloc>
      ) : null}

      <Bloc titre="Retirer du site">
        <p className="rf-texte" style={{ fontSize: 13.5, marginBottom: 10 }}>Le retrait est immédiat : page, listes, plan de site, recherche et liens des autres fiches. Un import ou un retour en arrière ne la fera pas réapparaître. Les dossiers des consommateurs restent dans leur espace privé.</p>
        <FormulaireAdmin action={retirerDuSite} champsCaches={caches} boutons={[{ valeur: "retirer", libelle: "Retirer", variante: "danger" }]}>
          <div className="rf-grille rf-grille--260" style={{ gap: 12 }}>
            <Libelle texte="Quoi"><select name="quoi" required defaultValue="" className="rf-select" style={CHAMP}><option value="">Choisir…</option>{CHAMPS_MASQUABLES.map((x) => <option key={x.champ} value={x.champ}>{x.libelle}</option>)}{entreprise ? <option value="ADRESSE">L’adresse</option> : null}<option value="FICHE">Toute la fiche</option></select></Libelle>
            <Libelle texte="Raison"><select name="origine" className="rf-select" style={CHAMP}><option value="RECTIFICATION">Donnée fausse ou périmée</option><option value="OPPOSITION">La personne s’y oppose (RGPD)</option><option value="MODERATION">Décision de Recours France</option></select></Libelle>
            <Libelle texte={`Pour toute la fiche : recopiez ${entreprise ? "le SIREN" : "le nom de domaine"}`}><input name="confirmation" autoComplete="off" className="rf-input" style={CHAMP} /></Libelle>
          </div>
          <Motif />
        </FormulaireAdmin>
        <p className="rf-micro rf-mt-8">Pour une opposition sur toute la fiche, la société est effacée de la base : seuls restent son numéro et la raison du retrait.</p>
      </Bloc>

      {journal.length ? (
        <Bloc titre={`Décisions prises ici · ${formatNombre(journal.length)}`}>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>{journal.map((j) => <li key={j.id}>{formatDate(j.creeLe)}, {j.admin?.nom ?? "—"} : <span className="rf-mono" style={{ fontSize: 12 }}>{j.action}</span>{j.detail ? ` — ${j.detail}` : ""}</li>)}</ul>
        </Bloc>
      ) : null}
    </div>
  );
}

const Bloc = ({ titre, ouvert = false, children }: { titre: string; ouvert?: boolean; children: ReactNode }) => (
  <details className="rf-carte rf-admin-bloc" open={ouvert}><summary>{titre}</summary><div>{children}</div></details>
);
const Libelle = ({ texte, children }: { texte: string; children: ReactNode }) => <label className="rf-etiquette" style={{ display: "block" }}>{texte}{children}</label>;
const Motif = ({ aide = "Ce que vous avez vérifié, et où" }: { aide?: string }) => <label className="rf-etiquette rf-mt-10" style={{ display: "block" }}>Pourquoi<input name="motif" required minLength={5} maxLength={500} placeholder={aide} className="rf-input" style={CHAMP} /></label>;
