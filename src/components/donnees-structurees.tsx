import type { ReactElement } from "react";
import { ADRESSE, absolu } from "@/lib/adresse";
import { jsonPourBalise } from "@/lib/json-balise";
import type { Canal } from "@/lib/parcours/parcours";
import type { ContenuBoutique, ContenuEntreprise } from "@/lib/publication/types";

/**
 * Balisage JSON-LD.
 *
 * Sans lui, un moteur doit deviner que la page décrit une entreprise précise.
 * Le balisage relie explicitement la fiche à l'entité — son identifiant légal,
 * son site officiel, son adresse — ce qui aide à associer la page aux requêtes
 * portant sur cette entreprise.
 *
 * On ne déclare que ce qu'on sait réellement : aucune note agrégée, aucun avis,
 * aucun élément que la plateforme ne publie pas. Un balisage qui promet plus
 * que la page n'affiche est une cause de déclassement, pas un gain.
 */
export function DonneesStructurees({ donnees }: { donnees: Record<string, unknown> }): ReactElement {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: jsonPourBalise(donnees) }}
    />
  );
}

/** Fil d'Ariane, en `BreadcrumbList`. */
export function filAlianeJsonLd(items: { libelle: string; href?: string }[]): Record<string, unknown> {
  const base = ADRESSE;
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.libelle,
      ...(it.href ? { item: `${base}${it.href}` } : {}),
    })),
  };
}

const TELEPHONE = (v: string) => { const n = v.replace(/[^\d+]/g, ""); return /^0\d{9}$/.test(n) ? `+33${n.slice(1)}` : n; };

/** Un point de contact n'est déclaré que s'il est affiché, donc relevé et encore dans sa période de contrôle. */
function pointsDeContact(contacts: Canal[]): Record<string, unknown>[] {
  const c = contacts.filter((x) => ["TELEPHONE", "EMAIL", "FORMULAIRE"].includes(x.type)).slice(0, 4);
  return c.map((x) => ({
    "@type": "ContactPoint", contactType: "customer service", areaServed: "FR", availableLanguage: "fr",
    ...(x.type === "TELEPHONE" ? { telephone: TELEPHONE(x.valeur) } : x.type === "EMAIL" ? { email: x.valeur } : { url: x.valeur }),
  }));
}

const EDITEUR_PAGE = { "@type": "Organization", name: "Recours France", url: ADRESSE };

/**
 * La page, et la société dont elle parle.
 *
 * L'éditeur de la page est Recours France, le sujet est quelqu'un d'autre : les
 * deux sont nommés séparément. Aucune note, aucun avis, aucune question
 * fréquente : la page n'en publie pas sous cette forme.
 */
export function ficheEntrepriseJsonLd(c: ContenuEntreprise, modifieeLe: Date | string | null): Record<string, unknown> {
  const i = c.identite;
  const site = c.sites.find((s) => s.prouve && !s.au);
  // Pendant une liquidation, ces contacts ne sont plus ceux à qui l'on écrit.
  const points = c.relais ? [] : pointsDeContact(c.contacts);
  return {
    "@context": "https://schema.org", "@type": "WebPage", "@id": absolu(c.chemin), url: absolu(c.chemin), name: c.titre, description: c.description, inLanguage: "fr-FR", isPartOf: { "@type": "WebSite", name: "Recours France", url: ADRESSE },
    ...(modifieeLe ? { dateModified: new Date(modifieeLe).toISOString().slice(0, 10) } : {}), publisher: EDITEUR_PAGE,
    mainEntity: {
      "@type": "Organization", name: c.nom, ...(c.raisonSociale ? { legalName: c.raisonSociale } : {}), ...(c.autresNoms.length ? { alternateName: c.autresNoms.slice(0, 5) } : {}),
      identifier: { "@type": "PropertyValue", propertyID: "SIREN", value: i.siren }, sameAs: `https://annuaire-entreprises.data.gouv.fr/entreprise/${i.siren}`,
      ...(site ? { url: `https://${site.domaine}/` } : {}), ...(i.creeeLe ? { foundingDate: i.creeeLe } : {}), ...(!i.active && i.cesseeLe ? { dissolutionDate: i.cesseeLe } : {}),
      ...(i.commune ? { address: { "@type": "PostalAddress", addressCountry: "FR", addressLocality: i.commune, ...(i.codePostal ? { postalCode: i.codePostal } : {}) } } : {}),
      ...(points.length ? { contactPoint: points } : {}),
    },
  };
}

export function ficheBoutiqueJsonLd(c: ContenuBoutique, modifieeLe: Date | string | null): Record<string, unknown> {
  const v = c.vendeur?.prouve && c.vendeur.nom ? c.vendeur : null;
  const points = c.relais ? [] : pointsDeContact(c.contacts);
  return {
    "@context": "https://schema.org", "@type": "WebPage", "@id": absolu(c.chemin), url: absolu(c.chemin), name: c.titre, description: c.description, inLanguage: "fr-FR", isPartOf: { "@type": "WebSite", name: "Recours France", url: ADRESSE },
    ...(modifieeLe ? { dateModified: new Date(modifieeLe).toISOString().slice(0, 10) } : {}), publisher: EDITEUR_PAGE,
    mainEntity: {
      "@type": "WebSite", name: c.nom, url: c.adresse,
      ...(v ? { publisher: { "@type": "Organization", name: v.nom, identifier: { "@type": "PropertyValue", propertyID: "SIREN", value: v.siren }, ...(v.chemin ? { mainEntityOfPage: absolu(v.chemin) } : {}), ...(points.length ? { contactPoint: points } : {}) } } : {}),
    },
  };
}
