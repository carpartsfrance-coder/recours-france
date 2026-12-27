import type { MetadataRoute } from "next";
import { ADRESSE } from "@/lib/adresse";
import { MOTEURS } from "@/lib/lecteurs";

/** Espaces privés : suivi de signalement, administration, pièces justificatives. */
const PRIVES = ["/admin", "/mon-espace", "/signaler/confirmation", "/api/justificatifs"];

/**
 * Les formulaires. Il y en a un par société et par motif, tous déjà « noindex »,
 * et ils faisaient près de la moitié des pages lues par les robots.
 *
 * Ils ne sont pas fermés aux moteurs de recherche : une page fermée ne montre
 * plus son « noindex », et Google peut alors garder son adresse sans l'avoir lue.
 */
const FORMULAIRES = ["/signaler/", "/boutiques/*/signaler", "/entreprises/*/signaler-une-erreur", "/entreprises/*/suivre", "/entreprises/*/contester", "/entreprises/*/revendiquer"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: [...MOTEURS], allow: "/", disallow: PRIVES },
      // Les autres robots lisent toutes les fiches, sans se presser : une page toutes les deux secondes.
      { userAgent: "*", allow: "/", disallow: [...PRIVES, ...FORMULAIRES], crawlDelay: 2 },
    ],
    // L'index, et non /sitemap.xml : le plan est découpé en milliers de
    // tranches, et Next réserve cette dernière adresse à sa convention.
    sitemap: `${ADRESSE}/sitemap-index.xml`,
  };
}
