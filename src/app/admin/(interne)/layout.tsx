import Link from "next/link";
import { Logo } from "@/components/logo";
import { redirect } from "next/navigation";
import { adminCourant } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { questionsAVoir } from "@/lib/faits/decisions";
import { deconnexionAdmin } from "../actions";

export const dynamic = "force-dynamic";

const LIENS: { href: string; libelle: string; compteur?: string }[] = [
  { href: "/admin", libelle: "Tableau de bord" },
  { href: "/admin/justificatifs", libelle: "Justificatifs", compteur: "justificatifs" },
  { href: "/admin/signalements", libelle: "Signalements" },
  { href: "/admin/avis", libelle: "Avis", compteur: "avis" },
  { href: "/admin/contestations", libelle: "Contestations", compteur: "contestations" },
  { href: "/admin/entreprises", libelle: "Fiches entreprises" },
  { href: "/admin/corrections", libelle: "Erreurs signalées", compteur: "corrections" },
  { href: "/admin/revendications", libelle: "Revendications", compteur: "revendications" },
  { href: "/admin/verifications", libelle: "Vérifications", compteur: "verifications" },
  { href: "/admin/fiches", libelle: "Atelier d’une fiche" },
  { href: "/admin/donnees", libelle: "Données et publication", compteur: "publications" },
  { href: "/admin/mesure", libelle: "Mesure" },
  { href: "/admin/journal", libelle: "Journal d’audit" },
];

export default async function LayoutInterne({ children }: { children: React.ReactNode }) {
  const admin = await adminCourant();
  if (!admin) redirect("/admin/connexion");

  const [justificatifs, avis, corrections, revendications, contestations, verifications, publications] = await Promise.all([
    prisma.justificatif.count({ where: { etat: "EN_ATTENTE" } }),
    prisma.avis.count({ where: { moderation: "EN_ATTENTE" } }),
    Promise.all([prisma.correction.count({ where: { etat: "EN_ATTENTE" } }), prisma.correctionBoutique.count({ where: { etat: "EN_ATTENTE" } })]).then(([a, b]) => a + b),
    prisma.revendication.count({ where: { etat: "EN_ATTENTE" } }),
    prisma.contestation.count({ where: { etat: "PIECE_FOURNIE" } }),
    prisma.verification.count({ where: questionsAVoir() }),
    prisma.publication.count({ where: { etat: "BLOQUEE" } }),
  ]);
  const compteurs: Record<string, number> = { justificatifs, avis, corrections, revendications, contestations, verifications, publications };

  return (
    <div className="rf-admin">
      <nav className="rf-admin__nav" aria-label="Navigation de l’administration">
        <div style={{ padding: "0 24px 20px", display: "flex", alignItems: "center", gap: 12 }}>
          <Logo taille={30} fonce lien={null} />
          <span style={{ color: "var(--rf-sur-nuit)", fontWeight: 600, fontSize: 12.5 }}>Administration</span>
        </div>
        <ul>
          {LIENS.map((l) => {
            const n = l.compteur ? compteurs[l.compteur] : 0;
            return (
              <li key={l.href}>
                <Link href={l.href}>
                  <span>{l.libelle}</span>
                  {n > 0 ? <span className="rf-admin__compteur">{n}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
        <div style={{ padding: "20px 24px 0", borderTop: "1px solid var(--rf-filet-nuit)", marginTop: 16 }}>
          <div style={{ fontSize: 12.5, color: "var(--rf-sur-nuit)" }}>{admin.nom}</div>
          <div className="rf-micro" style={{ color: "var(--rf-sur-nuit-attenue)" }}>
            {admin.role}
          </div>
          <form action={deconnexionAdmin} style={{ marginTop: 12 }}>
            <button
              type="submit"
              style={{
                border: 0,
                background: "none",
                color: "var(--rf-sur-nuit-attenue)",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
                padding: 0,
                fontFamily: "inherit",
              }}
            >
              Se déconnecter
            </button>
          </form>
          <p className="rf-micro" style={{ color: "var(--rf-sur-nuit-attenue)", marginTop: 16, lineHeight: 1.6 }}>
            Toute action de modération est enregistrée dans le journal d’audit.
          </p>
        </div>
      </nav>
      <main id="contenu" className="rf-admin__contenu">{children}</main>
    </div>
  );
}
