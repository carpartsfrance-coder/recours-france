import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["@prisma/client", "nodemailer"],

  /**
   * Le logo est demandé en qualité 90, non 75.
   *
   * Next refuse toute qualité absente de cette liste et retombe sur la valeur
   * par défaut sans rien signaler. Sur une photographie, 75 ne se voit pas ;
   * sur un logotype, dont les bords sont nets et les aplats uniformes, la
   * compression laisse un halo autour des lettres.
   */
  images: { qualities: [75, 90] },

  /**
   * Le titre, l'adresse canonique et la consigne d'indexation partent toujours
   * dans l'en-tête de la page.
   *
   * Next les envoie sinon après coup, à la fin du corps, à tout visiteur qu'il
   * ne reconnaît pas comme robot. Une adresse canonique placée là est ignorée :
   * autant ne pas dépendre d'une liste de noms de robots tenue par d'autres. Nos
   * pages ne répondent qu'une fois complètes, il n'y a rien à gagner à attendre.
   */
  htmlLimitedBots: /.*/,

  /**
   * Une page gardée en mémoire depuis plus d'un jour est refaite avant d'être
   * servie.
   *
   * Par défaut, Next sert d'abord l'ancienne puis prépare la nouvelle, sans
   * limite d'âge. Or la plupart des fiches ne reçoivent qu'une visite de temps
   * en temps, souvent celle de Google : il aurait lu à chaque passage la page
   * de son passage précédent, vieille de plusieurs semaines.
   */
  expireTime: 86_400,

  /**
   * Les pages prêtes restent dans une mémoire à nous, limitée et sans disque.
   *
   * Celle de Next écrit 180 Ko par fiche sans jamais faire le ménage, et rend au
   * redémarrage une page qu'on avait effacée. Tout est expliqué dans le fichier.
   * `MEMOIRE_PAGES=non` revient à celle de Next.
   */
  ...(/^(non|0|false|off)$/i.test((process.env.MEMOIRE_PAGES ?? "").trim())
    ? {}
    : { cacheHandler: require.resolve("./src/lib/publication/memoire-pages.js"), cacheMaxMemorySize: 0 }),
  experimental: {
    serverActions: {
      // Les justificatifs sont limités à 10 Mo par pièce, 5 pièces par signalement.
      bodySizeLimit: "56mb",
    },
  },
  /**
   * L'ancienne adresse d'hébergement renvoie définitivement vers le domaine.
   *
   * Sans cela, recours-france.onrender.com et recours-france.fr servent le même
   * site en répondant 200 tous les deux. Google traite alors deux adresses
   * distinctes portant le même contenu, et répartit entre elles le crédit
   * qu'une seule devrait recevoir. Un canonique ne suffit pas : c'est une
   * indication, quand une 301 est une instruction.
   *
   * Le préfixe /api en est exempté à dessein. La sonde de santé de
   * l'hébergeur interroge le service sur son propre nom, et une redirection
   * lui ferait conclure à une panne — le service serait redémarré en boucle
   * alors qu'il répond parfaitement.
   *
   * Le nom d'hôte est écrit ici plutôt que lu dans APP_URL : c'est l'adresse
   * qu'on quitte, pas celle qu'on rejoint, et elle ne changera plus.
   */
  async redirects() {
    return [
      {
        source: "/:chemin((?!api/).*)",
        has: [{ type: "host", value: "recours-france.onrender.com" }],
        destination: "https://recours-france.fr/:chemin",
        // 301 plutôt que le 308 de `permanent: true`. Google traite les deux
        // à l'identique, mais 301 est le signal que toute la chaîne d'outils
        // reconnaît sans hésiter — et une redirection de domaine se relit
        // pendant des années, souvent par quelqu'un d'autre.
        statusCode: 301,
      },
      // L'adresse que tout outil essaie en premier.
      { source: "/sitemap.xml", destination: "/sitemap-index.xml", permanent: true },
    ];
  },

  /**
   * Les fichiers du plan de site sont à la racine : un plan ne peut décrire que
   * des adresses placées sous son propre dossier.
   */
  async rewrites() {
    return [{ source: "/sitemap-:nom([a-z]+(?:-[01]+)?).xml", destination: "/api/plan/:nom" }];
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      // Une fiche retirée doit disparaître tout de suite. Le site efface son
      // propre cache ; il ne peut rien contre une copie gardée par un réseau de
      // diffusion placé devant lui. On lui demande donc de n'en garder aucune.
      ...["/entreprises/:path*", "/boutiques/:path*"].map((source) => ({ source, headers: [{ key: "CDN-Cache-Control", value: "no-store" }] })),
      // Même chose pour le navigateur : il repose la question à chaque fois. Sinon
      // il ressortait l'ancienne fiche à qui venait d'y publier son dossier.
      ...["/entreprises/:slug", "/boutiques/:slug"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }] })),
      {
        // Les pièces justificatives ne sont jamais publiées ni indexées.
        source: "/api/justificatifs/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
    ];
  },
};

export default nextConfig;
