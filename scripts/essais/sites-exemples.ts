/**
 * Des sites inventés, écrits comme les vrais.
 *
 * Ils servent aux tests et à la démonstration. Aucun nom, aucun numéro
 * n'appartient à une entreprise réelle : les SIREN commencent par « 00 », sauf
 * ceux que l'appelant fournit.
 */
import { pdf } from "./pdf";
import type { FauxSites, PageFausse } from "./faux-sites";

/** Un SIREN de synthèse dont la clé de contrôle est juste. */
export function sirenExemple(n: number): string {
  const huit = `00${String(n).padStart(6, "0")}`;
  for (let c = 0; c < 10; c++) {
    const s = `${huit}${c}`;
    let somme = 0;
    for (let i = 0; i < 9; i++) { const x = Number(s[8 - i]) * (i % 2 ? 2 : 1); somme += x > 9 ? x - 9 : x; }
    if (somme % 10 === 0) return s;
  }
  return `${huit}0`;
}
const espace = (s: string) => `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`;

export const page = (titre: string, corps: string, pied = ""): string => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${titre}</title><script>window.dataLayer=[]</script></head><body>
<header><a href="/">Accueil</a><nav><a href="/recherche">Rechercher</a> <a href="/panier">Panier</a> <a href="/mon-compte">Mon compte</a></nav></header>
<main><h1>${titre}</h1>${corps}</main>
<footer>${pied}</footer></body></html>`;

export type PneusExemple = { domaine: string; nom: string; siren: string; hebergeur?: string; mediateur?: string; version?: { jour: string; fichier: string }; montage?: "partenaire" | "vendeur" | "muet"; retour?: number };

/** Un vendeur de pneus en ligne, avec centres de montage partenaires. */
export function sitePneus(o: PneusExemple): FauxSites {
  const { domaine, nom, siren, hebergeur = sirenExemple(900001), mediateur = "Médiateur du e-commerce de la Fevad", version = { jour: "17 octobre 2026", fichier: "20261017" }, montage = "partenaire", retour = 30 } = o;
  const pied = `<ul>
    <li><a href="/mentions-legales">Mentions légales</a></li>
    <li><a href="/conditions-generales-de-vente">Conditions générales de vente</a></li>
    <li><a href="/livraison">Livraison</a></li><li><a href="/contact">Nous contacter</a></li>
    <li><a href="/suivi">Suivre ma commande</a></li><li><a href="/politique-de-confidentialite">Données personnelles</a></li>
    <li><a href="https://www.facebook.com/exemple">Facebook</a></li></ul>`;
  const montageDit = {
    partenaire: "La prestation de montage est réalisée, facturée et encaissée directement par le centre de montage partenaire choisi par le Client.",
    vendeur: "La prestation de montage est facturée par le Vendeur, lors de la commande.",
    muet: "Le Client peut choisir un centre de montage lors de sa commande.",
  }[montage];
  const particuliers = pdf([
    [
      `CONDITIONS GÉNÉRALES DE VENTE – PARTICULIERS`, `Version en vigueur au ${version.jour}`,
      `Article 1 - Objet`, `Les présentes conditions s'appliquent aux ventes de pneus conclues entre ${nom},`, `ci-après le Vendeur, RCS Aix-en-Provence ${espace(siren)}, et tout consommateur.`,
      `Article 2 - Commande`, `Le Client choisit ses pneus et valide sa commande en ligne.`,
      `Article 3 - Livraison`, `Les pneus sont livrés dans un délai de 2 à 5 jours ouvrés à compter de la confirmation de la commande.`,
    ],
    [
      `Article 4 - Montage`, montageDit,
      `Article 5 - Droit de rétractation`, `Le Client dispose d'un délai de ${retour} jours à compter de la réception pour se rétracter.`, `Les frais de retour sont à la charge du Client.`,
      `Le Vendeur rembourse le Client dans un délai de 14 jours suivant la rétractation.`,
      `Article 6 - Réclamations`, `Toute réclamation peut être adressée par courrier à : Service clients ${nom}, 12 rue des Essais, 13100 Aix-en-Provence.`,
      `Article 7 - Médiation de la consommation`, `En cas de litige non résolu, le Client peut saisir gratuitement le médiateur de la consommation suivant :`,
      `${mediateur}, 60 rue La Boétie, 75008 Paris - www.mediateur-exemple.fr`,
    ],
  ]);
  const professionnels = pdf([[
    `CONDITIONS GÉNÉRALES DE VENTE – PROFESSIONNELS`, `Version en vigueur au 1er janvier 2026`, `Article 1 - Objet`, `Les présentes conditions sont réservées exclusivement aux professionnels.`,
    `Article 2 - Retours`, `Aucun droit de rétractation n'est ouvert. Les frais de retour sont à la charge du Client dans un délai de 7 jours.`, `Article 3 - Réclamations`, `Écrire à pro@${domaine}.`,
  ]]);
  const site: Record<string, PageFausse> = {
    "/robots.txt": "User-agent: *\nDisallow: /panier\nDisallow: /mon-compte\nDisallow: /*?tri=\n",
    "/": page("Vos pneus livrés et montés", `<p>Pneus été, pneus hiver et pneus toutes saisons pour votre voiture. Commandez vos pneus en ligne et recevez-les chez vous ou dans un garage près de chez vous.</p>
      <ul>${[1, 2, 3, 4, 5].map((i) => `<li><a href="/pneus/modele-${i}?tri=prix">Pneus modèle ${i}</a></li>`).join("")}</ul>`, pied),
    "/mentions-legales": page("Mentions légales", `<h2>Éditeur du site</h2><p>Le site ${domaine} est édité par la société ${nom}, société par actions simplifiée au capital de 500 000 €, immatriculée au RCS d’Aix-en-Provence sous le numéro ${espace(siren)}.</p><p>Siège social : 12 rue des Essais, 13100 Aix-en-Provence.</p>
      <h2>Hébergement</h2><p>Le site est hébergé par la société Serveurs Exemple, RCS Lille ${espace(hebergeur)}, téléphone 03 20 00 00 01.</p>
      <h2>Données personnelles</h2><p>Pour exercer vos droits : dpo@${domaine}</p>`, pied),
    "/conditions-generales-de-vente": page("Conditions générales de vente", `<p>Choisissez le document qui correspond à votre achat.</p><ul>
      <li><a href="https://cdn.${domaine}/sales-terms/individual/${version.fichier}.pdf">Conditions générales de vente aux particuliers</a></li>
      <li><a href="https://cdn.${domaine}/sales-terms/business/20260101.pdf">Conditions générales de vente aux professionnels</a></li></ul>
      <p>Ces documents sont mis à jour régulièrement. Nous vous conseillons d’en garder une copie avec votre facture et votre confirmation de commande.</p>`, pied),
    "/livraison": page("Livraison de vos pneus", `<h2>Délais de livraison</h2><p>Vos pneus sont livrés sous 2 à 5 jours ouvrés, à domicile ou dans le centre de votre choix.</p><h2>Colis abîmé</h2><p>Refusez le colis et prenez des photos avant de contacter le service client.</p>`, pied),
    "/contact": page("Nous contacter", `<h2>Service client</h2><p>Par téléphone : 04 42 00 00 02 (appel non surtaxé), du lundi au vendredi de 9h à 18h.</p><p>Par courriel : service.client@${domaine}</p>
      <p>Nous répondons sous 48 heures.</p><p><a href="/contact/formulaire">Formulaire de contact du service client</a></p><h2>Presse</h2><p>Contact presse : presse@${domaine}, 01 00 00 00 03</p>
      <p>Votre conseiller : jean.exemple@${domaine}</p>`, pied),
    "/contact/formulaire": page("Écrire au service client", `<h2>Votre réclamation</h2><p>Préparez ces éléments :</p><ol><li>Indiquez votre numéro de commande</li><li>Décrivez le problème rencontré</li><li>Joignez des photos si le pneu est abîmé</li></ol>
      <form method="post" action="/contact/envoi"><label for="s">Sujet *</label><select id="s"><option>Suivi de livraison</option><option>Retour et remboursement</option><option>Garantie</option></select>
      <label for="n">Numéro de commande *</label><input id="n"><label for="m">Votre message *</label><textarea id="m"></textarea>
      <label for="f">Pièces jointes (PDF, JPG ou PNG, 5 Mo maximum)</label><input id="f" type="file" accept=".pdf,.jpg,.png"></form>`, pied),
    "/panier": page("Votre panier", "<p>Votre panier est vide.</p>"),
    "/mon-compte": page("Connexion", "<form><input type=password></form>"),
    "/politique-de-confidentialite": page("Données personnelles", `<p>Écrire à dpo@${domaine}</p>`, pied),
    "/suivi": page("Suivre ma commande", "<p>Saisissez votre numéro.</p>", pied),
  };
  return {
    [domaine]: site,
    [`cdn.${domaine}`]: { [`/sales-terms/individual/${version.fichier}.pdf`]: particuliers, "/sales-terms/business/20260101.pdf": professionnels },
  };
}

const LONG = "Notre équipe prépare chaque commande avec soin et vous répond du lundi au vendredi. ".repeat(4);
const liens = (...l: [string, string][]) => l.map(([t, u]) => `<a href="${u}">${t}</a>`).join(" ");

/** Un site simple : ses mentions, ses conditions, et ce que l'appelant ajoute. */
export function siteSimple(domaine: string, mentions: string, conditions = "", plus: Record<string, PageFausse> = {}): FauxSites {
  const pied = liens(["Mentions légales", "/mentions-legales"], ["CGV", "/cgv"], ["Contact", "/contact"]);
  return {
    [domaine]: {
      "/": page("Boutique", `<p>${LONG}</p>`, pied),
      "/mentions-legales": page("Mentions légales", `${mentions}<p>${LONG}</p>`, pied),
      ...(conditions ? { "/cgv": page("Conditions générales de vente", `${conditions}<p>${LONG}</p>`, pied) } : {}),
      ...plus,
    },
  };
}
export const rcs = (nom: string, siren: string, ville = "Lille"): string => `${nom}, SAS au capital de 10 000 €, immatriculée au RCS de ${ville} sous le numéro ${espace(siren)}`;
