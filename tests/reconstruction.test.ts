/** Refaire les fiches touchées, les mettre en ligne d'un bloc, revenir en arrière, ne jamais ressusciter un retrait. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { retirer, toucher } from "../src/lib/faits/retraits";
import { lireFiche } from "../src/lib/publication/lire";
import { fichesDesDossiers, noterDossiers } from "../src/lib/publication/dossiers";
import { cheminPublic, purger, secretValable } from "../src/lib/publication/purge";
import { rafraichirFiche, reconstruire, toucherTout, type OptionsReconstruction } from "../src/lib/publication/reconstruire";
import { activer, annuler, noterPurge } from "../src/lib/publication/versions";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";
import { canal } from "./aide/fiches";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); process.env.REGLE_INDEXATION = "services"; });
after(async () => { delete process.env.REGLE_INDEXATION; await base.fermer(); });
beforeEach(async () => {
  await base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "VersionFiche", "Publication", "FicheTouchee", "PurgeAttente", "RetraitDiffusion", "CanalContact", "RelationActeur", "Boutique", "Entreprise", "Signalement" CASCADE`);
});

const JOUR = new Date("2026-12-20T08:00:00Z");
const apres = (jours: number) => new Date(JOUR.getTime() + jours * 86_400_000);
const refaire = (o: OptionsReconstruction = {}) => reconstruire(base.prisma, { maintenant: JOUR, politique: "services", ...o });
const fiche = (cle: string, type: "ENTREPRISE" | "BOUTIQUE" = "ENTREPRISE") => base.prisma.fichePublique.findUnique({ where: { type_cle: { type, cle } } });

async function societes(n: number, plus: Record<string, unknown> = {}, debut = 1) {
  await base.prisma.entreprise.createMany({
    data: Array.from({ length: n }, (_, i) => { const s = siren(debut + i); return { siren: s, slug: `societe-essai-${debut + i}-${s}`, denomination: `SOCIETE ESSAI ${debut + i}`, naf: "47.91A", nafNomenclature: "NAFRev2", categorieJuridique: "5710", commune: "LYON", communeSlug: "lyon", departement: "69", codePostal: "69001", secteur: "vente-distance", adresseSiege: "1 RUE D ESSAI", etatAdministratif: "ACTIVE" as const, dateImmatriculation: new Date("2015-01-01"), ...plus }; }),
  });
}
const contacts = (n: number, debut = 1) => base.prisma.canalContact.createMany({ data: Array.from({ length: n }, (_, i) => { const { id, ...c } = canal(`site-${debut + i}.fr`, { siren: siren(debut + i) }) as unknown as Record<string, unknown>; void id; return c as never; }) });

test("première construction, puis second passage : rien ne bouge", async () => {
  await societes(3);
  await contacts(2);
  assert.deepEqual(await toucherTout(base.prisma, "initialisation"), { entreprises: 2, boutiques: 0 });
  await toucher(base.prisma, "ENTREPRISE", siren(3), "essai");
  const b = await refaire();
  assert.deepEqual([b.lues, b.nouvelles, b.entrees, b.sansService, b.publications.length], [3, 2, 2, 1, 1]);
  const f = (await fiche(siren(1)))!;
  assert.deepEqual([f.etat, f.numero, f.dansPlan, f.demarche, f.revoirLe?.toISOString().slice(0, 10)], ["INDEXABLE", 1, true, true, "2027-04-10"]);
  assert.equal(await fiche(siren(3)), null, "une identité seule n’occupe pas la base");
  assert.equal(await base.prisma.ficheTouchee.count(), 0);

  await base.prisma.canalContact.updateMany({ data: { verifieLe: new Date("2027-01-04"), echeanceLe: new Date("2027-05-04") } });
  await toucherTout(base.prisma, "revérification");
  const c = await refaire({ maintenant: apres(16) });
  assert.deepEqual([c.revues, c.modifiees, c.nouvelles, c.publications.length], [2, 0, 0, 0]);
  const g = (await fiche(siren(1)))!;
  assert.deepEqual([g.numero, g.modifieeLe.getTime(), g.demarcheVerifieeLe?.toISOString().slice(0, 10)], [1, f.modifieeLe.getTime(), "2027-01-04"], "la date de contrôle avance, pas la date de modification");
  assert.equal((await lireFiche(base.prisma, "ENTREPRISE", siren(1), apres(16)))!.contenu.contacts[0].verifieLe, "2027-01-04");
});

test("un changement ne refait que la fiche concernée", async () => {
  await societes(3);
  await contacts(3);
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  await base.prisma.canalContact.updateMany({ where: { siren: siren(2) }, data: { valeur: "https://site-2.fr/sav" } });
  await toucher(base.prisma, "ENTREPRISE", siren(2), "contact modifié");
  const b = await refaire({ maintenant: apres(5) });
  assert.deepEqual([b.lues, b.modifiees], [1, 1]);
  assert.deepEqual(await Promise.all([1, 2, 3].map(async (n) => (await fiche(siren(n)))!.numero)), [1, 2, 1]);
  assert.equal((await fiche(siren(2)))!.modifieeLe.getTime(), apres(5).getTime());
  assert.ok((await base.prisma.purgeAttente.findMany()).some((p) => p.chemin.endsWith(siren(2))));
});

test("les échéances remettent une fiche dans la file, le sursis la garde, puis elle sort", async () => {
  await societes(1);
  await contacts(1);
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  assert.equal((await refaire({ maintenant: apres(30) })).lues, 0);
  const b = await refaire({ maintenant: apres(112) }); // contact périmé le 10 avril
  assert.deepEqual([b.lues, b.sorties], [1, 0]);
  const f = (await fiche(siren(1)))!;
  assert.deepEqual([f.etat, f.motifs], ["INDEXABLE", ["sursis", "aucun-service"]]);
  assert.equal((await lireFiche(base.prisma, "ENTREPRISE", siren(1), apres(112)))!.contenu.contacts.length, 0, "le contact périmé n’est plus montré");
  const c = await refaire({ maintenant: apres(160) });
  assert.deepEqual([c.sorties, (await fiche(siren(1)))!.etat], [1, "CONSULTABLE"]);
  // Le robot retrouve le contact.
  await base.prisma.canalContact.updateMany({ data: { verifieLe: apres(161), echeanceLe: apres(281) } });
  await toucher(base.prisma, "ENTREPRISE", siren(1), "contact retrouvé");
  await refaire({ maintenant: apres(161) });
  assert.equal((await fiche(siren(1)))!.etat, "INDEXABLE");
});

test("une sortie massive est bloquée, relue, puis accordée ou annulée", async () => {
  await societes(120);
  await contacts(120);
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  assert.equal(await base.prisma.fichePublique.count({ where: { indexable: true } }), 120);
  await base.prisma.entreprise.updateMany({ data: { etatAdministratif: "CESSEE", dateCessation: new Date("2026-12-22") } });
  await toucherTout(base.prisma, "import suspect");
  const b = await refaire({ maintenant: apres(4) });
  assert.deepEqual(b.publications.map((p) => [p.etat, p.sorties]), [["BLOQUEE", 120]]);
  assert.equal(await base.prisma.fichePublique.count({ where: { indexable: true } }), 120, "rien n’a bougé en ligne");
  const { id } = b.publications[0];
  await assert.rejects(activer(base.prisma, id), /--accord/);
  assert.equal(await activer(base.prisma, id, { accord: true }), 120);
  assert.equal(await base.prisma.fichePublique.count({ where: { indexable: true } }), 0);
  const premiere = (await fiche(siren(1)))!.premiereEligibiliteLe;
  assert.deepEqual(await annuler(base.prisma, id), { restaurees: 120, effacees: 0 });
  assert.equal(await base.prisma.fichePublique.count({ where: { indexable: true } }), 120);
  assert.equal((await fiche(siren(1)))!.premiereEligibiliteLe?.getTime(), premiere?.getTime());
  assert.equal((await lireFiche(base.prisma, "ENTREPRISE", siren(1), apres(4)))!.contenu.contacts.length, 1);
});

test("une fiche entre sur Google par une publication, et une publication annulée l’en retire", async () => {
  await societes(3);
  await contacts(2);
  const lue = async (n: number) => { const { decision: d } = (await lireFiche(base.prisma, "ENTREPRISE", siren(n), JOUR))!; return [d.etat, d.motifs[0], d.robots.index, d.dansPlan]; };
  const attend = ["CONSULTABLE", "a-publier", false, false];
  assert.deepEqual([await lue(1), await lue(3)], [attend, ["CONSULTABLE", "aucun-service", false, false]], "prête, mais personne ne l’a encore publiée");
  // La 2 a un signalement : l'ancienne règle la montrait déjà. Elle ne quitte pas Google en attendant le calcul.
  const { id: entrepriseId } = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(2) } });
  await base.prisma.signalement.create({ data: { reference: "RF-2026-0001", entrepriseId, categorie: "LIVRAISON", dateFaits: new Date("2026-11-02"), email: "personne@dossier.invalid", moderation: "PUBLIE" } });
  assert.deepEqual((await lue(2)).slice(2), [true, true]);

  await toucherTout(base.prisma, "initialisation");
  const [p] = (await refaire()).publications;
  assert.deepEqual([(await lue(1))[0], (await lue(2))[0]], ["INDEXABLE", "INDEXABLE"]);
  assert.deepEqual(await annuler(base.prisma, p.id), { restaurees: 0, effacees: 2 });
  assert.deepEqual([await lue(1), (await lue(2))[2]], [attend, true]);
});

test("retrait : effacé partout, et un retour en arrière ne le ramène pas", async () => {
  await societes(2);
  await contacts(2);
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  await base.prisma.canalContact.updateMany({ data: { valeur: "https://autre.fr/contact" } });
  await toucherTout(base.prisma, "changement");
  const [p] = (await refaire({ maintenant: apres(1) })).publications;
  const chemins = await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), origine: "MODERATION", motif: "demande acceptée" });
  assert.ok(chemins[0].endsWith(siren(1)));
  assert.equal(await fiche(siren(1)), null);
  assert.equal(await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR), null);
  const r = await annuler(base.prisma, p.id);
  assert.equal(r.restaurees, 1);
  assert.equal(await fiche(siren(1)), null);
  // Rejouer la file avec la société toujours en base ne la recrée pas non plus.
  await toucherTout(base.prisma, "rejeu");
  const b = await refaire({ maintenant: apres(2) });
  assert.equal(b.absentes, 1);
  assert.equal(await fiche(siren(1)), null);
});

test("une société citée se retire : son nom disparaît avant toute reconstruction", async () => {
  await societes(2);
  await base.prisma.relationActeur.create({ data: { deType: "ENTREPRISE", deCle: siren(2), role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: siren(1), perimetre: "Atelier, Lyon", du: new Date("2026-09-01"), etat: "CONFIRMEE", source: "BODACC", sourceRef: "A-20260180-44", preuve: "Vente", extracteur: "essai" } });
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  const avant = (await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR))!;
  assert.equal(avant.origine, "version");
  assert.match(avant.contenu.evenement!.texte, /SOCIETE ESSAI 2/);
  await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(2), origine: "OPPOSITION", motif: "opposition" });
  const lue = (await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR))!;
  assert.equal(lue.origine, "direct");
  assert.doesNotMatch(JSON.stringify(lue.contenu), new RegExp(`SOCIETE ESSAI 2|${siren(2)}`));
  await refaire({ maintenant: apres(1) });
  const refaite = (await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR))!;
  assert.equal(refaite.origine, "version");
  assert.doesNotMatch(JSON.stringify(refaite.contenu), /SOCIETE ESSAI 2/);
});

test("adresse masquée après coup : la version en ligne n’est plus montrée telle quelle", async () => {
  await societes(1);
  await contacts(1);
  await toucherTout(base.prisma, "initialisation");
  await refaire();
  await retirer(base.prisma, { type: "ENTREPRISE", cle: siren(1), portee: "ADRESSE", origine: "OPPOSITION", motif: "opposition partielle" });
  const lue = (await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR))!;
  assert.deepEqual([lue.origine, lue.contenu.identite.adresse], ["direct", null]);
  await refaire({ maintenant: apres(1) });
  assert.equal((await lireFiche(base.prisma, "ENTREPRISE", siren(1), JOUR))!.origine, "version");
});

test("exécution coupée avant la mise en ligne : rien de visible, tout repart", async () => {
  await societes(1);
  await contacts(1);
  const p = await base.prisma.publication.create({ data: { raison: "file", politique: "services" } });
  await base.prisma.versionFiche.create({ data: { type: "ENTREPRISE", cle: siren(1), numero: 1, contenu: {}, empreinte: "x", decision: {}, publicationId: p.id } });
  assert.equal(await fiche(siren(1)), null);
  const b = await refaire();
  assert.deepEqual([b.nouvelles, (await fiche(siren(1)))!.etat], [1, "INDEXABLE"]);
  assert.equal((await base.prisma.publication.findUnique({ where: { id: p.id } }))!.etat, "ANNULEE");
});

test("mise à jour immédiate d’une fiche après une publication de dossier", async () => {
  await societes(1);
  const e = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(1) } });
  assert.deepEqual(await rafraichirFiche(base.prisma, "ENTREPRISE", siren(1), JOUR), [`/entreprises/${e.slug}`]);
  assert.equal(await fiche(siren(1)), null);
  await base.prisma.signalement.create({ data: { reference: "RF-1", categorie: "LIVRAISON", dateFaits: new Date("2026-12-01"), creeLe: JOUR, email: "a@dossier.invalid", entrepriseId: e.id, moderation: "PUBLIE", demande: "REMBOURSEMENT_INTEGRAL", etatProfessionnel: "AUCUNE_REPONSE" } });
  const chemins = await rafraichirFiche(base.prisma, "ENTREPRISE", siren(1), JOUR);
  assert.deepEqual(chemins, [`/entreprises/${e.slug}`], "les listes de l’annuaire se lisent en direct : rien d’autre à effacer");
  assert.deepEqual((await fiche(siren(1)))!.services, ["dossier_public"]);
  // Le dossier est dépublié : la fiche perd son service, le sursis court.
  await base.prisma.signalement.updateMany({ data: { moderation: "REJETE" } });
  await rafraichirFiche(base.prisma, "ENTREPRISE", siren(1), apres(1));
  assert.equal((await lireFiche(base.prisma, "ENTREPRISE", siren(1), apres(1)))!.contenu.dossiers.total, 0);
});

test("purge : refusée sans secret, reprise après un échec, chemins publics seulement", async () => {
  process.env.SECRET_INTERNE = "un-secret-d-essai-assez-long-1234";
  let reponse = 500;
  const recues: string[][] = [];
  const serveur = createServer((q, r) => {
    let corps = "";
    q.on("data", (d) => (corps += d)).on("end", () => {
      if (!secretValable(q.headers.authorization ?? null)) { r.statusCode = 401; return r.end(); }
      recues.push(JSON.parse(corps).chemins);
      r.statusCode = reponse;
      r.end("{}");
    });
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  const adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  try {
    await base.prisma.purgeAttente.createMany({ data: [{ chemin: "/entreprises/a-1" }, { chemin: "/boutiques/b" }] });
    assert.deepEqual(await purger(base.prisma, { adresse, secret: "mauvais-secret-mais-assez-long-000" }), { effacees: 0, restantes: 2, motif: "le site a répondu 401" });
    assert.equal((await purger(base.prisma, { adresse })).motif, "le site a répondu 500");
    reponse = 200;
    assert.deepEqual(await purger(base.prisma, { adresse }), { effacees: 2, restantes: 0, motif: null });
    assert.equal(recues.length, 2);
    assert.equal((await purger(base.prisma, { adresse: "", secret: "" })).motif, "SECRET_INTERNE ou adresse du site non configurés");

    // Un million de pages à rafraîchir n'attendent pas ; une fiche retirée, si : elle passe devant, même après un échec.
    const ilYA = (heures: number) => new Date(Date.now() - heures * 3_600_000);
    await base.prisma.purgeAttente.createMany({ data: [{ chemin: "/entreprises/trop-vieille-1", creeLe: ilYA(26) }, ...Array.from({ length: 400 }, (_, i) => ({ chemin: `/entreprises/ordinaire-${i}`, creeLe: ilYA(2) }))] });
    await noterPurge(base.prisma, ["/entreprises/retiree-1", "/entreprises/ordinaire-7"], { urgent: true });
    await noterPurge(base.prisma, ["/entreprises/retiree-1"]);
    recues.length = 0;
    reponse = 503;
    await purger(base.prisma, { adresse });
    reponse = 200;
    assert.deepEqual(await purger(base.prisma, { adresse }), { effacees: 401, restantes: 0, motif: null });
    for (const lot of recues.slice(0, 2)) assert.deepEqual(lot.slice(0, 2).sort(), ["/entreprises/ordinaire-7", "/entreprises/retiree-1"]);
    assert.ok(!recues.flat().includes("/entreprises/trop-vieille-1"), "aucune page n’est gardée si longtemps");
  } finally {
    serveur.close();
    delete process.env.SECRET_INTERNE;
  }
  assert.deepEqual(["/entreprises/x-1", "/annuaire/auto/13/marseille", "/", "/admin", "//evil.example", "https://x.fr", "/entreprises/[slug]", "/mon-espace/dossier/abc", 3].map(cheminPublic), [true, true, true, false, false, false, false, false, false]);
});

test("un dossier modifié refait la société et la boutique, même si l’on a oublié de le dire", async () => {
  await societes(2);
  const e = await base.prisma.entreprise.findUniqueOrThrow({ where: { siren: siren(1) } });
  const b = await base.prisma.boutique.create({ data: { domaine: "site-1.fr", nom: "Site 1", slug: "site-1-fr", entrepriseId: e.id, rattachementSource: "mentions-legales" } });
  const s = await base.prisma.signalement.create({ data: { reference: "RF-2026-000001", categorie: "LIVRAISON", dateFaits: apres(-20), email: "a@dossier.invalid", boutiqueId: b.id, resume: "secret", moderation: "PUBLIE" } });
  assert.deepEqual((await fichesDesDossiers(base.prisma, [s.id])).map((f) => `${f.type} ${f.cle}`).sort(), ["BOUTIQUE site-1.fr", `ENTREPRISE ${siren(1)}`]);
  await noterDossiers(base.prisma, [s.id]);
  assert.equal(await base.prisma.ficheTouchee.count({ where: { priorite: 0 } }), 2);
  await refaire({ maintenant: new Date() });
  assert.equal((await fiche("site-1.fr", "BOUTIQUE"))?.etat, "INDEXABLE", "un dossier public suffit");

  // Une écriture directe en base, sans passer par l'aide : la file la rattrape.
  await base.prisma.signalement.update({ where: { id: s.id }, data: { moderation: "RETIRE" } });
  assert.equal(await base.prisma.ficheTouchee.count(), 0);
  await refaire({ maintenant: new Date() });
  const lue = await lireFiche(base.prisma, "BOUTIQUE", "site-1.fr");
  assert.equal(lue!.contenu.dossiers.total, 0);
  assert.ok(!JSON.stringify(lue).includes("secret"), "le récit n’entre jamais dans une fiche");
  await refaire({ maintenant: new Date() });
  assert.equal(await base.prisma.ficheTouchee.count(), 0, "et ne tourne pas en rond");
});
