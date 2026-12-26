/**
 * Une visite : quelques pages utiles, lues lentement, puis on s'en va.
 *
 * Le robot ne cherche ni les produits ni les prix. Il veut savoir qui vend, à
 * qui écrire et selon quelles règles : l'accueil, le pied de page, les pages
 * légales et d'aide. Douze documents au plus, un à la fois, trois secondes
 * entre deux — davantage si le site répond lentement ou le demande.
 *
 * Il ne remplit aucun formulaire, n'ouvre aucun compte, ne contourne rien. Un
 * refus est un refus.
 */
import { createHash } from "node:crypto";
import { normaliserDomaine } from "../boutiques";
import { chronometrer } from "./chronometre";
import { analyserPage, retenir, sansSession, texteDe, type Lien, type PageHtml, type PageLue } from "./html";
import { lirePdf } from "./pdf";
import { DestinationInterdite, recuperer, ReponseExcessive, RESEAU_PUBLIC, type Reseau, type ReponseHttp } from "./reseau";
import { AGENT, reglesDepuis, type Regles } from "./robots-txt";

export type TypeDocument = "ACCUEIL" | "MENTIONS_LEGALES" | "CONTACT" | "CGV" | "LIVRAISON" | "RETOURS" | "GARANTIE" | "RESILIATION" | "PAIEMENT" | "MEDIATION" | "AIDE" | "AUTRE";

export type Politique = {
  delaiMs: number;
  maxDocuments: number;
  profondeur: number;
  maxOctetsHtml: number;
  maxOctetsPdf: number;
  delaiRequeteMs: number;
};
export const POLITIQUE: Politique = { delaiMs: 3_000, maxDocuments: 12, profondeur: 2, maxOctetsHtml: 4_000_000, maxOctetsPdf: 12_000_000, delaiRequeteMs: 20_000 };

/** Ce que l'on sait déjà d'un document, pour ne pas le redemander en entier. */
export type Connu = { etag: string | null; modifieLe: string | null; empreinte: string; type: TypeDocument };

export type DocumentLu = {
  url: string;
  type: TypeDocument;
  format: "html" | "pdf";
  titre: string | null;
  /** Ce qui reste d'une page HTML : son arbre est oublié sitôt lu. */
  page: PageLue | null;
  /** Pages d'un PDF. */
  pages: string[];
  empreinte: string;
  octets: number;
  etag: string | null;
  modifieLe: string | null;
  /** Rien de neuf depuis la dernière visite. */
  inchange: boolean;
  lisible: boolean;
  motif: string | null;
};

export type Visite = {
  domaine: string;
  resultat: "LUE" | "REFUSEE" | "INJOIGNABLE" | "OCCUPEE" | "DESTINATION_INTERDITE";
  urlFinale: string | null;
  statutHttp: number | null;
  https: boolean | null;
  robotsEtat: string;
  documents: DocumentLu[];
  /** Pages connues qui n'existent plus, ou ont déménagé : leurs preuves tombent. */
  disparus: string[];
  requetes: number;
  octets: number;
  dureeMs: number;
  motif: string | null;
  /** Le site demande de revenir plus tard. */
  revenirDansMs: number | null;
};

export const identiteRobot = (): string => {
  const site = (process.env.APP_URL?.startsWith("https://") ? process.env.APP_URL : "https://recours-france.fr").replace(/\/$/, "");
  const contact = process.env.ROBOT_CONTACT?.trim() || "contact@recours-france.fr";
  return `Mozilla/5.0 (compatible; ${AGENT}/1.0; +${site}/methodologie#robot; ${contact})`;
};

/** Mots d'une adresse ou d'un lien, sans accents ni ponctuation. */
const mots = (s: string): string => ` ${s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;

/**
 * Le type d'une page, d'après son lien puis son adresse. L'ordre compte : une
 * page « CGV et mentions légales » est d'abord une CGV.
 */
const TYPES: [TypeDocument, RegExp, number][] = [
  ["CGV", / (cgv|c g v|cgu cgv|conditions generales (de )?ventes?|conditions generales|conditions de vente|cguv|sales terms|terms of sale|terms and conditions) /, 100],
  ["MENTIONS_LEGALES", / (mentions? legales?|informations? legales?|infos? legales?|legal notice|impressum|editeur du site) /, 98],
  ["CONTACT", / (contact|contacts|contactez( nous)?|nous contacter|nous joindre|service (client|clients|consommateurs?)|reclamations?|sav|service apres vente) /, 96],
  ["MEDIATION", / (mediation|mediateur|litiges?) /, 90],
  ["RETOURS", / (retours?|retractation|remboursements?|echanges?) /, 84],
  ["RESILIATION", / (resilier|resiliation|desabonnement|se desabonner) /, 82],
  ["LIVRAISON", / (livraisons?|expeditions?|delais? de livraison) /, 78],
  ["GARANTIE", / (garanties?) /, 74],
  ["AIDE", / (aide|faq|foire aux questions|questions frequentes|centre d aide|assistance|support|help) /, 66],
  ["PAIEMENT", / (paiements?|moyens de paiement) /, 40],
  ["AUTRE", / (qui sommes nous|a propos) /, 30],
];

/** Ce que le robot n'ouvre jamais, même si le lien a l'air utile. */
const HORS_SUJET = / (panier|cart|basket|checkout|commander|compte|account|mon espace|espace client|connexion|connecter|login|signin|inscription|register|wishlist|favoris|recherche|search|filtres?|calendrier|agenda|newsletter|recrutement|carrieres?|emploi|presse|blog|actualites?|magazine|avis clients|plan du site|sitemap|cookies|confidentialite|donnees personnelles|rgpd) /;
const FICHIER_INUTILE = /\.(jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|rss|zip|rar|gz|exe|dmg|mp[34]|avi|mov|docx?|xlsx?|pptx?|woff2?)$/i;

export function classer(lien: Pick<Lien, "texte" | "url">): { type: TypeDocument; score: number } | null {
  if (!lien.url) return null;
  const u = new URL(lien.url);
  if (FICHIER_INUTILE.test(u.pathname)) return null;
  // Trois paramètres ou plus : un filtre ou un catalogue, pas une page d'aide.
  if ([...u.searchParams].length > 2) return null;
  let chemin = u.pathname;
  try { chemin = decodeURIComponent(u.pathname); } catch { /* adresse mal codée : on la prend telle quelle */ }
  const texte = lien.texte.length <= 80 ? mots(lien.texte) : " ";
  const adresse = mots(chemin);
  for (const [type, motif, score] of TYPES) {
    const parTexte = motif.test(texte);
    if (!parTexte && !motif.test(adresse)) continue;
    if (HORS_SUJET.test(texte) || HORS_SUJET.test(adresse)) {
      // « Conditions générales et données personnelles » reste une CGV.
      if (type !== "CGV" && type !== "MENTIONS_LEGALES") return null;
      if (!parTexte) return null;
    }
    return { type, score: score + (parTexte ? 5 : 0) - Math.min(5, u.pathname.split("/").filter(Boolean).length) };
  }
  return null;
}

/** Même site : le domaine et ses sous-domaines (« aide.exemple.fr »). Jamais un autre. */
export function memeSite(domaine: string, url: string): boolean {
  const h = new URL(url).hostname.replace(/^www\./, "");
  return h === domaine || h.endsWith(`.${domaine}`);
}

export const TROP_COMPLEXE = "page trop complexe";

/**
 * Les liens dont l'extraction se servira : un courriel, un médiateur, le suivi
 * d'une commande, une résiliation, l'espace client. Les milliers d'autres ont
 * fini leur rôle dès que la suite de la visite est choisie.
 */
const utile = (l: Lien): boolean => /^mailto:/i.test(l.href) || /mediat|conso|litige/i.test(`${l.url} ${l.texte}`) || / (suiv|resili|mon|mes|espace)/.test(mots(l.texte));

const MAX_PAR_TYPE: Partial<Record<TypeDocument, number>> = { CGV: 3, CONTACT: 3, MENTIONS_LEGALES: 1, RETOURS: 2, AIDE: 2, AUTRE: 1, PAIEMENT: 1 };

export type OptionsVisite = {
  politique?: Partial<Politique>;
  connus?: Map<string, Connu>;
  reseau?: Reseau;
  attendre?: (ms: number) => Promise<void>;
  /** Adresse de départ, si elle est connue. */
  depart?: string;
};

class Interdit extends Error {}

export async function visiter(domaineBrut: string, o: OptionsVisite = {}): Promise<Visite> {
  const p: Politique = { ...POLITIQUE, ...o.politique };
  // Le propriétaire du site peut demander plus lent. Personne ne peut demander
  // plus vite, ni plus.
  p.delaiMs = Math.max(p.delaiMs, POLITIQUE.delaiMs);
  p.maxDocuments = Math.min(p.maxDocuments, POLITIQUE.maxDocuments);
  p.profondeur = Math.min(p.profondeur, POLITIQUE.profondeur);
  const { connus = new Map<string, Connu>(), reseau = RESEAU_PUBLIC, attendre = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = o;
  const domaine = normaliserDomaine(domaineBrut) ?? domaineBrut;
  const debut = Date.now();
  const v: Visite = {
    domaine, resultat: "LUE", urlFinale: null, statutHttp: null, https: null, robotsEtat: "", documents: [], disparus: [], requetes: 0, octets: 0, dureeMs: 0, motif: null, revenirDansMs: null,
  };
  const terminer = (plus: Partial<Visite>): Visite => ({ ...v, ...plus, dureeMs: Date.now() - debut });

  let delai = p.delaiMs;
  let derniere = 0;
  const robots = new Map<string, Regles>();
  const entetes = { "User-Agent": identiteRobot() };

  const patienter = async () => {
    const reste = derniere + delai - Date.now();
    if (derniere && reste > 0) await attendre(reste);
  };
  const appeler = async (url: string, plus: Parameters<typeof recuperer>[1]): Promise<ReponseHttp> => {
    await patienter();
    try {
      v.requetes++;
      const r = await recuperer(url, { reseau, delaiMs: p.delaiRequeteMs, ...plus, entetes: { ...entetes, ...plus?.entetes } });
      v.octets += r.octetsRecus;
      // Un site lent souffre : on lui laisse au moins deux fois le temps qu'il a
      // mis à répondre.
      delai = Math.min(60_000, Math.max(delai, r.ms * 2));
      return { ...r, url: sansSession(new URL(r.url)).toString() };
    } finally {
      derniere = Date.now();
    }
  };
  const reglesDe = async (origine: string): Promise<Regles> => {
    const deja = robots.get(origine);
    if (deja) return deja;
    let regles: Regles;
    try {
      const r = await appeler(`${origine}/robots.txt`, { maxOctets: 600_000, entetes: { Accept: "text/plain" } });
      regles = reglesDepuis(r.statut, r.corps.toString("utf8"));
      if (r.statut === 429 || r.statut === 503) v.revenirDansMs = delaiDemande(r.entetes["retry-after"]);
    } catch (e) {
      if (e instanceof DestinationInterdite) throw e;
      regles = reglesDepuis(null, "");
    }
    if (regles.delaiMs) delai = Math.max(delai, regles.delaiMs);
    robots.set(origine, regles);
    return regles;
  };
  const permis = async (url: string): Promise<boolean> => {
    const u = new URL(url);
    return (await reglesDe(u.origin)).autorise(u.pathname + u.search);
  };
  const avantSaut = async (u: URL) => {
    if (!memeSite(domaine, u.toString())) return;
    const regles = robots.get(u.origin);
    if (regles && !regles.autorise(u.pathname + u.search)) throw new Interdit("page fermée aux robots");
  };

  // ── L'accueil ──────────────────────────────────────────────────────────────
  let accueil: ReponseHttp | null = null;
  const essais = o.depart ? [o.depart] : [`https://${domaine}/`, `https://www.${domaine}/`, `http://${domaine}/`];
  let echec = "";
  for (const url of essais) {
    try {
      const regles = await reglesDe(new URL(url).origin);
      v.robotsEtat = regles.etat;
      if (regles.etat === "INJOIGNABLE") {
        if (v.revenirDansMs !== null) return terminer({ resultat: "OCCUPEE", motif: "le site demande de revenir plus tard" });
        echec = "le site ne répond pas";
        continue;
      }
      if (!(await permis(url))) return terminer({ resultat: "REFUSEE", motif: regles.etat === "REFUSE" ? "le site refuse les robots" : "robots.txt ferme la page d’accueil" });
      if ((regles.delaiMs ?? 0) > 60_000) return terminer({ resultat: "REFUSEE", motif: "le site demande plus d’une minute entre deux pages" });
      const connu = connus.get(url);
      accueil = await appeler(url, { maxOctets: p.maxOctetsHtml, avantSaut, typeAccepte: (t) => /html/.test(t) || t === "", entetes: conditions(connu) });
      break;
    } catch (e) {
      if (e instanceof DestinationInterdite) return terminer({ resultat: "DESTINATION_INTERDITE", motif: e.message });
      if (e instanceof Interdit) return terminer({ resultat: "REFUSEE", motif: "robots.txt ferme la page d’accueil" });
      echec = e instanceof ReponseExcessive ? e.message : "le site ne répond pas";
    }
  }
  if (!accueil) return terminer({ resultat: "INJOIGNABLE", motif: echec });
  v.statutHttp = accueil.statut;
  v.urlFinale = accueil.url;
  v.https = accueil.url.startsWith("https:");
  if (accueil.statut === 429 || accueil.statut === 503) return terminer({ resultat: "OCCUPEE", motif: `réponse ${accueil.statut}`, revenirDansMs: delaiDemande(accueil.entetes["retry-after"]) });
  if (accueil.statut === 401 || accueil.statut === 403) return terminer({ resultat: "REFUSEE", motif: `réponse ${accueil.statut} : le site refuse les robots` });
  if (accueil.statut !== 200 && accueil.statut !== 304) return terminer({ resultat: "INJOIGNABLE", motif: `réponse ${accueil.statut}` });
  // Le nom mène ailleurs : ce n'est plus ce site que l'on lirait.
  if (!memeSite(domaine, accueil.url)) return terminer({ resultat: "LUE", motif: `redirigé vers ${normaliserDomaine(accueil.url)}` });

  type AVoir = { url: string; type: TypeDocument; score: number; profondeur: number };
  const file: AVoir[] = [];
  const vues = new Set<string>([accueil.url]);
  const empreintes = new Map<string, string>();
  const parType = new Map<TypeDocument, number>();
  let complexes = 0;

  const proposer = (page: PageHtml, profondeur: number) => {
    if (profondeur > p.profondeur) return;
    for (const l of page.liens) {
      if (!l.url || !memeSite(domaine, l.url) || l.rel.includes("nofollow") && l.region === "contenu") continue;
      const c = classer(l);
      const url = l.url.replace(/^http:/, v.https ? "https:" : "http:");
      if (!c || vues.has(url)) continue;
      vues.add(url);
      // Le pied de page est l'endroit où un site range ses obligations. Ce qui
      // s'adresse aux professionnels passe après ce qui sert aux particuliers.
      const pro = / (professionnels?|pro|business|b2b|revendeurs?) /.test(mots(`${l.texte} ${new URL(url).pathname}`));
      file.push({ url, type: c.type, score: c.score + (l.region === "pied" ? 4 : 0) - profondeur * 3 - (pro ? 8 : 0), profondeur });
    }
  };
  const ranger = async (r: ReponseHttp, url: string, type: TypeDocument, profondeur: number): Promise<void> => {
    const connu = connus.get(url) ?? connus.get(r.url);
    const commun = { url: r.url, type, octets: r.corps.length, etag: r.entetes.etag ?? null, modifieLe: r.entetes["last-modified"] ?? null };
    if (r.statut === 304 && connu) {
      v.documents.push({ ...commun, type: connu.type, format: /\.pdf$/i.test(new URL(r.url).pathname) ? "pdf" : "html", titre: null, page: null, pages: [], empreinte: connu.empreinte, inchange: true, lisible: true, motif: null, etag: connu.etag, modifieLe: connu.modifieLe });
      return;
    }
    if (r.corps.length === 0) return;
    const type2 = (r.entetes["content-type"] ?? "").toLowerCase();
    if (/pdf/.test(type2) || r.corps.subarray(0, 5).toString("latin1") === "%PDF-") {
      const t = await lirePdf(r.corps, { octets: p.maxOctetsPdf });
      const empreinte = createHash("sha256").update(r.corps).digest("hex");
      if (empreintes.has(empreinte)) return;
      empreintes.set(empreinte, r.url);
      const lu = "pages" in t ? t : null;
      v.documents.push({ ...commun, format: "pdf", titre: lu?.pages[0]?.split("\n").map((l) => l.trim()).find((l) => l.length > 8)?.slice(0, 150) ?? null, page: null, pages: lu?.pages ?? [], empreinte, inchange: false, lisible: lu !== null, motif: "motif" in t ? t.motif : null });
      return;
    }
    const lue = chronometrer(() => { const page = analyserPage(decoder(r), r.url); return { page, texte: texteDe(page.racine), retenu: retenir(page, utile) }; });
    if (!lue) {
      complexes++;
      v.documents.push({ ...commun, format: "html", titre: null, page: null, pages: [], empreinte: createHash("sha256").update(r.corps).digest("hex"), inchange: false, lisible: false, motif: TROP_COMPLEXE });
      return;
    }
    const { page, texte, retenu } = lue;
    // L'empreinte porte sur le texte visible : un jeton ou une date de génération
    // cachés dans le code ne font pas une nouvelle version.
    const empreinte = createHash("sha256").update(texte).digest("hex");
    if (type !== "ACCUEIL" && empreintes.has(empreinte)) return;
    empreintes.set(empreinte, r.url);
    // Une page courte n'est pas une page vide : un courriel et un téléphone
    // tiennent en deux lignes, un formulaire de contact en trois mots.
    const vide = texte.length < 200 && !PARLANT.test(texte) && !retenu.formulaire;
    v.documents.push({
      ...commun, format: "html", titre: page.h1[0]?.slice(0, 150) ?? page.titres[0]?.slice(0, 150) ?? null, page: retenu, pages: [], empreinte, inchange: connu?.empreinte === empreinte,
      lisible: !vide, motif: vide ? "page vide sans JavaScript" : null,
    });
    proposer(page, profondeur + 1);
  };
  await ranger(accueil, accueil.url, "ACCUEIL", 0);
  // Lu : le reste de la visite n'a pas à garder ses mégaoctets.
  accueil = null;
  // Accueil inchangé : ses liens ne sont plus sous nos yeux, mais les documents
  // déjà connus valent toujours une vérification.
  for (const [url, c] of connus) if (!vues.has(url) && memeSite(domaine, url) && c.type !== "ACCUEIL") { vues.add(url); file.push({ url, type: c.type, score: 97, profondeur: 1 }); }

  // Deux pages démesurées, et l'on s'en va : elles arrêtent tout le robot le
  // temps de les abandonner.
  while (complexes < 2 && v.documents.length < p.maxDocuments && file.length > 0) {
    file.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
    const s = file.shift()!;
    if ((parType.get(s.type) ?? 0) >= (MAX_PAR_TYPE[s.type] ?? 2)) continue;
    try {
      if (!(await permis(s.url))) continue;
      const connu = connus.get(s.url);
      const pdf = /\.pdf$/i.test(new URL(s.url).pathname);
      const r = await appeler(s.url, { maxOctets: pdf ? p.maxOctetsPdf : p.maxOctetsHtml, avantSaut, typeAccepte: (t) => /html|pdf/.test(t) || t === "", entetes: conditions(connu) });
      if (r.statut === 429 || r.statut === 503) return terminer({ resultat: "OCCUPEE", motif: `réponse ${r.statut} en cours de visite`, revenirDansMs: delaiDemande(r.entetes["retry-after"]) });
      if (connu && (r.statut === 404 || r.statut === 410 || (r.statut === 200 && r.url !== s.url))) v.disparus.push(s.url);
      if (!memeSite(domaine, r.url) || (r.statut !== 200 && r.statut !== 304)) continue;
      parType.set(s.type, (parType.get(s.type) ?? 0) + 1);
      await ranger(r, s.url, s.type, s.profondeur);
    } catch (e) {
      // Une page fermée, trop lourde ou qui mène chez nous n'arrête pas la visite.
      if (e instanceof Interdit || e instanceof DestinationInterdite || e instanceof ReponseExcessive) continue;
      echec = "une page n’a pas répondu";
    }
  }
  return terminer({ motif: echec || null });
}

/** Un courriel, un téléphone ou un numéro d'entreprise. */
const PARLANT = /\S@\S+\.\w|\b0\d(?:[ .]?\d{2}){4}\b|\b\d{3} ?\d{3} ?\d{3}\b/;

const conditions = (c: Connu | undefined): Record<string, string> => ({
  ...(c?.etag ? { "If-None-Match": c.etag } : {}),
  ...(c?.modifieLe ? { "If-Modified-Since": c.modifieLe } : {}),
});

/** Une demande d'attente se respecte telle quelle ; sans précision, un jour. */
export function delaiDemande(entete: string | undefined, maintenant = Date.now()): number {
  const s = Number(entete);
  if (entete && Number.isFinite(s)) return Math.min(30 * 86_400_000, Math.max(0, s) * 1000);
  const d = entete ? Date.parse(entete) : NaN;
  return Number.isNaN(d) ? 86_400_000 : Math.min(30 * 86_400_000, Math.max(0, d - maintenant));
}

function decoder(r: ReponseHttp): string {
  const annonce = (r.entetes["content-type"] ?? "").match(/charset=["']?([\w-]+)/i)?.[1] ?? r.corps.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(annonce).decode(r.corps);
  } catch {
    return r.corps.toString("utf8");
  }
}
