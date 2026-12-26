import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { cache, type ReactNode } from "react";
import { NavSections } from "@/components/boutique/nav-sections";
import { Page } from "@/components/chrome";
import { DonneesStructurees, ficheBoutiqueJsonLd, filAlianeJsonLd } from "@/components/donnees-structurees";
import { CommentAgir, DeuxGestes, EcrireAuRelais, Encadre, Mediateur, OrienterAilleurs, libelleGuide } from "@/components/fiche/agir";
import { LienSortant, Mentions, Source } from "@/components/fiche/commun";
import { CompteurVue } from "@/components/fiche/compteur-vue";
import { ListeContacts, ReleveLe, pourJoindre } from "@/components/fiche/contacts";
import { DossiersPublics } from "@/components/fiche/dossiers-publics";
import { Evenement, Faits } from "@/components/fiche/faits";
import { LiensUtiles } from "@/components/fiche/liens";
import { ComparerNumero } from "@/components/fiche/numero";
import { Questions, Renvois, Sources, type Renvoi } from "@/components/fiche/sources";
import { BonVendeur, Exploitants, Rappels, Regles } from "@/components/fiche/vendeur";
import { Fleche, Info } from "@/components/refonte/icones";
import { aCommune, de } from "@/lib/accords";
import { boutiqueParSlug } from "@/lib/boutiques";
import { ajouterJours, jourLong, versJour, type Jour } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { EDITEUR, siegeSocial } from "@/lib/editeur";
import { formatSiren } from "@/lib/format";
import { libelleSecteur } from "@/lib/maillage";
import { orientation, type Canal, type MotifResolu, type Orientation } from "@/lib/parcours/parcours";
import { cheminBoutiques } from "@/lib/publication/annuaire";
import { nommer } from "@/lib/publication/commun";
import { lireFiche } from "@/lib/publication/lire";
import { interlocuteurDe, parcoursDe } from "@/lib/publication/parcours";
import type { ContenuBoutique, ExploitantBoutique } from "@/lib/publication/types";
import type { SocieteConnue } from "@/lib/referentiels/siren";
import { typo } from "@/lib/typographie";

/**
 * Fiche d'une boutique en ligne.
 *
 * Le client connaît une adresse, pas une société. La page part de là : quelle
 * société vend sous ce nom, comment la joindre, quelles règles le site publie.
 * Les comptes et l'histoire légale restent sur la fiche de la société — les
 * recopier ici ferait deux pages pour une seule réponse.
 *
 * Quand le vendeur n'est pas établi, la page le dit et donne le moyen de le
 * trouver. Elle ne transforme jamais une piste en certitude, ni une absence de
 * dossier en gage de sérieux.
 */

/** Six heures : le filet de sécurité. Une fiche qui change est purgée aussitôt. */
export const revalidate = 21600;

/** Vide à dessein : voir la fiche entreprise. */
export async function generateStaticParams() {
  return [];
}

const lire = cache(async (slug: string) => {
  // « Exemple.fr » ou « exemple-FR » : c'est la même boutique, écrite autrement.
  const b = await boutiqueParSlug(slug.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  return b ? lireFiche(prisma, "BOUTIQUE", b.domaine) : null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const f = await lire(slug);
  if (!f) return { title: "Boutique en ligne", robots: { index: false, follow: true } };
  const { contenu, decision } = f;
  return {
    title: typo(contenu.titre),
    description: typo(contenu.description),
    alternates: { canonical: contenu.chemin },
    robots: decision.robots,
  };
}

export default async function FicheBoutique({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const f = await lire(slug);
  if (!f) notFound();
  const { contenu: c, decision } = f;
  if (c.chemin !== `/boutiques/${slug}`) permanentRedirect(c.chemin);

  const tunnel = `${c.chemin}/signaler`;
  const ailleurs = c.commerce ? null : orientation(c.famille);
  const motifs = ailleurs ? [] : parcoursDe(c);
  // Une fiche proposée est dans la liste de son secteur : le fil peut y mener.
  const fil = [
    { libelle: "Boutiques en ligne", href: "/boutiques" },
    ...(decision.robots.index ? [{ libelle: libelleSecteur(c.secteur), href: cheminBoutiques(c.secteur) }] : []),
    { libelle: c.nom },
  ];
  const parties = partiesDe(c, { tunnel, motifs, ailleurs, aujourdhui: versJour(new Date())!, modifieeLe: versJour(decision.modifieeLe) });

  return (
    <Page entete={{ navActive: "boutiques" }} fil={fil}>
      <CompteurVue domaine={c.domaine} />
      <DonneesStructurees donnees={filAlianeJsonLd(fil)} />
      <DonneesStructurees donnees={ficheBoutiqueJsonLd(c, decision.modifieeLe)} />

      <div className="rfb">
        <div className="rfb-conteneur">
          <div className="rff-tete">
            <Identification c={c} />
            <div className="rff-tete__faits"><Faits faits={c.reponse} /></div>
            <Action c={c} ailleurs={ailleurs} tunnel={tunnel} />
          </div>
          {c.evenement ? <Evenement e={c.evenement} /> : null}
        </div>

        <NavSections liens={parties.map((p) => ({ href: `#${p.id}`, libelle: p.menu }))} />

        {parties.map((p, i) => (
          <section key={p.id} id={p.id} className={i % 2 ? "rfb-section rfb-section--bleu" : "rfb-section"} aria-labelledby={`${p.id}-titre`}>
            <div className="rfb-conteneur">
              <h2 id={`${p.id}-titre`} className="rfb-h2">{typo(p.titre)}</h2>
              {p.intro ? <p className="rfb-intro rfb-intro--partie">{typo(p.intro)}</p> : null}
              <div className="rfb-partie">{p.contenu}</div>
            </div>
          </section>
        ))}

        <div className="rfb-conteneur"><LiensUtiles fiche={f} /></div>
        <Distinguo c={c} />

        {ailleurs || c.relais ? null : (
          <div className="rfb-barre">
            <Link href={tunnel} rel="nofollow" className="rfb-btn rfb-btn--large">{typo("Un litige ? Commencer mes démarches")}</Link>
          </div>
        )}
      </div>
    </Page>
  );
}

// ── Haut de fiche ────────────────────────────────────────────────────────────

/** Trois ans sans le moindre signe : au-delà, le site est sans doute abandonné. */
const eteint = (c: ContenuBoutique): boolean => c.derniereActivite !== null && ajouterJours(c.derniereActivite, 3 * 365) < versJour(new Date())! && !c.conditions && !c.contacts.length;

function Identification({ c }: { c: ContenuBoutique }) {
  const v = c.vendeur;
  const alerte = c.relais ? "Vendeur en liquidation judiciaire" : v?.prouve && v.active === false ? "Société fermée" : eteint(c) ? `Aucun signe d’activité depuis le ${jourLong(c.derniereActivite)}` : null;
  return (
    <div className="rff-tete__id">
      <p><span className="rfb-pilule">{c.commerce ? "Boutique en ligne" : "Site internet"}</span></p>
      <h1 className="rfb-h1" style={{ marginTop: 14 }}>{c.nom}</h1>
      {alerte ? (
        <div className="rff-etats">
          <span className="rfb-chip rfb-chip--cours">{typo(alerte)}</span>
          {c.relais ? <Source preuve={c.relais.preuve} /> : null}
        </div>
      ) : null}
      <Mentions>
        {v?.prouve && v.nom ? <span>{typo(c.commerce ? "Vendeur : " : "Éditeur : ")}{v.chemin ? <Link href={v.chemin}>{v.nom}</Link> : <strong>{v.nom}</strong>}</span> : null}
        {v?.prouve && v.siren ? <span className="rff-bloc">SIREN <strong>{formatSiren(v.siren)}</strong></span> : null}
        {/* On n'ouvre pas la porte d'un site dont on ne connaît pas le vendeur. */}
        {v?.prouve ? <span><LienSortant href={c.adresse}>{typo("Ouvrir le site")}</LienSortant></span> : null}
        {!v?.prouve && c.commerce ? <span>{typo(c.choix.length ? "Plusieurs sociétés vendent sous ce nom" : "Vendeur non confirmé à ce jour")}</span> : null}
      </Mentions>
    </div>
  );
}

function Action({ c, ailleurs, tunnel }: { c: ContenuBoutique; ailleurs: Orientation | null; tunnel: string }) {
  if (ailleurs) {
    return (
      <Encadre titre={ailleurs.titre}>
        <OrienterAilleurs o={ailleurs} />
        <p className="rff-source rff-mt">
          {typo("Vous avez payé un produit ou un service sur ce site ? ")}
          <Link href={tunnel} rel="nofollow">{typo("Préparer une réclamation")}</Link>
        </p>
      </Encadre>
    );
  }
  const v = c.vendeur;
  const contacts = c.relais ? [] : pourJoindre(c.contacts, 3);
  const ferme = v?.prouve && v.active === false && !contacts.length;
  const titre = c.relais ? "Écrire au liquidateur" : ferme ? "Le vendeur est une société fermée" : contacts.length ? `Contacter ${c.nom}` : `Un problème avec ${c.nom} ?`;
  return (
    <Encadre titre={titre}>
      {c.relais ? (
        <EcrireAuRelais r={c.relais} />
      ) : contacts.length ? (
        <>
          <ListeContacts contacts={contacts} bref />
          <ReleveLe contacts={contacts} />
        </>
      ) : ferme ? (
        <p>{typo("Elle ne répond plus à une réclamation. Le SIREN de votre facture dit si un autre vendeur ou un repreneur est concerné.")}</p>
      ) : v?.prouve && v.chemin ? (
        <>
          <p>{typo("Nous n’avons pas encore relevé de service client sur ce site. Écrivez au siège de la société qui vend, en recommandé.")}</p>
          <Link href={v.chemin} className="rff-lien">{typo(`Adresse ${de(nommer(v, "la société"))}`)} <Fleche taille={13} /></Link>
        </>
      ) : (
        <p>{typo("Nous n’avons pas encore relevé de service client. Regardez votre confirmation de commande et les mentions légales du site : le nom et l’adresse du vendeur doivent y figurer.")}</p>
      )}
      <DeuxGestes reclamer={c.relais || ferme ? "Que faire maintenant" : "Faire une réclamation"} verifier="#vendeur" verifierDabord={Boolean(ferme)} />
    </Encadre>
  );
}

// ── Les parties ──────────────────────────────────────────────────────────────

type Partie = { id: string; menu: string; titre: string; intro: string | null; contenu: ReactNode };
type Contexte = { tunnel: string; motifs: MotifResolu[]; ailleurs: Orientation | null; aujourdhui: Jour; modifieeLe: Jour | null };

const PRATIQUES = new Set(["ADRESSE_RETOUR", "SUIVI", "RESILIATION", "PAGE_AIDE"]);

function partiesDe(c: ContenuBoutique, x: Contexte): Partie[] {
  const v = c.vendeur;
  const fini = c.relais !== null || (v?.active === false && c.contacts.length === 0);
  const pratiques = fini ? [] : c.contacts.filter((k) => PRATIQUES.has(k.type));
  const parties: (Partie | null)[] = [
    x.motifs.length ? {
      id: "agir", menu: "Réclamation", titre: "Que faire en cas de problème", intro: "Choisissez ce qui vous arrive : à qui écrire, avec quoi, et la suite.",
      contenu: <><CommentAgir motifs={x.motifs} nom={interlocuteurDe(c)} tunnel={x.tunnel} mediateur={c.mediateur} fini={fini} boutique />{fini ? null : <Mediateur m={c.mediateur} contradictoire={c.mediateurContradictoire} />}</>,
    } : null,
    { id: "vendeur", menu: x.ailleurs ? "Éditeur" : "Vendeur", titre: x.ailleurs ? `Qui publie ${c.nom} ?` : `Qui vend sur ${c.nom} ?`, intro: null, contenu: <><Vendeur c={c} commerce={!x.ailleurs} />{c.regles.length || pratiques.length ? null : <LesConditions x={c.conditions} />}</> },
    c.regles.length || pratiques.length ? { id: "conditions", menu: "Retours et conditions", titre: "Retours, délais et conditions", intro: "Ce que le site écrit lui-même. La loi peut vous donner davantage de droits.", contenu: <Conditions c={c} pratiques={pratiques} /> } : null,
    x.ailleurs && !c.dossiers.total ? null : {
      id: "dossiers", menu: "Dossiers", titre: "Dossiers publics", intro: c.dossiers.total ? "Ce que des clients ont déclaré sur Recours France." : null,
      contenu: <DossiersPublics d={c.dossiers} nom={c.nom} tunnel={x.tunnel} tous={v?.prouve && v.chemin ? { href: `${v.chemin}/dossiers`, libelle: `Voir tous les dossiers ${de(nommer(v, "la société"))}` } : null} />,
    },
    c.rappels.length ? { id: "rappels", menu: "Rappels", titre: "Produits rappelés", intro: "Les fiches officielles de rappel citent ce site parmi les points de vente.", contenu: <Rappels liste={c.rappels} autres={c.rappelsAutres} aujourdhui={x.aujourdhui} /> } : null,
    {
      id: "sources", menu: "Sources", titre: c.questions.length ? "Questions et sources" : "Sources", intro: null,
      contenu: (
        <>
          <Questions questions={c.questions} />
          <Sources sources={c.sources} officiel={v?.prouve && v.siren ? { libelle: "Fiche officielle de la société", url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${v.siren}` } : null} erreur={`${c.chemin}/signaler-une-erreur`} modifieeLe={x.modifieeLe} />
          <Renvois titre="Guides utiles" liens={guidesDe(x.motifs)} />
        </>
      ),
    },
  ];
  return parties.filter((p): p is Partie => p !== null);
}

const PHRASE_VIDE = "une société qui a demandé à ne pas être nommée";

/** Les sociétés liées à cette boutique, pour que la comparaison réponde autre chose que « une autre ». */
function connuesDe(c: ContenuBoutique): SocieteConnue[] {
  const dire = (x: ExploitantBoutique, texte: string): SocieteConnue[] => (x.siren ? [{ siren: x.siren, texte }] : []);
  return [
    ...c.choix.flatMap((x) => dire(x, `C’est ${nommer(x, PHRASE_VIDE)}${x.commune ? `, ${aCommune(x.commune)}` : ""} : c’est à elle qu’il faut écrire.`)),
    ...(c.vendeur && !c.vendeur.prouve ? dire(c.vendeur, `C’est ${nommer(c.vendeur, PHRASE_VIDE)}, la société que nous pensions derrière ce site : c’est bien à elle qu’il faut écrire.`) : []),
    ...c.precedents.flatMap((x) => dire(x, `C’est ${nommer(x, PHRASE_VIDE)}, qui vendait sur ce site${x.au ? ` jusqu’au ${jourLong(x.au)}` : " auparavant"}. Si vous avez acheté avant cette date, c’est à elle qu’il faut écrire.`)),
  ];
}

function Vendeur({ c, commerce }: { c: ContenuBoutique; commerce: boolean }) {
  const v = c.vendeur;
  const connues = connuesDe(c);
  const partenaires = commerce ? c.services.filter((s) => s.facturePar === "partenaire") : [];
  if (!commerce) {
    return v?.chemin && v.nom ? (
      <p>
        {typo("Ce site est publié par ")}<Link href={v.chemin}>{v.nom}</Link>{v.siren ? typo(`, SIREN ${formatSiren(v.siren)}`) : ""}. {typo(v.prouve ? "" : "Ce rapprochement reste à confirmer.")}
      </p>
    ) : <p>{typo("Nous n’avons pas établi qui publie ce site.")}</p>;
  }
  return (
    <>
      {v?.prouve && v.siren && v.nom ? (
        <>
          <BonVendeur siren={v.siren} nom={v.nom} officiel={v.nom} connues={connues} />
          {v.chemin ? <p className="rff-suite"><Link href={v.chemin} className="rff-lien">{typo(`Comptes, annonces légales et établissements ${de(v.nom)}`)} <Fleche taille={13} /></Link></p> : null}
        </>
      ) : (
        <div className="rff-vendeur">
          <div>
            {c.choix.length ? (
              <p>{typo(`${c.choix.length} sociétés vendent sous ce nom. La vôtre est celle dont le nom et le SIREN figurent sur votre facture ou votre confirmation de commande.`)}</p>
            ) : v?.prouve ? (
              <p>{typo("La société qui vend sur ce site a demandé à ne pas être nommée publiquement. Ses coordonnées figurent sur votre facture et dans les mentions légales du site.")}</p>
            ) : v ? (
              <>
                <p>{typo("Ce site serait exploité par ")}{v.chemin ? <Link href={v.chemin}>{v.nom}</Link> : v.nom}{v.siren ? typo(`, SIREN ${formatSiren(v.siren)}`) : ""}. {typo("Le site ne nous l’a pas confirmé : comparez avec votre facture avant d’écrire.")}</p>
                <Source preuve={v.preuve} />
              </>
            ) : (
              <p>{typo("Nous n’avons pas encore établi quelle société vend sur ce site. Tout vendeur doit l’écrire dans ses mentions légales et sur votre facture.")}</p>
            )}
          </div>
          <ComparerNumero siren={null} nom={c.nom} connues={connues} />
        </div>
      )}
      {c.enControle.length ? (
        <div className="rfb-encart" style={{ marginTop: 20 }}>
          <Info taille={18} />
          <span>{c.enControle.map((m) => <span key={m} style={{ display: "block" }}>{typo(m)}</span>)}</span>
        </div>
      ) : null}
      <Exploitants liste={c.choix} titre="Sociétés qui vendent sous ce nom" />
      {c.precedents.length ? (
        <>
          <Exploitants liste={c.precedents} titre="Anciens vendeurs" />
          <p className="rff-source" style={{ marginTop: 8 }}>{typo("Comparez avec la date de votre achat : les dossiers et les comptes d’une société ne passent pas à la suivante.")}</p>
        </>
      ) : null}
      {c.placeDeMarche ? (
        <>
          <h3 className="rff-h3">{typo("Commande passée à un vendeur tiers")}</h3>
          <p>{typo(`${c.nom} accueille aussi d’autres vendeurs. Si votre facture porte un autre nom, c’est ce vendeur qui répond en premier ; la plateforme peut vous aider à le joindre.`)}</p>
        </>
      ) : null}
      {partenaires.map((s) => (
        <div key={s.service}>
          <h3 className="rff-h3">{typo(`${s.service.charAt(0).toUpperCase()}${s.service.slice(1)} par un partenaire`)}</h3>
          <p>{typo(`D’après ses conditions, ${c.nom} ne facture pas ce service : c’est le professionnel qui l’a facturé qui doit répondre de son travail.`)}</p>
          <p className="rff-source">{typo("Source : ")}<LienSortant href={s.url}>{typo(`conditions ${de(s.domaine)}`)}</LienSortant>{s.versionDu ? `, ${jourLong(s.versionDu)}` : ""}</p>
        </div>
      ))}
    </>
  );
}

const LesConditions = ({ x }: { x: ContenuBoutique["conditions"] }) => x && (
  <p className="rff-source rff-mt">
    <LienSortant href={x.url}>{typo("Conditions de vente du site")}</LienSortant>
    {typo(`${x.versionDu ? `, version du ${jourLong(x.versionDu)}` : ""}${x.verifieLe ? `, relues le ${jourLong(x.verifieLe)}` : ""}. La version qui compte est celle du jour de votre commande.`)}
  </p>
);

function Conditions({ c, pratiques }: { c: ContenuBoutique; pratiques: Canal[] }) {
  return (
    <>
      {c.regles.length ? <Regles regles={c.regles} conditions={c.conditions?.url ?? null} /> : null}
      {pratiques.length ? <div className={c.regles.length ? "rff-mt" : undefined}><ListeContacts contacts={pratiques} /><ReleveLe contacts={pratiques} /></div> : null}
      <LesConditions x={c.conditions} />
    </>
  );
}

function guidesDe(motifs: MotifResolu[]): Renvoi[] {
  const vus = [...new Set(motifs.map((m) => m.guide).filter((g): g is string => g !== null))].slice(0, 4);
  return vus.map((href) => ({ href, libelle: libelleGuide(href) }));
}

/**
 * L'éditeur du site et l'entreprise dont parle la fiche, côte à côte : leurs
 * noms peuvent se ressembler, et ce bloc seul écarte la confusion.
 */
function Distinguo({ c }: { c: ContenuBoutique }) {
  const v = c.vendeur;
  return (
    <div className="rfb-conteneur" style={{ paddingBlock: "clamp(24px, 2.6cqw, 40px) clamp(30px, 3.2cqw, 48px)" }}>
      <div className="rfb-distinguo">
        <div>
          <div className="rfb-distinguo__t">{typo("Éditeur de Recours France")}</div>
          <p>
            <strong>{EDITEUR.raisonSociale}</strong>
            {siegeSocial() ? <><br />{siegeSocial()}</> : null}
            {EDITEUR.siren ? <><br />{typo(`SIREN : ${EDITEUR.siren}`)}</> : null}
            <br />
            <Link href="/mentions-legales" style={{ color: "#fff", textDecoration: "underline" }}>{typo("Mentions légales")}</Link>
          </p>
        </div>
        <div>
          <div className="rfb-distinguo__t">{typo("Site dont parle cette fiche")}</div>
          <p>
            <strong>{c.nom}</strong>
            {v?.prouve && v.nom ? <><br />{typo(`${c.commerce ? "Vendeur" : "Éditeur"} : ${v.nom}${v.siren ? `, SIREN ${formatSiren(v.siren)}` : ""}.`)}</> : null}
            <br />
            {typo("Aucun lien avec l’éditeur de Recours France.")}
          </p>
        </div>
      </div>
    </div>
  );
}
