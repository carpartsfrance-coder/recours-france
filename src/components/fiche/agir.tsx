import Link from "next/link";
import type { ReactNode } from "react";
import { Balance, Cadenas, Fleche, Oeil } from "@/components/refonte/icones";
import type { MediateurProuve } from "@/lib/contacts";
import type { RelaisPublic } from "@/lib/publication/types";
import { jourLong } from "@/lib/dates";
import { PRIVE_PUBLIC, type MotifResolu, type Orientation } from "@/lib/parcours/parcours";
import { typo } from "@/lib/typographie";
import { LienSortant } from "./commun";
import { UnContact } from "./contacts";

/**
 * « J'ai un problème » : choisir lequel, savoir à qui écrire, avec quoi.
 *
 * Les motifs sont des replis natifs d'un même groupe : un seul s'ouvre à la
 * fois, sans JavaScript, et leur contenu est dans la page dès l'arrivée. Quand
 * ce n'est pas à cette entreprise de répondre, le bouton n'envoie pas vers elle.
 */

const GUIDES: Record<string, string> = {
  "/aide/commande-non-recue": "Commande non reçue : quels recours ?",
  "/aide/garantie-refusee": "Garantie refusée : vos droits",
  "/aide/remboursement-refuse": "Remboursement refusé : que faire ?",
  "/aide/resiliation-prelevement": "Résiliation ignorée, prélèvement contesté",
  "/aide/reclamation-ecrite": "Écrire une réclamation qui aboutit",
  "/aide/mediateur": "Saisir le médiateur",
};
export const libelleGuide = (chemin: string): string => GUIDES[chemin] ?? "Lire le guide";

type Cadre = { nom: string; tunnel: string; mediateur: MediateurProuve | null; fini: boolean; boutique: boolean };

function UnMotif({ m, nom, ouvert, tunnel, mediateur, fini, boutique }: Cadre & { m: MotifResolu; ouvert: boolean }) {
  const chezLui = m.interlocuteur === nom;
  const lien = `${tunnel}${tunnel.includes("?") ? "&" : "?"}motif=${m.tunnel}`;
  return (
    <details className="rff-motif" name="motif" id={`motif-${m.cle}`} open={ouvert}>
      <summary>
        <span className="rff-motif__t">{typo(m.libelle)}</span>
        <span className="rff-motif__q">{typo(!chezLui ? m.interlocuteur : boutique ? "C’est au vendeur de répondre" : "C’est à cette entreprise de répondre")}</span>
      </summary>
      <ol className="rff-etapes">
        <li>
          <h3>{typo("À qui écrire")}</h3>
          <p className="rff-fort">{m.interlocuteur}</p>
          {m.precision ? <p>{typo(m.precision)}</p> : null}
          {m.source ? (
            <p className="rff-source">
              {typo("Source : ")}<LienSortant href={m.source.url}>{typo(m.source.texte)}</LienSortant>
            </p>
          ) : null}
        </li>
        <li>
          <h3>{typo("Ce qu’il faut réunir")}</h3>
          <ul className="rff-puces">
            {m.reunir.map((r) => <li key={r}>{typo(r)}</li>)}
          </ul>
          {m.exige.length ? <p className="rff-petit" style={{ marginTop: 4 }}>{typo(`Le site demande aussi : ${m.exige.join(", ")}.`)}</p> : null}
        </li>
        <li>
          <h3>{typo("Écrire")}</h3>
          <p>{typo(m.etapes[1])}</p>
          {m.canal ? (
            <ul className="rff-contacts rff-contacts--serres">
              {[m.canal, ...m.autres].slice(0, 3).map((c) => <UnContact key={`${c.type}${c.valeur}`} c={c} nomme={false} />)}
            </ul>
          ) : null}
        </li>
        <li>
          <h3>{typo(fini ? "Et ensuite" : "Sans réponse")}</h3>
          <p>
            {typo(mediateur && chezLui ? `Envoyez un courrier recommandé. Puis saisissez gratuitement le médiateur désigné par ce professionnel : ${mediateur.nom}.` : m.etapes[2])}
          </p>
        </li>
      </ol>
      <div className="rff-motif__pied">
        {m.geste === "facture" ? <Link href="/entreprises" className="rff-btn">{typo("Trouver l’entreprise de ma facture")}</Link> : null}
        {m.geste === "annonce" && m.source ? <LienSortant href={m.source.url} className="rff-btn">{typo("Lire l’annonce officielle")}</LienSortant> : null}
        {m.geste === "facture" && !fini ? (
          <Link href={lien} rel="nofollow" className="rff-lien">
            {typo(`${nom} m’a facturé ce service`)} <Fleche taille={13} />
          </Link>
        ) : (
          <Link href={lien} rel="nofollow" className={m.geste === "reclamer" ? "rff-btn" : m.geste === "preuves" ? "rff-btn rff-btn--clair" : "rff-lien"}>
            {typo(m.geste === "reclamer" ? "Préparer ma réclamation" : "Préparer mon dossier de preuves")}
          </Link>
        )}
        {m.guide ? <Link href={m.guide} className="rff-lien">{typo(libelleGuide(m.guide))}</Link> : null}
      </div>
    </details>
  );
}

/** `fini` : l'entreprise ne répond plus elle-même, elle est fermée ou en liquidation. */
export function CommentAgir({ motifs, nom, tunnel, mediateur, fini = false, boutique = false }: Omit<Cadre, "fini" | "boutique"> & { motifs: MotifResolu[]; fini?: boolean; boutique?: boolean }) {
  return (
    <>
      <div className="rff-motifs">
        {motifs.map((m, i) => <UnMotif key={m.cle} m={m} nom={nom} ouvert={i === 0} tunnel={tunnel} mediateur={mediateur} fini={fini} boutique={boutique} />)}
      </div>
      <PrivePublic />
    </>
  );
}

/** Dit avant le bouton, pas après : ce qui reste entre nous, ce qui devient visible. */
export function PrivePublic() {
  return (
    <div className="rff-pp">
      <p><Cadenas taille={18} /><span><strong>{typo("Reste privé.")}</strong> {typo(PRIVE_PUBLIC.prive)}</span></p>
      <p><Oeil taille={18} /><span><strong>{typo("Devient public.")}</strong> {typo(PRIVE_PUBLIC.public)}</span></p>
    </div>
  );
}

/** Le médiateur que ce professionnel a lui-même désigné. Jamais déduit de son métier. */
export function Mediateur({ m, contradictoire }: { m: MediateurProuve | null; contradictoire: boolean }) {
  if (!m && !contradictoire) return null;
  return (
    <div className="rff-mediateur">
      <Balance taille={20} />
      {m ? (
        <div>
          <span className="rff-k">{typo("Médiateur désigné")}</span>
          <p className="rff-fort">{m.siteWeb ? <LienSortant href={m.siteWeb} geste="mediateur">{typo(m.nom)}</LienSortant> : typo(m.nom)}</p>
          {m.adresse ? <p>{typo(m.adresse.startsWith(m.nom) ? m.adresse.slice(m.nom.length).replace(/^[,\s]+/, "") : m.adresse)}</p> : null}
          <p className="rff-source">
            {typo([m.versionDu ? `Conditions du ${jourLong(m.versionDu)}` : null, m.verifieLe ? `contrôlé le ${jourLong(m.verifieLe)}` : null, m.delaiInstruction ? `délai annoncé : ${m.delaiInstruction}` : null].filter(Boolean).join(" · ") || "Déclaré par l’entreprise")}
            {m.urlSource ? <>{" "}<LienSortant href={m.urlSource}>Voir le document</LienSortant></> : null}
          </p>
        </div>
      ) : (
        <div>
          <span className="rff-k">{typo("Médiateur")}</span>
          <p>{typo("Le site cite des médiateurs différents selon les pages. Demandez par écrit au professionnel lequel il a désigné : il doit vous répondre.")}</p>
        </div>
      )}
    </div>
  );
}

/** Le geste utile, visible en haut de fiche sans rien ouvrir. */
export function Encadre({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div className="rff-tete__action">
      <div className="rff-action">
        <h2 className="rff-action__t">{typo(titre)}</h2>
        <div className="rff-action__c">{children}</div>
      </div>
    </div>
  );
}

export function EcrireAuRelais({ r }: { r: RelaisPublic }) {
  return (
    <>
      <p className="rff-fort">{typo(r.qui)}</p>
      <p style={{ marginTop: 6 }}>{typo(r.precision)}</p>
      {r.preuve.url ? <LienSortant href={r.preuve.url} className="rff-lien">{typo("Lire l’annonce officielle")}</LienSortant> : null}
    </>
  );
}

/** Les deux gestes d'une fiche. Le second passe devant quand il n'y a plus personne à qui écrire. */
export function DeuxGestes({ reclamer, verifier, verifierDabord = false }: { reclamer: string; verifier: string; verifierDabord?: boolean }) {
  const un = <a key="r" href="#agir" className={verifierDabord ? "rff-btn rff-btn--clair" : "rff-btn"}>{typo(reclamer)}</a>;
  const deux = <a key="v" href={verifier} className={verifierDabord ? "rff-btn" : "rff-btn rff-btn--clair"}>{typo("Vérifier mon vendeur")}</a>;
  return <div className="rff-action__b">{verifierDabord ? [deux, un] : [un, deux]}</div>;
}

/** Une commune, un lycée, une société immobilière : une autre porte, et une seule. */
export function OrienterAilleurs({ o }: { o: Orientation }) {
  const interne = o.lien.url.startsWith("/");
  return (
    <div className="rff-ailleurs">
      <p>{typo(o.texte)}</p>
      {interne ? <Link href={o.lien.url} className="rff-btn">{typo(o.lien.libelle)}</Link> : <LienSortant href={o.lien.url} className="rff-btn">{typo(o.lien.libelle)}</LienSortant>}
    </div>
  );
}
