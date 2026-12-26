/**
 * La fiche d'une boutique : qui vend sous ce nom, et comment le joindre.
 *
 * Le nom de domaine est ce que le client connaît. La page dit quelle société se
 * trouve derrière, depuis quand, sur quelle preuve ; elle donne les contacts et
 * les règles que le site publie lui-même. Les comptes et l'histoire légale
 * restent sur la fiche de la société, à laquelle elle renvoie.
 */
import type { RelationActeur } from "@prisma/client";
import { aCommune, de } from "../accords";
import { ajouterJours, jourLong, versJour, type Jour } from "../dates";
import { RATTACHEMENTS_PROUVES, RATTACHEMENT_EN_DOUTE, nomAffiche } from "../boutiques";
import { VALIDITE_MEDIATEUR_JOURS } from "../contacts";
import { masqueDuContact } from "../faits/retraits";
import { communeEnTitre, formatSiren } from "../format";
import { mediateurPublie } from "../mediation";
import { estCommerce, familleActeur, type Famille } from "../referentiels/familles";
import { canauxMontrables, champMasque, conditionsDe, echeancesDossiers, echeancesServices, empreinteDe, masquesDe, mediateurDes, memeNom, messagesEnControle, nommer, offreDe, prochaine, rappelsPublics, reglesDe, resumerDossiers, servicesDe, societe, sourceDuLien } from "./commun";
import { couper, SOURCES_DU_LIEN } from "./composer-entreprise";
import type { DonneesBoutique } from "./charger";
import { echeancesEvenement, echeancesProcedure, echeancesRappels, evenementImportant, preuveBodacc, procedurePublique, relaisDe } from "./evenements";
import { FORME, type ContenuBoutique, type EvenementImportant, type ExploitantBoutique, type FaitCourt, type FicheComposee, type Question, type SourceCitee } from "./types";

const ORDRE = ["VENDEUR", "EXPLOITANT", "FRANCHISE", "EDITEUR"];
/** Des codes d'activité trop larges pour dire ce que vend une boutique. */
const SANS_METIER = new Set<Famille>(["services", "production", "holding"]);

/** Le même contenu sans les blocs ajoutés : c'est la fiche du groupe témoin. Le vendeur, lui, reste juste pour tout le monde. */
const sansAjouts = (c: ContenuBoutique): ContenuBoutique => ({ ...c, contacts: [], services: [], offre: null, regles: [], conditions: null });

/** `enrichie` à faux donne la fiche du groupe témoin d'un essai (`essai.ts`). */
export function composerBoutique(d: DonneesBoutique, maintenant: Date, enrichie = true): FicheComposee {
  const aujourdhui = versJour(maintenant)!;
  const { b } = d;
  const domaine = b.domaine;
  const nom = nomAffiche(domaine);
  const masque = (champ: string) => champMasque(d.restrictions, champ);
  const { vendeur, choix, precedents } = exploitants(d);
  const societeActuelle = vendeur?.siren ? d.societes.get(vendeur.siren) : undefined;
  const exploitant = d.b.entreprise && d.b.entreprise.siren === vendeur?.siren ? d.b.entreprise : null;

  const placeDeMarche = d.faits.some((f) => f.champ === "place-de-marche" && f.valeur === true);
  const { cgv, documents, echeances } = conditionsDe(d.conditions, maintenant);
  const conditions = cgv && !masque("conditions") ? { url: cgv.url, versionDu: versJour(cgv.versionDu), verifieLe: versJour(cgv.verifieLe) } : null;
  const familleSociete: Famille | null = exploitant ? familleActeur({ naf: exploitant.naf, nomenclature: exploitant.nafNomenclature, naf25: exploitant.naf25, categorieJuridique: exploitant.categorieJuridique }) : societeActuelle ? familleActeur({ categorieJuridique: societeActuelle.categorieJuridique }) : null;
  // Une commune, un lycée ou une association ont aussi un site. Sans
  // conditions de vente, ce n'est pas une boutique.
  const commerce = familleSociete === null || estCommerce(familleSociete) || cgv !== null;
  // Le métier d'un vendeur ne décide du parcours et du rayon que s'il est prouvé.
  // Une piste erronée proposait « le travail est mal fait » à un client qui
  // attendait un colis.
  const metier = vendeur?.prouve && familleSociete && estCommerce(familleSociete) && !SANS_METIER.has(familleSociete) ? familleSociete : null;
  const famille: Famille = placeDeMarche ? "place-de-marche" : metier ?? (commerce ? "vente-en-ligne" : familleSociete!);

  const contacts = canauxMontrables(d.canaux, maintenant).filter((c) => !masque(masqueDuContact(c.type)));
  const services = servicesDe(d.faits, maintenant);
  const repli = exploitant ? mediateurPublie(exploitant) : null;
  const { mediateur, contradiction } = mediateurDes(d.designations, maintenant, repli ? { ...repli, adresse: null, urlSource: exploitant!.urlCgv, versionDu: null, verifieLe: null } : null);
  const regles = masque("conditions") ? [] : reglesDe(documents);
  const { rappels, rappelsAutres } = rappelsPublics(d.rappels);
  const procedures = vendeur?.siren ? d.procedures.filter((p) => p.siren === vendeur.siren).map((p) => procedurePublique(p, new Map(), aujourdhui)) : [];
  const dossiers = resumerDossiers(d.dossiers, aujourdhui);

  const complet: ContenuBoutique = {
    forme: FORME, type: "BOUTIQUE", cle: domaine, chemin: `/boutiques/${b.slug}`, nom, domaine, adresse: `https://${domaine}/`, famille, secteur: (vendeur?.prouve ? exploitant?.secteur : null) ?? "vente-distance",
    vendeur, choix, precedents, placeDeMarche, commerce, contacts, services, offre: offreDe(d.faits), mediateur, mediateurContradictoire: contradiction, conditions, regles, dossiers, rappels, rappelsAutres, derniereActivite: versJour(b.derniereActivite),
    evenement: evenement(nom, vendeur, precedents, procedures, d.cessions, versJour(d.societes.get(vendeur?.siren ?? "")?.cesseeLe), aujourdhui), relais: relaisDe(procedures), reponse: [], sources: [], questions: [], titre: "", description: "",
    cites: [...new Set([vendeur?.siren, ...choix.map((x) => x.siren), ...precedents.map((x) => x.siren)])].filter((x): x is string => Boolean(x)),
    // Quand la page propose déjà plusieurs vendeurs, « une autre société est déclarée » ne dit rien de plus.
    enControle: messagesEnControle(d.enControle.filter((q) => q.champ !== "exploitant" || choix.length === 0)), masques: masquesDe(d.restrictions),
  };
  // Titre, phrases et sources ne parlent que de ce que la page montre.
  const contenu = enrichie ? complet : sansAjouts(complet);
  contenu.reponse = reponseImmediate(contenu);
  contenu.questions = enrichie ? questionsResolues(contenu) : [];
  contenu.sources = sourcesCitees(contenu, versJour(societeActuelle?.vueLe), versJour(d.sourcesLe.get("rappelconso")));
  Object.assign(contenu, titrer(contenu));

  return {
    contenu, origine: d.origine, empreinte: empreinteDe(contenu), retiree: d.restrictions.fiche,
    revoirLe: prochaine([
      ...contacts.map((c) => c.echeanceLe), ...procedures.flatMap(echeancesProcedure), ...echeancesDossiers(d.dossiers), ...echeancesEvenement(precedents.map((p) => p.au)), ...echeancesRappels(rappels),
      mediateur?.verifieLe ? ajouterJours(mediateur.verifieLe, VALIDITE_MEDIATEUR_JOURS) : null, ...echeances, ...echeancesServices(d.faits),
    ], aujourdhui),
  };
}

function exploitants(d: DonneesBoutique): Pick<ContenuBoutique, "vendeur" | "choix" | "precedents"> {
  const utiles = d.relations.filter((r) => ORDRE.includes(r.role) && !["REFUSEE", "RETIREE", "CONTRADICTOIRE"].includes(r.etat));
  const decrire = (r: RelationActeur): ExploitantBoutique => ({
    ...societe(r.versCle, d.societes), role: r.role, prouve: r.etat === "CONFIRMEE", source: r.source, du: versJour(r.du), au: versJour(r.au), vuDu: versJour(r.collecteLe), vuAu: versJour(r.verifieLe ?? r.collecteLe),
    preuve: { source: sourceDuLien(r.source, "Mentions du site"), texte: r.preuve, url: r.urlSource, le: null, vuLe: versJour(r.verifieLe ?? r.collecteLe) }, commune: communeDe(d, r.versCle),
  });
  const unique = (l: RelationActeur[]) => l.filter((r, i) => l.findIndex((x) => x.versCle === r.versCle) === i);
  const parRole = (a: RelationActeur, b: RelationActeur) => ORDRE.indexOf(a.role) - ORDRE.indexOf(b.role) || a.versCle.localeCompare(b.versCle);
  const enCours = unique(utiles.filter((r) => !r.au).sort(parRole));
  const passes = unique(utiles.filter((r) => r.au && r.etat === "CONFIRMEE" && !enCours.some((x) => x.versCle === r.versCle)).sort((a, b) => b.au!.getTime() - a.au!.getTime() || parRole(a, b)));
  // Personne ne succède à soi-même.
  const rendre = (vendeur: ExploitantBoutique | null, choix: ExploitantBoutique[] = []) => ({ vendeur, choix, precedents: passes.filter((r) => r.versCle !== vendeur?.siren).slice(0, 4).map(decrire) });

  // Une décision humaine passe devant ce que le robot a lu.
  const retenue = d.b.entreprise ? { siren: d.b.entreprise.siren, source: d.b.rattachementSource ?? "import" } : null;
  if (retenue && (retenue.source === "manuel" || retenue.source === "facture")) return rendre(depuisRattachement(d, retenue));
  const confirmes = enCours.filter((r) => r.etat === "CONFIRMEE");
  const role = ORDRE.find((x) => confirmes.some((r) => r.role === x));
  const tete = confirmes.filter((r) => r.role === role);
  // Le site nomme un vendeur que rien ne confirme encore : son éditeur n'est pas
  // le vendeur pour autant, et l'ancien ne l'est plus. On ne désigne personne.
  const attente = enCours.some((r) => r.etat !== "CONFIRMEE" && (role === undefined || ORDRE.indexOf(r.role) < ORDRE.indexOf(role)));
  if (attente) return rendre(null);
  if (tete.length === 1) return rendre(decrire(tete[0]));
  if (tete.length > 1) return rendre(null, tete.slice(0, 12).map(decrire));
  return rendre(retenue && retenue.source !== RATTACHEMENT_EN_DOUTE ? depuisRattachement(d, retenue) : null);
}

function depuisRattachement(d: DonneesBoutique, r: { siren: string; source: string }): ExploitantBoutique {
  const prouve = RATTACHEMENTS_PROUVES.has(r.source);
  const vuLe = versJour(d.b.rattachementLe);
  return { ...societe(r.siren, d.societes), role: "EXPLOITANT", prouve, source: r.source, du: null, au: null, vuDu: vuLe, vuAu: vuLe, commune: communeDe(d, r.siren), preuve: { source: SOURCES_DU_LIEN[r.source] ?? "Rapprochement à confirmer", texte: null, url: null, le: null, vuLe } };
}
const communeDe = (d: DonneesBoutique, siren: string): string | null => { const s = d.societes.get(siren); return s && !s.retiree && s.commune ? communeEnTitre(s.commune) : null; };

function evenement(nom: string, vendeur: ExploitantBoutique | null, precedents: ExploitantBoutique[], procedures: ReturnType<typeof procedurePublique>[], cessions: DonneesBoutique["cessions"], cesseeLe: Jour | null, aujourdhui: Jour): EvenementImportant | null {
  if (vendeur?.siren) {
    const grave = evenementImportant({ aujourdhui, nom: nommer(vendeur, "la société"), procedures, active: vendeur.active !== false, cesseeLe, cessions: [], sites: [], rappels: [] });
    if (grave) return { ...grave, texte: `${nommer(vendeur, "La société")} exploite ${nom}. ${grave.texte}` };
  }
  const ancien = precedents.find((p) => p.au);
  if (vendeur && ancien && ajouterJours(ancien.au!, 3 * 365) >= aujourdhui) {
    const avant = nommer(ancien, "une autre société");
    const apres = nommer(vendeur, "une nouvelle société");
    // Une vente publiée donne la date exacte. Sans elle, on sait seulement jusqu'à quand le site citait l'ancienne.
    const vente = cessions.find((v) => v.de === ancien.siren && v.a === vendeur.siren && versJour(v.le) === vendeur.du);
    const date = vendeur.du && vendeur.du === ancien.au;
    return {
      cle: "exploitant", titre: "La boutique a changé de vendeur",
      texte: `${apres} vend sur ${nom}${vendeur.du ? ` depuis le ${jourLong(vendeur.du)}` : ""}. ${date ? `Avant cette date, c’était ${avant}.` : `Avant, c’était ${avant}, que le site citait encore le ${jourLong(ancien.au)}.`}`,
      consequence: "Votre interlocuteur dépend de la date de votre achat. Le SIREN écrit sur votre facture désigne le bon.", le: vendeur.du ?? ancien.au!,
      preuve: vente ? preuveBodacc(vente.annonce, vente.url, versJour(vente.publieeLe)) : vendeur.preuve ?? ancien.preuve!,
      lien: ancien.chemin ? { libelle: `Voir la fiche ${de(avant)}`, url: ancien.chemin } : null,
    };
  }
  return null;
}

function reponseImmediate(c: ContenuBoutique): FaitCourt[] {
  const faits: FaitCourt[] = [];
  const v = c.vendeur;
  if (v?.prouve) faits.push({ cle: c.commerce ? "vendeur" : "editeur", texte: `${c.commerce ? "Le vendeur est" : "Ce site est publié par"} ${nommer(v, "une société qui a demandé à ne pas être nommée")}${v.siren && v.nom ? `, SIREN ${formatSiren(v.siren)}` : ""}${v.commune ? `, ${aCommune(v.commune)}` : ""}.`, preuve: v.preuve });
  else if (c.choix.length) faits.push({ cle: "choix", texte: `${c.choix.length} sociétés vendent sous ce nom. Celle qui vous a vendu est écrite sur votre facture.`, preuve: c.choix[0].preuve });
  else if (v) faits.push({ cle: "piste", texte: `Ce site serait exploité par ${nommer(v, "une société non précisée")}. Le site ne l’a pas encore confirmé : vérifiez le SIREN de votre facture.`, preuve: v.preuve });
  if (c.placeDeMarche) faits.push({ cle: "plateforme", texte: `${c.nom} accueille aussi des vendeurs tiers : le vendeur de votre commande peut être une autre entreprise.`, preuve: null });
  if (!c.commerce) return faits;
  const partenaire = c.services.find((s) => s.facturePar === "partenaire");
  if (partenaire) faits.push({ cle: "partenaire", texte: `Le ${partenaire.service} est facturé par un partenaire, pas par la boutique.`, preuve: { source: `Conditions ${de(c.domaine)}`, texte: partenaire.preuve, url: partenaire.url, le: partenaire.versionDu, vuLe: null } });
  const [delai, frais] = ["retractation.delai", "retour.frais"].map((cle) => c.regles.find((r) => r.cle === cle));
  const regle = delai ?? frais;
  if (regle && !c.relais) {
    const texte = !delai ? `D’après le site, les frais de retour sont ${frais!.valeur}.` : `Pour changer d’avis, le site annonce ${delai.valeur}${frais ? ` ; les frais de retour sont ${frais.valeur}` : ""}.`;
    faits.push({ cle: "regle", texte, preuve: { source: `Conditions ${de(c.domaine)}`, texte: regle.libelle, url: regle.url, le: regle.versionDu, vuLe: regle.vuLe } });
  }
  if (c.dossiers.total) faits.push({ cle: "dossiers", texte: `${c.dossiers.total} dossier${c.dossiers.total > 1 ? "s" : ""} public${c.dossiers.total > 1 ? "s" : ""} sur Recours France.`, preuve: null });
  return faits.slice(0, 3);
}

function questionsResolues(c: ContenuBoutique): Question[] {
  const q: Question[] = [];
  const v = c.vendeur;
  if (!c.commerce) return q;
  if (v?.prouve && v.nom && !memeNom(v.nom, c.domaine.split(".")[0])) q.push({ question: `Pourquoi ma facture ${c.nom} porte-t-elle le nom ${v.nom} ?`, reponse: `Parce que ${v.nom} est la société qui vend sur ce site. C’est à elle, sous le SIREN ${formatSiren(v.siren)}, qu’il faut adresser une réclamation.` });
  if (c.choix.length) q.push({ question: `Quelle société m’a vendu ma commande sur ${c.nom} ?`, reponse: `Plusieurs le peuvent : ${c.choix.slice(0, 4).map((x) => nommer(x, "une société")).join(", ")}${c.choix.length > 4 ? "…" : ""}. Le SIREN écrit sur la facture ou la confirmation de commande désigne la bonne.` });
  const partenaire = c.services.find((s) => s.facturePar === "partenaire");
  if (partenaire) q.push({ question: `À qui écrire si le ${partenaire.service} pose problème ?`, reponse: `Au professionnel qui a facturé le ${partenaire.service}. Les conditions ${de(c.domaine)}${partenaire.versionDu ? ` du ${jourLong(partenaire.versionDu)}` : ""} indiquent que ce service est facturé par lui, pas par la boutique.` });
  if (c.placeDeMarche) q.push({ question: `${c.nom} est-elle responsable de ma commande ?`, reponse: "Pas toujours. Si la facture porte le nom d’un autre vendeur, c’est lui qui doit répondre en premier ; la plateforme peut vous aider à le joindre." });
  return q.slice(0, 3);
}

function sourcesCitees(c: ContenuBoutique, sireneLe: Jour | null, rappelsLe: Jour | null): SourceCitee[] {
  const vues = [...c.contacts.map((x) => x.verifieLe), c.conditions?.verifieLe ?? null, ...c.regles.map((r) => r.vuLe), c.vendeur?.source === "SITE" ? c.vendeur.vuAu : null].filter((x): x is Jour => Boolean(x)).sort();
  const sources: SourceCitee[] = [];
  if (vues.length) sources.push({ nom: `Site ${c.domaine}`, objet: "vendeur, contacts, conditions", url: c.adresse, vuLe: vues.at(-1)! });
  if (c.vendeur && c.vendeur.source !== "SITE") sources.push({ nom: c.vendeur.preuve?.source ?? "Rapprochement", objet: "société exploitante", url: null, vuLe: c.vendeur.vuAu });
  if (c.vendeur?.siren) sources.push({ nom: "Sirene (Insee)", objet: "identité de la société", url: "https://www.sirene.fr/", vuLe: sireneLe });
  if (c.mediateur?.verifieLe) sources.push({ nom: "Commission des médiateurs (CECMC)", objet: "médiateur de la consommation", url: "https://www.economie.gouv.fr/mediation-conso", vuLe: c.mediateur.verifieLe });
  if (c.rappels.length) sources.push({ nom: "RappelConso", objet: "rappels de produits qui citent ce site", url: "https://rappel.conso.gouv.fr/", vuLe: rappelsLe });
  return sources;
}

const JOIGNABLE = new Set(["FORMULAIRE", "EMAIL", "TELEPHONE", "ESPACE_CLIENT", "PAGE_AIDE"]);

export function titrer(c: ContenuBoutique): { titre: string; description: string } {
  const joignable = !c.relais && c.contacts.some((x) => JOIGNABLE.has(x.type));
  const retours = c.contacts.some((x) => x.type === "ADRESSE_RETOUR") || c.regles.some((r) => r.cle.startsWith("retour") || r.cle.startsWith("retractation"));
  const suite = !c.commerce ? "qui publie ce site" : c.relais ? "liquidation judiciaire : à qui s’adresser" : joignable && retours ? "SAV, retours et réclamation" : joignable ? "service client et réclamation" : c.vendeur?.prouve || c.choix.length ? "qui est le vendeur, et comment réclamer" : c.dossiers.total ? "dossiers publics et démarches" : "préparer une réclamation";
  const morceaux = [c.reponse[0]?.texte, joignable ? "Contact relevé sur le site et daté." : null, c.conditions?.versionDu ? `Conditions de vente du ${jourLong(c.conditions.versionDu)}.` : null, c.reponse[1]?.texte].filter((x): x is string => Boolean(x));
  return { titre: `${c.nom} – ${suite}`, description: couper(morceaux.join(" ") || `Comment préparer une réclamation après un achat sur ${c.nom}, et qui doit y répondre.`, 300) };
}
