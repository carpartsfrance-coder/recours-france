import Link from "next/link";
import { deciderPublicationRetenue } from "../../actions-fiches";
import { FormulaireAdmin } from "@/components/admin/formulaire-admin";
import { etatDesSources, etatDuRobot } from "@/lib/collecte/etat";
import { jourLong, moisLong } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { formatDate, formatNombre } from "@/lib/format";
import { PARTITIONS } from "@/lib/publication/commun";
import { libelleMotif, ouvertureActive, politiqueActive } from "@/lib/publication/decider";
import { etatDesTaches } from "@/lib/taches";
import { typo } from "@/lib/typographie";

export const dynamic = "force-dynamic";

const ETATS = { "a-jour": { libelle: "À jour", classe: "rf-badge--succes" }, "en-retard": { libelle: "En retard", classe: "rf-badge--erreur" }, jamais: { libelle: "Jamais importée", classe: "rf-badge--non-verifie" } } as const;
const PUBLICATIONS: Record<string, { libelle: string; classe: string }> = {
  ACTIVE: { libelle: "En ligne", classe: "rf-badge--succes" }, BLOQUEE: { libelle: "Attend votre accord", classe: "rf-badge--erreur" }, PREPAREE: { libelle: "Préparée", classe: "rf-badge--alerte" }, ANNULEE: { libelle: "Annulée", classe: "rf-badge--non-verifie" },
};
const ARRETS: Record<string, string> = { EN_COURS: "Import en cours", INTERROMPU: "Import interrompu, il reprendra où il s’est arrêté", REFUSE: "Fichier refusé" };
/** « 2026-12 » ou « 2026-12-05 » : le mois ou le jour du fichier, en toutes lettres. */
const fichierDe = (m: string | null): string => { const j = /(\d{4}-\d{2})(-\d{2})?$/.exec(m ?? ""); return !j ? "fichier sans date" : j[2] ? `fichier du ${jourLong(j[0])}` : `fichier de ${moisLong(`${j[1]}-01`)}`; };
type Motifs = { compte?: Record<string, number>; exemples?: Record<string, string[]>; alerte?: string | null };

export default async function Donnees() {
  const [sources, robot, taches, publications, etats, file, purge] = await Promise.all([
    etatDesSources(prisma), etatDuRobot(prisma), etatDesTaches(),
    prisma.publication.findMany({ orderBy: { creeLe: "desc" }, take: 12 }),
    prisma.fichePublique.groupBy({ by: ["type"], where: { indexable: true }, _count: { _all: true } }),
    prisma.ficheTouchee.count(), prisma.purgeAttente.count(),
  ]);
  const proposees = etats.filter((e) => e.type !== "ANNUAIRE").reduce((n, e) => n + e._count._all, 0);
  // Celles qui attendent un accord d'abord : rien ne bouge sur le site tant qu'on n'a pas répondu.
  const ordre = [...publications].sort((a, b) => Number(b.etat === "BLOQUEE") - Number(a.etat === "BLOQUEE"));

  return (
    <div>
      <h1 className="rf-h1 rf-h1--petit">Données et publication</h1>
      <p className="rf-texte rf-mt-8" style={{ maxWidth: 820 }}>D’où viennent les données, de quand elles datent, et ce que Google reçoit.</p>

      <div className="rf-tuiles rf-mt-20">
        <Tuile valeur={formatNombre(proposees)} libelle="fiches proposées à Google" base={`règle ${politiqueActive() === "services" ? "« un service rendu »" : "du 30 septembre 2026"}, ouverte à ${Math.round((ouvertureActive() / PARTITIONS) * 100)} % des nouvelles`} />
        <Tuile valeur={formatNombre(file)} libelle="fiches à refaire" base="au prochain passage de nuit" />
        <Tuile valeur={formatNombre(robot.semaine)} libelle="sites lus cette semaine" base={`${robot.actif ? "robot allumé" : "robot éteint"} · ${formatNombre(robot.connus)} sites connus, ${formatNombre(robot.aVisiter)} jamais lus`} />
        <Tuile valeur={formatNombre(purge)} libelle="pages à rafraîchir" base="le cache se renouvelle seul en six heures" />
      </div>
      {robot.fermes || robot.enPanne ? <p className="rf-micro rf-mt-8">{formatNombre(robot.fermes)} sites refusent les robots, nous ne les lisons pas ; {formatNombre(robot.enPanne)} n’ont pas répondu au dernier passage.</p> : null}
      {robot.enRetard ? <p className="rf-legende rf-mt-8" style={{ maxWidth: 820 }}><strong>{robot.enRetard > 1 ? `${formatNombre(robot.enRetard)} sites attendent` : "Un site attend"} d’être relu{robot.enRetard > 1 ? "s" : ""}.</strong> Sans cela, leurs contacts quitteront les fiches. {robot.actif ? "Augmentez ROBOT_PAR_NUIT et ROBOT_PARALLELE." : "Le robot est éteint : rallumez-le avec ROBOT_ACTIF."}</p> : null}

      <h2 className="rf-mt-28" style={{ fontSize: 17, fontWeight: 700 }}>Publications</h2>
      <p className="rf-legende rf-mt-4">Quand trop de fiches sortiraient d’un coup, le programme s’arrête et vous demande.</p>
      <div className="rf-carte rf-mt-12 rf-tableau__defilement" tabIndex={0}>
        <table className="rf-tableau">
          <thead><tr><th>Date</th><th>État</th><th>Fiches</th><th>Entrées</th><th>Sorties</th><th>Pourquoi</th><th><span className="rf-vh">Action</span></th></tr></thead>
          <tbody>
            {ordre.map((p) => {
              const m = (p.motifs ?? {}) as Motifs;
              return (
                <tr key={p.id}>
                  <td className="rf-nombres">{formatDate(p.creeLe)}</td>
                  <td><span className={`rf-badge rf-badge--xs ${PUBLICATIONS[p.etat].classe}`}>{PUBLICATIONS[p.etat].libelle}</span></td>
                  <td className="rf-nombres">{formatNombre(p.fiches)}</td><td className="rf-nombres">+{formatNombre(p.entrees)}</td><td className="rf-nombres">−{formatNombre(p.sorties)}</td>
                  <td style={{ minWidth: 260 }}>
                    {m.alerte ? <strong style={{ display: "block", fontSize: 13 }}>{m.alerte}</strong> : null}
                    <span className="rf-micro">{Object.entries(m.compte ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k.startsWith("sortie") ? "−" : "+"}${formatNombre(n)} ${libelleMotif(k.slice(k.indexOf(":") + 1))}`).join(" · ") || "Contenu mis à jour, sans entrée ni sortie"}</span>
                    {p.etat === "BLOQUEE" ? <span className="rf-micro" style={{ display: "block", marginTop: 4 }}>{Object.values(m.exemples ?? {}).flat().slice(0, 5).map((x) => <Link key={x} href={x} target="_blank" style={{ marginRight: 10 }}>{x}</Link>)}</span> : null}
                  </td>
                  <td style={{ minWidth: 190 }}>
                    {p.etat === "BLOQUEE" ? <FormulaireAdmin action={deciderPublicationRetenue} champsCaches={{ id: p.id }} compact boutons={[{ valeur: "accorder", libelle: "Publier quand même", variante: "primaire" }, { valeur: "annuler", libelle: "Abandonner", variante: "danger" }]} /> : null}
                    {p.etat === "ACTIVE" ? <FormulaireAdmin action={deciderPublicationRetenue} champsCaches={{ id: p.id }} compact boutons={[{ valeur: "annuler", libelle: "Revenir en arrière", variante: "neutre" }]} /> : null}
                  </td>
                </tr>
              );
            })}
            {ordre.length === 0 ? <tr><td colSpan={7} className="rf-legende">Aucune publication : les fiches n’ont pas encore été calculées.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <h2 className="rf-mt-28" style={{ fontSize: 17, fontWeight: 700 }}>Sources</h2>
      <div className="rf-carte rf-mt-12 rf-tableau__defilement" tabIndex={0}>
        <table className="rf-tableau">
          <thead><tr><th>Source</th><th>État</th><th>Dernier import</th><th>Ce qu’il a donné</th></tr></thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.nom}>
                <td><strong>{s.source.connecteur.titre}</strong><span className="rf-micro" style={{ display: "block", marginTop: 3 }}>{s.source.editeur} · {s.source.cadence} · {s.automatique ? "lue chaque nuit" : "import à la main"}</span></td>
                <td><span className={`rf-badge rf-badge--xs ${ETATS[s.etat].classe}`}>{ETATS[s.etat].libelle}</span>{s.arrete ? <span className="rf-micro" style={{ display: "block", marginTop: 5 }}>{ARRETS[s.arrete.etat]}{s.arrete.motif ? ` : ${s.arrete.motif}` : ""}</span> : null}</td>
                <td className="rf-nombres">{s.dernier ? <>{formatDate(s.dernier.finLe)}<span className="rf-micro" style={{ display: "block", marginTop: 3 }}>{s.jours === 0 ? "aujourd’hui" : `il y a ${s.jours} jour${s.jours! > 1 ? "s" : ""}`} · {fichierDe(s.dernier.millesime)}</span></> : "—"}</td>
                <td className="rf-micro" style={{ minWidth: 240 }}>{s.dernier ? typo(`Lignes lues : ${formatNombre(s.dernier.lues)} · nouvelles : ${formatNombre(s.dernier.creees)} · modifiées : ${formatNombre(s.dernier.modifiees)} · identiques : ${formatNombre(s.dernier.inchangees)} · écartées : ${formatNombre(s.dernier.rejetees)}`) : s.source.aConfirmer ? `À vérifier avant le premier import : ${s.source.aConfirmer}` : "—"}{s.misesDeCote ? <strong style={{ display: "block", marginTop: 3 }}>Mises de côté : {formatNombre(s.misesDeCote)}</strong> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="rf-mt-28" style={{ fontSize: 17, fontWeight: 700 }}>Tâches de nuit</h2>
      <div className="rf-carte rf-mt-12 rf-tableau__defilement" tabIndex={0}>
        <table className="rf-tableau">
          <thead><tr><th>Tâche</th><th>État</th><th>Dernière réussite</th></tr></thead>
          <tbody>
            {taches.map((t) => (
              <tr key={t.nom}><td>{t.libelle}</td><td><span className={`rf-badge rf-badge--xs ${t.enRetard ? "rf-badge--erreur" : "rf-badge--succes"}`}>{t.jamaisExecutee ? "Jamais lancée" : t.enRetard ? "En retard" : "Elle tourne"}</span></td><td className="rf-nombres">{t.derniereReussite ? `${formatDate(t.derniereReussite)}, il y a ${t.heuresDepuis} h` : "—"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Tuile = ({ valeur, libelle, base }: { valeur: string; libelle: string; base: string }) => (
  <div className="rf-tuile"><div className="rf-tuile__valeur">{valeur}</div><div className="rf-tuile__libelle">{libelle}</div><div className="rf-tuile__base">{base}</div></div>
);
