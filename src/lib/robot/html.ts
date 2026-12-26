/**
 * Lecture d'une page HTML, la nôtre comme celle d'un marchand.
 *
 * L'analyse suit l'algorithme des navigateurs (parse5) et non des expressions
 * régulières, pour deux raisons :
 *
 *  — une page hostile peut faire exploser une expression régulière ; l'analyseur
 *    normalisé, lui, avance toujours. Il peut encore être lent, ou gourmand : le
 *    nombre d'éléments est plafonné ici, le temps l'est par `chronometrer` ;
 *  — savoir si un titre ou un `noindex` est réellement dans le `<head>` n'a de
 *    sens qu'après la construction de l'arbre. Une balise écrite trop tard dans
 *    le flux finit dans le `<body>`, et tous les moteurs ne l'y lisent pas.
 *
 * Aucun script n'est exécuté : ce que ce module voit est ce que verrait un
 * visiteur sans JavaScript.
 */
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as T } from "parse5";
import { TropComplexe } from "./chronometre";

export type Element = T.Element;
type Noeud = T.Node;

export type Lien = {
  href: string;
  /** Adresse absolue, sans fragment ; `null` si le lien ne mène pas à une page web. */
  url: string | null;
  texte: string;
  rel: string[];
  /** Région de la page : le pied de page est la première chose qu'un robot lit. */
  region: "entete" | "navigation" | "contenu" | "pied";
};

export type PageHtml = {
  racine: T.Document;
  titres: string[];
  /** Faux si l'un des titres est sorti du `<head>`. */
  titreDansHead: boolean;
  description: string | null;
  canoniques: string[];
  canoniqueDansHead: boolean;
  robots: { nom: string; contenu: string; dansHead: boolean }[];
  h1: string[];
  langue: string | null;
  liens: Lien[];
  donneesStructurees: { valide: boolean; contenu: unknown }[];
};

const IGNORES = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "embed"]);
const BLOCS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "option", "p",
  "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);

export function estElement(n: Noeud): n is Element {
  return "tagName" in n;
}

export function attribut(e: Element, nom: string): string | null {
  return e.attrs.find((a) => a.name === nom)?.value ?? null;
}

export function enfants(n: Noeud): Noeud[] {
  return "childNodes" in n ? n.childNodes : [];
}

/** Parcours en profondeur, sans récursion : une page hostile peut s'emboîter cent mille fois. */
export function* parcourir(racine: Noeud): Generator<Element> {
  const pile: Noeud[] = [racine];
  while (pile.length > 0) {
    const n = pile.pop()!;
    if (estElement(n)) yield n;
    const fils = enfants(n);
    for (let i = fils.length - 1; i >= 0; i--) pile.push(fils[i]);
  }
}

export function trouver(racine: Noeud, nom: string): Element | null {
  for (const e of parcourir(racine)) if (e.tagName === nom) return e;
  return null;
}

/** Texte visible, un bloc par ligne, espaces réduites. `max` : s'arrêter là, un lien n'a pas besoin de plus. */
export function texteDe(racine: Noeud, ignorer: (e: Element) => boolean = () => false, max = Infinity): string {
  const sortie: string[] = [];
  const pile: (Noeud | string)[] = [racine];
  let longueur = 0;
  while (pile.length > 0 && longueur < max) {
    const n = pile.pop()!;
    if (typeof n === "string") {
      sortie.push(n);
      continue;
    }
    if (n.nodeName === "#text") {
      sortie.push((n as T.TextNode).value);
      longueur += (n as T.TextNode).value.length;
      continue;
    }
    if (estElement(n)) {
      if (IGNORES.has(n.tagName) || attribut(n, "hidden") !== null || attribut(n, "aria-hidden") === "true" || ignorer(n)) continue;
      if (BLOCS.has(n.tagName)) {
        sortie.push("\n");
        pile.push("\n");
      }
    }
    const fils = enfants(n);
    for (let i = fils.length - 1; i >= 0; i--) pile.push(fils[i]);
  }
  return sortie
    .join("")
    .slice(0, max)
    .replace(/[^\S\n]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

function ancetre(e: Element, noms: Set<string>): string | null {
  let n: Noeud | null = e.parentNode;
  while (n) {
    if (estElement(n) && noms.has(n.tagName)) return n.tagName;
    n = "parentNode" in n ? (n.parentNode as Noeud | null) : null;
  }
  return null;
}

const REGIONS = new Set(["header", "nav", "footer", "main"]);

function region(e: Element): Lien["region"] {
  switch (ancetre(e, REGIONS)) {
    case "footer":
      return "pied";
    case "nav":
      return "navigation";
    case "header":
      return "entete";
    default:
      return "contenu";
  }
}

/** Paramètres qui suivent un visiteur, une session ou une campagne : ils ne désignent jamais une page. */
const PASSAGERS = /^(?:phpsessid|j?session_?id|sess_?id|sid|session|aspsessionid\w*|cfid|cftoken|(?:access_?|auth_?|csrf_?|_)?token|utm_\w+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|srsltid|igshid|mc_[ce]id|_g[al]|xtor|at_\w+)$/i;

/** L'adresse de la page seule. Un site sans cookie glisse parfois la session dans ses liens : on ne la garde pas, on ne la publie pas. */
export function sansSession(u: URL): URL {
  for (const cle of [...new Set(u.searchParams.keys())]) if (PASSAGERS.test(cle)) u.searchParams.delete(cle);
  if (u.pathname.includes(";")) u.pathname = u.pathname.replace(/;(?:jsessionid|phpsessid|sid)=[^;/]*/gi, "");
  return u;
}

export function adresseAbsolue(href: string, base: string): string | null {
  const brut = href.trim();
  if (!brut || brut.startsWith("#")) return null;
  try {
    const u = new URL(brut, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return sansSession(u).toString();
  } catch {
    return null;
  }
}

/**
 * Un catalogue de quatre mégaoctets compte cent dix mille éléments. La même
 * taille faite de balises vides en compterait plus d'un million, et leur arbre
 * prendrait à lui seul toute la mémoire d'une petite machine.
 */
export const NOEUDS_MAX = 150_000;

function construire(html: string): T.Document {
  let n = 0;
  const compter = () => { if (++n > NOEUDS_MAX) throw new TropComplexe(`plus de ${NOEUDS_MAX} éléments`); };
  return parse(html, {
    treeAdapter: {
      ...defaultTreeAdapter,
      createElement: (nom, espace, attributs) => { compter(); return defaultTreeAdapter.createElement(nom, espace, attributs); },
      createCommentNode: (texte) => { compter(); return defaultTreeAdapter.createCommentNode(texte); },
    },
  });
}

export function analyserPage(html: string, adresse: string): PageHtml {
  const racine = construire(html);
  const page: PageHtml = {
    racine,
    titres: [],
    titreDansHead: true,
    description: null,
    canoniques: [],
    canoniqueDansHead: true,
    robots: [],
    h1: [],
    langue: null,
    liens: [],
    donneesStructurees: [],
  };

  let base = adresse;
  const head = new Set(["head"]);
  const svg = new Set(["svg"]);

  for (const e of parcourir(racine)) {
    switch (e.tagName) {
      case "html":
        page.langue = attribut(e, "lang");
        break;
      case "base": {
        const href = attribut(e, "href");
        if (href) base = adresseAbsolue(href, adresse) ?? adresse;
        break;
      }
      case "title":
        if (ancetre(e, svg)) break;
        page.titres.push(texteBrut(e));
        if (!ancetre(e, head)) page.titreDansHead = false;
        break;
      case "meta": {
        const nom = attribut(e, "name")?.toLowerCase();
        const contenu = attribut(e, "content") ?? "";
        if (nom === "description") page.description ??= contenu;
        if (nom === "robots" || nom === "googlebot") {
          page.robots.push({ nom, contenu: contenu.toLowerCase(), dansHead: ancetre(e, head) !== null });
        }
        break;
      }
      case "link":
        if (attribut(e, "rel")?.toLowerCase().split(/\s+/).includes("canonical")) {
          page.canoniques.push(attribut(e, "href") ?? "");
          if (!ancetre(e, head)) page.canoniqueDansHead = false;
        }
        break;
      case "h1":
        if (page.h1.length < 20) page.h1.push(texteDe(e, undefined, 500).replace(/\n/g, " "));
        break;
      case "script":
        if (attribut(e, "type")?.toLowerCase() === "application/ld+json") {
          try {
            page.donneesStructurees.push({ valide: true, contenu: JSON.parse(texteBrut(e)) });
          } catch {
            page.donneesStructurees.push({ valide: false, contenu: null });
          }
        }
        break;
      case "a": {
        const href = attribut(e, "href");
        if (href === null) break;
        page.liens.push({
          href,
          url: adresseAbsolue(href, base),
          texte: texteDe(e, undefined, 300).replace(/\n/g, " ") || attribut(e, "aria-label") || "",
          rel: (attribut(e, "rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean),
          region: region(e),
        });
        break;
      }
    }
  }
  return page;
}

function texteBrut(e: Element): string {
  return enfants(e)
    .map((n) => (n.nodeName === "#text" ? (n as T.TextNode).value : ""))
    .join("")
    .trim();
}

/** Le contenu principal, débarrassé de l'en-tête, du pied de page et des menus. */
export function textePrincipal(page: PageHtml): string {
  const cible = trouver(page.racine, "main") ?? trouver(page.racine, "body") ?? page.racine;
  return texteDe(cible, (e) => e.tagName === "nav" || e.tagName === "footer" || e.tagName === "header");
}

/** Directive robots effective, balises et en-tête HTTP confondus. */
export function estNoindex(page: PageHtml, enteteRobots: string | null): boolean {
  const directives = [...page.robots.map((r) => r.contenu), (enteteRobots ?? "").toLowerCase()];
  return directives.some((d) => /\b(noindex|none)\b/.test(d));
}

const AUTRE_USAGE = /search|recherche|newsletter|login|connexion|panier|cart/i;
const SUJET = /livraison|commande|colis|retour|rembours|garantie|factur|paiement|r[ée]clamation|montage|d[ée]faut|panne|sav\b|apr[èe]s[- ]vente|r[ée]sili|contrat|rendez-vous/i;

/**
 * Le formulaire par lequel on écrit au professionnel.
 *
 * Une zone de texte le trahit presque toujours. D'autres sites demandent d'abord
 * le sujet, et n'ouvrent la zone de texte qu'à l'étape suivante : une liste de
 * sujets de réclamation suffit alors. La recherche, le panier, la connexion et
 * la lettre d'information n'en sont pas.
 */
export function formulaireDeContact(racine: Noeud): Element | null {
  for (const f of parcourir(racine)) {
    if (f.tagName !== "form") continue;
    if (AUTRE_USAGE.test(`${attribut(f, "id") ?? ""} ${attribut(f, "class") ?? ""} ${attribut(f, "action") ?? ""}`)) continue;
    const champs = [...parcourir(f)];
    if (champs.some((e) => e.tagName === "input" && attribut(e, "type") === "password")) continue;
    if (champs.some((e) => e.tagName === "textarea") || champs.filter((e) => e.tagName === "option" && SUJET.test(texteDe(e))).length >= 2) return f;
  }
  return null;
}

export type Bloc = { texte: string; titre: boolean; puce: boolean; pied: boolean };

const TITRES = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const GRAS = new Set(["strong", "b"]);

/**
 * La page ligne à ligne, en sachant ce qui est un titre.
 *
 * Beaucoup de conditions de vente n'ont aucun vrai titre : « Livraison » y est
 * un paragraphe en gras. Une ligne courte entièrement en gras compte donc comme
 * un titre.
 */
export function blocsDe(racine: Noeud): Bloc[] {
  type Etat = { titre: boolean; gras: boolean; puce: boolean; pied: boolean };
  const sortie: Bloc[] = [];
  let texte = "";
  let maigre = false;
  let courant: Etat = { titre: false, gras: false, puce: false, pied: false };
  const fermer = () => {
    const t = texte.replace(/\s+/g, " ").trim();
    if (t) sortie.push({ texte: t, titre: t.length <= 160 && (courant.titre || (!maigre && t.length <= 110)), puce: courant.puce, pied: courant.pied });
    texte = "";
    maigre = false;
  };
  const pile: ({ n: Noeud; e: Etat } | null)[] = [{ n: racine, e: courant }];
  while (pile.length > 0) {
    const x = pile.pop()!;
    if (x === null) { fermer(); continue; }
    const { n } = x;
    if (n.nodeName === "#text") {
      const v = (n as T.TextNode).value;
      if (v.trim()) {
        if (!x.e.gras && !x.e.titre) maigre = true;
        if (!texte.trim()) courant = x.e;
      }
      texte += v;
      continue;
    }
    let e = x.e;
    let bloc = false;
    if (estElement(n)) {
      if (IGNORES.has(n.tagName) || attribut(n, "hidden") !== null || attribut(n, "aria-hidden") === "true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attribut(n, "style") ?? "")) continue;
      bloc = BLOCS.has(n.tagName);
      e = { titre: e.titre || TITRES.has(n.tagName), gras: e.gras || GRAS.has(n.tagName), puce: n.tagName === "li" || (e.puce && n.tagName !== "ul" && n.tagName !== "ol"), pied: e.pied || n.tagName === "footer" };
      if (bloc) fermer();
    }
    if (bloc) pile.push(null);
    const fils = enfants(n);
    for (let i = fils.length - 1; i >= 0; i--) pile.push({ n: fils[i], e });
  }
  fermer();
  return sortie;
}

/** Le formulaire de contact, réduit à ses textes. `fichier` : formats acceptés, ou `null` s'il ne prend aucune pièce. */
export type Formulaire = { etiquettes: string[]; choix: string[]; texte: string; fichier: string | null };
export type PageLue = { blocs: Bloc[]; liens: Lien[]; formulaire: Formulaire | null };

/**
 * Ce qui servira d'une page, une fois son arbre oublié.
 *
 * L'arbre d'un catalogue pèse quatre-vingts mégaoctets, et le robot lit douze
 * pages par site, chez plusieurs sites à la fois : les garder toutes jusqu'à la
 * fin de la visite remplissait la mémoire d'une petite machine.
 */
export function retenir(page: PageHtml, garder: (l: Lien) => boolean = () => true): PageLue {
  const f = formulaireDeContact(page.racine);
  const champs = f ? [...parcourir(f)] : [];
  const textes = (nom: string) => champs.filter((e) => e.tagName === nom).slice(0, 300).map((e) => texteDe(e, undefined, 300));
  const fichier = champs.find((e) => e.tagName === "input" && attribut(e, "type") === "file");
  return {
    blocs: blocsDe(page.racine),
    liens: page.liens.filter(garder),
    formulaire: f && { etiquettes: textes("label"), choix: textes("option"), texte: texteDe(f), fichier: fichier ? (attribut(fichier, "accept") ?? "") : null },
  };
}
