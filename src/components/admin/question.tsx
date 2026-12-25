import Link from "next/link";
import type { ReactNode } from "react";
import type { Mediateur } from "@prisma/client";
import { trancherQuestion } from "@/app/admin/actions-fiches";
import { jourLong, jourValide, versJour } from "@/lib/dates";
import type { QuestionAffichee, SocieteCitee } from "@/lib/faits/decisions";
import { LIBELLES_ROLE } from "@/lib/faits/exploitant";
import type { SourceComparee } from "@/lib/faits/verifications";
import { formatDate, formatSiren } from "@/lib/format";
import { typo } from "@/lib/typographie";
import { FormulaireAdmin } from "./formulaire-admin";

type Societes = Map<string, SocieteCitee>;
const estSiren = (v: unknown): v is string => typeof v === "string" && /^\d{9}$/.test(v);

export function NomSociete({ siren, societes }: { siren: string; societes: Societes }) {
  const s = societes.get(siren);
  return (
    <>
      {s ? <Link href={`/admin/fiches?q=${siren}`}>{s.nom}</Link> : "Société absente du catalogue"}
      <span className="rf-micro" style={{ display: "block", marginTop: 2 }}>SIREN {formatSiren(siren)}{s ? ` · ${s.detail}` : ""}</span>
    </>
  );
}

/** Une valeur rangée en base, telle qu'une personne la lit. Une liste de choix n'en est pas une : elle s'affiche dans le formulaire. */
function valeurLisible(v: unknown, societes: Societes): ReactNode {
  if (v === null || v === undefined || v === "") return null;
  if (estSiren(v)) return <NomSociete siren={v} societes={societes} />;
  if (typeof v === "number") return v.toLocaleString("fr-FR");
  if (typeof v === "string") return jourValide(v) ? jourLong(v) : v;
  return null;
}

/** Ce dont parle la question, avec un lien vers la fiche de travail. */
export function SujetQuestion({ v, societes }: { v: QuestionAffichee["v"]; societes: Societes }) {
  if (v.sujetType === "ENTREPRISE") return <Link href={`/admin/fiches?q=${v.sujetCle}`}>{societes.get(v.sujetCle)?.nom ?? formatSiren(v.sujetCle)}</Link>;
  if (v.sujetType === "DOMAINE" || v.sujetType === "BOUTIQUE") return <Link href={`/admin/fiches?q=${v.sujetCle}`}>{v.sujetCle}</Link>;
  const p = v.valeurProposee as { nom?: string; entite?: string } | null;
  return <>{p?.nom ?? p?.entite ?? v.sujetCle}</>;
}

export function CarteQuestion({ question: { v, type, choix }, societes, mediateurs }: { question: QuestionAffichee; societes: Societes; mediateurs: Pick<Mediateur, "id" | "nom">[] }) {
  const sources = v.sources as SourceComparee[];
  const actuelle = valeurLisible(v.valeurActuelle, societes);
  const proposee = valeurLisible(v.valeurProposee, societes);
  const champ = `q-${v.id}`;
  return (
    <article className="rf-carte" id={v.id} style={{ padding: "18px 20px" }}>
      <div className="rf-ligne" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{type?.titre ?? "Question d’une autre version du site"}</h2>
        <span className="rf-legende">depuis le {formatDate(v.creeLe)}</span>
      </div>
      <p style={{ fontSize: 15, fontWeight: 600, margin: "8px 0 0" }}><SujetQuestion v={v} societes={societes} />{v.sujetType === "DOMAINE" ? <> · <a href={`https://${v.sujetCle}`} target="_blank" rel="noopener noreferrer nofollow">voir le site ↗</a></> : null}</p>
      <p className="rf-texte rf-mt-6" style={{ fontSize: 14 }}>{typo(v.cause)}</p>

      <div className="rf-admin-question rf-mt-14">
        <div className="rf-min0">
          <div className="rf-etiquette">Ce que disent les sources</div>
          <div className="rf-tuiles rf-mt-6 rf-admin-sources">
            {sources.map((s, i) => (
              <div key={i} className="rf-tuile rf-tuile--moyenne">
                <div className="rf-micro">{s.source}{s.role ? ` · ${LIBELLES_ROLE[s.role]}` : ""}{s.date ? ` · ${jourLong(s.date.slice(0, 10))}` : ""}</div>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 4, overflowWrap: "anywhere" }}>{valeurLisible(s.valeur, societes) ?? "—"}</div>
                {s.preuve ? <blockquote className="rf-admin-preuve">« {s.preuve} »</blockquote> : null}
                {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" style={{ fontSize: 12.5 }}>Voir la preuve ↗</a> : null}
              </div>
            ))}
          </div>
          {actuelle || proposee ? (
            <div className="rf-tuiles rf-mt-12">
              <div className="rf-tuile rf-tuile--moyenne"><div className="rf-etiquette">Sur la fiche aujourd’hui</div><div style={{ fontSize: 14, marginTop: 4 }}>{actuelle ?? "rien"}</div></div>
              <div className="rf-tuile rf-tuile--moyenne"><div className="rf-etiquette">Proposé</div><div style={{ fontSize: 14, marginTop: 4 }}>{proposee ?? (type?.choix ? "à choisir" : "rien")}</div></div>
            </div>
          ) : null}
        </div>

        <div className="rf-min0">
          {type ? <p className="rf-encart rf-encart--doux" style={{ margin: 0 }}>{typo(type.consigne)}</p> : null}
          <FormulaireAdmin
            action={trancherQuestion}
            champsCaches={{ id: v.id }}
            boutons={[
              ...(type ? [{ valeur: "valider", libelle: type.valider, variante: "primaire" as const }] : []),
              ...(type?.refuser ? [{ valeur: "refuser", libelle: type.refuser, variante: "danger" as const }] : []),
              { valeur: "reporter", libelle: "Dans un mois", variante: "neutre" },
              { valeur: "expirer", libelle: "Fermer sans suite", variante: "neutre" },
            ]}
          >
            {type?.choix === "mediateur" ? (
              <label className="rf-etiquette rf-mt-12" style={{ display: "block" }}>Médiateur de la liste officielle
                <select name="choix" className="rf-select" defaultValue="" style={{ fontSize: 13.5, marginTop: 4 }}><option value="">Choisir…</option>{mediateurs.map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}</select>
              </label>
            ) : null}
            {type?.choix === "societe" || type?.choix === "citation" ? (
              <fieldset style={{ border: 0, padding: 0, margin: "12px 0 0" }}>
                <legend className="rf-etiquette">Votre choix</legend>
                {choix.map((c, i) => (
                  <label key={c.valeur} className="rf-radio-carte rf-mt-6" style={{ padding: "9px 12px" }}>
                    <input type="radio" name="choix" value={c.valeur} defaultChecked={choix.length === 1 && i === 0} />
                    <span><span className="rf-radio-carte__titre" style={{ fontSize: 13.5 }}>{c.libelle}</span>{c.detail ? <span className="rf-radio-carte__desc" style={{ fontSize: 12 }}>{c.detail}</span> : null}</span>
                  </label>
                ))}
                {type.choix === "societe" ? (
                  <label className="rf-micro rf-mt-8" style={{ display: "block" }}>{choix.length ? "Une autre société : son SIREN" : "SIREN de la société"}
                    <input name="autre" inputMode="numeric" autoComplete="off" className="rf-input" style={{ fontSize: 13.5, minHeight: 36, padding: "7px 10px", marginTop: 4 }} />
                  </label>
                ) : null}
              </fieldset>
            ) : null}
            <label className="rf-etiquette rf-mt-12" style={{ display: "block" }} htmlFor={champ}>Pourquoi <span className="rf-micro" style={{ textTransform: "none", letterSpacing: 0 }}>(obligatoire pour refuser ou fermer)</span></label>
            <textarea id={champ} name="motif" rows={2} maxLength={500} className="rf-textarea" style={{ fontSize: 13, minHeight: 0, marginTop: 4 }} />
          </FormulaireAdmin>
          {v.decision ? <p className="rf-micro rf-mt-8">Avant : {v.decision}</p> : null}
          {v.reexamenLe ? <p className="rf-micro rf-mt-8">Sans réponse, à revoir le {jourLong(versJour(v.reexamenLe))}.</p> : null}
        </div>
      </div>
    </article>
  );
}
