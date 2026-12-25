/** Ce que l'on montre d'un contact et d'un médiateur, et ce que l'on tait. */
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { contactGeneral, contactsDe, mediateurDe } from "../src/lib/contacts";
import { extraireTextePdf } from "../src/lib/lecture-pdf";
import { pdf } from "../scripts/essais/pdf";
import { baseNeuve, type BaseEssai } from "./aide/base";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(async () => { await base.fermer(); });
const maintenant = new Date("2026-12-25T10:00:00Z");
const canal = (valeur: string, plus: Record<string, unknown> = {}) => ({ preuve: "Écrivez-nous", domaine: "a.fr", siren: "000000019", service: "tous", type: "EMAIL" as const, valeur, urlSource: "https://a.fr/contact", extracteur: "essai", etat: "CONNU" as const, destinataires: "PARTICULIERS" as const, echeanceLe: new Date("2027-02-01"), ...plus });

test("un contact périmé, remplacé, refusé ou réservé aux professionnels n’est pas montré", async () => {
  await base.prisma.canalContact.createMany({
    data: [
      canal("bon@a.fr"), canal("perime@a.fr", { echeanceLe: new Date("2026-12-01") }), canal("remplace@a.fr", { remplaceLe: new Date("2026-11-01") }), canal("refuse@a.fr", { controle: "REFUSE" }), canal("pro@a.fr", { destinataires: "PROFESSIONNELS" }),
      canal("attente@a.fr", { etat: "A_CONTROLER" }), canal("livraison@a.fr", { motifs: ["LIVRAISON"] }), canal("montage@a.fr", { service: "montage" }), canal("ailleurs@b.fr", { domaine: "b.fr", siren: "000000027" }),
    ],
  });
  const c = await contactsDe(base.prisma, { siren: "000000019" }, maintenant);
  assert.deepEqual(c.map((x) => x.valeur).sort(), ["bon@a.fr", "livraison@a.fr", "montage@a.fr"]);
  assert.equal(contactGeneral(c, "EMAIL")?.valeur, "bon@a.fr");
  assert.deepEqual(await contactsDe(base.prisma, {}, maintenant), [], "sans sujet, aucune requête");
});

test("médiateur : désigné et reconnu, sinon rien, jamais celui du secteur", async () => {
  const m = await base.prisma.mediateur.create({ data: { slug: "m1", nom: "Médiateur Un" } });
  const m2 = await base.prisma.mediateur.create({ data: { slug: "m2", nom: "Médiateur Deux" } });
  const designer = (siren: string, etat: string, mediateurId: string | null, plus = {}) => base.prisma.designationMediateur.create({ data: { domaine: `${siren}.fr`, siren, destinataires: "PARTICULIERS", nomCite: mediateurId ?? "inconnu", mediateurId, etat: etat as never, extracteur: "essai", urlSource: "https://a.fr/cgv", verifieLe: new Date("2026-11-01"), ...plus } });
  await designer("000000019", "CONFIRMEE", m.id);
  await designer("000000027", "A_CONTROLER", null);
  await designer("000000035", "CONTRADICTOIRE", m.id);
  await designer("000000035", "CONTRADICTOIRE", m2.id);
  await designer("000000043", "CONFIRMEE", m.id, { verifieLe: new Date("2026-01-01") });
  const secteur = { mediateur: { nom: "Deviné", delaiInstruction: null, siteWeb: null }, mediateurAdhesionDepuis: null };
  const declare = { mediateur: { nom: "Déclaré", delaiInstruction: null, siteWeb: null }, mediateurAdhesionDepuis: "Déclarée par l’entreprise" };
  const nom = async (siren: string, ancienne: typeof declare | typeof secteur | null = null) => (await mediateurDe(base.prisma, { siren }, ancienne, maintenant))?.nom ?? null;
  assert.equal(await nom("000000019"), "Médiateur Un");
  assert.equal(await nom("000000027", secteur), null);
  assert.equal(await nom("000000035", declare), null, "une contradiction l’emporte sur l’ancienne donnée");
  assert.equal(await nom("000000043"), null, "désignation trop ancienne");
  assert.equal(await nom("000000051", secteur), null);
  assert.equal(await nom("000000051", declare), "Déclaré");
  await base.prisma.mediateur.update({ where: { id: m.id }, data: { retireLe: maintenant } });
  assert.equal(await nom("000000019"), null, "médiateur retiré de la liste officielle");
});

test("un justificatif piégé ne bloque pas le serveur", () => {
  assert.match(extraireTextePdf(pdf([["Facture du 3 mars 2026, montant total 120,00 euros, merci de votre achat"]]))!, /Facture du 3 mars 2026/);
  const flux = (b: Buffer) => Buffer.concat([Buffer.from("<< >>\nstream\n"), b, Buffer.from("\nendstream\n")]);
  // Le temps de calcul, et non le temps écoulé : une machine occupée ne doit pas faire échouer le test.
  const debut = process.cpuUsage();
  assert.equal(extraireTextePdf(flux(deflateSync(Buffer.alloc(300_000_000, 0x20)))), null);
  // Une suite de barres obliques sans crochet fermant faisait boucler l'ancien motif.
  assert.equal(extraireTextePdf(flux(Buffer.from(`[${"\\a".repeat(50_000)}`))), null);
  const { user, system } = process.cpuUsage(debut);
  assert.ok(user + system < 4_000_000, `${Math.round((user + system) / 1000)} ms de calcul`);
});
