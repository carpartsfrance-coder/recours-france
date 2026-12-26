import Link from "next/link";
import type { Metadata } from "next";
import { Page } from "@/components/chrome";
import { RechercheRegistre } from "@/components/recherche-registre";
import { nomAffiche } from "@/lib/boutiques";
import { jourLong } from "@/lib/dates";
import { communeEnTitre, formatNombre, formatSiren } from "@/lib/format";
import { cheminDepartement, cheminSecteur, libelleSecteur, nomDepartement } from "@/lib/maillage";
import { LONGUEUR_MIN, PLAFOND_COMPTE, lireSaisie, rechercher } from "@/lib/recherche";
import { DEPARTEMENTS, SECTEURS, libelleActivite } from "@/lib/referentiels/naf";
import { typo } from "@/lib/typographie";

/**
 * Recherche d'une entreprise dans le catalogue.
 *
 * La page ne lit que la base. Les résultats sont des fiches qui existent : on
 * n'y trouve plus de liens vers des pages à constituer. Parcourir l'annuaire
 * sans rien chercher se fait dans `/annuaire`, dont les pages ont des adresses
 * fixes ; ici, une adresse avec paramètres n'est jamais proposée aux moteurs.
 */
export const dynamic = "force-dynamic";

type Recherche = Promise<Record<string, string | string[] | undefined>>;
const texte = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function lire(params: Recherche) {
  const p = await params;
  const secteur = SECTEURS.some((s) => s.code === texte(p.secteur)) ? texte(p.secteur) : "";
  const departement = DEPARTEMENTS.some((d) => d.code === texte(p.departement)) ? texte(p.departement) : "";
  return { saisie: texte(p.q).trim().slice(0, 120), secteur, departement, parametres: Object.keys(p).length > 0 };
}

export async function generateMetadata({ searchParams }: { searchParams: Recherche }): Promise<Metadata> {
  const { parametres } = await lire(searchParams);
  return {
    title: "Vérifier une entreprise : recherche par nom ou SIREN",
    description:
      "Cherchez une entreprise française par son nom, son SIREN ou l’adresse de son site, vérifiez qui elle est et préparez votre réclamation.",
    alternates: { canonical: "/entreprises" },
    ...(parametres ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function RechercheEntreprises({ searchParams }: { searchParams: Recherche }) {
  const { saisie, secteur, departement } = await lire(searchParams);
  const cherchable = lireSaisie(saisie) !== null;
  const filtre = { secteur: secteur || undefined, departement: departement || undefined };
  const { resultats, total, sites } = await rechercher(saisie, { ...filtre, limite: 25 });

  return (
    <Page
      entete={{ baseline: "Signalement et suivi des litiges de consommation", recherche: true, valeurRecherche: saisie, navActive: "annuaire" }}
      fil={[{ libelle: "Rechercher une entreprise" }]}
    >
      <div className="rf-conteneur" style={{ padding: "32px 32px 48px" }}>
        <h1 className="rf-h1 rf-h1--petit">Vérifier une entreprise</h1>
        <p className="rf-texte rf-mt-10" style={{ maxWidth: 760 }}>
          Cherchez par nom, par numéro SIREN ou SIRET (il figure sur votre facture), ou par l’adresse du site.
        </p>

        <div className="rf-carte rf-mt-24">
          <form method="get" className="rf-ligne" style={{ gap: 14, padding: "16px 20px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 260px", minWidth: 0 }}>
              <label className="rf-etiquette" htmlFor="f-q" style={{ display: "block", marginBottom: 6 }}>Entreprise, SIREN ou site</label>
              <input id="f-q" className="rf-input" name="q" defaultValue={saisie} style={{ padding: "10px 12px", minHeight: 44 }} />
            </div>
            <div style={{ flex: "0 1 220px" }}>
              <label className="rf-etiquette" htmlFor="f-secteur" style={{ display: "block", marginBottom: 6 }}>Secteur</label>
              <select id="f-secteur" className="rf-select" name="secteur" defaultValue={secteur} style={{ padding: "10px 12px", minHeight: 44 }}>
                <option value="">Tous les secteurs</option>
                {SECTEURS.map((s) => <option key={s.code} value={s.code}>{s.libelle}</option>)}
              </select>
            </div>
            <div style={{ flex: "0 1 190px" }}>
              <label className="rf-etiquette" htmlFor="f-dep" style={{ display: "block", marginBottom: 6 }}>Département</label>
              <select id="f-dep" className="rf-select" name="departement" defaultValue={departement} style={{ padding: "10px 12px", minHeight: 44 }}>
                <option value="">Toute la France</option>
                {DEPARTEMENTS.map((d) => <option key={d.code} value={d.code}>{d.code} — {d.nom}</option>)}
              </select>
            </div>
            <button type="submit" className="rf-btn rf-btn--primaire" style={{ flex: "none" }}>Chercher</button>
          </form>

          {saisie && !cherchable ? (
            <p className="rf-texte" style={{ padding: "18px 22px" }}>
              Saisissez au moins {LONGUEUR_MIN} caractères : en deçà, des millions de fiches correspondent.
            </p>
          ) : null}

          {sites.length ? (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {sites.map((b) => (
                <li key={b.domaine} className="rf-resultat">
                  <div className="rf-resultat__principal">
                    <Link href={`/boutiques/${b.slug}`} className="rf-resultat__nom">{nomAffiche(b.domaine)}</Link>
                    <p className="rf-mt-6" style={{ fontSize: 13.5, color: "var(--rf-texte-2)" }}>{typo(b.resume ?? (b.vendeur ? `${b.commerce ? "Vendeur" : "Site de"} : ${b.vendeur}` : "Site marchand. Vendeur non identifié à ce jour"))}</p>
                  </div>
                  <div className="rf-resultat__actions"><Link href={`/boutiques/${b.slug}`} className="rf-btn rf-btn--secondaire rf-btn--sm">Voir la fiche du site</Link></div>
                </li>
              ))}
            </ul>
          ) : null}

          {cherchable && (resultats.length > 0 || sites.length === 0) ? (
            <>
              <p style={{ padding: "12px 20px", background: "var(--rf-fond-leger)", fontSize: 13.5 }}>
                {total === null ? (
                  <>{typo(`Nous n’avons pas pu tout parcourir pour « ${saisie} »${resultats.length ? " : voici les entreprises qui portent exactement ce nom" : ""}. Précisez le nom ou le département.`)}</>
                ) : (
                  <>
                    <strong>{total > PLAFOND_COMPTE ? `Plus de ${formatNombre(PLAFOND_COMPTE)}` : formatNombre(total)}</strong>{" "}
                    {typo(`${total > 1 ? "entreprises correspondent" : "entreprise correspond"} à « ${saisie} »${total > resultats.length && resultats.length > 0 ? ` ; les ${resultats.length} premières sont affichées, précisez le nom ou le département.` : "."}`)}
                  </>
                )}
              </p>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {resultats.map((e) => (
                  <li key={e.siren} className="rf-resultat">
                    <div className="rf-resultat__principal">
                      <div className="rf-ligne" style={{ gap: 10 }}>
                        <Link href={`/entreprises/${e.slug}`} className="rf-resultat__nom">
                          {e.enseigne && e.enseigne !== e.denomination ? `${e.enseigne} (${e.denomination})` : e.denomination}
                        </Link>
                        <span className={`rf-badge rf-badge--sm ${e.etatAdministratif === "ACTIVE" ? "rf-badge--succes" : "rf-badge--erreur"}`}>
                          {e.etatAdministratif === "ACTIVE" ? "En activité" : "Cessée"}
                        </span>
                      </div>
                      {e.ancienNom ? <p className="rf-mt-6" style={{ fontSize: 14 }}>S’appelait {e.ancienNom.nom}{e.ancienNom.jusquAu ? ` jusqu’au ${jourLong(e.ancienNom.jusquAu)}` : ""}</p> : null}
                      <p className="rf-mt-6" style={{ fontSize: 13.5, color: "var(--rf-texte-2)" }}>
                        {[
                          `SIREN ${formatSiren(e.siren)}`,
                          libelleActivite(e),
                          e.commune ? `${communeEnTitre(e.commune)}${e.departement ? ` (${e.departement})` : ""}` : null,
                          e.dateImmatriculation ? `créée en ${e.dateImmatriculation.getFullYear()}` : null,
                        ].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="rf-resultat__actions">
                      <Link href={`/entreprises/${e.slug}`} className="rf-btn rf-btn--secondaire rf-btn--sm">Voir la fiche</Link>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>

        {!cherchable ? (
          <section className="rf-mt-32">
            <h2 className="rf-h2">
              {secteur ? `Parcourir : ${libelleSecteur(secteur)}` : "Parcourir l’annuaire par secteur"}
            </h2>
            {secteur && departement ? (
              <p className="rf-texte rf-mt-10">
                <Link href={cheminDepartement(secteur, departement) ?? cheminSecteur(secteur)}>
                  {libelleSecteur(secteur)} — {nomDepartement(departement)}
                </Link>
              </p>
            ) : (
              <ul className="rf-mt-14" style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", listStyle: "none", padding: 0 }}>
                {SECTEURS.map((s) => <li key={s.code}><Link href={cheminSecteur(s.code)}>{s.libelle}</Link></li>)}
              </ul>
            )}
          </section>
        ) : null}

        <RechercheRegistre requete={cherchable ? saisie : ""} />
      </div>
    </Page>
  );
}
