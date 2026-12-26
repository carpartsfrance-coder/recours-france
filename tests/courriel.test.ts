/** De vrais envois vers un faux serveur de messagerie, sur cette machine : aucun courriel ne part. */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import tls from "node:tls";
import test, { after, before, beforeEach, mock } from "node:test";
import { certificatEssai } from "../scripts/essais/faux-sites";
import { ouvrirFauxSmtp, type FauxSmtp } from "../scripts/essais/faux-smtp";
import { courrielValide } from "../src/lib/courriel";
import { envoyerLiensSuivi } from "../src/lib/emails";
import { envoyer } from "../src/lib/mailer";

const certificat = certificatEssai(["IP:127.0.0.1"]);
const MESSAGE = { sujet: "Essai", html: "<p>Essai</p>", texte: "Essai" };
let smtp: FauxSmtp;

before(async () => { smtp = await ouvrirFauxSmtp(certificat, ["fermee@exemple.invalid"]); });
after(() => smtp.fermer());
beforeEach(() => {
  smtp.recus.length = smtp.ordres.length = 0;
  Object.assign(process.env, {
    MAIL_ENABLED: "true", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), SMTP_USER: "essai", SMTP_PASSWORD: "sésame",
    MAIL_FROM: "Recours France <contact@exemple.invalid>", MAIL_REPLY_TO: "reponses@exemple.invalid", ALERTE_EMAIL: "",
  });
});

/** Le temps d'un envoi, le certificat d'essai est tenu pour bon, comme l'est celui de l'hébergeur. */
async function enConfiance<T>(faire: () => Promise<T>): Promise<T> {
  const vrai = tls.connect;
  const m = mock.method(tls, "connect", (o: tls.ConnectionOptions, suite: () => void) => vrai({ ...o, ca: certificat.cert }, suite));
  try { return await faire(); } finally { m.mock.restore(); }
}

const octets = (t: string) => t.replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
/** Un en-tête tel que la messagerie du destinataire l'affiche. */
function enTete(brut: string, nom: string): string | undefined {
  const ligne = brut.split("\r\n\r\n")[0].replace(/\r\n[ \t]/g, " ").split("\r\n").find((l) => l.toLowerCase().startsWith(`${nom.toLowerCase()}:`));
  return ligne?.slice(nom.length + 1).trim().replace(/\?= +=\?/g, "?==?").replace(/=\?UTF-8\?([QB])\?(.*?)\?=/gi, (_, code: string, x: string) =>
    Buffer.from(code.toUpperCase() === "B" ? Buffer.from(x, "base64").toString("latin1") : octets(x.replaceAll("_", " ")), "latin1").toString("utf8"));
}
/** Les deux versions du message, texte et HTML, remises en clair. */
const corps = (brut: string) => Object.fromEntries(brut.split(/\r\n--[^\r\n]+/).flatMap((partie) => {
  const type = /Content-Type: text\/(plain|html)/i.exec(partie)?.[1], contenu = partie.split("\r\n\r\n").slice(1).join("\r\n\r\n");
  if (!type) return [];
  const clair = /Encoding: base64/i.test(partie) ? Buffer.from(contenu, "base64") : Buffer.from(octets(contenu.replace(/=\r\n/g, "")), "latin1");
  return [[type, clair.toString("utf8").replaceAll("\r\n", "\n")]];
})) as { plain: string; html: string };

test("le lien de suivi arrive, chiffré, à la seule adresse donnée", async () => {
  await enConfiance(() => envoyerLiensSuivi("camille.dupont+rf@exemple.invalid", [{ reference: "RF-2026-12-00001", entreprise: "L’Été & fils", jeton: "JETON-PRIVE" }]));
  assert.equal(smtp.recus.length, 1);
  const { expediteur, destinataires, brut } = smtp.recus[0];
  assert.deepEqual([expediteur, destinataires], ["contact@exemple.invalid", ["camille.dupont+rf@exemple.invalid"]]);
  assert.deepEqual(["From", "To", "Reply-To", "Subject", "Cc", "Bcc"].map((n) => enTete(brut, n)), [
    "Recours France <contact@exemple.invalid>", "camille.dupont+rf@exemple.invalid", "reponses@exemple.invalid", "Vos signalements Recours France", undefined, undefined,
  ]);
  const { plain, html } = corps(brut);
  assert.ok(plain.includes("L’Été & fils") && plain.includes("RF-2026-12-00001"), plain);
  assert.ok(html.includes("L’Été &amp; fils") && html.includes("/mon-espace/dossier/JETON-PRIVE"), html);
  // En clair, le serveur n'entend que le salut et la demande de chiffrer. Le mot de passe vient après.
  assert.deepEqual(smtp.ordres.filter((o) => !o.chiffre).map((o) => o.ordre.split(" ")[0]), ["EHLO", "STARTTLS"]);
  assert.ok(smtp.ordres.some((o) => o.chiffre && o.ordre === `AUTH PLAIN ${Buffer.from("\0essai\0sésame").toString("base64")}`));
});

test("un serveur au certificat inconnu n’obtient ni mot de passe ni message", async () => {
  await assert.rejects(envoyer({ ...MESSAGE, destinataire: "camille@exemple.invalid" }), /certificate/);
  assert.deepEqual([smtp.recus.length, smtp.ordres.filter((o) => !/^(EHLO|STARTTLS)/.test(o.ordre))], [0, []]);
});

test("une boîte refusée par le serveur se voit : la tâche de nuit réessaiera", async () => {
  await assert.rejects(enConfiance(() => envoyer({ ...MESSAGE, destinataire: "fermee@exemple.invalid" })), { code: "EENVELOPE" });
  assert.equal(smtp.recus.length, 0);
});

/** Des adresses que l'ancien contrôle laissait passer, et ce que nodemailer en faisait. */
const PIEGES = [
  "jean;dupont@exemple.invalid", "jean,dupont@exemple.invalid", "jean:dupont@exemple.invalid", // partaient chez « dupont »
  "jean@pirate.invalid(.exemple.fr)", "jean(note)@exemple.invalid", "jean@(note)exemple.invalid", // un commentaire cache le vrai domaine
  "groupe:jean@exemple.invalid;", "jean<jean@exemple.invalid>", "<jean@exemple.invalid>", "jean@exemple.invalid>", '"jean"@exemple.invalid', '"jean@exemple.invalid"',
  "jean\\@exemple.invalid", "jean@[127.0.0.1]", "jean@exemple.invalid:25", "jean@exemple.invalid/x", "jean@exemple.invalid,", "jean@exemple.invalid.", "jean@exemple..invalid",
  "jean..dupont@exemple.invalid", ".jean@exemple.invalid", "jean.@exemple.invalid", "jérôme@exemple.invalid", "jean@exemple.f", "jean@-exemple.invalid", "jean@exemple.invalid\u200b", "jean@exem\0ple.invalid",
];
const DEMESUREES = ["a,", "a:", "(", "a<", "\"", "a."].map((x) => `${x.repeat(500_000)}a@exemple.invalid`).concat(`a@${"a.".repeat(500_000)}invalid`, `${"a".repeat(1_000_000)}@exemple.invalid`);

test("une adresse piégée n’arrive jamais jusqu’au serveur, et ne fige rien", async () => {
  const debut = performance.now();
  for (const destinataire of [...PIEGES, ...DEMESUREES, "", " ", "jean", "jean@exemple.invalid\r\nRCPT TO:<pirate@exemple.invalid>", "a@exemple.invalid, b@exemple.invalid", "Jean <jean@exemple.invalid>"]) {
    const titre = JSON.stringify(destinataire.slice(0, 60));
    assert.equal(courrielValide(destinataire), false, titre);
    // Le refus finit dans le journal : il ne cite pas l'adresse.
    await assert.rejects(envoyer({ ...MESSAGE, destinataire }), (e: Error) => /mal formée/.test(e.message) && !e.message.includes("@"), titre);
  }
  assert.ok(performance.now() - debut < 2_000, "une adresse démesurée ne doit pas figer le site");
  assert.deepEqual(smtp.ordres, [], "le serveur n’a même pas été appelé");
});

test("une adresse ordinaire est acceptée, et le serveur la reçoit telle quelle", async () => {
  const bonnes = ["camille@exemple.invalid", "Jean-Pierre.O'Neil+litige_2026@mail.exemple.invalid", "a&b/c=d@exemple.invalid", "1@2.exemple.invalid", `${"a".repeat(238)}@exemple.invalid`];
  for (const a of bonnes) assert.ok(courrielValide(a), a);
  await enConfiance(() => Promise.all(bonnes.map((destinataire) => envoyer({ ...MESSAGE, destinataire }))));
  assert.deepEqual(smtp.recus.flatMap((r) => r.destinataires).sort(), [...bonnes].sort());
  // Un domaine accentué existe pour de bon ; il voyage sous sa forme sans accent.
  smtp.recus.length = 0;
  await enConfiance(() => envoyer({ ...MESSAGE, destinataire: "contact@société-exemple.invalid" }));
  assert.deepEqual(smtp.recus[0].destinataires, ["contact@xn--socit-exemple-ehbb.invalid"]);
});

test("le formulaire de dépôt refuse ces adresses tout de suite, avant d’écrire quoi que ce soit", async () => {
  const { publierSignalement } = await import("../src/app/signaler/actions-tunnel");
  const saisie = { slug: "x", via: null, famille: "achat", categorie: "Colis non reçu", dateFaits: "2026-12-01", recit: "Rien reçu.", solution: "Un remboursement" };
  for (const email of [...PIEGES, ...DEMESUREES, "", undefined, null, 7, {}, ["a@exemple.invalid", "b@exemple.invalid"]]) {
    assert.deepEqual(await publierSignalement({ ...saisie, email: email as string }), { erreur: "Cette adresse électronique ne semble pas valide." }, String(email).slice(0, 60));
  }
});

test("un visiteur n’ajoute ni destinataire ni en-tête en écrivant dans le sujet", async () => {
  await enConfiance(() => envoyer({ ...MESSAGE, destinataire: "camille@exemple.invalid", sujet: "Bonjour\r\nBcc: pirate@exemple.invalid\r\n\r\nCorps inventé", repondreA: "jean;dupont@exemple.invalid" }));
  const { destinataires, brut } = smtp.recus[0];
  assert.deepEqual([destinataires, enTete(brut, "Bcc"), corps(brut).plain.trim()], [["camille@exemple.invalid"], undefined, "Essai"]);
  assert.equal(enTete(brut, "Reply-To"), "reponses@exemple.invalid", "une adresse de réponse mal formée est remplacée par celle du service");
});

test("les réglages du propriétaire gardent leurs libertés : guillemets, nom, plusieurs adresses", async () => {
  Object.assign(process.env, { MAIL_FROM: '"Recours France <contact@exemple.invalid>"', MAIL_REPLY_TO: '"reponses@exemple.invalid"', ALERTE_EMAIL: "Astreinte <a@exemple.invalid>, b@exemple.invalid" });
  await enConfiance(async () => {
    await envoyer({ ...MESSAGE, destinataire: process.env.ALERTE_EMAIL! });
    await envoyer({ ...MESSAGE, destinataire: process.env.MAIL_REPLY_TO!, repondreA: "camille@exemple.invalid" });
  });
  assert.deepEqual(smtp.recus.map((r) => [r.expediteur, r.destinataires, enTete(r.brut, "Reply-To")]), [
    ["contact@exemple.invalid", ["a@exemple.invalid", "b@exemple.invalid"], "reponses@exemple.invalid"],
    ["contact@exemple.invalid", ["reponses@exemple.invalid"], "camille@exemple.invalid"],
  ]);
});

test("le formulaire de contact ne dit « envoyé » que si le message est parti", async () => {
  const { envoyerContact } = await import("../src/app/contact/actions");
  const saisie = () => { const f = new FormData(); for (const [k, v] of Object.entries({ sujet: "Autre demande", email: "camille@exemple.invalid", message: "Un message assez long pour être accepté.", reference: "" })) f.set(k, v); return f; };
  assert.ok((await enConfiance(() => envoyerContact({}, saisie()))).succes);
  assert.deepEqual(smtp.recus.map((r) => r.destinataires[0]), ["reponses@exemple.invalid", "camille@exemple.invalid"]);
  // CONTACT_EMAIL reçoit les messages à la place, et le visiteur ne la voit nulle part.
  smtp.recus.length = 0;
  process.env.CONTACT_EMAIL = "prive@boite.invalid";
  try { assert.ok((await enConfiance(() => envoyerContact({}, saisie()))).succes); } finally { delete process.env.CONTACT_EMAIL; }
  assert.deepEqual(smtp.recus.map((r) => r.destinataires[0]), ["prive@boite.invalid", "camille@exemple.invalid"]);
  assert.ok(!JSON.stringify(smtp.recus[1]).includes("prive@"));
  // En production, une messagerie sans réglage ou un serveur qui refuse : la personne l'apprend.
  const avant = process.env.NODE_ENV, muets = [mock.method(console, "info", () => undefined), mock.method(console, "error", () => undefined)];
  Object.assign(process.env, { NODE_ENV: "production" });
  try {
    assert.match((await envoyerContact({}, saisie())).erreur ?? "", /n’est pas parti/, "certificat refusé");
    process.env.MAIL_ENABLED = "false";
    assert.match((await envoyerContact({}, saisie())).erreur ?? "", /n’est pas parti/, "envoi éteint");
  } finally { Object.assign(process.env, { NODE_ENV: avant }); if (avant === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV; muets.forEach((m) => m.mock.restore()); }
});

test("sans MAIL_ENABLED=true, rien ne sort de la machine", async () => {
  for (const v of ["", "false", "oui"]) {
    process.env.MAIL_ENABLED = v;
    const muet = mock.method(console, "info", () => undefined);
    const r = await envoyer({ ...MESSAGE, destinataire: "camille@exemple.invalid" }).finally(() => muet.mock.restore());
    assert.ok(!r.envoye && existsSync(r.chemin!));
    rmSync(r.chemin!);
  }
  assert.deepEqual(smtp.ordres, []);
});
