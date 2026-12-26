import type { MetadataRoute } from "next";
import { ADRESSE } from "@/lib/adresse";

export default function robots(): MetadataRoute.Robots {
  const base = ADRESSE;
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // Espaces privés : suivi de signalement, administration, pièces justificatives, arrêt d'un suivi.
        disallow: ["/admin", "/mon-espace", "/signaler/confirmation", "/api/justificatifs", "/ne-plus-suivre"],
      },
    ],
    // L'index, et non /sitemap.xml : le plan est découpé en milliers de
    // tranches, et Next réserve cette dernière adresse à sa convention.
    sitemap: `${base}/sitemap-index.xml`,
  };
}
