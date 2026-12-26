/**
 * La fiche d'une société, à partir de ce que la base sait d'elle.
 *
 * Fonction pure : mêmes données, même jour, même fiche. Elle n'affirme que ce
 * qu'une source prouve, date chaque fait, et laisse vide ce qu'elle ignore.
 * Rien n'y dépend d'une enseigne en particulier.
 */
import type { RelationActeur } from "@prisma/client";
import type { ActeRne } from "../connecteurs/rne";
import { aCommune, de } from "../accords";
import { situer } from "../analyse/comparaison";
import { analyserComptes, etatExercice, euros, nomExercice, verifierDurees, type SyntheseFinances } from "../analyse/finances";
import { LIBELLES_FAMILLE_BODACC, type Contenu as ContenuAnnonce } from "../connecteurs/bodacc";
import { reconstituer, type AnnonceJugement } from "../connecteurs/procedures";
import { RATTACHEMENTS_PROUVES, RATTACHEMENT_EN_DOUTE } from "../boutiques";
import { VALIDITE_MEDIATEUR_JOURS } from "../contacts";
import { ajouterJours, annee, ecartJours, jourLong, versJour, type Jour } from "../dates";
import { champMasque, canauxMontrables, corriger, echeancesDossiers, echeancesServices, empreinteDe, masquesDe, mediateurDes, memeNom, messagesEnControle, nommer, offreDe, prochaine, rappelsPublics, resumerDossiers, servicesDe, societe, sourceDuLien } from "./commun";
import { masqueDuContact } from "../faits/retraits";
import { adressePostale, communeEnTitre, formatSiren, libelleEffectif } from "../format";
import { mediateurPublie } from "../mediation";
import { familleActeur, vendAuxParticuliers } from "../referentiels/familles";
import { libelleActivite } from "../referentiels/naf";
import { libelleJuridique } from "../referentiels/natures-juridiques";
import { nomOrganisme, periodesContinues } from "../referentiels/rge";
import { evenementsRestants, exercicesAnciens, jugementsAnciens, texteAncien } from "./anciens";
import { ANCIEN_NOM_UTILE_ANS } from "../connecteurs/sirene-historique";
import { versExercice, type DonneesEntreprise } from "./charger";
import { echeancesEvenement, echeancesProcedure, echeancesRappels, evenementImportant, preuveBodacc, procedurePublique, relaisDe } from "./evenements";
import { FORME, type ContenuEntreprise, type DecisionPublique, type Etape, type FaitCourt, type FicheComposee, type Preuve, type Question, type SiteLie, type SourceCitee } from "./types";

const CORRIGEABLES = ["denomination", "enseigne", "sigle", "adresseSiege", "codePostal", "commune", "etatAdministratif", "dateCessation", "siteWeb", "capital", "trancheEffectif"] as const;
const JURIDIQUE = new Set(["collective", "vente", "radiation", "conciliation", "retablissement_professionnel"]);
const ROLES_VENTE = new Set(["VENDEUR", "EDITEUR", "EXPLOITANT", "FRANCHISE"]);

const maj = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const min = (s: string): string => (/^[A-ZÉÈÀ]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const liste = (l: string[]): string => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} et ${l.at(-1)}`);

/** Le même contenu sans les blocs ajoutés : c'est la fiche du groupe témoin. Un rappel de produit ne s'y cache jamais. */
const sansAjouts = (c: ContenuEntreprise): ContenuEntreprise => ({
  ...c, contacts: [], services: [], offre: null, qualifications: [], qualificationsAutres: 0, anciensNoms: [], finances: c.finances && { ...c.finances, positions: [] },
  identite: { ...c.identite, activiteDeclaree: null, immatriculation: null, capitalVariable: false }, chronologie: c.chronologie.filter((x) => x.famille !== "registre"),
});

/** `enrichie` à faux donne la fiche du groupe témoin d'un essai (`essai.ts`). */
export function composerEntreprise(d: DonneesEntreprise, maintenant: Date, enrichie = true): FicheComposee {
  const aujourdhui = versJour(maintenant)!;
  const e = corriger(d.e, d.corrections, CORRIGEABLES);
  const masque = (champ: string) => champMasque(d.restrictions, champ);
  const physique = e.categorieJuridique === "1000";
  const active = e.etatAdministratif === "ACTIVE";
  const metier = familleActeur({ naf: e.naf, nomenclature: e.nafNomenclature, naf25: e.naf25, categorieJuridique: e.categorieJuridique });
  // Enregistrée comme holding, mais désignée comme vendeur par son propre site.
  const vendElleMeme = metier === "holding" && d.relations.some((r) => r.deType === "DOMAINE" && r.versCle === e.siren && r.role === "VENDEUR" && r.etat === "CONFIRMEE" && !r.au);
  const famille = vendElleMeme ? "vente-en-ligne" : metier;
  const adresseMasquee = d.restrictions.adresse || masque("adresse");

  // ── Noms ───────────────────────────────────────────────────────────────────
  const enseigne = masque("enseigne") ? null : e.enseigne?.trim() || null;
  const relationsSites = d.relations.filter((r) => r.deType === "DOMAINE" && r.versCle === e.siren && ROLES_VENTE.has(r.role) && !["REFUSEE", "RETIREE"].includes(r.etat));
  const racines = new Set([...relationsSites.filter((r) => r.etat === "CONFIRMEE").map((r) => r.deCle), ...d.e.boutiques.map((b) => b.domaine)].map((x) => x.split(".")[0].replace(/[^a-z0-9]/g, "")));
  // Un entrepreneur est connu par son enseigne, pas par son nom de famille. Une
  // société l'est aussi, quand son propre site porte cette enseigne.
  const courant = enseigne && (physique || racines.has(enseigne.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, ""))) ? enseigne : e.denomination;
  const nom = courant.trim();
  const raisonSociale = !physique && !memeNom(nom, e.denomination) ? e.denomination : null;
  const registre = lireRegistre(duRne(d));
  const autresNoms = [...new Set([enseigne, masque("enseigne") ? null : e.sigle?.trim() || null, masque("enseigne") ? null : registre.nomCommercial, ...(masque("enseigne") ? [] : d.etablissements.filter((x) => x.actif).flatMap((x) => [x.enseigne, ...(x.enseignes ?? [])]))].filter((x): x is string => Boolean(x)))]
    .filter((x) => !memeNom(x, nom) && !(raisonSociale && memeNom(x, raisonSociale))).filter((x, i, t) => t.findIndex((y) => memeNom(x, y)) === i).slice(0, 5);
  const commune = e.commune ? communeEnTitre(e.commune) : null;
  const anciensNoms = masque("denomination") || physique ? [] : d.faitsDuRegistre.filter((f) => f.champ === "ancien_nom" && typeof f.valeur === "string" && !memeNom(f.valeur, e.denomination) && !memeNom(f.valeur, nom))
    .map((f) => ({ nom: f.valeur as string, jusquAu: versJour(f.effetAu) })).sort((a, b) => (b.jusquAu ?? "").localeCompare(a.jusquAu ?? "")).slice(0, 5);
  const double = d.faitsDuRegistre.find((f) => f.champ === "numero_double" && typeof f.valeur === "string");
  const autreNumero = double ? societe(double.valeur as string, d.societes) : null;

  // ── Annonces légales ───────────────────────────────────────────────────────
  const annonces = d.annonces.filter((a) => a.etat === "ACTIVE" && a.typeAvis !== "ANNULATION");
  const anciens = evenementsRestants(d.anciensEvenements, d.annonces);
  const datees = new Map(annonces.map((a) => [a.id, { id: a.id, url: a.url, publieeLe: versJour(a.datePublication)! }]));
  const connues = d.procedures.map((p) => procedurePublique(p, datees, aujourdhui));
  const issuesAnciennes = connues.length ? [] : reconstituer(jugementsAnciens(anciens) as AnnonceJugement[]).map((p) => procedurePublique(p, new Map(jugementsAnciens(anciens).map((a) => [a.id, a as { id: string; url: string | null; publieeLe: Jour }])), aujourdhui));
  const procedures = [...connues, ...issuesAnciennes].sort((a, b) => b.derniereEtapeLe.localeCompare(a.derniereEtapeLe));

  // ── Reprises et cessions ───────────────────────────────────────────────────
  const successions = d.relations.filter((r) => r.role === "SUCCESSEUR" && r.deType === "ENTREPRISE" && r.versType === "ENTREPRISE" && r.etat === "CONFIRMEE").map((r) => {
    const cede = r.versCle === e.siren;
    const a = datees.get(r.sourceRef);
    const autre = societe(cede ? r.deCle : r.versCle, d.societes);
    // L'autre société s'est retirée : on garde le fait, pas le chemin vers son nom.
    return { sens: cede ? ("cede" as const) : ("repris" as const), societe: autre, objet: autre.siren ? r.perimetre || null : null, le: versJour(r.du) ?? a?.publieeLe ?? null, preuve: preuveBodacc(r.sourceRef, autre.siren ? r.urlSource : null, a?.publieeLe ?? null) };
  }).sort((a, b) => (b.le ?? "").localeCompare(a.le ?? "") || a.societe.siren.localeCompare(b.societe.siren)).slice(0, 12);

  // ── Sites ──────────────────────────────────────────────────────────────────
  const sites = composerSites(d, relationsSites);
  const contacts = active ? canauxMontrables(d.canaux, maintenant).filter((c) => !masque(masqueDuContact(c.type))) : [];
  const services = servicesDe(d.faitsDesSites.filter((f) => sites.some((s) => s.domaine === f.sujetCle && s.prouve && !s.au)), maintenant);
  const offre = offreDe(d.faitsDesSites);
  const avecContact = new Set(contacts.map((c) => c.domaine));
  const contactsPortesParBoutique = avecContact.size === 1 && d.boutiques.has([...avecContact][0]);
  const { mediateur, contradiction } = mediateurDes(d.designations, maintenant, repliMediateur(d));

  // ── Comptes ────────────────────────────────────────────────────────────────
  const bruts = masque("comptes") ? [] : d.exercices.map(versExercice);
  const creation = versJour(e.dateImmatriculation);
  const exercices = verifierDurees([...bruts, ...(masque("comptes") ? [] : exercicesAnciens(d.anciensComptes, bruts))], creation);
  const base = analyserComptes(nom, exercices);
  const finances = base?.dernierChiffre ? analyserComptes(nom, exercices, situer(e.naf, base.exercices, base.dernierChiffre, d.groupes)) : base;

  // ── Établissements ─────────────────────────────────────────────────────────
  const [premier] = d.etablissements;
  const ouverts = Math.max(e.nombreEtablissementsOuverts, premier?.ouverts ?? 0);
  const etablissements = {
    ouverts, fermes: Math.max(e.nombreEtablissements - ouverts, premier?.fermes ?? 0),
    liste: d.etablissements.map((x) => {
      const cache = adresseMasquee || d.siretsMasques.has(x.siret) || (x.statutDiffusion !== null && x.statutDiffusion !== "O");
      return { siret: x.siret, siege: x.estSiege, enseigne: masque("enseigne") ? null : (x.enseigne ?? x.enseignes?.[0] ?? null), commune: x.commune ? communeEnTitre(x.commune) : null, adresse: cache ? null : adressePostale({ adresseSiege: x.adresse, codePostal: x.codePostal, commune: x.commune }), actif: x.actif, creeLe: versJour(x.dateCreation), fermeLe: versJour(x.dateFermeture) };
    }),
  };

  // ── Le reste des faits ─────────────────────────────────────────────────────
  const communeDe = new Map(d.etablissements.map((x) => [x.siret, x.commune ? communeEnTitre(x.commune) : null]));
  const toutesQualifications = periodesContinues(d.qualifications.map((q) => ({ ...q, du: versJour(q.du)!, au: versJour(q.au)! })))
    .map((q) => ({ nom: q.nom, domaine: q.domaine, organisme: nomOrganisme(q.organisme), du: q.du, au: q.au, url: q.url, siret: q.siret, commune: communeDe.get(q.siret) ?? (q.siret === e.siretSiege ? commune : null) }))
    .sort((a, b) => Number(b.au >= aujourdhui) - Number(a.au >= aujourdhui) || b.au.localeCompare(a.au) || a.domaine.localeCompare(b.domaine) || a.siret.localeCompare(b.siret));
  const qualifications = toutesQualifications.slice(0, QUALIFICATIONS_MAX);
  const { rappels, rappelsAutres } = rappelsPublics(d.rappels);
  const decisions = d.decisions.flatMap(decisionPublique).slice(0, 10);
  const sanctions = d.sanctions.filter((s) => !s.finLe || versJour(s.finLe)! >= aujourdhui).map((s): DecisionPublique => ({ le: versJour(s.dateDecision ?? s.publieeLe), juridiction: s.source, objet: s.objet, role: "est visée par cette décision", issue: s.type, url: s.url,
    suites: [s.portee ? `Portée : ${s.portee.replace(/\.$/, "")}.` : null, s.suites, s.finLe ? `Publication officielle jusqu’au ${jourLong(versJour(s.finLe))}.` : null].filter(Boolean).join(" ") || null }));
  const dossiers = resumerDossiers(d.dossiers, aujourdhui);
  const chronologie = composerChronologie(d, annonces, anciens, e, successions, registre.actes);

  const evenement = evenementImportant({
    aujourdhui, nom, procedures, active, cesseeLe: versJour(e.dateCessation),
    cessions: successions.filter((s) => s.sens === "cede").map((s) => ({ acheteur: s.societe, objet: s.objet, le: s.le, preuve: s.preuve })),
    sites: sites.filter((s) => s.au).map((s) => ({ domaine: s.domaine, au: s.au, suivant: suivantDu(d, s), preuve: s.preuve })),
    rappels,
  });

  const identite = {
    siren: e.siren, siretSiege: e.siretSiege, formeJuridique: libelleJuridique(e.categorieJuridique) ?? e.formeJuridique, categorieJuridique: e.categorieJuridique,
    activite: libelleActivite(e), activiteDeclaree: masque("activite") ? null : registre.activite, naf: e.naf, nomenclature: e.naf ? e.nafNomenclature ?? "NAFRev2" : null, naf25: e.naf25,
    commune, codePostal: adresseMasquee ? null : e.codePostal, departement: e.departement, communeSlug: e.communeSlug, adresse: adresseMasquee ? null : adressePostale(e), adresseMasquee,
    creeeLe: creation, cesseeLe: versJour(e.dateCessation), active, etatVuLe: versJour(e.sireneTraiteLe ?? e.syncSirene),
    effectif: masque("effectif") || !e.trancheEffectif || e.trancheEffectif === "NN" ? null : libelleEffectif(e.trancheEffectif).replace(" (tranche Insee)", e.anneeEffectif ? ` en ${e.anneeEffectif}` : ""),
    capital: e.capital === null || masque("capital") ? null : Number(e.capital), capitalVariable: registre.capitalVariable, devise: e.devise, immatriculation: registre.immatriculation, tva: physique ? null : e.numeroTva, greffe: e.greffe,
  };

  const complet: ContenuEntreprise = {
    forme: FORME, type: "ENTREPRISE", cle: e.siren, chemin: `/entreprises/${e.slug}`, nom, famille, secteur: e.secteur ?? "autre",
    raisonSociale, autresNoms, anciensNoms, autreNumero: autreNumero?.nom ? autreNumero : null, personnePhysique: physique, identite,
    // Le second numéro d'une société inscrite deux fois n'est pas une autre société.
    homonymes: d.homonymes.filter((h) => h.siren !== autreNumero?.siren && !d.societes.get(h.siren)?.retiree).map((h) => ({ siren: h.siren, nom: h.commune ? `${h.denomination} ${aCommune(communeEnTitre(h.commune))}` : h.denomination, chemin: `/entreprises/${h.slug}`, active: h.active })),
    contacts, services, offre, mediateur, mediateurContradictoire: contradiction, sites, contactsPortesParBoutique, dossiers, finances, procedures, chronologie, successions, etablissements, qualifications, qualificationsAutres: toutesQualifications.length - qualifications.length, rappels, rappelsAutres, decisions, sanctions,
    evenement, relais: relaisDe(procedures), reponse: [], sources: [], questions: [], titre: "", description: "",
    cites: [...new Set([autreNumero?.siren ?? "", ...successions.map((s) => s.societe.siren), ...d.homonymes.map((h) => h.siren), ...sites.flatMap((s) => [s.domaine, s.au ? (suivantDu(d, s)?.siren ?? "") : ""])])].filter(Boolean),
    enControle: messagesEnControle(d.enControle), masques: masquesDe(d.restrictions),
  };
  // Titre, phrases et sources ne parlent que de ce que la page montre.
  const contenu = enrichie ? complet : sansAjouts(complet);
  contenu.reponse = reponseImmediate(contenu, aujourdhui);
  contenu.questions = enrichie ? questionsResolues(contenu, aujourdhui) : [];
  contenu.sources = sourcesCitees(contenu, d);
  Object.assign(contenu, titrer(contenu));

  return {
    contenu, origine: d.origine, empreinte: empreinteDe(contenu), retiree: d.restrictions.fiche,
    revoirLe: prochaine([
      ...contacts.map((c) => c.echeanceLe), ...qualifications.flatMap((q) => [ajouterJours(q.au, 1), ajouterJours(q.au, 366)]), ...procedures.flatMap(echeancesProcedure), ...echeancesDossiers(d.dossiers),
      ...echeancesEvenement([...successions.map((s) => s.le), ...sites.map((s) => s.au)]), ...echeancesRappels(rappels), mediateur?.verifieLe ? ajouterJours(mediateur.verifieLe, VALIDITE_MEDIATEUR_JOURS) : null, ...echeancesServices(d.faitsDesSites), ...d.sanctions.map((s) => (s.finLe ? ajouterJours(versJour(s.finLe)!, 1) : null)),
      anciensNoms[0]?.jusquAu ? ajouterJours(anciensNoms[0].jusquAu, ANCIEN_NOM_UTILE_ANS * 365 + 1) : null,
      finances?.dernierChiffre ? ajouterJours(finances.dernierChiffre.cloture, FRAICHEUR_COMPTES_JOURS + 1) : null,
    ], aujourdhui),
  };
}

/** Une société de service présente partout en a des centaines : la page montre les plus récentes. */
const QUALIFICATIONS_MAX = 40;

/** Au-delà, des comptes ne décrivent plus l'entreprise d'aujourd'hui. */
export const FRAICHEUR_COMPTES_JOURS = 5 * 365;

function repliMediateur(d: DonneesEntreprise) {
  const m = mediateurPublie(d.e);
  return m ? { ...m, adresse: null, urlSource: d.e.urlCgv, versionDu: null, verifieLe: null } : null;
}

function composerSites(d: DonneesEntreprise, relations: RelationActeur[]): SiteLie[] {
  const parDomaine = new Map<string, SiteLie>();
  const preuve = (r: RelationActeur): Preuve => ({ source: sourceDuLien(r.source, `Mentions du site ${r.deCle}`), texte: r.preuve, url: r.urlSource, le: null, vuLe: versJour(r.verifieLe ?? r.collecteLe) });
  const rang = (r: RelationActeur) => Number(Boolean(r.au)) * 10 + Number(r.etat !== "CONFIRMEE") * 5 + ["VENDEUR", "EXPLOITANT", "FRANCHISE", "EDITEUR"].indexOf(r.role);
  for (const r of [...relations].sort((a, b) => rang(a) - rang(b) || a.deCle.localeCompare(b.deCle))) {
    // Une société que le site a citée sans que rien le confirme, puis plus du tout, n'y a jamais rien tenu.
    if (parDomaine.has(r.deCle) || r.etat === "CONTRADICTOIRE" || (r.au && r.etat !== "CONFIRMEE")) continue;
    const b = d.boutiques.get(r.deCle);
    parDomaine.set(r.deCle, { domaine: r.deCle, chemin: b ? `/boutiques/${b.slug}` : null, nom: maj(r.deCle), role: r.role, prouve: r.etat === "CONFIRMEE", du: versJour(r.du), au: versJour(r.au), preuve: preuve(r) });
  }
  // Les rattachements d'origine : une piste, sauf quand une personne a tranché ou que le site l'a écrit.
  for (const b of d.e.boutiques) {
    if (parDomaine.has(b.domaine) || b.rattachementSource === RATTACHEMENT_EN_DOUTE) continue;
    parDomaine.set(b.domaine, { domaine: b.domaine, chemin: `/boutiques/${b.slug}`, nom: maj(b.domaine), role: "EXPLOITANT", prouve: RATTACHEMENTS_PROUVES.has(b.rattachementSource ?? ""), du: null, au: null, preuve: { source: SOURCES_DU_LIEN[b.rattachementSource ?? ""] ?? "Rapprochement à confirmer", texte: null, url: null, le: null, vuLe: versJour(b.rattachementLe) } });
  }
  return [...parDomaine.values()].sort((a, b) => Number(Boolean(a.au)) - Number(Boolean(b.au)) || Number(b.prouve) - Number(a.prouve) || a.domaine.localeCompare(b.domaine)).slice(0, 20);
}
export const SOURCES_DU_LIEN: Record<string, string> = { manuel: "Vérifié par Recours France", facture: "Vérifié par Recours France", "mentions-legales": "Mentions du site", bodacc: "BODACC", wikidata: "Wikidata, à confirmer", osm: "OpenStreetMap, à confirmer", import: "Rapprochement automatique, à confirmer", robot: "Rapprochement automatique, à confirmer" };

/** Qui tient le site depuis : la relation en cours sur le même domaine. */
function suivantDu(d: DonneesEntreprise, s: SiteLie) {
  const r = d.relations.find((x) => x.deType === "DOMAINE" && x.deCle === s.domaine && x.versCle !== d.e.siren && !x.au && x.etat === "CONFIRMEE" && ROLES_VENTE.has(x.role));
  return r ? societe(r.versCle, d.societes) : null;
}

const ROLES_JUSTICE: Record<string, string> = { demandeur: "a engagé la procédure", defendeur: "était attaquée", "défendeur": "était attaquée" };
/** Sans rôle ni issue connus, une décision n'est pas montrée : être citée n'est pas être condamnée. */
function decisionPublique(x: DonneesEntreprise["decisions"][number]): DecisionPublique[] {
  const role = ROLES_JUSTICE[x.role.toLowerCase()];
  if (!role || !x.solution) return [];
  return [{ le: versJour(x.date), juridiction: [x.juridiction, x.chambre].filter(Boolean).join(", "), objet: x.numero ? `n° ${x.numero}` : null, role, issue: x.solution, url: `https://www.courdecassation.fr/decision/${x.judilibreId}`, suites: null }];
}

const duRne = (d: DonneesEntreprise) => d.faitsDuRegistre.filter((f) => f.source === "RNE");
type Registre = { nomCommercial: string | null; activite: string | null; capitalVariable: boolean; immatriculation: { registre: string | null; le: Jour } | null; actes: ActeRne[]; vuLe: Jour | null; url: string | null };
function lireRegistre(faits: DonneesEntreprise["faitsDuRegistre"]): Registre {
  const de = new Map(faits.map((f) => [f.champ, f.valeur as unknown]));
  const texte = (champ: string) => { const v = de.get(champ); return typeof v === "string" && v.trim() ? v.trim() : null; };
  return {
    nomCommercial: texte("nom_commercial"), activite: texte("activite_declaree"), capitalVariable: de.get("capital_variable") === true,
    immatriculation: (de.get("immatriculation") as Registre["immatriculation"]) ?? null, actes: (de.get("actes") as ActeRne[] | undefined) ?? [],
    vuLe: faits.map((f) => versJour(f.verifieLe ?? f.collecteLe)).sort().at(-1) ?? null, url: faits[0]?.urlSource ?? null,
  };
}

const SIGNIFICATIVES = /dénomination|siège|dissolution|fusion|liquidation amiable|nom commercial/;

function composerChronologie(d: DonneesEntreprise, annonces: DonneesEntreprise["annonces"], anciens: DonneesEntreprise["anciensEvenements"], e: DonneesEntreprise["e"], successions: ContenuEntreprise["successions"], actes: ActeRne[]): Etape[] {
  const etapes: Etape[] = [];
  for (const a of annonces) {
    const c = a.contenu as ContenuAnnonce;
    // Les dépôts de comptes se lisent avec les comptes, année par année. Celui
    // dont l'annonce tait l'exercice n'y a pas sa place : il se lit ici.
    if ((a.famille === "dpc" && c.depot) || (a.famille === "collective" && !c.jugement)) continue;
    const publieeLe = versJour(a.datePublication)!;
    const vente = successions.find((s) => s.preuve.texte === preuveBodacc(a.id, null, null).texte);
    const texte = vente
      ? `${vente.sens === "cede" ? "Vendu à" : "Racheté à"} ${nommer(vente.societe, "une autre société")}${vente.objet ? ` : ${vente.objet}` : ""}`
      : a.famille === "modification" ? (c.texte ? maj(c.texte) : null)
      : a.famille === "vente" ? [c.vente?.enseigne, c.vente?.commune ? communeEnTitre(c.vente.commune) : null].filter(Boolean).join(", ") || null
      : a.famille === "collective" ? a.tribunal
      : a.famille === "dpc" ? "Exercice non précisé par l’annonce" : null;
    etapes.push({
      le: versJour(a.dateEffet) ?? c.jugement?.date ?? publieeLe, famille: a.famille, titre: a.famille === "collective" ? maj(c.jugement!.nature) : (LIBELLES_FAMILLE_BODACC[a.famille] ?? c.titre), texte,
      preuve: preuveBodacc(a.id, a.url, publieeLe), significative: JURIDIQUE.has(a.famille) || (a.famille === "modification" && SIGNIFICATIVES.test(c.texte ?? "")),
    });
  }
  for (const x of anciens) {
    if (x.categorie === "dpc" || x.categorie === "depot") continue;
    const texte = texteAncien(x);
    etapes.push({ le: versJour(x.date)!, famille: x.categorie ?? "divers", titre: x.titre, texte: texte ? maj(texte) : null, preuve: { source: x.source === "RNE" ? "Registre national des entreprises" : "BODACC", texte: x.reference, url: x.urlSource, le: versJour(x.date), vuLe: null }, significative: JURIDIQUE.has(x.categorie ?? "") || SIGNIFICATIVES.test(texte ?? "") });
  }
  // Le registre et le BODACC annoncent souvent la même décision, à quelques
  // semaines près. Celle qui est déjà racontée ne l'est pas deux fois.
  for (const a of actes) {
    const nouvelles = a.nature.split(", ").filter((n) => !etapes.some((x) => (x.texte ?? "").toLowerCase().includes(n) && Math.abs(ecartJours(x.le, a.le)) <= 120));
    if (nouvelles.length) etapes.push({ le: a.le, famille: "registre", titre: "Acte déposé au registre", texte: maj(nouvelles.join(", ")), preuve: { source: "Registre national des entreprises", texte: `Dépôt ${a.id}`, url: `https://data.inpi.fr/entreprises/${e.siren}`, le: a.le, vuLe: null }, significative: false });
  }
  const insee = (le: Jour, titre: string, famille: string): Etape => ({ le, famille, titre, texte: null, preuve: { source: "Sirene (Insee)", texte: "Unité légale", url: "https://www.sirene.fr/", le, vuLe: null }, significative: false });
  const creation = versJour(e.dateImmatriculation);
  const fin = versJour(e.dateCessation);
  if (creation) etapes.push(insee(creation, "Création de l’entreprise", "sirene"));
  if (fin && e.etatAdministratif !== "ACTIVE") etapes.push({ ...insee(fin, "Cessation d’activité", "sirene"), significative: true });
  return etapes.filter((x, i, t) => t.findIndex((y) => y.le === x.le && y.titre === x.titre && y.texte === x.texte) === i)
    .sort((a, b) => b.le.localeCompare(a.le) || a.titre.localeCompare(b.titre)).slice(0, 40);
}

/** Deux ou trois faits que cette société est seule à pouvoir afficher. */
function reponseImmediate(c: ContenuEntreprise, aujourdhui: Jour): FaitCourt[] {
  const faits: FaitCourt[] = [];
  const dire = (cle: string, texte: string, preuve: Preuve | null) => faits.push({ cle, texte, preuve });
  const enLigne = c.sites.filter((s) => !s.au && s.prouve);
  if (enLigne.length) {
    const noms = enLigne.slice(0, 3).map((s) => s.domaine);
    const vend = vendAuxParticuliers(c.famille);
    dire(vend ? "site" : "editeur", `${c.nom} ${vend ? "vend sur" : "publie"} ${liste(noms)}${enLigne.length > 3 ? ` et ${enLigne.length - 3} autre${enLigne.length > 4 ? "s" : ""} site${enLigne.length > 4 ? "s" : ""}` : ""} : ${enLigne.length > 1 ? "ces sites affichent" : "ce site affiche"} son numéro SIREN.`, enLigne[0].preuve);
  }
  const ancien = ancienNomUtile(c, aujourdhui);
  if (ancien) dire("ancien-nom", `${c.nom} s’appelait ${ancien.nom} jusqu’au ${jourLong(ancien.jusquAu)}. C’est la même société, avec le même SIREN.`, { source: "Sirene (Insee)", texte: "Historique de l’unité légale", url: "https://www.sirene.fr/", le: ancien.jusquAu, vuLe: null });
  const d = c.dossiers;
  if (d.total) dire("dossiers", `${d.total} dossier${d.total > 1 ? "s" : ""} public${d.total > 1 ? "s" : ""} sur Recours France${d.resolus ? `, dont ${d.resolus} résolu${d.resolus > 1 ? "s" : ""} selon ${d.resolus > 1 ? "les clients" : "le client"}` : ""}.`, null);
  const f = c.finances;
  if (f?.dernierChiffre && recente(f, aujourdhui)) dire("comptes", f.phrases[0], { source: f.dernierChiffre.sourceMontants === "INPI" ? "Comptes annuels, INPI" : "Comptes annuels", texte: `Exercice ${nomExercice(f.dernierChiffre)}`, url: f.dernierChiffre.depotUrl, le: f.dernierChiffre.publicationLe, vuLe: f.dernierChiffre.montantsLe });
  else if (f?.dernier) {
    const etat = etatExercice(f.dernier);
    if (etat && f.dernier.publicationLe) dire("depot", `${etat}.`, { source: "BODACC", texte: `Annonce parue le ${jourLong(f.dernier.publicationLe)}`, url: f.dernier.depotUrl, le: f.dernier.publicationLe, vuLe: null });
  }
  const valides = c.qualifications.filter((q) => q.au >= aujourdhui);
  if (valides.length) {
    const domaines = [...new Set(valides.map((q) => min(q.domaine)))];
    dire("rge", `Qualifiée RGE pour ${liste(domaines.slice(0, 2))}${domaines.length > 2 ? ` et ${domaines.length - 2} autre${domaines.length > 3 ? "s" : ""} domaine${domaines.length > 3 ? "s" : ""}` : ""}, jusqu’au ${jourLong(valides.map((q) => q.au).sort()[0])} au moins.`, { source: "ADEME, liste des entreprises RGE", texte: valides[0].organisme, url: valides[0].url, le: valides[0].du, vuLe: null });
  }
  const i = c.identite;
  if (faits.length < 3 && c.etablissements.ouverts > 1) dire("etablissements", `${c.etablissements.ouverts} établissements ouverts en France${i.commune ? `, avec un siège ${aCommune(i.commune)}` : ""}.`, { source: "Sirene (Insee)", texte: "Établissements actifs", url: "https://www.sirene.fr/", le: null, vuLe: i.etatVuLe });
  if (faits.length < 3 && i.creeeLe) {
    // Fermée sans date connue : sa durée de vie est inconnue, elle ne se compte pas jusqu'à aujourd'hui.
    const ans = i.cesseeLe ? Math.floor(ecartJours(i.creeeLe, i.cesseeLe) / 365.25) : 0;
    const depuis = i.active ? `existe depuis ${annee(i.creeeLe)}` : !i.cesseeLe ? `a été créée en ${annee(i.creeeLe)}` : `a existé ${ans < 1 ? "moins d’un an" : `${ans} an${ans > 1 ? "s" : ""}`}`;
    dire("anciennete", `${c.nom} ${depuis}${i.activite ? ` et ${i.active ? "déclare" : "déclarait"} l’activité « ${min(i.activite)} »` : ""}${i.commune && c.etablissements.ouverts <= 1 ? `, ${aCommune(i.commune)}` : ""}.`, { source: "Sirene (Insee)", texte: "Unité légale", url: "https://www.sirene.fr/", le: i.creeeLe, vuLe: i.etatVuLe });
  }
  return faits.slice(0, 3);
}

export const recente = (f: SyntheseFinances, aujourdhui: Jour): boolean => f.dernierChiffre !== null && ecartJours(f.dernierChiffre.cloture, aujourdhui) <= FRAICHEUR_COMPTES_JOURS;

/**
 * L'ancien nom que porte encore une facture à réclamer.
 *
 * Cinq ans, le délai pour agir : plus loin, ce n'est plus que de l'histoire. Et
 * seulement chez un professionnel qui vend à des particuliers.
 */
export function ancienNomUtile(c: ContenuEntreprise, aujourdhui: Jour): { nom: string; jusquAu: Jour } | null {
  const a = c.anciensNoms[0];
  return a?.jusquAu && vendAuxParticuliers(c.famille) && ecartJours(a.jusquAu, aujourdhui) <= ANCIEN_NOM_UTILE_ANS * 365 ? { nom: a.nom, jusquAu: a.jusquAu } : null;
}

/** Des questions auxquelles cette fiche répond vraiment. Aucune si elle n'a rien de propre à dire. */
function questionsResolues(c: ContenuEntreprise, aujourdhui: Jour): Question[] {
  const q: Question[] = [];
  const siren = formatSiren(c.identite.siren);
  const site = c.sites.find((s) => s.prouve && !s.au);
  if (site && vendAuxParticuliers(c.famille)) q.push({ question: `Qui vend sur ${site.domaine} ?`, reponse: `${c.raisonSociale ?? c.nom}, SIREN ${siren}. Le site l’indique lui-même. Si votre facture porte un autre numéro, le vendeur est quelqu’un d’autre.` });
  if (c.raisonSociale) q.push({ question: `${c.nom} et ${c.raisonSociale}, est-ce la même entreprise ?`, reponse: `Oui : ${c.nom} est le nom commercial, ${c.raisonSociale} le nom officiel de la société. C’est ce second nom, avec le SIREN ${siren}, qui doit figurer sur un courrier recommandé.` });
  const ancien = ancienNomUtile(c, aujourdhui);
  if (ancien) q.push({ question: `Ma facture est au nom ${de(ancien.nom)} : à qui écrire ?`, reponse: `À ${c.raisonSociale ?? c.nom}. La société a changé de nom le ${jourLong(ancien.jusquAu)}, pas de numéro : vérifiez que le SIREN ${siren} figure sur la facture, et rappelez l’ancien nom dans votre courrier.` });
  const partenaire = c.services.find((s) => s.facturePar === "partenaire");
  if (partenaire) q.push({ question: `Le ${partenaire.service} s’est mal passé : est-ce à ${c.nom} de répondre ?`, reponse: `D’après les conditions publiées sur ${partenaire.domaine}, ce service est facturé par le partenaire qui le réalise. Écrivez d’abord à l’entreprise dont le nom figure sur la facture du ${partenaire.service}.` });
  const p = c.procedures.find((x) => x.enCours && !x.sansNouvelle && x.declarationAvant && x.declarationAvant >= aujourdhui);
  if (p) q.push({ question: `Jusqu’à quand peut-on déclarer une créance contre ${c.nom} ?`, reponse: `Jusqu’au ${jourLong(p.declarationAvant)} : deux mois après la parution de l’annonce au BODACC.` });
  const f = c.finances;
  if (f?.dernier && !f.dernierChiffre && f.dernier.publicationLe) q.push({ question: `${c.nom} publie-t-elle ses comptes ?`, reponse: `${etatExercice(f.dernier)}. L’annonce est parue le ${jourLong(f.dernier.publicationLe)}.` });
  return q.slice(0, 3);
}

function sourcesCitees(c: ContenuEntreprise, d: DonneesEntreprise): SourceCitee[] {
  const lot = (...noms: string[]): Jour | null => noms.map((n) => versJour(d.sourcesLe.get(n))).filter((x): x is Jour => x !== null).sort().at(-1) ?? null;
  const sources: SourceCitee[] = [{ nom: "Sirene (Insee)", objet: `identité, activité, établissements${c.anciensNoms.length ? ", anciens noms" : ""}`, url: "https://www.sirene.fr/", vuLe: c.identite.etatVuLe }];
  if (d.annonces.length || d.anciensEvenements.some((x) => x.source === "BODACC")) sources.push({ nom: "BODACC (DILA)", objet: "annonces légales, dépôts de comptes", url: "https://www.bodacc.fr/", vuLe: lot("bodacc") ?? versJour(d.e.syncBodacc) });
  if (duRne(d).length) sources.push({ nom: "Registre national des entreprises (INPI)", objet: "activité déclarée, capital, actes déposés", url: `https://data.inpi.fr/entreprises/${c.identite.siren}`, vuLe: lireRegistre(duRne(d)).vuLe });
  if (c.finances?.dernierChiffre) sources.push({ nom: "Comptes annuels (INPI)", objet: "montants des exercices publiés", url: `https://data.inpi.fr/entreprises/${c.identite.siren}`, vuLe: c.finances.dernierChiffre.montantsLe });
  const parSite = new Map<string, Jour | null>();
  for (const x of c.contacts) parSite.set(x.domaine, [parSite.get(x.domaine) ?? "", x.verifieLe].sort().at(-1)!);
  for (const s of c.sites) if (s.prouve && !s.au && !parSite.has(s.domaine)) parSite.set(s.domaine, s.preuve.vuLe);
  for (const [domaine, vuLe] of [...parSite].slice(0, 5)) sources.push({ nom: `Site ${domaine}`, objet: "mentions légales, contacts, conditions", url: `https://${domaine}/`, vuLe });
  if (c.qualifications.length) sources.push({ nom: "ADEME, liste RGE", objet: "qualifications et dates", url: "https://france-renov.gouv.fr/annuaire-rge", vuLe: lot("rge") });
  if (c.rappels.length) sources.push({ nom: "RappelConso", objet: "produits rappelés", url: "https://rappel.conso.gouv.fr/", vuLe: lot("rappelconso") });
  if (c.decisions.length) sources.push({ nom: "Cour de cassation (Judilibre)", objet: "décisions de justice", url: "https://www.courdecassation.fr/recherche-judilibre", vuLe: d.decisions[0] ? versJour(d.decisions[0].collecteLe) : null });
  if (c.sanctions.length) sources.push({ nom: "Autorités administratives", objet: "décisions publiées", url: null, vuLe: d.sanctions[0] ? versJour(d.sanctions[0].verifieLe) : null });
  return sources;
}

/** Un titre ne promet que ce que la page contient. */
export function titrer(c: ContenuEntreprise): { titre: string; description: string } {
  const court = c.nom.length > 48 ? `${c.nom.slice(0, 47).trimEnd()}…` : c.nom;
  const ou = c.identite.commune && !c.nom.toLowerCase().includes(c.identite.commune.toLowerCase()) ? ` ${aCommune(c.identite.commune)}` : "";
  const homonyme = c.homonymes.length ? ` (SIREN ${formatSiren(c.identite.siren)})` : "";
  const f = c.finances;
  const chiffre = f?.dernierChiffre ?? null;
  const cessee = !c.identite.active;
  const ouverte = c.procedures.find((p) => p.enCours && !p.sansNouvelle);
  const contact = !c.relais && c.contacts.some((x) => ["FORMULAIRE", "EMAIL", "TELEPHONE", "ESPACE_CLIENT"].includes(x.type));
  const suite = cessee ? "entreprise fermée, historique et recours"
    : ouverte ? "situation, démarches et interlocuteur"
    : contact && !c.contactsPortesParBoutique ? "contact, réclamation et identité"
    : c.reponse[0]?.cle === "ancien-nom" ? `anciennement ${couper(c.anciensNoms[0].nom, 40)}`
    : chiffre ? `activité et comptes ${annee(chiffre.cloture)}`
    : c.qualifications.length ? "qualifications RGE et identité"
    : "identité et démarches";
  const morceaux = [
    c.reponse[0]?.texte,
    cessee ? `Fermée${c.identite.cesseeLe ? ` depuis le ${jourLong(c.identite.cesseeLe)}` : ""}.` : ouverte ? `${maj(ouverte.libelle)}.` : null,
    chiffre && c.reponse[0]?.cle !== "comptes" ? `Comptes ${annee(chiffre.cloture)}${typeof chiffre.valeurs.chiffreAffaires === "number" ? ` : ${euros(chiffre.valeurs.chiffreAffaires)} de ventes` : ""}.` : null,
    contact ? "Contact relevé sur son site et daté." : null,
    `SIREN ${formatSiren(c.identite.siren)}.`,
  ].filter((x): x is string => Boolean(x));
  return { titre: `${court}${ou}${homonyme} – ${suite}`, description: couper(morceaux.join(" "), 300) };
}
export const couper = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, s.lastIndexOf(" ", max - 1))}…`);
export const sansClientele = (c: ContenuEntreprise): boolean => !vendAuxParticuliers(c.famille);
