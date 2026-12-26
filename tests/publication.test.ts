/** Ce qu'une fiche dit, et le droit qu'elle a d'aller sur Google. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { composerBoutique } from "../src/lib/publication/composer-boutique";
import { composerEntreprise } from "../src/lib/publication/composer-entreprise";
import { deciderPublication, SURSIS_BASCULE_JOURS, SURSIS_COLLECTE_JOURS, type Contexte, type Decision, type Precedente } from "../src/lib/publication/decider";
import type { ContenuBoutique, ContenuEntreprise, FicheComposee } from "../src/lib/publication/types";
import { MAINTENANT, SIREN, annonce, boutique, canal, dossier, entreprise, exercice, fait, j, relation, societe } from "./aide/fiches";

const SERVICES: Contexte = { politique: "services", maintenant: MAINTENANT };
const ORIGINE: Contexte = { politique: "origine", maintenant: MAINTENANT };
const fiche = (...a: Parameters<typeof entreprise>) => composerEntreprise(entreprise(...a), MAINTENANT);
const magasin = (...a: Parameters<typeof boutique>) => composerBoutique(boutique(...a), MAINTENANT);
const E = (f: FicheComposee) => f.contenu as ContenuEntreprise;
const B = (f: FicheComposee) => f.contenu as ContenuBoutique;
const avant = (d: Decision, f: FicheComposee, plus: Partial<Precedente> = {}): Precedente => ({ etat: d.etat as Precedente["etat"], numero: d.version, empreinte: f.empreinte, modifieeLe: d.modifieeLe, politique: d.politique, sursisJusquau: d.sursisJusquau, sourcesDecisives: d.sourcesDecisives, ...plus });
const plusTard = (jours: number): Date => new Date(MAINTENANT.getTime() + jours * 86_400_000);
const DOMAINE = "atelier-du-port.fr";

// ── Le tableau de la section 7 ───────────────────────────────────────────────

test("nom, SIREN et adresse seuls : consultable, à compléter, hors du plan, jamais une erreur", () => {
  const d = deciderPublication(fiche(), SERVICES);
  assert.equal(d.statutHttp, 200);
  assert.equal(d.etat, "CONSULTABLE");
  assert.deepEqual(d.robots, { index: false, follow: true });
  assert.equal(d.dansPlan, false);
  assert.equal(d.dansAnnuaire, false);
  assert.equal(d.aEnrichir, true);
  assert.deepEqual(d.motifs, ["aucun-service"]);
});

test("sans avis ni comptes, un contact vérifié suffit ; l’adresse préférée est absolue et la sienne", () => {
  const f = fiche({ canaux: [canal(DOMAINE)] });
  const d = deciderPublication(f, SERVICES);
  assert.equal(d.etat, "INDEXABLE");
  assert.deepEqual(d.motifs, ["service:parcours_verifie"]);
  assert.match(d.urlPreferee!, /^https?:\/\/.+\/entreprises\/atelier-du-port-001000009$/);
  assert.deepEqual([d.dansAnnuaire, d.dansPlan, d.robots.index, d.version], [true, true, true, 1]);
});

test("un contact périmé ne rend plus service", () => {
  assert.equal(deciderPublication(fiche({ canaux: [canal(DOMAINE, { echeanceLe: j("2026-12-01") })] }), SERVICES).etat, "CONSULTABLE");
});

test("une longue fiche sans service reste à compléter : un champ rempli ne suffit pas", () => {
  const f = fiche({ homonymes: [{ siren: "001000017", denomination: "ATELIER DU PORT", commune: "NICE", slug: "x", active: true }] }, { capital: 10000 as never, sigle: "ADP", numeroTva: "FR00001000009" });
  assert.equal(deciderPublication(f, SERVICES).etat, "CONSULTABLE");
  // Un seul dépôt de comptes sans montant n'est pas une analyse.
  const depot = fiche({ exercices: [exercice("2025-12-31", {}, { publicationLe: j("2026-06-28"), depotReference: "C-20260121-801" })] });
  assert.equal(deciderPublication(depot, SERVICES).etat, "CONSULTABLE");
});

test("ancienne adresse : renvoi définitif et direct vers la bonne", () => {
  const d = deciderPublication(fiche({ canaux: [canal(DOMAINE)] }), { ...SERVICES, demande: `/entreprises/ancien-nom-${SIREN}` });
  assert.deepEqual([d.etat, d.statutHttp, d.dansPlan], ["DEPLACEE", 308, false]);
  assert.match(d.urlPreferee!, /atelier-du-port-001000009$/);
});

test("numéro inconnu : vraie erreur 404 ; base injoignable : 503 et un délai pour revenir", () => {
  const absente = deciderPublication(null, SERVICES);
  assert.deepEqual([absente.statutHttp, absente.urlPreferee], [404, null]);
  const panne = deciderPublication(null, { ...SERVICES, indisponible: true });
  assert.deepEqual([panne.etat, panne.statutHttp, panne.reessayerDansS], ["INDISPONIBLE", 503, 120]);
});

test("un retrait passe avant tout, sans sursis, quelle que soit la règle", () => {
  const complete = fiche({ canaux: [canal(DOMAINE)] });
  const d = deciderPublication(complete, SERVICES);
  for (const c of [SERVICES, ORIGINE]) {
    const r = deciderPublication({ ...complete, retiree: true }, { ...c, precedente: avant(d, complete) });
    assert.deepEqual([r.etat, r.statutHttp, r.dansPlan, r.dansAnnuaire, r.sursisJusquau], ["RETIREE", 404, false, false, null]);
  }
});

// ── Ne pas osciller ──────────────────────────────────────────────────────────

test("une collecte manquée laisse 45 jours avant de sortir, puis la fiche sort et revient seule", () => {
  const complete = fiche({ canaux: [canal(DOMAINE)] });
  const p1 = avant(deciderPublication(complete, SERVICES), complete);
  const vide = fiche();
  const d2 = deciderPublication(vide, { ...SERVICES, precedente: p1 });
  assert.equal(d2.etat, "INDEXABLE");
  assert.deepEqual(d2.motifs, ["sursis", "aucun-service"]);
  assert.equal(d2.sursisJusquau!.getTime(), plusTard(SURSIS_COLLECTE_JOURS).getTime());
  // Le sursis ne se renouvelle pas à chaque passage.
  const p2 = avant(d2, vide);
  const d3 = deciderPublication(vide, { ...SERVICES, maintenant: plusTard(20), precedente: p2 });
  assert.equal(d3.sursisJusquau!.getTime(), d2.sursisJusquau!.getTime());
  const d4 = deciderPublication(vide, { ...SERVICES, maintenant: plusTard(46), precedente: avant(d3, vide) });
  assert.equal(d4.etat, "CONSULTABLE");
  // Le contact est retrouvé : la fiche redevient proposée sans intervention.
  const d5 = deciderPublication(complete, { ...SERVICES, maintenant: plusTard(50), precedente: avant(d4, vide) });
  assert.deepEqual([d5.etat, d5.sursisJusquau], ["INDEXABLE", null]);
});

test("une source en panne ne fait sortir personne, même après le sursis", () => {
  const complete = fiche({ canaux: [canal(DOMAINE)] });
  const p = avant(deciderPublication(complete, SERVICES), complete);
  assert.deepEqual(p.sourcesDecisives, ["SITE"]);
  const d = deciderPublication(fiche(), { ...SERVICES, maintenant: plusTard(200), precedente: { ...p, sursisJusquau: plusTard(45) }, sourcesEnPanne: new Set(["SITE"]) });
  assert.equal(d.etat, "INDEXABLE");
  assert.equal(d.motifs[0], "source-en-panne");
  // Une autre source en panne n'excuse pas celle-ci.
  assert.equal(deciderPublication(fiche(), { ...SERVICES, maintenant: plusTard(200), precedente: { ...p, sursisJusquau: plusTard(45) }, sourcesEnPanne: new Set(["INPI"]) }).etat, "CONSULTABLE");
});

test("une fermeture établie s’applique tout de suite, une société fermée garde un historique utile", () => {
  const complete = fiche({ canaux: [canal(DOMAINE)] });
  const p = avant(deciderPublication(complete, SERVICES), complete);
  const fermee = fiche({ canaux: [canal(DOMAINE)] }, { etatAdministratif: "CESSEE", dateCessation: j("2026-11-30") });
  const d = deciderPublication(fermee, { ...SERVICES, precedente: p });
  assert.deepEqual([d.etat, d.motifs[0], E(fermee).contacts.length], ["CONSULTABLE", "cessee", 0]);
  const reprise = fiche({ societes: new Map([["001000017", societe("001000017", { denomination: "GARAGE DE LA RADE" })]]), relations: [relation("001000017", SIREN, { deType: "ENTREPRISE", role: "SUCCESSEUR", perimetre: "Atelier du Port, Aubagne", du: j("2026-09-01"), source: "BODACC", sourceRef: "A-20260180-44" })] }, { etatAdministratif: "CESSEE", dateCessation: j("2026-11-30") });
  const h = deciderPublication(reprise, { ...SERVICES, precedente: p });
  assert.deepEqual([h.etat, h.motifs], ["INDEXABLE", ["service:identite_historique"]]);
  assert.match(E(reprise).evenement!.texte, /repris par GARAGE DE LA RADE/);
});

test("au changement de règle, une fiche déjà sur Google garde sa place 180 jours", () => {
  const f = fiche({ anciensComptes: [] });
  const legacy = { ...f, origine: { ...f.origine, comptes: 1 } };
  const o = deciderPublication(legacy, ORIGINE);
  assert.deepEqual([o.etat, o.motifs[0]], ["INDEXABLE", "regle-origine"]);
  const s = deciderPublication(legacy, { ...SERVICES, precedente: avant(o, legacy) });
  assert.deepEqual([s.etat, s.motifs[0], s.sursisJusquau!.getTime()], ["INDEXABLE", "sursis", plusTard(SURSIS_BASCULE_JOURS).getTime()]);
  // Sans version précédente, la première construction hérite de l'ancienne règle.
  assert.equal(deciderPublication(legacy, { ...SERVICES, heriter: true }).etat, "INDEXABLE");
  assert.equal(deciderPublication(legacy, SERVICES).etat, "CONSULTABLE");
});

test("un siège à l’étranger, sans commune française, n’exclut pas une fiche qui rend service", () => {
  const champs = { adresseSiege: "HOLLYHILL INDUSTRIAL ESTATE", codePostal: null, commune: "CORK (IRLANDE)", communeSlug: null, departement: null };
  const f = fiche({ canaux: [canal(DOMAINE)] }, champs);
  assert.deepEqual([deciderPublication(f, SERVICES).etat, E(f).identite.adresse], ["INDEXABLE", "HOLLYHILL INDUSTRIAL ESTATE, CORK (IRLANDE)"]);
  assert.match(E(f).titre + E(f).description, /Cork \(Irlande\)/);
  // Une ville perdue de vue ne fait pas sortir d'un coup une fiche déjà sur Google.
  const sansVille = fiche({}, { commune: null, communeSlug: null, departement: null, codePostal: null, adresseSiege: null });
  const legacy = { ...sansVille, origine: { ...sansVille.origine, comptes: 1 } };
  const d = deciderPublication(legacy, { ...SERVICES, precedente: avant(deciderPublication(legacy, ORIGINE), legacy) });
  assert.deepEqual([d.etat, d.motifs[0]], ["INDEXABLE", "sursis"]);
});

test("la règle d’origine ne s’élargit pas avec les nouvelles données", () => {
  const riche = fiche({ canaux: [canal(DOMAINE)], exercices: ["2023", "2024", "2025"].map((a) => exercice(`${a}-12-31`, { chiffreAffaires: 1_000_000 })) });
  assert.equal(deciderPublication(riche, ORIGINE).etat, "CONSULTABLE");
  assert.equal(deciderPublication(riche, SERVICES).etat, "INDEXABLE");
});

// ── La version et la date ────────────────────────────────────────────────────

test("revérifier sans rien changer garde la version et la date de modification", () => {
  const f1 = fiche({ canaux: [canal(DOMAINE)] });
  const d1 = deciderPublication(f1, SERVICES);
  const f2 = composerEntreprise(entreprise({ canaux: [canal(DOMAINE, { verifieLe: j("2027-01-05"), echeanceLe: j("2027-05-05") })] }, { sireneTraiteLe: j("2027-01-04") }), new Date("2027-01-06T08:00:00Z"));
  assert.equal(f2.empreinte, f1.empreinte);
  const d2 = deciderPublication(f2, { ...SERVICES, maintenant: new Date("2027-01-06T08:00:00Z"), precedente: avant(d1, f1) });
  assert.deepEqual([d2.version, d2.modifieeLe.getTime()], [1, MAINTENANT.getTime()]);
  const f3 = fiche({ canaux: [canal(DOMAINE, { valeur: `https://${DOMAINE}/sav` })] });
  const d3 = deciderPublication(f3, { ...SERVICES, maintenant: plusTard(30), precedente: avant(d2, f2) });
  assert.deepEqual([d3.version, d3.modifieeLe.getTime()], [2, plusTard(30).getTime()]);
});

test("mêmes données, même jour, même fiche", () => {
  const donnees = () => entreprise({ canaux: [canal(DOMAINE), canal(DOMAINE, { id: "c2", type: "EMAIL", valeur: "sav@atelier-du-port.fr" })], dossiers: [] });
  assert.deepEqual(composerEntreprise(donnees(), MAINTENANT), composerEntreprise(donnees(), MAINTENANT));
});

// ── Société et boutique : deux pages, deux réponses ──────────────────────────

test("le même contact ne justifie pas deux pages : il est servi par la boutique", () => {
  const liee = { relations: [relation(DOMAINE, SIREN)], canaux: [canal(DOMAINE)], boutiques: new Map([[DOMAINE, { slug: "atelier-du-port-fr", domaine: DOMAINE }]]) };
  const s = fiche(liee);
  assert.equal(E(s).contactsPortesParBoutique, true);
  const d = deciderPublication(s, SERVICES);
  assert.deepEqual([d.etat, d.motifs], ["CONSULTABLE", ["reponse-sur-la-boutique"]]);
  const b = magasin({ relations: [relation(DOMAINE, SIREN)], canaux: [canal(DOMAINE)], societes: new Map([[SIREN, societe(SIREN, { denomination: "ATELIER DU PORT", commune: "AUBAGNE" })]]) });
  assert.deepEqual(deciderPublication(b, SERVICES).services, ["parcours_verifie", "vendeur_distingue"]);
  // Une société dont le nom n'est pas celui du site répond, elle, à une autre question.
  const holding = fiche(liee, { denomination: "SOFIPARTS 13", enseigne: null });
  assert.deepEqual(deciderPublication(holding, SERVICES).motifs, ["service:vendeur_distingue"]);
  assert.match(E(holding).questions[0].reponse, /SOFIPARTS 13, SIREN 001 000 009/);
});

test("un rapprochement automatique n’est pas une preuve de vendeur", () => {
  const pistes = magasin({ societes: new Map([[SIREN, societe(SIREN)]]) }, { entreprise: entreprise().e as never, entrepriseId: "e1", rattachementSource: "wikidata" });
  assert.equal(B(pistes).vendeur?.prouve, false);
  assert.match(B(pistes).reponse[0].texte, /serait exploité par.+vérifiez le SIREN/i);
  assert.equal(deciderPublication(pistes, SERVICES).etat, "CONSULTABLE");
  const humaine = magasin({ societes: new Map([[SIREN, societe(SIREN)]]) }, { entreprise: entreprise().e as never, entrepriseId: "e1", rattachementSource: "facture" });
  assert.deepEqual(deciderPublication(humaine, SERVICES).services, ["vendeur_distingue"]);
  // Le métier d'une société supposée ne choisit ni le rayon, ni la démarche.
  const salon = (rattachementSource: string, plus = {}) => B(magasin({ societes: new Map([[SIREN, societe(SIREN)]]) }, { entreprise: { ...entreprise().e, naf: "96.02A", secteur: "sante-bienetre", ...plus } as never, entrepriseId: "e1", rattachementSource }));
  assert.deepEqual([salon("wikidata").secteur, salon("wikidata").famille], ["vente-distance", "vente-en-ligne"]);
  assert.equal(salon("facture").secteur, "sante-bienetre");
  // Une piste vers une commune suffit en revanche à ne pas présenter son site comme une boutique.
  assert.equal(salon("wikidata", { categorieJuridique: "7210", naf: "84.11Z", secteur: "autre" }).commerce, false);
});

test("changement d’exploitant : deux périodes, l’interlocuteur dépend de la date d’achat", () => {
  const nouveau = "001000017";
  const societes = new Map([[SIREN, societe(SIREN, { denomination: "ATELIER DU PORT" })], [nouveau, societe(nouveau, { denomination: "NOUVEL EXPLOITANT" })]]);
  const b = magasin({ relations: [relation(DOMAINE, SIREN, { au: j("2026-08-31") }), relation(DOMAINE, nouveau, { du: j("2026-09-01"), collecteLe: j("2026-09-02") })], societes });
  const c = B(b);
  assert.equal(c.vendeur?.nom, "NOUVEL EXPLOITANT");
  assert.deepEqual(c.precedents.map((p) => [p.nom, p.au]), [["ATELIER DU PORT", "2026-08-31"]]);
  assert.equal(c.evenement?.cle, "exploitant");
  assert.match(c.evenement!.consequence, /date de votre achat/);
  assert.match(c.evenement!.texte, /que le site citait encore le 31 août 2026/, "sans acte publié, on sait seulement jusqu’à quand le site la nommait");
  assert.deepEqual(deciderPublication(b, SERVICES).services, ["vendeur_distingue", "identite_historique"]);

  // La vente du fonds est publiée : la date est celle de l'acte, et la preuve son annonce.
  const publiee = B(magasin({ societes, relations: [relation(DOMAINE, SIREN, { au: j("2026-09-01") }), relation(DOMAINE, nouveau, { du: j("2026-09-01"), collecteLe: j("2026-09-20") })],
    cessions: [{ de: SIREN, a: nouveau, le: j("2026-09-01"), annonce: "A-20260915-77", url: "https://www.bodacc.fr/77", publieeLe: j("2026-09-15") }] }));
  assert.match(publiee.evenement!.texte, /NOUVEL EXPLOITANT vend sur .* depuis le 1er septembre 2026\. Avant cette date, c’était ATELIER DU PORT\./);
  assert.deepEqual([publiee.evenement!.le, publiee.evenement!.preuve.source, publiee.evenement!.preuve.url], ["2026-09-01", "BODACC", "https://www.bodacc.fr/77"]);
});

test("un vendeur cité que rien ne confirme encore : ni lui, ni l’éditeur du site n’est désigné", () => {
  const cite = "001000017";
  const societes = new Map([[SIREN, societe(SIREN, { denomination: "ATELIER DU PORT" })], [cite, societe(cite, { denomination: "VENDEUR CITE" })]]);
  const attend = (relations: ReturnType<typeof relation>[], rattachementSource = "mentions-legales") => B(magasin({ relations, societes }, { entreprise: entreprise().e as never, entrepriseId: "e1", rattachementSource }));
  const pas = (c: ReturnType<typeof attend>) => [c.vendeur?.siren ?? null, c.choix.length, c.precedents.length, c.evenement];
  assert.deepEqual(pas(attend([relation(DOMAINE, SIREN, { role: "EDITEUR" }), relation(DOMAINE, cite, { role: "VENDEUR", etat: "PROBABLE" })])), [null, 0, 0, null]);
  // Le même numéro n'est jamais son propre successeur, quoi que dise le lien d'origine.
  assert.deepEqual(pas(attend([relation(DOMAINE, SIREN, { au: j("2026-11-09") })], "manuel")), [SIREN, 0, 0, null]);
  assert.deepEqual(pas(attend([relation(DOMAINE, SIREN, { au: j("2026-11-09") })], "en-doute")), [null, 0, 1, null]);
  // Un hébergeur ou un numéro refusé ne remettent rien en cause.
  assert.equal(attend([relation(DOMAINE, cite, { role: "HEBERGEUR" }), relation(DOMAINE, cite, { role: "VENDEUR", etat: "REFUSEE" })]).vendeur?.siren, SIREN);
  // Une piste contredite par le site ne se montre plus, même comme une piste.
  assert.equal(attend([relation(DOMAINE, cite, { role: "VENDEUR", etat: "A_CONTROLER" })], "wikidata").vendeur, null);
});

test("plusieurs vendeurs confirmés : un choix guidé, aucun gagnant désigné", () => {
  const b = magasin({ relations: [relation(DOMAINE, "001000017"), relation(DOMAINE, "001000025")], societes: new Map([["001000017", societe("001000017")], ["001000025", societe("001000025")]]) });
  assert.equal(B(b).vendeur, null);
  assert.equal(B(b).choix.length, 2);
  assert.match(B(b).questions[0].reponse, /SIREN écrit sur la facture/);
});

test("commune, lycée, association, SCI : jamais une boutique ni une fiche de vente", () => {
  const commune = fiche({ canaux: [canal(DOMAINE)] }, { categorieJuridique: "7210", naf: "84.11Z" });
  assert.deepEqual(deciderPublication(commune, SERVICES).motifs, ["sans-clientele"]);
  const sci = fiche({ canaux: [canal(DOMAINE)] }, { categorieJuridique: "6540", naf: "68.20B" });
  assert.equal(deciderPublication(sci, SERVICES).etat, "CONSULTABLE");
  const association = fiche({ canaux: [canal(DOMAINE)] }, { categorieJuridique: "9220", naf: "94.99Z" });
  assert.equal(deciderPublication(association, SERVICES).etat, "CONSULTABLE", "aucune vente aux particuliers");
  const lycee = magasin({ relations: [relation(DOMAINE, SIREN)], canaux: [canal(DOMAINE)], societes: new Map([[SIREN, societe(SIREN, { categorieJuridique: "7331" })]]) });
  const d = deciderPublication(lycee, SERVICES);
  assert.deepEqual([B(lycee).commerce, d.etat, d.motifs], [false, "CONSULTABLE", ["pas-une-boutique"]]);
  assert.equal(d.aEnrichir, false);
});

// ── Ce que la fiche affirme ──────────────────────────────────────────────────

test("dépôt annoncé sans montant : le dépôt est dit, l’absence jamais", () => {
  const f = fiche({ exercices: [exercice("2025-12-31", {}, { publicationLe: j("2026-06-28"), depotReference: "C-20260121-801", depotUrl: "https://www.bodacc.fr/x" })] });
  const c = E(f);
  const texte = JSON.stringify(c);
  assert.match(texte, /Dépôt confirmé pour l’exercice 2025, montants indisponibles/);
  assert.match(texte, /28 juin 2026/);
  assert.doesNotMatch(texte, /non déposé|aucun compte|n’a pas déposé|confidentiel/i);
});

test("zéro réel affiché, zéro absent jamais inventé", () => {
  const zero = E(fiche({ exercices: [exercice("2025-12-31", { chiffreAffaires: 0, resultatNet: -1200 })] }));
  assert.equal(zero.finances!.dernierChiffre!.valeurs.chiffreAffaires, 0);
  const vide = E(fiche());
  assert.equal(vide.finances, null);
  assert.equal(vide.dossiers.total, 0);
});

test("liquidation : le bon interlocuteur, et un délai seulement s’il court encore", () => {
  const procedure = (declarationAvant: string) => ({
    id: "p", siren: SIREN, premiereAnnonce: "A-20261110-12", phase: "LIQUIDATION", ouverteLe: j("2026-11-05"), tribunal: "Tribunal de commerce de Marseille", derniereEtapeLe: j("2026-11-05"), derniereAnnonce: "A-20261110-12", enCours: true, suiviComplet: true, declarationAvant: j(declarationAvant),
    professionnels: [{ role: "liquidateur", nom: "Me Rivière" }], etapes: [], majLe: j("2026-11-12"),
  }) as never;
  const c = E(fiche({ procedures: [procedure("2027-01-12")] }));
  assert.equal(c.evenement!.cle, "liquidation");
  assert.match(c.evenement!.consequence, /au liquidateur, Me Rivière.+avant le 12 janvier 2027/);
  assert.match(E(fiche({ procedures: [procedure("2026-12-01")] })).evenement!.consequence, /délai habituel de déclaration est passé/);
  assert.match(c.titre, /situation, démarches/);
  assert.doesNotMatch(c.titre, /liquidation|faillite|arnaque|avis/i);
});

test("une procédure ancienne sans suite connue reste dans l’historique, pas en tête de fiche", () => {
  const f = fiche({ procedures: [{ id: "p", siren: SIREN, premiereAnnonce: "A-20190110-12", phase: "REDRESSEMENT", ouverteLe: j("2019-01-05"), tribunal: null, derniereEtapeLe: j("2019-01-05"), derniereAnnonce: "A-20190110-12", enCours: true, suiviComplet: false, declarationAvant: null, professionnels: [], etapes: [], majLe: j("2026-11-12") } as never] });
  assert.equal(E(f).evenement, null);
  assert.equal(E(f).procedures[0].sansNouvelle, true);
  assert.equal(deciderPublication(f, SERVICES).etat, "CONSULTABLE");
});

test("être cité dans une décision n’est pas être condamné", () => {
  const decision = (role: string, solution: string | null) => ({ id: "d", judilibreId: "x1", entrepriseId: "e1", date: j("2024-03-01"), juridiction: "Cour de cassation", chambre: null, numero: "22-10.001", solution, role, collecteLe: j("2026-10-01") }) as never;
  assert.equal(E(fiche({ decisions: [decision("cite", "Rejet")] })).decisions.length, 0);
  assert.equal(E(fiche({ decisions: [decision("defendeur", null)] })).decisions.length, 0);
  assert.equal(E(fiche({ decisions: [decision("defendeur", "Cassation")] })).decisions.length, 1);
});

test("un particulier est nommé par son enseigne, sans homonymes ni adresse masquée", () => {
  const masquee = { ...entreprise().restrictions, adresse: true };
  const c = E(fiche({ restrictions: masquee }, { categorieJuridique: "1000", denomination: "MARTIN PAUL", enseigne: "Vélo Service", statutDiffusion: "P" }));
  assert.equal(c.nom, "Vélo Service");
  assert.equal(c.raisonSociale, null);
  assert.deepEqual([c.identite.adresse, c.identite.codePostal, c.identite.adresseMasquee], [null, null, true]);
  assert.doesNotMatch(JSON.stringify(c), /MARTIN|QUAI DES LICES|13400/);
});

test("une société retirée n’est plus nommée sur la fiche d’une autre", () => {
  const c = E(fiche({ societes: new Map([["001000017", societe("001000017", { denomination: "SECRET SARL", retiree: true })]]), relations: [relation("001000017", SIREN, { deType: "ENTREPRISE", role: "SUCCESSEUR", du: j("2026-09-01"), source: "BODACC", sourceRef: "A-20260180-44" })] }));
  assert.doesNotMatch(JSON.stringify(c), /SECRET|001000017/);
  assert.match(c.evenement!.texte, /vendu à une autre société/);
});

test("une correction humaine l’emporte sur l’import", () => {
  const f = fiche({ corrections: [{ ...fait(SIREN, "commune", "LA CIOTAT"), sujetType: "ENTREPRISE" } as never, { ...fait(SIREN, "siren", "999999999"), sujetType: "ENTREPRISE" } as never] });
  assert.equal(E(f).identite.commune, "La Ciotat");
  assert.equal(E(f).cle, SIREN, "un champ hors liste ne se corrige pas ainsi");
});

test("dossiers : essais et doublons comptés une fois, aucun taux sous vingt", () => {
  const meme = dossier("2026-11-02", { email: "a@dossier.invalid" });
  const c = E(fiche({ dossiers: [meme, { ...meme, reference: "RF-9" }, dossier("2026-10-01", { reponseDeclaree: true, reponseDeclareeLe: j("2026-10-09") })] }));
  assert.deepEqual([c.dossiers.total, c.dossiers.reponse30j, c.dossiers.motifs.length], [2, null, 0]);
  const vingt = Array.from({ length: 24 }, (_, i) => dossier("2026-09-10", i < 6 ? { reponseDeclaree: true, reponseDeclareeLe: j(i < 3 ? "2026-09-20" : "2026-11-20"), etatProfessionnel: "REPONSE_SANS_SOLUTION" } : {}));
  const d = E(fiche({ dossiers: vingt })).dossiers;
  assert.deepEqual(d.reponse30j, { pourcent: 13, sur: 24 }, "une réponse au bout de deux mois n’est pas une réponse sous trente jours");
  assert.equal(d.delaiReponse, null, "six délais ne font pas une médiane");
  // Un dossier de la semaine dernière n'a pas encore laissé trente jours pour répondre.
  assert.equal(E(fiche({ dossiers: [...vingt, dossier("2026-12-15")] })).dossiers.reponse30j!.sur, 24);
});

test("titre : l’année vient des comptes, jamais de la collecte ; le SIREN sépare les homonymes", () => {
  const f = E(fiche({ exercices: [exercice("2024-12-31", { chiffreAffaires: 1_250_000 })], homonymes: [{ siren: "001000017", denomination: "ATELIER DU PORT", commune: "NICE", slug: "x", active: true }] }));
  assert.match(f.titre, /SIREN 001 000 009.+comptes 2024/);
  assert.doesNotMatch(f.titre + f.description, /2026/);
  const b = B(magasin({ canaux: [canal(DOMAINE)] }));
  assert.match(b.titre, /service client et réclamation/);
  assert.doesNotMatch(b.titre, /retours/, "aucune règle de retour relevée");
});

test("une fiche se relit au premier jour où elle change toute seule", () => {
  const f = fiche({ canaux: [canal(DOMAINE, { echeanceLe: j("2027-02-10") })], dossiers: [dossier("2026-12-01")] });
  assert.equal(f.revoirLe, "2026-12-31");
  assert.equal(fiche({ canaux: [canal(DOMAINE, { echeanceLe: j("2027-02-10") })] }).revoirLe, "2027-02-10");
  assert.equal(fiche().revoirLe, null);
});

test("annonces : un dépôt se lit avec les comptes, un détail nominatif n’est jamais recopié", () => {
  const depot = annonce("C-20260121-801", "dpc", "2026-06-28", { depot: { cloture: "2025-12-31", confidentialite: "INCONNUE", mention: null, perimetres: ["SOCIAL"] } });
  const c = E(fiche({ annonces: [depot, annonce("B-20250101-5", "modification", "2025-01-02", { texte: "changement de dénomination" }), annonce("A-20240101-7", "creation", "2024-01-02")] }));
  assert.deepEqual(c.chronologie.map((x) => x.famille), ["modification", "creation", "sirene"]);
  assert.equal(c.chronologie[0].texte, "Changement de dénomination");
});

test("annonces : un dépôt dont l’exercice n’est pas dit se montre quand même, sans rien deviner", () => {
  const c = E(fiche({ annonces: [annonce("C-20260121-801", "dpc", "2026-06-28")] }));
  assert.deepEqual(c.chronologie.slice(0, 1).map((x) => [x.le, x.titre, x.texte, x.preuve?.le]), [["2026-06-28", "Dépôt des comptes annuels", "Exercice non précisé par l’annonce", "2026-06-28"]]);
  assert.equal(c.finances, null);
});
