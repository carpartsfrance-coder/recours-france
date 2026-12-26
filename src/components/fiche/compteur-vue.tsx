"use client";

import { useEffect } from "react";

/**
 * Signale une consultation de fiche, société ou boutique, puis les contacts
 * qu'elle a servi à joindre.
 *
 * Le comptage se faisait pendant le rendu, ce qui interdisait toute mise en
 * cache de la page. Il part maintenant du navigateur, après affichage : la
 * fiche redevient une page statique, et les robots — qui n'exécutent pas
 * toujours le script — cessent de gonfler le compteur.
 *
 * Seul le moyen choisi est envoyé (« téléphone », « formulaire »), jamais ce
 * que la personne y écrit, et rien qui la désigne.
 */
export function CompteurVue({ siren, domaine }: { siren?: string; domaine?: string }) {
  useEffect(() => {
    const envoyer = (geste?: string) => {
      const corps = JSON.stringify({ ...(siren ? { siren } : { domaine }), ...(geste ? { geste } : {}) });
      // sendBeacon survit à la fermeture de l'onglet ; fetch prend le relais là
      // où il n'existe pas.
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/api/vue", new Blob([corps], { type: "application/json" }));
      } else {
        void fetch("/api/vue", { method: "POST", body: corps, keepalive: true }).catch(() => {});
      }
    };
    envoyer();
    const surClic = (e: MouseEvent) => {
      const lien = e.target instanceof Element ? e.target.closest("a[href]") : null;
      const vers = lien?.getAttribute("href") ?? "";
      const geste = lien?.getAttribute("data-geste") ?? (vers.startsWith("tel:") ? "telephone" : vers.startsWith("mailto:") ? "courriel" : vers.startsWith("/signaler") ? "demarche" : null);
      if (geste) envoyer(geste);
    };
    // « auxclick » : le lien ouvert dans un nouvel onglet avec la molette.
    document.addEventListener("click", surClic, true);
    document.addEventListener("auxclick", surClic, true);
    return () => {
      document.removeEventListener("click", surClic, true);
      document.removeEventListener("auxclick", surClic, true);
    };
  }, [siren, domaine]);

  return null;
}
