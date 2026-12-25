import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { cache, type ReactNode } from "react";
import { DonneesStructurees, ficheEntrepriseJsonLd, filAlianeJsonLd } from "@/components/donnees-structurees";
import { CommentAgir, DeuxGestes, EcrireAuRelais, Encadre, Mediateur, OrienterAilleurs, libelleGuide } from "@/components/fiche/agir";
import { Section, Source } from "@/components/fiche/commun";
import { CompteurVue } from "@/components/fiche/compteur-vue";
import { Comptes } from "@/components/fiche/comptes";
import { ListeContacts, ReleveLe, pourJoindre } from "@/components/fiche/contacts";
import { Coque, type Maille } from "@/components/fiche/coque";
import { DossiersPublics } from "@/components/fiche/dossiers-publics";
import { Evenement, Faits } from "@/components/fiche/faits";
import { Histoire, aUneHistoire } from "@/components/fiche/histoire";
import { Identite } from "@/components/fiche/identite";
import { Questions, Renvois, Sources, type Renvoi } from "@/components/fiche/sources";
import { BonVendeur, Qualifications, Rappels, Sites } from "@/components/fiche/vendeur";
import { BoutonCopier } from "@/components/fiche-entreprise/copier";
import { Sommaire } from "@/components/fiche-entreprise/sommaire";
import { Fleche, Info } from "@/components/refonte/icones";
import { jourLong, versJour, type Jour } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { communeEnTitre, formatSiren, sirenDepuisSlug } from "@/lib/format";
import { cheminCommune, cheminDepartement, cheminSecteur, libelleSecteur, nomDepartement, voisines, type Voisine } from "@/lib/maillage";
import { orientation, type MotifResolu, type Orientation } from "@/lib/parcours/parcours";
import { nommer } from "@/lib/publication/commun";
import { lireFiche } from "@/lib/publication/lire";
import { parcoursDe } from "@/lib/publication/parcours";
import type { ContenuEntreprise } from "@/lib/publication/types";
import type { SocieteConnue } from "@/lib/referentiels/siren";
import { typo } from "@/lib/typographie";

/**
 * Fiche entreprise.
 *
 * Elle répond à une question : « j'ai un problème avec cette entreprise, à qui
 * dois-je écrire, et avec quoi ? » L'ordre des parties vient de là — le contact
 * et la démarche d'abord, les comptes et l'histoire légale ensuite.
 *
 * Rien n'est calculé ici. La page lit une version composée ailleurs
 * (`lib/publication`), la même que celle dont partent le titre, les liens
 * internes et le plan de site : ils ne peuvent pas se contredire. Ce qui n'est
 * pas établi n'apparaît pas ; une partie sans contenu disparaît, titre compris.
 *
 * Ni note, ni étoile, ni score.
 */

/** Six heures : le filet de sécurité. Une fiche qui change est purgée aussitôt. */
export const revalidate = 21600;

/**
 * Sans cette fonction, un segment dynamique est rendu à chaque requête et la
 * durée de cache déclarée au-dessus est ignorée. La liste est vide à dessein :
 * des millions de fiches ne se pré-rendent pas à la compilation, elles se
 * rendent à la première demande.
 */
export async function generateStaticParams() {
  return [];
}

const lire = cache(async (slug: string) => {
  const siren = sirenDepuisSlug(slug);
  return siren ? lireFiche(prisma, "ENTREPRISE", siren) : null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const f = await lire(slug);
  if (!f) return { title: "Entreprise", robots: { index: false, follow: true } };
  const { contenu, decision } = f;
  return {
    title: typo(contenu.titre),
    description: typo(contenu.description),
    alternates: { canonical: contenu.chemin },
    ...(decision.robots.index ? {} : { robots: { index: false, follow: decision.robots.follow } }),
  };
}

export default async function FicheEntreprise({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const f = await lire(slug);
  if (!f) notFound();
  const { contenu: c, decision } = f;
  if (c.chemin !== `/entreprises/${slug}`) permanentRedirect(c.chemin);

  const tunnel = `/signaler/${c.chemin.split("/").at(-1)}`;
  const ailleurs = orientation(c.famille);
  const motifs = ailleurs ? [] : parcoursDe(c);
  const fil = filDe(c);
  const parties = partiesDe(c, { tunnel, motifs, ailleurs, aujourdhui: versJour(new Date())!, modifieeLe: versJour(decision.modifieeLe) });
  const repond = !ailleurs && c.identite.active && !c.relais;

  return (
    <Coque
      fil={fil}
      cta={ailleurs ? "/signaler" : tunnel}
      barre={repond ? { href: tunnel, libelle: "Un litige ? Commencer mes démarches" } : null}
      pied={`Cette fiche porte sur ${c.nom}, sans lien avec l’éditeur de la plateforme.`}
    >
      <CompteurVue siren={c.identite.siren} />
      <DonneesStructurees donnees={filAlianeJsonLd(fil)} />
      <DonneesStructurees donnees={ficheEntrepriseJsonLd(c, decision.modifieeLe)} />

      <div className="rfe-conteneur">
        <div className="rff-tete">
          <Identification c={c} />
          <div className="rff-tete__faits"><Faits faits={c.reponse} /></div>
          <Action c={c} ailleurs={ailleurs} tunnel={tunnel} />
        </div>
        {c.evenement ? <Evenement e={c.evenement} /> : null}
      </div>

      <Sommaire entrees={parties.map((p, i) => ({ href: `#${p.id}`, n: String(i + 1).padStart(2, "0"), libelle: p.menu }))} />

      <div className="rfe-conteneur">
        {parties.map((p, i) => (
          <Section key={p.id} id={p.id} numero={String(i + 1).padStart(2, "0")} titre={p.titre} intro={p.intro}>
            {p.contenu}
          </Section>
        ))}
        <Voisines c={c} />
      </div>
    </Coque>
  );
}

// ── Haut de fiche ────────────────────────────────────────────────────────────

function Identification({ c }: { c: ContenuEntreprise }) {
  const i = c.identite;
  return (
    <div className="rff-tete__id">
      <p className="rfe-surtitre">Fiche entreprise</p>
      <h1 className="rfe-h1" style={{ marginTop: 12 }}>{c.nom}</h1>
      {c.raisonSociale && c.raisonSociale !== c.nom ? <p className="rff-officiel">{typo(`Nom officiel : ${c.raisonSociale}`)}</p> : null}
      <div className="rff-etats">
        <span className={i.active && !c.relais ? "rfe-badge" : "rfe-badge rfe-badge--ambre"}>
          <span className="rfe-pastille" aria-hidden="true" />
          {typo(c.relais ? "En liquidation judiciaire" : i.active ? "En activité" : i.cesseeLe ? `Fermée depuis le ${jourLong(i.cesseeLe)}` : "Fermée")}
        </span>
        {c.relais ? <Source preuve={c.relais.preuve} /> : i.etatVuLe ? <span className="rff-source">{typo(`selon Sirene, le ${jourLong(i.etatVuLe)}`)}</span> : null}
      </div>
      <p className="rff-ligne">
        <span>SIREN <strong>{formatSiren(i.siren)}</strong> <BoutonCopier valeur={i.siren} libelle="le SIREN" /></span>
        {i.commune ? <span className="rff-bloc">{i.commune}</span> : null}
        {i.activite ? <span>{typo(i.activite)}</span> : null}
      </p>
      {c.homonymes.length ? (
        <p className="rff-homonymes">
          {typo("À ne pas confondre avec ")}
          {c.homonymes.slice(0, 3).map((h, k) => (
            <span key={h.siren}>{k ? ", " : ""}{h.chemin ? <Link href={h.chemin}>{h.nom}</Link> : h.nom}</span>
          ))}
          {c.homonymes.length > 3 ? typo(` et ${c.homonymes.length - 3} autre${c.homonymes.length > 4 ? "s" : ""}`) : null}.
        </p>
      ) : null}
    </div>
  );
}

/** Le contact relevé sur le site, sinon l'adresse du siège, sinon la bonne porte. */
function Action({ c, ailleurs, tunnel }: { c: ContenuEntreprise; ailleurs: Orientation | null; tunnel: string }) {
  if (ailleurs) {
    return (
      <Encadre titre={ailleurs.titre}>
        <OrienterAilleurs o={ailleurs} />
        <p className="rff-source rff-mt">
          {typo("Vous lui avez acheté un produit ou un service ? ")}
          <Link href={tunnel} rel="nofollow">{typo("Préparer une réclamation")}</Link>
        </p>
      </Encadre>
    );
  }
  const i = c.identite;
  const contacts = c.relais ? [] : pourJoindre(c.contacts, 3);
  const boutique = c.contactsPortesParBoutique ? c.sites.find((s) => s.prouve && !s.au && s.chemin) : null;
  const adresse = !c.personnePhysique && i.active ? i.adresse : null;
  const titre = c.relais ? "Écrire au liquidateur" : !i.active ? "Cette entreprise est fermée" : contacts.length ? `Contacter ${c.nom}` : `Un problème avec ${c.nom} ?`;
  return (
    <Encadre titre={titre}>
      {c.relais ? (
        <EcrireAuRelais r={c.relais} />
      ) : contacts.length ? (
        <>
          <ListeContacts contacts={contacts} bref />
          <ReleveLe contacts={contacts} />
          {boutique ? <Link href={boutique.chemin!} className="rff-lien">{typo(`Retours et conditions de ${boutique.domaine}`)} <Fleche taille={13} /></Link> : null}
        </>
      ) : !i.active ? (
        <p>{typo("Elle ne répond plus à une réclamation. Le numéro SIREN de votre facture dit si un autre vendeur ou un repreneur est concerné.")}</p>
      ) : adresse ? (
        <>
          <p>{typo("Nous n’avons pas encore relevé de service client. Écrivez au siège, en recommandé :")}</p>
          <p className="rff-fort" style={{ marginTop: 6 }}>{c.raisonSociale ?? c.nom}<br />{adresse} <BoutonCopier valeur={`${c.raisonSociale ?? c.nom}, ${adresse}`} libelle="l’adresse" /></p>
        </>
      ) : (
        <p>{typo("Nous n’avons pas encore relevé de service client. Utilisez les coordonnées écrites sur votre facture, votre devis ou votre contrat.")}</p>
      )}
      <DeuxGestes reclamer={i.active && !c.relais ? "Faire une réclamation" : "Que faire maintenant"} verifier="#verifier" verifierDabord={!i.active} />
    </Encadre>
  );
}

// ── Les parties ──────────────────────────────────────────────────────────────

type Partie = { id: string; menu: string; titre: string; intro: string | null; contenu: ReactNode };
type Contexte = { tunnel: string; motifs: MotifResolu[]; ailleurs: Orientation | null; aujourdhui: Jour; modifieeLe: Jour | null };

function partiesDe(c: ContenuEntreprise, x: Contexte): Partie[] {
  const fini = c.relais !== null || !c.identite.active;
  const parties: (Partie | null)[] = [
    x.motifs.length ? {
      id: "agir", menu: "Réclamation", titre: "Que faire en cas de problème", intro: "Choisissez ce qui vous arrive : à qui écrire, avec quoi, et la suite.",
      contenu: <><CommentAgir motifs={x.motifs} nom={c.nom} tunnel={x.tunnel} mediateur={c.mediateur} fini={fini} />{fini ? null : <Mediateur m={c.mediateur} contradictoire={c.mediateurContradictoire} />}</>,
    } : null,
    x.ailleurs ? null : { id: "verifier", menu: "Vendeur", titre: "Est-ce bien votre vendeur ?", intro: "À vérifier avant d’écrire : une réclamation envoyée à la mauvaise société reste sans réponse.", contenu: <Verifier c={c} aujourdhui={x.aujourdhui} /> },
    x.ailleurs && !c.dossiers.total ? null : {
      id: "dossiers", menu: "Dossiers", titre: "Dossiers publics", intro: c.dossiers.total ? "Ce que des clients ont déclaré sur Recours France." : null,
      contenu: <DossiersPublics d={c.dossiers} nom={c.nom} tunnel={x.tunnel} tous={{ href: `${c.chemin}/dossiers`, libelle: `Voir les ${c.dossiers.total.toLocaleString("fr-FR")} dossiers` }} />,
    },
    c.finances ? { id: "comptes", menu: "Comptes", titre: "Comptes", intro: "Les chiffres déposés par l’entreprise. Ils ne jugent pas la qualité de son service.", contenu: <Comptes f={c.finances} nom={c.nom} /> } : null,
    aUneHistoire(c) ? { id: "histoire", menu: "Historique", titre: "Annonces et décisions", intro: "Les publications officielles, de la plus récente à la plus ancienne.", contenu: <Histoire c={c} /> } : null,
    { id: "identite", menu: "Identité", titre: "Identité", intro: "Ce qu’il faut recopier dans un courrier.", contenu: <Identite c={c} /> },
    {
      id: "sources", menu: "Sources", titre: c.questions.length ? "Questions et sources" : "Sources", intro: "D’où viennent ces informations, et comment les corriger.",
      contenu: (
        <>
          <Questions questions={c.questions} />
          <Sources sources={c.sources} officiel={{ libelle: "Fiche officielle", url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${c.identite.siren}` }} erreur={`${c.chemin}/signaler-une-erreur`} modifieeLe={x.modifieeLe} />
          <Renvois titre="Guides utiles" liens={guidesDe(x.motifs)} />
          <Renvois titre="Dans l’annuaire" liens={annuaireDe(c)} />
        </>
      ),
    },
  ];
  return parties.filter((p): p is Partie => p !== null);
}

/** Les sociétés que l'on peut confondre avec celle-ci, et ce qu'il faut en dire. */
function connuesDe(c: ContenuEntreprise): SocieteConnue[] {
  const l: SocieteConnue[] = c.successions.filter((s) => s.societe.siren).map((s) => {
    const qui = nommer(s.societe, "une autre société");
    const quand = s.le ? ` le ${jourLong(s.le)}` : "";
    return { siren: s.societe.siren, texte: s.sens === "cede" ? `C’est ${qui}, qui a repris une activité de ${c.nom}${quand}.` : `C’est ${qui}, à qui ${c.nom} a racheté une activité${quand}.` };
  });
  for (const h of c.homonymes) l.push({ siren: h.siren, texte: `C’est ${h.nom ?? "une autre société"} : un nom voisin, mais une autre entreprise.` });
  return l;
}

function Verifier({ c, aujourdhui }: { c: ContenuEntreprise; aujourdhui: Jour }) {
  return (
    <>
      <BonVendeur siren={c.identite.siren} nom={c.nom} officiel={c.raisonSociale ?? c.nom} connues={connuesDe(c)} />
      {c.enControle.length ? (
        <div className="rfe-encart rfe-encart--gris" style={{ marginTop: 20 }}>
          <Info taille={17} />
          <span>{c.enControle.map((m) => <span key={m} style={{ display: "block" }}>{typo(m)}</span>)}</span>
        </div>
      ) : null}
      {c.sites.length ? <><h3 className="rff-h3">{typo(c.sites.length > 1 ? "Ses sites" : "Son site")}</h3><Sites sites={c.sites} /></> : null}
      {c.successions.length ? (
        <>
          <h3 className="rff-h3">{typo("Ventes et reprises d’activité")}</h3>
          <ul className="rff-lignes">
            {c.successions.map((s, i) => (
              <li key={`${s.societe.siren}${s.le}${i}`}>
                <div>
                  <p>{typo(s.sens === "cede" ? "Activité vendue à " : "Activité rachetée à ")}{s.societe.chemin && s.societe.nom ? <Link href={s.societe.chemin}>{s.societe.nom}</Link> : nommer(s.societe, "une autre société")}{s.objet ? typo(` : ${s.objet}`) : ""}{s.le ? typo(`, le ${jourLong(s.le)}`) : ""}.</p>
                </div>
                <div><Source preuve={s.preuve} sansPrefixe /></div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {c.qualifications.length ? (
        <>
          <h3 className="rff-h3">{typo("Qualifications pour vos travaux")}</h3>
          <p>{typo("Une qualification vaut pour des travaux précis et pour des dates. Elle doit couvrir le jour où vous avez signé le devis.")}</p>
          <Qualifications liste={c.qualifications} aujourdhui={aujourdhui} />
        </>
      ) : null}
      {c.rappels.length ? <><h3 className="rff-h3">{typo("Produits rappelés")}</h3><Rappels liste={c.rappels} /></> : null}
    </>
  );
}

// ── Navigation ───────────────────────────────────────────────────────────────

function filDe(c: ContenuEntreprise): Maille[] {
  const i = c.identite;
  const lieu = i.departement && i.commune && i.communeSlug ? cheminCommune(c.secteur, i.departement, i.communeSlug) : null;
  return [
    { libelle: "Accueil", href: "/" }, { libelle: "Annuaire", href: "/annuaire" }, { libelle: libelleSecteur(c.secteur), href: cheminSecteur(c.secteur) },
    ...(lieu ? [{ libelle: i.commune!, href: lieu }] : []), { libelle: c.nom },
  ];
}

function guidesDe(motifs: MotifResolu[]): Renvoi[] {
  const vus = [...new Set(motifs.map((m) => m.guide).filter((g): g is string => g !== null))].slice(0, 4);
  return vus.map((href) => ({ href, libelle: libelleGuide(href) }));
}

function annuaireDe(c: ContenuEntreprise): Renvoi[] {
  const i = c.identite;
  const secteur = libelleSecteur(c.secteur);
  const l: [string | null, string][] = [
    [i.departement && i.communeSlug ? cheminCommune(c.secteur, i.departement, i.communeSlug) : null, `${secteur} à ${i.commune}`],
    [i.departement ? cheminDepartement(c.secteur, i.departement) : null, `${secteur}, ${i.departement ? nomDepartement(i.departement) : ""}`],
    [cheminSecteur(c.secteur), `${secteur} en France`],
  ];
  return l.flatMap(([href, libelle]) => (href ? [{ href, libelle }] : []));
}

/** Des sociétés du même métier, dans la même ville d'abord. Ni classement, ni comparaison. */
async function Voisines({ c }: { c: ContenuEntreprise }) {
  const i = c.identite;
  const v = await voisines({ siren: i.siren, secteur: c.secteur, departement: i.departement, commune: i.commune, communeSlug: i.communeSlug });
  const blocs: [string, Voisine[]][] = [[i.commune ? `Même activité à ${i.commune}` : "Même activité", v.memeVille.slice(0, 6)], ["Même activité à proximité", [...v.memeDepartement, ...v.memeSecteur].slice(0, 6)]];
  const utiles = blocs.filter(([, l]) => l.length);
  if (!utiles.length) return null;
  return (
    <nav className="rff-voisins" aria-label="Entreprises de la même activité" style={{ marginBottom: 40 }}>
      {utiles.map(([titre, l]) => (
        <div key={titre}>
          <h2 className="rff-h3">{typo(titre)}</h2>
          <ul>
            {l.map((e) => <li key={e.slug}><Link href={`/entreprises/${e.slug}`}>{e.denomination}</Link>{e.commune ? <span className="rff-source">, {communeEnTitre(e.commune)}</span> : null}</li>)}
          </ul>
        </div>
      ))}
    </nav>
  );
}
