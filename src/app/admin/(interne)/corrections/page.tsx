import Link from "next/link";
import { prisma } from "@/lib/db";
import { FormulaireAdmin } from "@/components/admin/formulaire-admin";
import { traiterCorrection } from "../../actions";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function Corrections() {
  const [entreprises, boutiques] = await Promise.all([
    prisma.correction.findMany({ orderBy: [{ etat: "asc" }, { creeLe: "desc" }], take: 60, include: { entreprise: { select: { denomination: true, slug: true, siren: true } } } }),
    prisma.correctionBoutique.findMany({ orderBy: [{ etat: "asc" }, { creeLe: "desc" }], take: 60 }),
  ]);
  const slugs = new Map((await prisma.boutique.findMany({ where: { domaine: { in: boutiques.map((b) => b.domaine) } }, select: { domaine: true, slug: true } })).map((b) => [b.domaine, b.slug]));
  // Deux tables, une seule file : ce qui attend d'abord, le plus récent en tête.
  const RANG: Record<string, number> = { EN_ATTENTE: 0, EN_COURS: 1 };
  const demandes = [
    ...entreprises.map(({ entreprise, entrepriseId: _e, ...d }) => ({ ...d, genre: "entreprise", sujet: entreprise.denomination, atelier: entreprise.siren, lien: `/entreprises/${entreprise.slug}` as string | null })),
    ...boutiques.map(({ domaine, ...d }) => ({ ...d, genre: "boutique", sujet: domaine, atelier: domaine, lien: slugs.has(domaine) ? `/boutiques/${slugs.get(domaine)}` : null })),
  ].sort((a, b) => (RANG[a.etat] ?? 2) - (RANG[b.etat] ?? 2) || b.creeLe.getTime() - a.creeLe.getTime());

  return (
    <div>
      <h1 className="rf-h1 rf-h1--petit">Erreurs signalées sur les fiches</h1>
      <p className="rf-texte rf-mt-8" style={{ maxWidth: 820 }}>
        Délai annoncé publiquement : 15 jours. Une donnée publique erronée doit être rectifiée à la source par
        l’entreprise auprès du registre concerné — indiquez-le dans la réponse. Corrigez directement ce qui
        relève de Recours France : rattachement, coordonnées de service consommateurs, médiateur, affichage.
      </p>

      <div className="rf-pile rf-mt-20" style={{ gap: 12 }}>
        {demandes.map((d) => (
          <article key={d.id} className="rf-carte" style={{ padding: "18px 20px" }}>
            <div className="rf-ligne--entre" style={{ display: "flex", flexWrap: "wrap", gap: 20 }}>
              <div className="rf-flex1">
                <div className="rf-ligne" style={{ gap: 10 }}>
                  {d.lien ? <Link href={d.lien} target="_blank" style={{ fontSize: 15, fontWeight: 700 }}>{d.sujet}</Link> : <strong style={{ fontSize: 15 }}>{d.sujet}</strong>}
                  <span
                    className={`rf-badge rf-badge--xs ${
                      d.etat === "ACCEPTEE"
                        ? "rf-badge--succes"
                        : d.etat === "REFUSEE"
                          ? "rf-badge--erreur"
                          : d.etat === "EN_COURS"
                            ? "rf-badge--alerte"
                            : "rf-badge--non-verifie"
                    }`}
                  >
                    {d.etat === "ACCEPTEE"
                      ? "Acceptée"
                      : d.etat === "REFUSEE"
                        ? "Refusée"
                        : d.etat === "EN_COURS"
                          ? "En cours"
                          : "En attente"}
                  </span>
                  <span className="rf-legende">
                    {formatDate(d.creeLe)} · {d.email}
                    {d.qualite ? ` · ${d.qualite}` : ""}
                  </span>
                </div>

                <div className="rf-tuiles rf-mt-12">
                  <div className="rf-tuile rf-tuile--moyenne">
                    <div className="rf-etiquette">Donnée</div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 4 }}>{d.champ}</div>
                  </div>
                  <div className="rf-tuile rf-tuile--moyenne">
                    <div className="rf-etiquette">Valeur affichée</div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 4 }}>{d.valeurActuelle ?? "—"}</div>
                  </div>
                  <div className="rf-tuile rf-tuile--moyenne">
                    <div className="rf-etiquette">Valeur proposée</div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 4 }}>{d.valeurProposee ?? "—"}</div>
                  </div>
                </div>

                <p className="rf-texte rf-mt-12" style={{ fontSize: 13.5 }}>
                  {d.explication}
                </p>
                <p className="rf-mt-8" style={{ fontSize: 13 }}><Link href={`/admin/fiches?q=${d.atelier}&demande=${d.id}`}>Vérifier et corriger dans l’atelier</Link></p>
                {d.reponse ? (
                  <p className="rf-encart rf-encart--doux rf-mt-12">
                    Réponse envoyée le {formatDate(d.traiteLe)} par {d.traitePar ?? "—"} : {d.reponse}
                  </p>
                ) : null}
              </div>

              <div className="rf-flexnone" style={{ width: 280 }}>
                <FormulaireAdmin
                  action={traiterCorrection}
                  champsCaches={{ id: d.id, genre: d.genre }}
                  boutons={[
                    { valeur: "accepter", libelle: "Corriger", variante: "primaire" },
                    { valeur: "encours", libelle: "En cours", variante: "neutre" },
                    { valeur: "refuser", libelle: "Refuser", variante: "danger" },
                  ]}
                >
                  <label className="rf-etiquette" htmlFor={`rep-${d.id}`}>
                    Réponse envoyée au demandeur
                  </label>
                  <textarea
                    id={`rep-${d.id}`}
                    name="reponse"
                    rows={4}
                    className="rf-textarea"
                    style={{ fontSize: 13, marginTop: 4 }}
                    placeholder="Ce qui a été corrigé, ou le motif de refus et la marche à suivre auprès du registre."
                  />
                </FormulaireAdmin>
              </div>
            </div>
          </article>
        ))}

        {demandes.length === 0 ? (
          <div className="rf-carte" style={{ padding: "32px 24px", textAlign: "center" }}>
            <p style={{ fontSize: 15, fontWeight: 600 }}>Aucune erreur signalée.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
