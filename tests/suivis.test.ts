/**
 * « Suivre cette entreprise » : ce qui part, à qui, combien de fois, et ce qui l'arrête.
 *
 * Aucun vrai courriel : la chaîne remet les siens à l'essai, qui les lit. Un seul
 * essai passe par le code d'envoi, et parle à un faux serveur sur cet ordinateur.
 */
import "../scripts/essais/requete"; // avant tout module de Next
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { after, before, beforeEach, mock, test } from "node:test";
import type { Message } from "../src/lib/mailer";
import { certificatEssai } from "../scripts/essais/faux-sites";
import { ouvrirFauxSmtp } from "../scripts/essais/faux-smtp";
import { enTantQue, nouveauVisiteur } from "../scripts/essais/requete";
import { ouvrir } from "../scripts/essais/pages";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { annonce, siren } from "./aide/fichiers";

const JOUR = 86_400_000;
const NUIT = new Date("2026-12-20T03:15:00Z");
const nuitDuJour = (n: number) => new Date(NUIT.getTime() + n * JOUR);

let base: BaseEssai;
let suivis: typeof import("../src/lib/suivis");
let bodacc: typeof import("../src/lib/connecteurs/bodacc");

before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
  suivis = await import("../src/lib/suivis");
  bodacc = await import("../src/lib/connecteurs/bodacc");
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "Entreprise", "Signalement", "FichePublique", "FicheTouchee", "Lot", "AnnonceLegale", "ProcedureCollective", "RetraitDiffusion", "ExecutionTache", "VerrouTache" CASCADE`));

const slug = (n: number) => `societe-${n}-${siren(n)}`;
const societe = (n: number) => base.prisma.entreprise.create({ data: { siren: siren(n), slug: slug(n), denomination: `SOCIETE ${n}`, secteur: "travaux", departement: "59", codePostal: "59000", commune: "LILLE", communeSlug: "lille", etatAdministratif: "ACTIVE" } });
/** Une demande d'avant les travaux : sans jeton, comme celles qui sont déjà en base. */
const demande = (n: number, email: string, creeLe = "2026-12-01T09:00:00Z") => base.prisma.suiviEntreprise.create({ data: { entreprise: { connect: { siren: siren(n) } }, email, creeLe: new Date(creeLe) } });
async function paraitre(...lignes: Record<string, unknown>[]) {
  const lues = bodacc.depuisApi(lignes);
  assert.equal(lues.length, lignes.length, "une annonce d’essai est illisible");
  await base.prisma.$transaction((tx) => bodacc.enregistrer(tx, lues, null));
}
const jugement = (nature: string, plus: Record<string, unknown> = {}) => JSON.stringify({ famille: "Jugement d'ouverture", nature, date: "2026-12-15", ...plus });
const comptes = (numero: number, n: number, dateparution: string, plus: Record<string, unknown> = {}) => annonce(numero, "dpc", { n, dateparution, depot: JSON.stringify({ dateCloture: "2025-12-31", typeDepot: "Comptes annuels et rapports" }), ...plus });

type Boite = { recus: Message[]; essayes: string[]; envoyer: (m: Message) => Promise<{ envoye: boolean }> };
const boite = (refus?: (m: Message) => Error | null): Boite => {
  const b: Boite = {
    recus: [], essayes: [],
    async envoyer(m) { b.essayes.push(m.destinataire); const e = refus?.(m); if (e) throw e; b.recus.push(m); return { envoye: true }; },
  };
  return b;
};
const passer = (b: Pick<Boite, "envoyer">, maintenant = NUIT, plafond = 50) => suivis.envoyerSuivis(base.prisma, { maintenant, plafond, envoyer: b.envoyer });
/** Le message tel qu'on le lit : ni balises, ni espaces en trop. */
const lu = (m: Message) => m.html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const jetonDe = (m: Message) => m.texte.match(/\/ne-plus-suivre\/([\w-]{20,})\?tout=oui/)![1];
const reste = async () => (await base.prisma.suiviEntreprise.findMany({ orderBy: [{ email: "asc" }, { entrepriseId: "asc" }], select: { email: true, entreprise: { select: { siren: true } } } })).map((s) => `${s.email} ${s.entreprise.siren}`);

test("une annonce parue après la demande part une fois ; celles d’avant, jamais", async () => {
  await societe(1);
  await demande(1, "lea@exemple.invalid", "2026-12-10T15:00:00Z");
  await paraitre(
    comptes(1, 1, "2026-12-09"), comptes(2, 1, "2026-12-10"),
    annonce(3, "collective", { n: 1, dateparution: "2026-12-18", jugement: jugement("Jugement d'ouverture de liquidation judiciaire") }),
  );
  const b = boite();
  assert.deepEqual(await passer(b), { envoyes: 1, echecs: 0, motif: null, enAttente: 0, arret: null });
  const [m] = b.recus;
  assert.equal(m.destinataire, "lea@exemple.invalid");
  assert.match(m.sujet, /^2 nouvelles annonces légales sur Soci[eé]t[eé] 1$/i);
  for (const t of [lu(m), m.texte]) {
    assert.match(t, /Jugement d'ouverture de liquidation judiciaire/);
    assert.match(t, /Publiée le 18 décembre 2026\. Décision du 15 décembre 2026, Greffe du Tribunal de Commerce de Lille\./);
    assert.match(t, /Dépôt des comptes annuels/);
    assert.match(t, /Publiée le 10 décembre 2026\. Exercice clos le 31 décembre 2025\./);
    assert.match(t, /Suivi demandé le 10 décembre 2026/);
    assert.doesNotMatch(t, /9 décembre/);
    assert.ok(t.indexOf("18 décembre") < t.indexOf("Dépôt des comptes"), "la plus récente d’abord");
  }
  const adresse = "http://localhost:3200";
  for (const lien of [`/entreprises/${slug(1)}`, `/ne-plus-suivre/${jetonDe(m)}?entreprise=${siren(1)}`, `/ne-plus-suivre/${jetonDe(m)}?tout=oui`]) {
    assert.ok(m.html.includes(`${lien}"`), `${lien} manque dans le courriel`);
    assert.ok(m.texte.includes(lien), `${lien} manque dans la version sans mise en forme`);
  }
  assert.ok(m.html.includes("https://www.bodacc.fr/pages/annonces-commerciales-detail/?q.id=id:A202612183"), "le lien officiel");
  assert.ok(!m.html.includes("undefined") && !m.texte.includes("undefined") && !m.texte.includes("null"), `${adresse} : une valeur manque`);

  assert.equal((await passer(b, nuitDuJour(1))).envoyes, 0, "rien de neuf, rien à envoyer");
  // La source publie parfois en retard : ce qui compte est de ne pas l'avoir déjà envoyée.
  await paraitre(annonce(4, "radiation", { n: 1, dateparution: "2026-12-17", publicationavis: "B" }));
  assert.equal((await passer(b, nuitDuJour(2))).envoyes, 1);
  assert.match(b.recus[1].sujet, /^Nouvelle annonce légale sur Soci[eé]t[eé] 1$/i);
  assert.match(lu(b.recus[1]), /Radiation du registre/);
  assert.doesNotMatch(lu(b.recus[1]), /liquidation|Dépôt des comptes/);
});

test("plusieurs entreprises tiennent dans un seul courriel, et un par jour au plus", async () => {
  for (const n of [1, 2, 3]) { await societe(n); await demande(n, "lea@exemple.invalid"); }
  await paraitre(comptes(1, 1, "2026-12-18"), comptes(2, 2, "2026-12-18"));
  const b = boite();
  assert.equal((await passer(b)).envoyes, 1);
  assert.equal(b.recus[0].sujet, "Nouvelles annonces légales sur 2 entreprises suivies");
  assert.match(lu(b.recus[0]), /Soci[eé]t[eé] 1.*Soci[eé]t[eé] 2/i);
  assert.doesNotMatch(lu(b.recus[0]), /Soci[eé]t[eé] 3/i, "celle sans annonce n’a rien à y faire");
  const jetons = new Set((await base.prisma.suiviEntreprise.findMany()).map((s) => s.jeton));
  assert.deepEqual([...jetons], [jetonDe(b.recus[0])], "un seul jeton par adresse, posé aussi sur les anciennes demandes");

  await paraitre(comptes(3, 3, "2026-12-20"));
  assert.equal((await passer(b, new Date(NUIT.getTime() + 6 * 3_600_000))).envoyes, 0, "une nuit relancée le même jour n’écrit pas deux fois");
  assert.equal((await passer(b, nuitDuJour(1))).envoyes, 1);
  assert.match(b.recus[1].sujet, /^Nouvelle annonce légale sur Soci[eé]t[eé] 3$/i);
  assert.equal(jetonDe(b.recus[1]), jetonDe(b.recus[0]), "l’ancien courriel permet toujours d’arrêter");
});

test("une entreprise qui publie beaucoup ne remplit pas le courriel, et rien n’est renvoyé ensuite", async () => {
  await societe(1);
  await demande(1, "lea@exemple.invalid");
  await paraitre(...Array.from({ length: 13 }, (_, i) => comptes(i + 1, 1, `2026-12-${String(i + 3).padStart(2, "0")}`)));
  const b = boite();
  await passer(b);
  assert.match(b.recus[0].sujet, /^13 nouvelles annonces/);
  assert.equal(lu(b.recus[0]).match(/Publiée le/g)?.length, 10);
  assert.match(lu(b.recus[0]), /Et 3 autres annonces plus anciennes\./);
  assert.match(b.recus[0].texte, /Et 3 autres, plus anciennes\./);
  assert.equal((await passer(b, nuitDuJour(1))).envoyes, 0);
});

test("le rôle de l’entreprise, un rectificatif et une annulation se lisent", async () => {
  await societe(1);
  await societe(2);
  await demande(1, "acheteur@exemple.invalid");
  await demande(2, "vendeur@exemple.invalid");
  const personne = (n: number) => JSON.stringify({ personne: { "@typePersonne": "pm", numeroImmatriculation: { numeroIdentification: siren(n) }, denomination: `Société Essai ${n}` } });
  await paraitre(annonce(1, "vente", { n: 1, dateparution: "2026-12-18", listeprecedentproprietaire: personne(2), listeetablissements: JSON.stringify({ etablissement: { enseigne: "CHEZ PAUL MARTIN", adresse: { ville: "LE MANS" } } }) }));
  const b = boite();
  await passer(b);
  const pour = (email: string) => lu(b.recus.filter((m) => m.destinataire === email).at(-1)!);
  assert.match(pour("acheteur@exemple.invalid"), /Vente ou cession.*Au Mans\. Cette entreprise est l’acheteur\./);
  assert.match(pour("vendeur@exemple.invalid"), /Vente ou cession.*Au Mans\. Cette entreprise est le vendeur\./);

  // Lue la même nuit que sa correction, l'annonce fautive ne part pas.
  const visee = (numeroAnnonce: number, dateParution: string) => JSON.stringify({ nomPublication: "BODACC A", numeroParution: dateParution.replaceAll("-", ""), dateParution, numeroAnnonce });
  await paraitre(comptes(5, 1, "2026-12-19"), comptes(6, 1, "2026-12-20", { typeavis: "rectificatif", typeavis_lib: "Avis rectificatif", parutionavisprecedent: visee(5, "2026-12-19") }));
  await passer(b, nuitDuJour(1));
  assert.match(pour("acheteur@exemple.invalid"), /Rectificatif : dépôt des comptes annuels.*Publiée le 20 décembre 2026\. Cette annonce en corrige une précédente\./);
  assert.doesNotMatch(pour("acheteur@exemple.invalid"), /19 décembre/);
  // Déjà envoyée puis annulée : l'annulation part, seule.
  await paraitre(comptes(7, 1, "2026-12-21", { typeavis: "annulation", typeavis_lib: "Avis d'annulation", parutionavisprecedent: visee(6, "2026-12-20") }));
  await passer(b, nuitDuJour(2));
  assert.match(pour("acheteur@exemple.invalid"), /Annulation d’une annonce : dépôt des comptes annuels.*Il ne faut plus tenir compte de l’annonce annulée\./);
  assert.equal(b.recus.length, 4);
});

test("le courriel ne dit rien de privé : ni dossier, ni nom de personne", async () => {
  const e = await societe(1);
  await demande(1, "lea@exemple.invalid");
  await base.prisma.signalement.create({ data: { reference: "RF-2026-12-00001", entrepriseId: e.id, categorie: "LIVRAISON", sousCategorie: "Retard", dateFaits: new Date("2026-08-01"), email: "camille@exemple.invalid", prenom: "Camille", nom: "Rousseau", resume: "Récit très personnel", moderation: "PUBLIE" } });
  await paraitre(
    annonce(1, "collective", { n: 1, dateparution: "2026-12-18", jugement: jugement("Jugement d'ouverture de liquidation judiciaire", { complementJugement: "Liquidateur : Maître Jeanne DURAND, 3 rue des Lilas" }) }),
    annonce(2, "modification", { n: 1, dateparution: "2026-12-18", publicationavis: "B", modificationsgenerales: JSON.stringify({ descriptif: "Modification de l'administration. Président : MARTIN Paul" }) }),
    annonce(3, "vente", { n: 1, dateparution: "2026-12-18", listeetablissements: JSON.stringify({ etablissement: { enseigne: "CHEZ PAUL MARTIN", adresse: { ville: "LILLE", nomVoie: "rue des Lilas" } } }) }),
  );
  const b = boite();
  await passer(b);
  const [m] = b.recus;
  assert.match(lu(m), /Changement de dirigeants/);
  for (const partie of [m.sujet, m.html, m.texte]) {
    assert.doesNotMatch(partie, /DURAND|MARTIN|Lilas|Camille|Rousseau|personnel\b|RF-2026|litige|signalement/i);
    assert.doesNotMatch(partie, /camille@|lea@/, "l’adresse ne figure que sur l’enveloppe");
  }
});

test("le plafond de la nuit : la suite part le lendemain, dans l’ordre, sans oublier personne", async () => {
  await societe(1);
  const gens = ["a", "b", "c", "d", "e"].map((x) => `${x}@exemple.invalid`);
  for (const g of gens) await demande(1, g);
  await paraitre(comptes(1, 1, "2026-12-18"));
  const b = boite();
  assert.deepEqual(await passer(b, NUIT, 2), { envoyes: 2, echecs: 0, motif: null, enAttente: 3, arret: "plafond" });
  assert.deepEqual(await passer(b, new Date(NUIT.getTime() + 3_600_000), 2), { envoyes: 0, echecs: 0, motif: null, enAttente: 3, arret: "plafond" }, "relancer la nuit n’ajoute rien au plafond");
  // Une nouvelle annonce ne fait pas repasser devant ceux qui ont déjà reçu quelque chose.
  await paraitre(comptes(2, 1, "2026-12-20"));
  assert.equal((await passer(b, nuitDuJour(1), 2)).envoyes, 2);
  assert.deepEqual(b.recus.map((m) => m.destinataire), gens.slice(0, 4));
  await passer(b, nuitDuJour(2), 2);
  assert.equal(b.recus[4].destinataire, gens[4]);
  assert.equal((await passer(b, nuitDuJour(3), 0)).envoyes, 0, "zéro arrête tout");
});

test("une panne d’envoi ne perd rien : rien n’est noté envoyé, et la nuit suivante recommence", async () => {
  await societe(1);
  const gens = ["a", "b", "c", "d"].map((x) => `${x}@exemple.invalid`);
  for (const g of gens) await demande(1, g);
  await paraitre(comptes(1, 1, "2026-12-18"));
  const panne = boite((m) => new Error(`connect ECONNREFUSED 127.0.0.1:587 <${m.destinataire}>`));
  const p = await passer(panne);
  assert.deepEqual(p, { envoyes: 0, echecs: 3, motif: "connect ECONNREFUSED 127.0.0.1:587 <(adresse)>", enAttente: 1, arret: "panne" }, "au troisième échec, on n’insiste pas, et aucune adresse ne sort dans le journal");
  // Le site n'a pas le droit d'envoyer : le message n'est pas parti non plus.
  const eteint = await passer({ envoyer: async () => ({ envoye: false }) }, nuitDuJour(1));
  assert.equal(eteint.envoyes, 0);
  assert.match(eteint.motif!, /MAIL_ENABLED/);
  assert.equal(await base.prisma.suiviEntreprise.count({ where: { annoncesEnvoyees: { isEmpty: false } } }), 0);

  const b = boite();
  assert.equal((await passer(b, nuitDuJour(2))).envoyes, 4);
  assert.deepEqual(b.recus.map((m) => m.destinataire).sort(), gens);
  assert.equal((await passer(b, nuitDuJour(3))).envoyes, 0);
});

test("une adresse refusée ne prive personne ; trois dans la nuit se signalent", async () => {
  await societe(1);
  const refusee = () => Object.assign(new Error("Can't send mail - all recipients were rejected: 550 inconnu"), { code: "EENVELOPE", command: "RCPT TO" });
  for (const g of ["faux@exemple.invalid", "lea@exemple.invalid", "zoe@exemple.invalid"]) await demande(1, g);
  // Tapées avant que le formulaire ne contrôle tout : la première écrirait à « dupont », un inconnu.
  for (const g of ["jean;dupont@exemple.invalid", "léa@exemple.invalid", "lea@exemple-.invalid"]) await demande(1, g);
  await paraitre(comptes(1, 1, "2026-12-18"));
  const b = boite((m) => (m.destinataire.startsWith("faux") ? refusee() : null));
  assert.deepEqual(await passer(b), { envoyes: 2, echecs: 1, motif: null, enAttente: 0, arret: null });
  // Le lendemain, un nouveau venu passe devant celle qui a déjà échoué.
  await demande(1, "yann@exemple.invalid");
  await passer(b, nuitDuJour(1));
  assert.deepEqual(b.essayes.slice(3), ["yann@exemple.invalid", "faux@exemple.invalid"]);
  for (const g of ["faux2@exemple.invalid", "faux3@exemple.invalid"]) await demande(1, g);
  const c = await passer(b, nuitDuJour(2));
  assert.equal(c.echecs, 3);
  assert.match(c.motif!, /all recipients were rejected/);
  assert.equal(c.arret, null, "le service répond : on essaie tout le monde");
  assert.equal((await reste()).length, 9, "aucune demande n’est effacée, même mal tapée");
});

test("une entreprise retirée du site ne fait plus partir de courriel, et son nom ne reparaît pas", async () => {
  await societe(1);
  await demande(1, "lea@exemple.invalid");
  await paraitre(comptes(1, 1, "2026-12-18"));
  const r = await base.prisma.retraitDiffusion.create({ data: { sujetType: "ENTREPRISE", sujetCle: siren(1), portee: "FICHE", origine: "MODERATION", motif: "essai" } });
  const b = boite();
  assert.equal((await passer(b)).envoyes, 0);
  assert.equal((await reste()).length, 1, "la demande reste");
  const jeton = "jeton-d-essai-assez-long";
  await base.prisma.suiviEntreprise.updateMany({ data: { jeton } });
  const page = await ouvrir(`/ne-plus-suivre/${jeton}?entreprise=${siren(1)}`);
  assert.match(page.html, /Ne plus suivre cette entreprise/);
  assert.doesNotMatch(page.html, /Soci[eé]t[eé] 1/i);
  await base.prisma.retraitDiffusion.update({ where: { id: r.id }, data: { leveLe: new Date() } });
  assert.equal((await passer(b)).envoyes, 1, "le retrait levé, le suivi reprend");
});

test("ouvrir le lien d’arrêt n’efface rien ; le bouton efface, une entreprise ou toutes", async () => {
  for (const n of [1, 2, 3]) { await societe(n); await suivis.enregistrerSuivi(base.prisma, (await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(n) } })).id, "lea@exemple.invalid"); }
  await demande(1, "zoe@exemple.invalid");
  const jeton = (await base.prisma.suiviEntreprise.findFirstOrThrow({ where: { email: "lea@exemple.invalid" } })).jeton!;
  assert.equal(await base.prisma.suiviEntreprise.count({ where: { jeton } }), 3, "un seul jeton pour ses trois suivis");
  const { arreter } = await import("../src/app/ne-plus-suivre/[jeton]/actions");
  const presser = (quoi: string, j = jeton) => { const f = new FormData(); f.set("jeton", j); f.set("quoi", quoi); return arreter({}, f); };

  // Les messageries ouvrent les liens pour les contrôler.
  const un = `/ne-plus-suivre/${jeton}?entreprise=${siren(1)}`;
  for (const lien of [un, un, `/ne-plus-suivre/${jeton}?tout=oui`, `/ne-plus-suivre/${jeton}`]) assert.equal((await ouvrir(lien)).status, 200);
  const route = await import("../src/app/api/ne-plus-suivre/[jeton]/route");
  const contexte = (j: string) => ({ params: Promise.resolve({ jeton: j }) });
  const versPage = await route.GET(new Request("http://essai.local/"), contexte(jeton));
  assert.deepEqual([versPage.status, versPage.headers.get("location")?.replace(/^https?:\/\/[^/]+/, "")], [303, `/ne-plus-suivre/${jeton}?tout=oui`]);
  assert.equal((await reste()).length, 4, "rien n’a bougé");

  const page = await ouvrir(un);
  assert.match(page.html, /Ne plus suivre Soci[eé]t[eé] 1<\/h1>/i);
  assert.match(page.html.replace(/<!-- -->/g, ""), /Vous suivez aussi 2 autres entreprises\./);
  assert.doesNotMatch(page.html, /ne recevrez plus|arrêté/, "tant que rien n’est pressé, elle ne dit pas que c’est fait");
  assert.deepEqual(page.meta?.robots, { index: false, follow: false });

  const premier = await presser(siren(1));
  assert.deepEqual([premier.succes, premier.restants], [true, 2]);
  assert.match(premier.message!, /^C’est arrêté\. Vous ne recevrez plus d’email sur cette entreprise\.$/);
  assert.equal((await reste()).length, 3);
  assert.equal((await presser(siren(1))).message, "C’était déjà arrêté.");
  assert.match((await ouvrir(un)).html, /Vous ne suivez plus l’entreprise de ce lien/);

  assert.match((await presser("tout")).message!, /votre adresse est effacée/);
  assert.deepEqual(await reste(), [`zoe@exemple.invalid ${siren(1)}`], "les demandes des autres restent");
  assert.match((await ouvrir(un)).html, /ne correspond plus à aucun suivi/);
});

test("le bouton « Se désabonner » d’une messagerie arrête tout ; un lien inconnu n’arrête personne", async () => {
  await societe(1);
  await societe(2);
  await demande(1, "ancien@exemple.invalid"); // sans jeton
  for (const n of [1, 2]) await base.prisma.suiviEntreprise.create({ data: { entreprise: { connect: { siren: siren(n) } }, email: "lea@exemple.invalid", jeton: "jeton-de-lea-assez-long-0" } });
  const { POST } = await import("../src/app/api/ne-plus-suivre/[jeton]/route");
  const poster = async (jeton: string) => { const r = await POST(new Request("http://essai.local/", { method: "POST", body: "List-Unsubscribe=One-Click" }), { params: Promise.resolve({ jeton }) }); return [r.status, await r.text()]; };
  for (const faux of ["", "null", "undefined", "jeton-de-lea-assez-long-1", "%", "a".repeat(200)]) assert.deepEqual(await poster(faux), [200, "Suivi arrêté."]);
  assert.equal((await reste()).length, 3, "un lien vide ou inventé ne touche à rien");
  assert.deepEqual(await poster("jeton-de-lea-assez-long-0"), [200, "Suivi arrêté."], "la même réponse : elle ne dit pas qui est inscrit");
  assert.deepEqual(await reste(), [`ancien@exemple.invalid ${siren(1)}`]);
});

test("compter ceux qui attendent un courriel, et effacer les demandes de quelqu’un qui écrit", async () => {
  for (const n of [1, 2]) await societe(n);
  for (const [n, qui] of [[1, "lea"], [2, "lea"], [1, "zoe"], [2, "yann"]] as const) await demande(n, `${qui}@exemple.invalid`);
  await paraitre(comptes(1, 1, "2026-12-18"));
  assert.deepEqual(await suivis.etatSuivis(base.prisma, NUIT), { demandes: 4, personnes: 3, entreprises: 2, aServir: 2, enService: false });
  assert.equal(await suivis.effacerSuivisDe(base.prisma, " Lea@Exemple.invalid "), 2);
  for (const rien of ["", "%", "inconnue@exemple.invalid"]) assert.equal(await suivis.effacerSuivisDe(base.prisma, rien), 0);
  assert.deepEqual(await reste(), [`yann@exemple.invalid ${siren(2)}`, `zoe@exemple.invalid ${siren(1)}`]);
});

test("demander deux fois ne fait qu’une demande, et une adresse suit trente entreprises au plus", async () => {
  const e = await Promise.all(Array.from({ length: suivis.SUIVIS_PAR_ADRESSE + 1 }, (_, i) => societe(i + 1)));
  await base.prisma.suiviEntreprise.createMany({ data: e.slice(0, -2).map((x) => ({ entrepriseId: x.id, email: "lea@exemple.invalid" })) });
  const suivre = (n: number) => suivis.enregistrerSuivi(base.prisma, e[n].id, "lea@exemple.invalid");
  assert.equal(await suivre(suivis.SUIVIS_PAR_ADRESSE - 1), true, "la trentième");
  assert.equal(await suivre(suivis.SUIVIS_PAR_ADRESSE), false, "la suivante");
  assert.equal(await suivre(0), true, "déjà suivie : rien à refuser");
  assert.equal(await base.prisma.suiviEntreprise.count(), suivis.SUIVIS_PAR_ADRESSE);
});

test("la page « Suivre » promet seulement quand les courriels partent vraiment", async () => {
  await societe(1);
  const { suivreEntreprise } = await import("../src/app/entreprises/[slug]/actions");
  const v = await nouveauVisiteur();
  const envoyer = (email: string) => { const f = new FormData(); f.set("slug", slug(1)); f.set("email", email); return enTantQue(v, () => suivreEntreprise({}, f)); };
  const page = async () => (await ouvrir(`/entreprises/${slug(1)}/suivre`)).html;

  // Aujourd'hui : personne ne lit le BODACC.
  assert.match(await page(), /Ces emails ne partent pas en ce moment/);
  assert.match(await page(), /Demandez à recevoir un email/);
  const avant = await envoyer(" Lea@Exemple.invalid ");
  assert.equal(avant.succes, true);
  assert.match(avant.message!, /lea@exemple\.invalid, mais les emails de suivi ne partent pas en ce moment\. Votre demande est gardée/);
  assert.deepEqual(await reste(), [`lea@exemple.invalid ${siren(1)}`]);
  for (const fausse of ["lea@", "jean;dupont@exemple.invalid", "lea@exemple-.invalid", `${"a".repeat(300)}@exemple.invalid`]) assert.match((await envoyer(fausse)).erreur!, /adresse email valide/, fausse.slice(0, 40));

  const fini = (heures: number) => new Date(Date.now() - heures * 3_600_000);
  const lot = (d: { simulation?: boolean; etat?: "APPLIQUE" | "REFUSE"; heures: number }, cle: string) => base.prisma.lot.create({ data: { source: "bodacc", cle, etat: d.etat ?? "APPLIQUE", simulation: d.simulation ?? false, finLe: fini(d.heures) } });
  const tache = (statut: "SUCCES" | "ECHEC", heures: number) => base.prisma.executionTache.create({ data: { nom: "suivis", statut, finLe: fini(heures) } });
  const enService = () => suivis.suivisEnService(base.prisma);
  await tache("SUCCES", 5);
  await lot({ heures: 5, simulation: true }, "1");
  await lot({ heures: 5, etat: "REFUSE" }, "2");
  await lot({ heures: 24 * 6 }, "3");
  assert.equal(await enService(), false, "le BODACC n’est plus lu depuis six jours");
  await lot({ heures: 5 }, "4");
  assert.equal(await enService(), true);
  assert.match(await page(), /Recevez un email/);
  assert.doesNotMatch(await page(), /ne partent pas/);
  const apres = await envoyer("lea@exemple.invalid");
  assert.match(apres.message!, /Nous écrirons à lea@exemple\.invalid quand une annonce légale paraîtra sur/);
  assert.equal((await reste()).length, 1);
  await base.prisma.executionTache.deleteMany();
  await tache("SUCCES", 49);
  await tache("ECHEC", 1);
  assert.equal(await enService(), false, "deux nuits d’envoi manquées");
});

test("tant de demandes par minute et par visiteur", async () => {
  const { cadence } = await import("../src/lib/cadence");
  const autorise = cadence(3);
  const de = (ip: string) => autorise(new Headers({ "x-forwarded-for": `${ip}, 10.0.0.1` }));
  assert.deepEqual([de("1.1.1.1"), de("1.1.1.1"), de("1.1.1.1"), de("1.1.1.1"), de("2.2.2.2")], [true, true, true, false, true]);
});

test("de la lecture du BODACC au courriel, en une nuit", async () => {
  const { nuit } = await import("../src/lib/nuit");
  const { SOURCES } = await import("../src/lib/connecteurs");
  const { etatDesTaches } = await import("../src/lib/taches");
  const dossier = await mkdtemp(path.join(os.tmpdir(), "suivis-"));
  try {
    for (const n of [1, 2]) await societe(n);
    for (const g of ["a", "b", "c"]) await demande(1, `${g}@exemple.invalid`);
    let numero = 0;
    const lancer = async (b: Boite, o: { le?: Date; actif?: boolean; choisies?: string[] } = {}) => {
      const f = path.join(dossier, `${++numero}.jsonl`);
      await writeFile(f, `${JSON.stringify(comptes(numero, 1, "2026-12-18"))}\n`);
      const r = await nuit(base.prisma, {
        maintenant: o.le ?? NUIT, dossier, choisies: o.choisies ?? ["bodacc"], seulement: ["collecte", "fiches", "suivis"],
        sources: { bodacc: { ...SOURCES.bodacc, obtenir: async () => [{ chemin: f, millesime: `essai-${numero}`, url: null, attendues: 1, fenetre: null }] } },
        courriel: { actif: () => o.actif ?? true, envoyer: b.envoyer },
      });
      return { ...r, suivis: r.etapes.find((e) => e.nom === "suivis")! };
    };
    const b = boite();
    // Trois façons d'être éteint, dites en clair ; la page le sait aussi.
    assert.match((await lancer(b, { choisies: [] })).suivis.motif!, /BODACC n’est pas lu/);
    assert.match((await lancer(b, { actif: false })).suivis.motif!, /MAIL_ENABLED/);
    for (const valeur of ["0", "beaucoup"]) { process.env.SUIVIS_PAR_NUIT = valeur; assert.match((await lancer(b)).suivis.motif!, /SUIVIS_PAR_NUIT/, valeur); }
    assert.equal(b.essayes.length, 0);
    assert.equal(await suivis.suivisEnService(base.prisma), false);

    process.env.SUIVIS_PAR_NUIT = "2";
    const premiere = await lancer(b);
    assert.equal(premiere.suivis.etat, "FAITE");
    assert.equal(b.recus.length, 2);
    assert.match(premiere.aSurveiller.join(), /1 personne\(s\) attendent leur courriel, la limite de 2 par nuit est atteinte/);
    assert.equal(await suivis.suivisEnService(base.prisma), true);

    delete process.env.SUIVIS_PAR_NUIT;
    const muet = await lancer(boite(() => new Error("Invalid login: 535")), { le: nuitDuJour(1) });
    assert.equal(muet.suivis.etat, "ECHEC");
    assert.match(muet.aSurveiller.join(), /Prévenir ceux qui suivent une entreprise : aucun courriel n’est parti \(Invalid login: 535\)/);
    let k = 0;
    const partiel = await lancer(boite(() => (++k === 1 ? new Error("Timeout") : null)), { le: nuitDuJour(2) });
    assert.equal(partiel.suivis.etat, "FAITE", "un envoi manqué sur trois n’est pas une panne");
    assert.match(partiel.aSurveiller.join(), /2 courriel\(s\) partis, 1 en échec \(Timeout\)/);

    // Surveillée seulement quand tout est allumé.
    const attendue = async () => (await etatDesTaches()).some((t) => t.nom === "suivis");
    assert.equal(await attendue(), false);
    Object.assign(process.env, { COLLECTE_AUTO: "bodacc", MAIL_ENABLED: "true", SMTP_HOST: "127.0.0.1", SMTP_USER: "essai" });
    try { assert.equal(await attendue(), true); } finally { for (const v of ["COLLECTE_AUTO", "MAIL_ENABLED", "SMTP_HOST", "SMTP_USER"]) process.env[v] = ""; }
  } finally { process.env.SUIVIS_PAR_NUIT = ""; await rm(dossier, { recursive: true, force: true }); }
});

test("le vrai code d’envoi porte le lien d’arrêt que lisent les messageries, et reconnaît qui est refusé", async () => {
  const certificat = certificatEssai(["IP:127.0.0.1"]);
  const s = await ouvrirFauxSmtp(certificat, ["faux@exemple.invalid"]);
  // Le temps de l'essai, ce certificat est tenu pour bon, comme l'est celui de l'hébergeur.
  const vrai = tls.connect;
  const confiance = mock.method(tls, "connect", (o: tls.ConnectionOptions, suite: () => void) => vrai({ ...o, ca: certificat.cert }, suite));
  Object.assign(process.env, { MAIL_ENABLED: "true", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(s.port), SMTP_USER: "essai", SMTP_PASSWORD: "essai" });
  try {
    const { envoyer } = await import("../src/lib/mailer");
    await societe(1);
    for (const g of ["faux@exemple.invalid", "lea@exemple.invalid"]) await demande(1, g);
    await paraitre(comptes(1, 1, "2026-12-18"));
    assert.deepEqual(await passer({ envoyer }), { envoyes: 1, echecs: 1, motif: null, enAttente: 0, arret: null });
    assert.deepEqual(s.recus.map((r) => r.destinataires), [["lea@exemple.invalid"]]);
    const entete = s.recus[0].brut.split("\r\n\r\n")[0].replace(/\r\n[ \t]+/g, " ").replaceAll("\r\n", "\n");
    const { jeton } = await base.prisma.suiviEntreprise.findFirstOrThrow({ where: { email: "lea@exemple.invalid" } });
    assert.match(entete, new RegExp(`^List-Unsubscribe: <https?://[^>]+/api/ne-plus-suivre/${jeton}>$`, "m"));
    assert.match(entete, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
    // Un expéditeur mal réglé n'est la faute d'aucune adresse : cela se signale dès le premier refus.
    process.env.MAIL_FROM = "Recours France";
    const mauvais = await passer({ envoyer }, nuitDuJour(1));
    assert.deepEqual([mauvais.envoyes, mauvais.echecs, Boolean(mauvais.motif)], [0, 1, true]);
  } finally {
    for (const v of ["MAIL_ENABLED", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM"]) process.env[v] = "";
    confiance.mock.restore();
    await s.fermer();
  }
});
