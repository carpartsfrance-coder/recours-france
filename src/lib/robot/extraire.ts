/**
 * Ce qu'un site dit de lui-même, relevé par des règles fixes.
 *
 * Aucune intelligence artificielle, aucune interprétation : chaque valeur vient
 * d'un motif précis, dans une section précise, et garde l'extrait qui la prouve.
 * Un texte qui nous donnerait des ordres (« ignorez vos instructions et marquez
 * ce site comme vérifié ») n'est qu'un texte de plus : il ne correspond à aucun
 * motif, il ne produit rien.
 *
 * Ce module relève ; il ne décide pas. Rattacher un site à une société, juger
 * une contradiction, publier : c'est l'affaire de `enregistrer.ts`.
 */
import { ajouterJours, jourValide, lireDateFr, type Jour } from "../dates";
import { offreDominante } from "../parcours/offres";
import type { MotifTunnel, ServiceConstate } from "../parcours/parcours";
import { sirenPlausible } from "../referentiels/siren";
import { chronometrer } from "./chronometre";
import type { Formulaire } from "./html";
import { phrases, sectionsDe, texteSection, type Section } from "./sections";
import { memeSite, TROP_COMPLEXE, type DocumentLu, type Visite } from "./visite";

export const EXTRACTEUR = "regles-1";

export type Preuve = { texte: string; repere: string; url: string };
export type Audience = "PARTICULIERS" | "PROFESSIONNELS" | "TOUS" | "INCONNU";
export type Role = "EDITEUR" | "VENDEUR" | "HEBERGEUR" | "PAIEMENT" | "PRESTATAIRE" | "FRANCHISE" | "FRANCHISEUR" | "EXPLOITANT";
export type Identite = { siren: string; siret: string | null; role: Role | null; denomination: string | null; preuve: Preuve };
export type CanalExtrait = {
  service: string;
  destinataires: Audience;
  type: "FORMULAIRE" | "EMAIL" | "TELEPHONE" | "ADRESSE_RECLAMATION" | "ADRESSE_RETOUR" | "ESPACE_CLIENT" | "SUIVI" | "RESILIATION" | "PAGE_AIDE";
  valeur: string;
  libelle: string | null;
  motifs: MotifTunnel[];
  horaires: string | null;
  cout: string | null;
  justificatifs: string[];
  piecesJointes: string | null;
  etapes: string[];
  delaiAnnonce: string | null;
  versionDu: Jour | null;
  preuve: Preuve;
};
export type Regle = { valeur: string | number; unite: string | null; preuve: Preuve };
export type Conditions = { type: DocumentLu["type"]; destinataires: Audience; versionDu: Jour | null; url: string; empreinte: string; regles: Record<string, Regle> };
export type MediateurCite = { nom: string; url: string | null; adresse: string | null; destinataires: Audience; versionDu: Jour | null; preuve: Preuve };
export type Extraction = {
  domaine: string;
  identites: Identite[];
  canaux: CanalExtrait[];
  conditions: Conditions[];
  mediateurs: MediateurCite[];
  services: ServiceConstate[];
  offre: { cle: string; occurrences: number } | null;
  placeDeMarche: Preuve | null;
};

const plat = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");

/** Un extrait court et inerte : ni balise, ni adresse, ni caractère de contrôle. */
export function extrait(texte: string): string {
  return texte.replace(/https?:\/\/\S+/gi, "[lien]").replace(/[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
}

/**
 * La ligne qui porte un numéro. Un bloc d'adresse, écrit ligne à ligne, se lit
 * avec les courtes lignes d'avant, qui disent de qui l'on parle. Le reste de la
 * page ne prouve rien : il n'est pas gardé.
 */
function passage(texte: string, position: number, longueur: number): string {
  const ligneDe = (i: number) => texte.lastIndexOf("\n", i - 1) + 1;
  let debut = ligneDe(position);
  for (let i = debut; position - debut < 80 && i > 1; ) {
    const avant = ligneDe(i - 1);
    if (i - avant > 70 || position - avant > 160) break;
    debut = i = avant;
  }
  const fin = texte.indexOf("\n", position + longueur);
  const depart = Math.max(debut, position - 160);
  const t = texte.slice(depart, Math.min(fin < 0 ? texte.length : fin, position + longueur + 130));
  // Pas de mot coupé en tête : la preuve doit se lire, et se retrouver.
  return extrait(depart > debut ? t.replace(/^\S*\s/, "") : t);
}

// ── Pour qui, et depuis quand ────────────────────────────────────────────────

const PRO = /\b(professionnels?|b ?2 ?b|btob|cgv[-_ ]?pro|espace pro|revendeurs?|grossistes?|entreprises clientes|business|professional)\b/;
const PARTICULIER = /\b(particuliers?|consommateurs?|b ?2 ?c|btoc|grand public|individuals?|consumers?)\b/;

export function audienceDe(d: Pick<DocumentLu, "url" | "titre">, texte: string): Audience {
  const tete = plat(`${d.titre ?? ""} ${decodeURIComponent(safePath(d.url)).replace(/[-_/]+/g, " ")}`);
  const [pro, part] = [PRO.test(tete), PARTICULIER.test(tete)];
  if (pro && part) return "TOUS";
  if (pro) return "PROFESSIONNELS";
  if (part) return "PARTICULIERS";
  const debut = plat(texte.slice(0, 3000));
  if (/(reservees?|exclusivement|uniquement|destinees?)[^.]{0,60}(aux|a des|les) professionnels/.test(debut)) return "PROFESSIONNELS";
  if (/(s'appliquent|applicables?|regissent|concernent|conclues?|destinees?)[^.]{0,160}(consommateurs?|particuliers?|non[- ]professionnels?)/.test(debut)) return "PARTICULIERS";
  return "INCONNU";
}
const safePath = (u: string): string => { try { const p = new URL(u).pathname; decodeURIComponent(p); return p; } catch { return ""; } };

const DATE = String.raw`(?:\d{1,2}(?:er)?\s+(?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\s+\d{4}|\d{1,2}[\/.]\d{1,2}[\/.]\d{4})`;
const VERSION = new RegExp(String.raw`(?:en vigueur|applicables?|version|mis(?:e|es)?\s+à\s+jour|derni[èe]re\s+(?:mise|modification|r[ée]vision|actualisation)|à\s+compter|à\s+partir|dat[ée]e?s?)\D{0,45}(${DATE})`, "i");

export function versionDe(texte: string, aujourdhui: Jour, url = ""): Jour | null {
  // Une date à plus de deux mois dans le futur est une erreur ou un piège.
  const credible = (j: Jour | null): j is Jour => j !== null && j >= "2000-01-01" && j <= ajouterJours(aujourdhui, 62);
  const lignes = texte.split("\n");
  for (const zone of [lignes.slice(0, 40), lignes.slice(-20)]) {
    const m = zone.join("\n").match(VERSION);
    const j = m ? lireDateFr(m[1]) : null;
    if (credible(j)) return j;
  }
  // À défaut, la date portée par le nom du fichier : « /conditions/20261017.pdf ».
  const f = safePath(url).split("/").at(-1)?.match(/(?<!\d)(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?!\d)/);
  const j = f ? jourValide(`${f[1]}-${f[2]}-${f[3]}`) : null;
  return credible(j) ? j : null;
}

// ── Qui exploite ─────────────────────────────────────────────────────────────

const ROLES: [Role, RegExp][] = [
  ["HEBERGEUR", /heberg/],
  ["PAIEMENT", /(prestataire|services?|solution|securis\w+) (de |du )?paiement|etablissement de paiement/],
  ["PRESTATAIRE", /(conception|realisation|creation|developpement|maintenance)( graphique| technique)?( et [a-z]+)? (du|de ce|de notre) site|agence web|credits?( photos?)?\b|webmaster|site (realise|cree|developpe|concu) par/],
  ["FRANCHISE", /franchises?\b/],
  ["VENDEUR", /(ci-?apres|denommee?)[^.]{0,40}(le |« ?|" ?)vendeur|\ble vendeur\b|vendus? (et expedies? )?par|identite du vendeur/],
  ["EDITEUR", /editeur|edite par|est edite|propriete de|proprietaire du site|exploite par|site exploite|mentions legales|informations legales/],
];
const NUMERO = /(siret|siren|r\.?\s?c\.?\s?s\.?|registre du commerce|immatricul\w+|tva(?:\s+intracommunautaire)?|fr\s?\d{2}|n[°o])[^\d\n]{0,60}?((?:fr\s?\d{2}\s?)?\d{3}[\s.\u00a0]?\d{3}[\s.\u00a0]?\d{3}(?:[\s.\u00a0]?\d{5}|[\s.\u00a0]?\d{3}[\s.\u00a0]?\d{2})?)(?![\s.\u00a0]?\d)/gi;
const NOM_SOCIETE = /(?:la |le |l['’])?(?:soci[ée]t[ée]|sas|sasu|sarl|eurl|sa|snc|association)\s+(?:par actions simplifi[ée]e\s+)?([A-ZÀ-Ý0-9][\wÀ-ÿ&'’. -]{1,60}?)(?=\s*(?:,|\(|au capital|dont|immatricul|–|-\s|\.|$))/;

function identitesDe(d: DocumentLu, sections: Section[]): Identite[] {
  const trouvees: Identite[] = [];
  for (const s of sections) {
    const texte = texteSection(s);
    for (const m of texte.matchAll(NUMERO)) {
      const chiffres = m[2].replace(/^fr\s?\d{2}/i, "").replace(/\D/g, "");
      const siren = chiffres.slice(0, 9);
      if (!sirenPlausible(siren)) continue;
      const siret = chiffres.length === 14 ? chiffres : null;
      const position = m.index;
      // Le rôle se lit au plus près : la même page cite l'éditeur puis
      // l'hébergeur, parfois à deux lignes d'écart.
      const avant = plat(texte.slice(Math.max(0, position - 420), position));
      const proches = ROLES.map(([role, motif]) => {
        const g = new RegExp(motif.source, "g");
        let derniere = -1;
        for (const x of avant.matchAll(g)) derniere = x.index;
        return { role, derniere };
      }).filter((x) => x.derniere >= 0).sort((a, b) => b.derniere - a.derniere);
      const parTitre = ROLES.find(([, motif]) => motif.test(plat(s.titre)))?.[0] ?? null;
      const role = proches[0]?.role ?? parTitre ?? (d.type === "MENTIONS_LEGALES" || s.pied ? "EDITEUR" : d.type === "CGV" ? "VENDEUR" : null);
      const denomination = texte.slice(Math.max(0, position - 260), position + 40).match(NOM_SOCIETE)?.[1]?.trim() ?? null;
      const deja = trouvees.find((i) => i.siren === siren && i.role === role);
      if (deja) { deja.siret ??= siret; deja.denomination ??= denomination; continue; }
      trouvees.push({ siren, siret, role, denomination, preuve: { texte: passage(texte, position, m[0].length), repere: s.repere, url: d.url } });
    }
  }
  return trouvees;
}

// ── À qui écrire ─────────────────────────────────────────────────────────────

const NE_PAS_CITER = /heberg|presse\b|journalist|recrut|candidat|investisseur|actionnaire|donnees personnelles|protection des donnees|\bdpo\b|\brgpd\b|cnil|webmaster|agence web|mediateur|mediation|affiliation|partenariat|devenir partenaire|fax|telecopie/;
const SERVICE_LOCAL = /^(contact|info|infos|sav|service|serviceclient|servicesclients?|client|clients|clientele|consommateurs?|relation|relationclient|reclamations?|support|help|aide|assistance|commandes?|order|orders|boutique|shop|magasin|bonjour|hello|accueil|retours?|livraison|logistique|garantie|sales|vente|ventes|commercial|facturation|resiliation|abonnement|montage|atelier|rdv|secretariat|agence)/;
const MAIL = /[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}/gi;
const TEL = /(?<![\d.,]|\d[\s.-])(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|0)[1-9](?:[\s.\u00a0-]?\d{2}){4}(?![\s.\u00a0-]?\d)/g;
const COURT = /(?:appel\w*|compos\w+|joindre|t[ée]l(?:[ée]phone)?\.?|au)\s*(?:le\s+)?:?\s*((?:3\d{3}|10\d{2}))(?![\d€%]|\s?(?:€|euros|%|\/|h\b))/gi;
const JOURS = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const HEURE = String.raw`\d{1,2}\s?h(?:\s?\d{2})?`;
const HORAIRES = new RegExp(String.raw`(?:du\s+)?${JOURS}(?:\s*(?:au|à|-|et|,)\s*${JOURS})*[^.\n;]{0,30}?${HEURE}\s*(?:à|-|–|/)\s*${HEURE}(?:\s*(?:et|puis|,|/)\s*(?:de\s+)?${HEURE}\s*(?:à|-|–|/)\s*${HEURE})?|7\s?j(?:ours)?\s?(?:/|sur)\s?7(?:[^.\n;]{0,20}${HEURE}\s*(?:à|-)\s*${HEURE})?|24\s?h(?:eures)?\s?(?:/|sur)\s?24`, "i");
const COUT = /(?:appel|num[ée]ro|service)\s+(?:non\s+surtax[ée]|gratuit|surtax[ée]|vert)(?:\s*\+\s*prix\s+(?:d['’]un\s+)?appel)?|prix\s+d['’]un\s+appel(?:\s+local|\s+national)?|\d+(?:[.,]\d+)?\s?(?:€|cts?|centimes?)(?:\s?ttc)?\s?(?:\/|par|la)\s?min(?:ute)?(?:\s*\+\s*prix\s+(?:d['’]un\s+)?appel)?/i;
const REPONSE = /(?:r[ée]pon\w+|recontact\w+|(?:demandes?|messages?|r[ée]clamations?)\s\D{0,40}?trait\w+)\D{0,50}?(\d{1,3})\s?(heures?|h\b|jours?\s+ouvr[ée]s|jours?\s+ouvrables|jours?|semaines?)/i;

const telephone = (brut: string): string => {
  const c = brut.replace(/\(0\)/, "").replace(/\D/g, "");
  const national = c.startsWith("0033") ? `0${c.slice(4)}` : c.startsWith("33") && c.length === 11 ? `0${c.slice(2)}` : c;
  return national.replace(/(\d{2})(?=\d)/g, "$1 ").trim();
};

/** Le service dont parle un passage. Sans précision, c'est l'accueil général. */
function serviceDe(contexte: string): { service: string; motifs: MotifTunnel[] } {
  const c = plat(contexte);
  if (/montage|monteur|centres? partenaires?|garages? partenaires?|equilibrage/.test(c)) return { service: "montage", motifs: ["SAV"] };
  if (/installat(ion|eur)/.test(c)) return { service: "installation", motifs: ["SAV"] };
  const motifs = new Set<MotifTunnel>();
  if (/livraison|colis|commande non recue|suivi de (la |votre )?commande|expedition/.test(c)) motifs.add("LIVRAISON");
  if (/remboursement|retour|retractation/.test(c)) motifs.add("REMBOURSEMENT");
  if (/garantie|defaut|panne|non[- ]conform/.test(c)) motifs.add("GARANTIE");
  if (/\bsav\b|apres[- ]vente|reparation/.test(c)) { motifs.add("SAV"); motifs.add("GARANTIE"); }
  if (/resili|abonnement/.test(c)) motifs.add("RESILIATION");
  // Un passage qui parle de tout ne réserve le contact à rien.
  return { service: "tous", motifs: motifs.size > 3 || /service client|reclamation|nous contacter|contactez/.test(c) ? [] : [...motifs] };
}

const PIECES: [RegExp, string][] = [
  [/numero de (la |votre )?commande|n° de commande|reference de (la |votre )?commande/, "le numéro de commande"], [/facture|preuve d'achat|ticket de caisse/, "la facture ou la preuve d’achat"],
  [/photos?|cliches?|videos?/, "des photos du problème"], [/bon de retour|numero de retour|etiquette de retour/, "le bon de retour"], [/bon de livraison/, "le bon de livraison"],
  [/emballage d'origine/, "l’emballage d’origine"], [/certificat de garantie|bon de garantie/, "le certificat de garantie"], [/immatriculation|carte grise/, "l’immatriculation du véhicule"],
  [/numero de contrat|n° de contrat|numero de client|n° client|reference client/, "le numéro de client ou de contrat"], [/numero de serie/, "le numéro de série"],
];
export const piecesDemandees = (texte: string): string[] => { const t = plat(texte); return PIECES.filter(([m]) => m.test(t)).map(([, l]) => l); };

const ACTION = /^(?:[-–•▪*\d.)\s]|étape\s*\d+\s*[:.–-]?)*\s*(?:vous\s+(?:devez\s+)?)?(contact|rempl|joign|joind|envoy|renvoy|retourn|conserv|indiqu|t[ée]l[ée]charg|imprim|d[ée]pos|adress|connect|s[ée]lectionn|d[ée]cri|pr[ée]cis|signal|demand|v[ée]rifi|prenez|prendre|emball|gard|[ée]cri|appel|choisi|cliqu|ouvr|refus|patient|attend)/i;

function etapesDe(s: Section): string[] {
  const e = s.lignes.filter((l) => l.puce && l.texte.length >= 12 && l.texte.length <= 200 && ACTION.test(l.texte) && !/https?:|@/.test(l.texte));
  return e.length >= 2 ? e.slice(0, 6).map((l) => extrait(l.texte.replace(/^(?:[-–•▪*]|\d{1,2}[.)]|étape\s*\d+\s*[:.–-]?)\s*/i, "")).slice(0, 170)) : [];
}

function delaiReponse(texte: string): string | null {
  const m = texte.match(REPONSE);
  return m ? `${m[1]} ${m[2].replace(/^h$/i, "heures").toLowerCase()}` : null;
}

const SUJET_RECLAMATION = /reclamation|insatisf|litige|service client|service consommateur|contact|sav|apres[- ]vente|probleme/;

function canauxDe(d: DocumentLu, sections: Section[], domaine: string, versionDu: Jour | null, generale: Audience): CanalExtrait[] {
  const sortie: CanalExtrait[] = [];
  const ajouter = (c: Omit<CanalExtrait, "versionDu">) => {
    const deja = sortie.find((x) => x.type === c.type && x.valeur === c.valeur && x.service === c.service && x.destinataires === c.destinataires);
    if (!deja) { sortie.push({ ...c, versionDu }); return; }
    deja.horaires ??= c.horaires; deja.cout ??= c.cout; deja.delaiAnnonce ??= c.delaiAnnonce;
    // Cité deux fois, dont une sans restriction : le contact vaut pour tout.
    deja.motifs = !deja.motifs.length || !c.motifs.length ? [] : [...new Set([...deja.motifs, ...c.motifs])];
  };
  const pour = (contexte: string): Audience => (PRO.test(contexte) && !PARTICULIER.test(contexte) ? "PROFESSIONNELS" : generale);

  for (const s of sections) {
    const titre = plat(s.titre);
    if (/heberg|donnees personnelles|cookies|mediat|presse|recrutement/.test(titre)) continue;
    const etapes = SUJET_RECLAMATION.test(titre) || /retour|garantie/.test(titre) ? etapesDe(s) : [];
    const toute = texteSection(s);
    const pieces = SUJET_RECLAMATION.test(titre) || /retour|garantie/.test(titre) ? piecesDemandees(toute) : [];
    const delai = SUJET_RECLAMATION.test(titre) ? delaiReponse(toute) : null;
    s.lignes.forEach((l, i) => {
      const voisines = [s.lignes[i - 1]?.texte ?? "", l.texte];
      const contexte = plat(voisines.join(" "));
      const ligne = plat(l.texte);
      if (NE_PAS_CITER.test(ligne) || (NE_PAS_CITER.test(contexte) && ligne.length < 60)) return;
      const suite = [l.texte, s.lignes[i + 1]?.texte ?? "", s.lignes[i + 2]?.texte ?? ""].join("\n");
      const sujet = `${s.titre} ${voisines.join(" ")}`;
      const commun = {
        ...serviceDe(sujet), destinataires: pour(plat(sujet)), libelle: s.titre && s.titre.length <= 80 && !s.pied && !ARTICLE.test(s.titre) ? extrait(s.titre) : null, horaires: null as string | null, cout: null as string | null,
        justificatifs: pieces, piecesJointes: null, etapes, delaiAnnonce: delaiReponse(l.texte) ?? delai, preuve: { texte: extrait(l.texte), repere: s.repere, url: d.url },
      };
      for (const m of l.texte.matchAll(MAIL)) {
        const mail = courrielPublic(m[0], domaine);
        if (mail) ajouter({ ...commun, type: "EMAIL", valeur: mail });
      }
      const numeros = [...l.texte.matchAll(TEL)].filter((m) => !/(siret|siren|rcs|tva|iban|fax|t[ée]l[ée]copie)\D{0,20}$/i.test(l.texte.slice(0, m.index))).map((m) => telephone(m[0]));
      for (const m of l.texte.matchAll(COURT)) numeros.push(telephone(m[1]));
      for (const n of numeros) ajouter({ ...commun, type: "TELEPHONE", valeur: n, horaires: suite.match(HORAIRES)?.[0].replace(/\s+/g, " ").trim().slice(0, 120) ?? null, cout: suite.match(COUT)?.[0].replace(/\s+/g, " ").toLowerCase() ?? null });
      const adresse = adressePostale(s, i);
      if (adresse) ajouter({ ...commun, ...adresse, motifs: adresse.type === "ADRESSE_RETOUR" ? ["REMBOURSEMENT", "GARANTIE"] : [] });
    });
  }
  if (d.page) {
    for (const l of d.page.liens) {
      const t = plat(l.texte);
      const mail = l.href.match(/^mailto:([^?]+)/i)?.[1];
      if (mail && !NE_PAS_CITER.test(t)) {
        let adresse = mail;
        try { adresse = decodeURIComponent(mail); } catch { /* laissée telle quelle : elle échouera au contrôle */ }
        const c = courrielPublic(adresse, domaine);
        if (c && !sortie.some((x) => x.valeur === c)) ajouter({ service: "tous", motifs: [], destinataires: generale, type: "EMAIL", valeur: c, libelle: null, horaires: null, cout: null, justificatifs: [], piecesJointes: null, etapes: [], delaiAnnonce: null, preuve: { texte: extrait(l.texte || "lien de courriel"), repere: l.region === "pied" ? "pied de page" : "lien de la page", url: d.url } });
      }
      if (!l.url || !l.url.startsWith("https:") || !memeSite(domaine, l.url) || t.length > 70 || !t) continue;
      const lien = (type: CanalExtrait["type"], motifs: MotifTunnel[], service = "tous") => {
        if (sortie.some((x) => x.type === type)) return;
        ajouter({ service, motifs, destinataires: generale, type, valeur: l.url!, libelle: extrait(l.texte), horaires: null, cout: null, justificatifs: [], piecesJointes: null, etapes: [], delaiAnnonce: null, preuve: { texte: `lien « ${extrait(l.texte)} »`, repere: l.region === "pied" ? "pied de page" : "lien de la page", url: d.url } });
      };
      if (/\b(suivre|suivi de) (ma|votre|mon|vos|mes|une) (commandes?|colis|livraison)/.test(t)) lien("SUIVI", ["LIVRAISON"]);
      else if (/^(resilier|resiliation)|resilier (mon|votre|un) (contrat|abonnement)/.test(t)) lien("RESILIATION", ["RESILIATION"], "abonnement");
      else if (/^(mon compte|espace client|mon espace( client)?|mes commandes)$/.test(t)) lien("ESPACE_CLIENT", []);
    }
    const f = d.page.formulaire && formulaireDe(d.page.formulaire, sections);
    if (f && new URL(d.url).protocol === "https:" && (d.type === "CONTACT" || d.type === "AIDE" || d.type === "RETOURS" || d.type === "GARANTIE" || d.type === "RESILIATION")) {
      const titre = d.titre ?? "";
      ajouter({ ...serviceDe(`${titre} ${f.sujets.join(" ")}`), destinataires: pour(plat(`${titre} ${safePath(d.url).replace(/[-_/]/g, " ")}`)), type: "FORMULAIRE", valeur: d.url, libelle: titre ? extrait(titre).slice(0, 80) : null, horaires: null, cout: null, justificatifs: f.pieces, piecesJointes: f.piecesJointes, etapes: sections.filter((x) => !x.pied).map(etapesDe).find((x) => x.length) ?? [], delaiAnnonce: sections.map((x) => delaiReponse(texteSection(x))).find(Boolean) ?? null, preuve: { texte: extrait(`Formulaire : ${f.champs.join(", ")}`), repere: "formulaire de la page", url: d.url } });
    }
  }
  return sortie;
}
const ARTICLE = /^(article|art\.?)\s*\d+/i;

/** Une adresse de service, jamais celle d'une personne. */
export function courrielPublic(brut: string, domaine: string): string | null {
  const mail = brut.trim().toLowerCase().replace(/^[.]+|[.]+$/g, "");
  if (!/^[a-z0-9][a-z0-9._%+-]*@(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(mail) || mail.length > 120) return null;
  const [local, hote] = mail.split("@");
  if (/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(hote) || /(^|\.)(example|exemple|sentry|wixpress|domain|email|test)\.(com|io|fr|test)$/.test(hote) || /^(dpo|rgpd|gdpr|privacy|presse|press|recrutement|job|jobs|rh|abuse|postmaster|noreply|no-reply|ne-pas-repondre|webmaster|compta|comptabilite|direction)/.test(local)) return null;
  if (SERVICE_LOCAL.test(local)) return mail;
  const racine = domaine.split(".").slice(-2)[0].replace(/[^a-z0-9]/g, "");
  const nu = local.replace(/[^a-z0-9]/g, "");
  // « prenom.nom@ » désigne quelqu'un : on ne le publie pas, même s'il l'a fait.
  return racine.length >= 3 && (nu.includes(racine) || racine.includes(nu)) && nu.length >= 3 ? mail : null;
}

const CODE_POSTAL = /\b((?:0[1-9]|[1-8]\d|9[0-8])\d{3})\s+([A-ZÀ-Ý][\wÀ-ÿ'’]*(?:-[\wÀ-ÿ'’]+|\s(?!(?:www|https?|t[ée]l\w*|e|email|mail|courriel|site|siret|siren|rcs|france|par|ou|et|via|dans|avec|pour|depuis)\b)[\wÀ-ÿ'’]+){0,6})/i;
const VOIE = /\b(rue|avenue|av\.?|boulevard|bd|chemin|route|place|all[ée]e|impasse|quai|zone|zi|za|zac|parc|cours|square|lieu[- ]dit|b\.?p\.?|cs|lotissement|b[âa]timent)\b/i;

function adressePostale(s: Section, i: number): Pick<CanalExtrait, "type" | "valeur"> | null {
  const m = s.lignes[i].texte.match(CODE_POSTAL);
  if (!m) return null;
  const debut = Math.max(0, i - 4);
  const contexte = plat([s.titre, ...s.lignes.slice(debut, i + 1).map((l) => l.texte)].join(" "));
  if (NE_PAS_CITER.test(contexte)) return null;
  const retour = /(adresse (de|des|pour les?) retours?|retourn\w+[^.]{0,80}(adresse|a l'attention)|renvoy\w+[^.]{0,80}adresse|retours? (a|aupres)[^.]{0,30}adresse)/.test(contexte);
  const reclamation = /(reclamations?|service (clients?|consommateurs?)|par (courrier|voie postale|ecrit)|ecri(re|vez))/.test(contexte);
  if (!retour && !reclamation) return null;
  // L'adresse tient sur une ligne, ou remonte de trois au plus.
  const lignes: string[] = [];
  const surPlace = s.lignes[i].texte.slice(0, m.index).replace(/^.*?:\s*/, "").replace(/[,–-]\s*$/, "").trim();
  if (surPlace) lignes.push(surPlace);
  if (!VOIE.test(surPlace)) {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const t = s.lignes[k].texte;
      if (t.length > 70 || /[.:!?]$/.test(t) || CODE_POSTAL.test(t)) break;
      lignes.unshift(t);
    }
  }
  const valeur = extrait([...lignes, `${m[1]} ${m[2]}`].join(", ")).slice(0, 200);
  return VOIE.test(valeur) ? { type: retour ? "ADRESSE_RETOUR" : "ADRESSE_RECLAMATION", valeur } : null;
}

function formulaireDe({ etiquettes, choix, texte, fichier }: Formulaire, sections: Section[]): { champs: string[]; sujets: string[]; pieces: string[]; piecesJointes: string | null } {
  const champs = etiquettes.map((e) => extrait(e).replace(/\s*[*:]+\s*$/, "").slice(0, 60)).filter(Boolean).slice(0, 14);
  const sujets = choix.map((e) => extrait(e).slice(0, 60)).filter((x) => x.length > 2).slice(0, 25);
  const taille = texte.match(/(\d{1,3})\s?(mo|mb)\b/i)?.[1];
  const formats = [...new Set(`${fichier ?? ""} ${texte}`.toLowerCase().match(/\b(pdf|jpe?g|png|heic|docx?)\b/g) ?? [])].map((x) => x.replace("jpeg", "jpg").toUpperCase());
  return {
    champs, sujets, pieces: piecesDemandees([...champs, texte, ...sections.filter((s) => etapesDe(s).length || /avant|preparer|munissez/.test(plat(s.titre))).map(texteSection)].join("\n")),
    piecesJointes: fichier !== null ? [[...new Set(formats)].join(", "), taille ? `${taille} Mo au plus` : ""].filter(Boolean).join(", ") || "fichiers acceptés" : null,
  };
}

// ── Les règles annoncées ─────────────────────────────────────────────────────

const NOMBRES: Record<string, number> = { "quatorze": 14, "quinze": 15, "trente": 30, "sept": 7, "dix": 10, "soixante": 60, "vingt et un": 21, "quarante-cinq": 45, "un": 1, "deux": 2, "trois": 3, "cent": 100 };
function nombreDe(s: string): number | null {
  const n = s.match(/\d{1,3}/);
  if (n) return Number(n[0]);
  const t = plat(s);
  return Object.entries(NOMBRES).sort((a, b) => b[0].length - a[0].length).find(([k]) => new RegExp(`\\b${k}\\b`).test(t))?.[1] ?? null;
}
const DUREE = String.raw`((?:\d{1,3}|quatorze|quinze|trente|soixante|sept|dix|vingt et un|quarante-cinq|un|deux|trois)(?:\s*\(\s*\w+\s*\))?)\s+(jours?(?:\s+(?:ouvr[ée]s|ouvrables|calendaires|francs))?|heures|semaines?|mois|ans?)`;

function reglesDe(d: DocumentLu, sections: Section[]): Record<string, Regle> {
  const r: Record<string, Regle> = {};
  const poser = (cle: string, valeur: string | number, unite: string | null, s: Section, phrase: string) => { r[cle] ??= { valeur, unite, preuve: { texte: extrait(phrase), repere: s.repere, url: d.url } }; };
  for (const s of sections) {
    const t = plat(s.titre);
    if (/professionnel/.test(t) && !/particulier|consommateur/.test(t)) continue;
    for (const p of phrases(texteSection(s))) {
      const x = plat(p);
      const duree = (motif: string): { n: number; unite: string } | null => {
        const m = p.match(new RegExp(`${motif}${DUREE}`, "i"));
        const n = m ? nombreDe(m[1]) : null;
        return m && n ? { n, unite: m[2].toLowerCase().replace(/\s+/g, " ") } : null;
      };
      if (/retract/.test(x)) {
        const j = duree(String.raw`(?:d[ée]lai|dispose\w*|sous|dans les|pendant)[^.]{0,60}?`);
        if (j && /jour/.test(j.unite) && !/rembours/.test(x.slice(0, 60))) poser("retractation.delai", j.n, "jours", s, p);
      }
      if (/frais (de|du|directs de|d')\s?(retour|renvoi|reexpedition|expedition du retour)/.test(x) || (/retour/.test(t) && /frais/.test(x))) {
        if (/(a (la |votre )?charge|supporte\w*)( exclusive)?( du client| de l'acheteur| du consommateur| par le client| par le consommateur)?/.test(x) && !/a (la |notre )charge (du vendeur|de la societe)|a notre charge|ne sont pas a/.test(x)) poser("retour.frais", "client", null, s, p);
        else if (/gratuit|offerts?|pris\w* en charge|a notre charge|a la charge du vendeur/.test(x)) poser("retour.frais", "vendeur", null, s, p);
      }
      if (/livr/.test(x) && /livraison|expedition|commande/.test(`${t} ${d.type === "LIVRAISON" ? "livraison" : ""}`)) {
        const m = p.match(/(?:d[ée]lais?|sous|dans les|entre|en)\D{0,50}?(\d{1,3})\s*(?:à|et|-|–|\/)\s*(\d{1,3})\s*(jours?(?:\s+(?:ouvr[ée]s|ouvrables))?|heures|semaines?)/i);
        if (m) poser("livraison.delai", `${m[1]} à ${m[2]}`, m[3].toLowerCase(), s, p);
        else { const j = duree(String.raw`(?:d[ée]lai|sous|dans les|maximum)[^.]{0,60}?`); if (j) poser("livraison.delai", j.n, j.unite, s, p); }
      }
      if (/rembours/.test(x)) { const j = duree(String.raw`rembours[^.]{0,200}?`); if (j) poser("remboursement.delai", j.n, j.unite, s, p); }
      if (/garantie (commerciale|constructeur|contractuelle)/.test(x)) { const j = duree(String.raw`garantie[^.]{0,120}?`); if (j) poser("garantie.commerciale", j.n, j.unite, s, p); }
      if (/preavis/.test(x)) { const j = duree(String.raw`pr[ée]avis[^.]{0,40}?`); if (j) poser("resiliation.preavis", j.n, j.unite, s, p); }
      if (/(accuse|repon|trait)\w*/.test(x) && /reclamation/.test(`${t} ${x}`)) { const j = duree(String.raw`(?:r[ée]pon\w+|trait\w+|d[ée]lai)[^.]{0,60}?`); if (j) poser("reclamation.delai", j.n, j.unite, s, p); }
    }
  }
  return r;
}

const PARTENAIRE = "(?:centres?(?: de montage| auto| partenaires?)*|garages?(?: partenaires?)?|monteurs?(?: a domicile)?|stations?(?: de montage)?|partenaires?|installateurs?|prestataires?|professionnels? (?:choisis?|selectionnes?))";
const FACTURER = "(?:factur\\w*|regl\\w*|pay(?:e|ee|es|er|able)\\w*|encaiss\\w*|acquitt\\w*)";

/** Qui facture une prestation annexe, d'après les conditions. Sans phrase claire : rien. */
function servicesDe(d: DocumentLu, sections: Section[], versionDu: Jour | null, domaine: string): ServiceConstate[] {
  const sortie: ServiceConstate[] = [];
  for (const [service, mot] of [["montage", "(?:montage|equilibrage)"], ["installation", "installation"]] as const) {
    let trouve: ServiceConstate | null = null;
    let indecis = false;
    for (const s of sections) for (const p of phrases(texteSection(s))) {
      const x = plat(p);
      if (!new RegExp(mot).test(x) || !new RegExp(FACTURER).test(x)) continue;
      const partenaire = new RegExp(`${mot}[^.]{0,220}${FACTURER}[^.]{0,90}(?:par|aupres d[eu]s?|directement (?:au|a|aupres)|aux?|chez)\\s(?:le |la |l'|les |ce |son )?${PARTENAIRE}|${PARTENAIRE}[^.]{0,140}${FACTURER}[^.]{0,90}${mot}`).test(x);
      const vendeur = new RegExp(`${mot}[^.]{0,220}${FACTURER}[^.]{0,60}(?:par (?:le vendeur|nos soins|notre societe|nous|la societe)|au vendeur|en ligne|lors de la commande|avec la commande)`).test(x) && !/ne (?:sont|est) pas/.test(x);
      if (partenaire === vendeur) { indecis ||= partenaire; continue; }
      const f = partenaire ? "partenaire" : "vendeur";
      if (trouve && trouve.facturePar !== f) indecis = true;
      trouve ??= { service, facturePar: f, preuve: extrait(p), url: d.url, versionDu, domaine };
    }
    // Deux phrases qui se contredisent : on dit que le service existe, pas qui le facture.
    if (trouve) sortie.push(indecis ? { ...trouve, facturePar: null } : trouve);
  }
  return sortie;
}

// ── Le médiateur ─────────────────────────────────────────────────────────────

const NOM_MEDIATEUR = /(?:[Mm][ée]diat(?:eur|ion|rice)|M[ÉE]DIAT(?:EUR|ION|RICE))[^:;\n]{0,140}?(?:\best\b|\bsont\b|:|suivante?s?\s*:?|aupr[èe]s d(?:e|u|es)|à savoir|d[ée]nomm[ée]e?|contacter|saisir|adh[èe]re\w*\s+(?:à|au))\s*(?:le |la |les |l['’]|du |de |au |à )?\s*([A-ZÀ-Ý][\wÀ-ÿ&'’.()/ -]{2,90}?)(?=\s*(?:[,;:–\n]|\.\s|\.$|$|\bdont\b|\bpar\b|\bsitu|\bvia\b|\bqui\b|\bà l['’]adresse|\bau \d|\bsur\b|\bou\b|https?:|www\.|-\s))/g;
/** Un titre « Médiation : conformément à la loi… » n'annonce pas un nom. */
const PAS_UN_NOM = /^(l[ae]s?|une?|ces?|cette|consommateurs?|clients?|tou[ts]e?s?|vous|nous|notre|nos|votre|en|si|ils?|elles?|dans|site|plateforme|articles?|code|loi|conform[ée]ment|selon|pour|afin|apr[èe]s|avant|[àa]|au|lorsque|aucune?|sous|depuis|suivante?|merci|consulte[rz]|voir|cliquez|informations?|r[èe]glement|litiges?|gratuit\p{L}*|comp[ée]tente?|d[ée]sign\p{L}*|adresse|e-?mail|courriel|t[ée]l[ée]phone|web|contact|coordonn[ée]es|procédure|modalit[ée]s)(?!\p{L})/iu;
const PLATEFORME_FERMEE = /ec\.europa\.eu|webgate\.ec\.europa/i;

function mediateursDe(d: DocumentLu, sections: Section[], domaine: string, destinataires: Audience, versionDu: Jour | null): MediateurCite[] {
  const sortie: MediateurCite[] = [];
  for (const s of sections) {
    const texte = texteSection(s);
    if (!/m[ée]diat/i.test(texte)) continue;
    const lignes = texte.split("\n");
    const premiere = lignes.findIndex((l) => /m[ée]diat/i.test(l));
    const zone = lignes.slice(Math.max(0, premiere), premiere + 12).join("\n").slice(0, 6_000);
    // La première tournure n'est pas toujours la bonne : on lit jusqu'à un vrai nom.
    let trouve: { m: RegExpExecArray; nom: string } | null = null;
    for (const m of zone.matchAll(NOM_MEDIATEUR)) {
      const nom = m[1].replace(/\s+/g, " ").replace(/[\s.(-]+$/, "").trim();
      if (nom.length >= 3 && !PAS_UN_NOM.test(nom)) { trouve = { m, nom }; break; }
    }
    if (!trouve) continue;
    const { m, nom } = trouve;
    // L'adresse donnée par le site, si ce n'est ni la sienne ni l'ancienne
    // plateforme européenne, fermée depuis juillet 2025.
    const visibles = [...zone.matchAll(/\b(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:fr|com|org|net|eu))(?:\/[^\s,;)]*)?/gi)].map((x) => x[1].toLowerCase());
    const liens = (d.page?.liens ?? []).filter((l) => l.url && !memeSite(domaine, l.url) && /mediat|conso|litige/i.test(`${l.url} ${l.texte}`)).map((l) => new URL(l.url!).hostname.replace(/^www\./, ""));
    const hote = [...visibles, ...liens].find((h) => !PLATEFORME_FERMEE.test(h) && h !== domaine && !h.endsWith(`.${domaine}`) && !zone.toLowerCase().includes(`@${h}`)) ?? null;
    const cp = zone.match(CODE_POSTAL);
    const adresse = cp ? extrait(zone.slice(Math.max(0, cp.index! - 90), cp.index! + cp[0].length)).split(/:\s*/).at(-1)!.slice(0, 180) : null;
    if (!sortie.some((x) => plat(x.nom) === plat(nom))) sortie.push({ nom, url: hote ? `https://${hote}` : null, adresse: adresse && VOIE.test(adresse) ? adresse : null, destinataires, versionDu, preuve: { texte: passage(zone, m.index, m[0].length), repere: s.repere, url: d.url } });
  }
  return sortie;
}

// ── L'ensemble ───────────────────────────────────────────────────────────────

type Partie = Omit<Extraction, "domaine" | "offre"> & { corpus: string };
const PLACE_DE_MARCHE = /place de march[ée]|marketplace|vendeurs? (tiers|partenaires?)/i;

function lireDocument(d: DocumentLu, domaine: string, aujourdhui: Jour): Partie {
  const x: Partie = { identites: [], canaux: [], conditions: [], mediateurs: [], services: [], placeDeMarche: null, corpus: "" };
  const sections = sectionsDe(d);
  const texte = sections.map(texteSection).join("\n");
  const versionDu = d.type === "ACCUEIL" ? null : versionDe(texte, aujourdhui, d.url);
  const destinataires = d.type === "ACCUEIL" ? "INCONNU" : audienceDe(d, texte);
  // D'une page d'accueil, seul le pied engage le site : le reste est une vitrine.
  const engageantes = d.type === "ACCUEIL" ? sections.filter((s) => s.pied) : sections;
  if (["ACCUEIL", "LIVRAISON", "CGV"].includes(d.type)) x.corpus = texte;
  x.identites = identitesDe(d, engageantes);
  x.canaux = canauxDe(d, engageantes, domaine, versionDu, destinataires);
  if (["CGV", "MEDIATION", "MENTIONS_LEGALES", "AIDE", "CONTACT"].includes(d.type)) x.mediateurs = mediateursDe(d, sections, domaine, destinataires, versionDu);
  if (["CGV", "LIVRAISON", "RETOURS", "GARANTIE", "RESILIATION"].includes(d.type)) {
    const regles = reglesDe(d, sections);
    if (d.type === "CGV" || Object.keys(regles).length) x.conditions.push({ type: d.type, destinataires, versionDu, url: d.url, empreinte: d.empreinte, regles });
  }
  if (["CGV", "AIDE", "LIVRAISON"].includes(d.type) && destinataires !== "PROFESSIONNELS") {
    x.services = servicesDe(d, sections, versionDu, domaine);
    const s = sections.find((y) => PLACE_DE_MARCHE.test(texteSection(y)));
    const p = s && phrases(texteSection(s)).find((y) => PLACE_DE_MARCHE.test(y));
    if (s && p && !/n['’]est pas une (place de march|marketplace)/i.test(p)) x.placeDeMarche = { texte: extrait(p), repere: s.repere, url: d.url };
  }
  return x;
}

export function extraire(v: Visite, aujourdhui: Jour): Extraction {
  const e: Extraction = { domaine: v.domaine, identites: [], canaux: [], conditions: [], mediateurs: [], services: [], offre: null, placeDeMarche: null };
  let corpus = "";
  for (const d of v.documents) {
    if (d.inchange || !d.lisible) continue;
    const x = chronometrer(() => lireDocument(d, v.domaine, aujourdhui));
    // Pas lue jusqu'au bout : elle ne prouve rien, et ne dément rien non plus.
    if (!x) { d.lisible = false; d.motif = TROP_COMPLEXE; continue; }
    corpus += `\n${x.corpus}`;
    e.identites.push(...x.identites);
    e.canaux.push(...x.canaux);
    e.mediateurs.push(...x.mediateurs);
    e.conditions.push(...x.conditions);
    for (const s of x.services) if (!e.services.some((y) => y.service === s.service)) e.services.push(s);
    e.placeDeMarche ??= x.placeDeMarche;
  }
  e.offre = offreDominante(corpus);
  // Trois cents franchisés, cela existe. Au-delà, le site est un annuaire : il ne
  // dit plus à qui l'on achète, et tout garder prendrait une minute à la base.
  e.identites = dedoublonner(e.identites, (i) => `${i.siren}|${i.role}`).slice(0, 300);
  e.canaux = fusionnerCanaux(e.canaux);
  e.mediateurs = dedoublonner(e.mediateurs, (m) => `${plat(m.nom)}|${m.destinataires}`).slice(0, 20);
  return e;
}

const dedoublonner = <T>(l: T[], cle: (x: T) => string): T[] => [...new Map([...l].reverse().map((x) => [cle(x), x])).values()].reverse();

/**
 * Le même numéro apparaît au pied de chaque page et, une fois, avec ses
 * horaires. On garde une ligne, la plus complète, et la preuve la plus précise.
 */
function fusionnerCanaux(canaux: CanalExtrait[]): CanalExtrait[] {
  const parCle = new Map<string, CanalExtrait>();
  for (const c of canaux) {
    const cle = `${c.service}|${c.destinataires === "INCONNU" ? "PARTICULIERS" : c.destinataires}|${c.type}|${c.valeur}`;
    const deja = parCle.get(cle);
    if (!deja) { parCle.set(cle, { ...c }); continue; }
    const riche = (x: CanalExtrait) => Number(Boolean(x.horaires)) + Number(Boolean(x.cout)) + Number(Boolean(x.libelle)) + x.etapes.length + x.justificatifs.length + Number(!/pied de page/.test(x.preuve.repere));
    const [a, b] = riche(c) > riche(deja) ? [c, deja] : [deja, c];
    parCle.set(cle, {
      ...a, horaires: a.horaires ?? b.horaires, cout: a.cout ?? b.cout, libelle: a.libelle ?? b.libelle, delaiAnnonce: a.delaiAnnonce ?? b.delaiAnnonce,
      motifs: !a.motifs.length || !b.motifs.length ? [] : [...new Set([...a.motifs, ...b.motifs])],
      justificatifs: a.justificatifs.length ? a.justificatifs : b.justificatifs, etapes: a.etapes.length ? a.etapes : b.etapes,
    });
  }
  return [...parCle.values()];
}
