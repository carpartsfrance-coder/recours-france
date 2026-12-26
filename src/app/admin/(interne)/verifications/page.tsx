import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { CarteQuestion, SujetQuestion } from "@/components/admin/question";
import { jourLong, versJour } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { preparerQuestions, questionsAVoir, TYPES_QUESTION } from "@/lib/faits/decisions";
import type { TypeDeQuestion } from "@/lib/faits/verifications";
import { formatNombre } from "@/lib/format";

export const dynamic = "force-dynamic";

const PAR_PAGE = 20;
const ISSUES: Record<string, { libelle: string; classe: string }> = {
  VALIDEE: { libelle: "Validée", classe: "rf-badge--succes" }, CORRIGEE: { libelle: "Corrigée", classe: "rf-badge--succes" }, REFUSEE: { libelle: "Refusée", classe: "rf-badge--erreur" }, EXPIREE: { libelle: "Fermée", classe: "rf-badge--non-verifie" },
};

export default async function Verifications({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const vue = params.vue === "reglees" || params.vue === "reportees" ? params.vue : "ouvertes";
  const choisi = typeof params.type === "string" && params.type in TYPES_QUESTION ? (params.type as TypeDeQuestion) : null;
  const page = Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1);
  const maintenant = new Date();

  const ou: Prisma.VerificationWhereInput = {
    ...(vue === "reglees" ? { etat: { not: "OUVERTE" } } : vue === "reportees" ? { etat: "OUVERTE", reporteeJusquau: { gt: maintenant } } : questionsAVoir(maintenant)),
    ...(choisi ? { type: choisi } : {}),
  };
  const [parType, reportees, total, lignes] = await Promise.all([
    prisma.verification.groupBy({ by: ["type"], where: questionsAVoir(maintenant), _count: { _all: true } }),
    prisma.verification.count({ where: { etat: "OUVERTE", reporteeJusquau: { gt: maintenant } } }),
    prisma.verification.count({ where: ou }),
    prisma.verification.findMany({ where: ou, orderBy: vue === "reglees" ? { traiteLe: "desc" } : [{ priorite: "asc" }, { creeLe: "asc" }, { id: "asc" }], skip: (page - 1) * PAR_PAGE, take: PAR_PAGE }),
  ]);
  const { questions, societes, mediateurs } = await preparerQuestions(prisma, lignes);
  const ouvertes = parType.reduce((n, t) => n + t._count._all, 0);
  const pages = Math.max(1, Math.ceil(total / PAR_PAGE));
  const lien = (o: { vue?: string; type?: string | null; page?: number }) => {
    const p = new URLSearchParams();
    if (o.vue && o.vue !== "ouvertes") p.set("vue", o.vue);
    if (o.type) p.set("type", o.type);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    return `/admin/verifications${p.size ? `?${p}` : ""}`;
  };

  return (
    <div>
      <h1 className="rf-h1 rf-h1--petit">Vérifications</h1>
      <p className="rf-texte rf-mt-8" style={{ maxWidth: 820 }}>
        Ce que le robot et les imports n’ont pas le droit de décider seuls. Le reste de la fiche est en ligne ; seule l’information en doute attend votre réponse.
      </p>

      <nav className="rf-ligne rf-mt-20" aria-label="Filtrer les questions" style={{ gap: 8 }}>
        <Filtre href={lien({})} actif={vue === "ouvertes" && !choisi}>À traiter · {formatNombre(ouvertes)}</Filtre>
        {parType.sort((a, b) => b._count._all - a._count._all).map((t) => <Filtre key={t.type} href={lien({ type: t.type })} actif={vue === "ouvertes" && choisi === t.type}>{TYPES_QUESTION[t.type as TypeDeQuestion]?.titre ?? t.type} · {formatNombre(t._count._all)}</Filtre>)}
        {reportees ? <Filtre href={lien({ vue: "reportees" })} actif={vue === "reportees"}>Reportées · {formatNombre(reportees)}</Filtre> : null}
        <Filtre href={lien({ vue: "reglees" })} actif={vue === "reglees"}>Déjà réglées</Filtre>
      </nav>

      {vue === "reglees" ? (
        <div className="rf-carte rf-mt-20 rf-tableau__defilement" tabIndex={0}>
          <table className="rf-tableau">
            <thead><tr><th>Réglée le</th><th>Question</th><th>Sujet</th><th>Décision</th><th>Par</th></tr></thead>
            <tbody>
              {questions.map(({ v, type }) => (
                <tr key={v.id}>
                  <td className="rf-nombres">{v.traiteLe ? jourLong(versJour(v.traiteLe)) : "—"}</td>
                  <td>{type?.titre ?? v.type}<span className="rf-micro" style={{ display: "block", marginTop: 3 }}>{v.cause}</span></td>
                  <td><SujetQuestion v={v} societes={societes} /></td>
                  <td><span className={`rf-badge rf-badge--xs ${ISSUES[v.etat]?.classe}`}>{ISSUES[v.etat]?.libelle}</span><span className="rf-micro" style={{ display: "block", marginTop: 5 }}>{v.decision}</span></td>
                  <td>{v.traitePar ?? "le programme"}</td>
                </tr>
              ))}
              {questions.length === 0 ? <tr><td colSpan={5} className="rf-legende">Rien n’a encore été réglé.</td></tr> : null}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rf-pile rf-mt-20" style={{ gap: 14 }}>
          {questions.map((q) => <CarteQuestion key={q.v.id} question={q} societes={societes} mediateurs={mediateurs} />)}
          {questions.length === 0 ? <div className="rf-carte" style={{ padding: "32px 24px", textAlign: "center" }}><p style={{ fontSize: 15, fontWeight: 600 }}>Aucune question en attente.</p></div> : null}
        </div>
      )}

      {pages > 1 ? (
        <nav className="rf-ligne rf-mt-20" aria-label="Pages" style={{ gap: 14 }}>
          {page > 1 ? <Link href={lien({ vue, type: choisi, page: page - 1 })}>← Précédentes</Link> : null}
          <span className="rf-legende">Page {page} sur {formatNombre(pages)}</span>
          {page < pages ? <Link href={lien({ vue, type: choisi, page: page + 1 })}>Suivantes →</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}

function Filtre({ href, actif, children }: { href: string; actif: boolean; children: React.ReactNode }) {
  return <Link href={href} aria-current={actif ? "page" : undefined} className={`rf-btn rf-btn--xs ${actif ? "rf-btn--primaire" : "rf-btn--neutre"}`}>{children}</Link>;
}
