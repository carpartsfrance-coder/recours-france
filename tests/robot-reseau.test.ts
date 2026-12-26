/**
 * Le robot face à un Internet hostile ou simplement malpoli.
 *
 * Rien ne sort de la machine : de faux sites répondent en local.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { servirFauxSites, type FauxSites, type ServeurFaux } from "../scripts/essais/faux-sites";
import { pdf, pdfPiege } from "../scripts/essais/pdf";
import { page, sirenExemple, sitePneus } from "../scripts/essais/sites-exemples";
import { lirePdf } from "../src/lib/robot/pdf";
import { adressePublique, DestinationInterdite, recuperer, ReponseExcessive, RESEAU_PUBLIC, verifierUrl } from "../src/lib/robot/reseau";
import { AGENT, correspond, lireRobots, reglesDepuis } from "../src/lib/robot/robots-txt";
import { classer, delaiDemande, identiteRobot, visiter, type Visite } from "../src/lib/robot/visite";
import { dossier } from "./aide/fichiers";

describe("destinations", () => {
  test("seules les adresses de l’Internet public sont joignables", () => {
    const refusees = [
      "127.0.0.1", "127.9.9.9", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "192.0.0.192", "198.18.0.1", "224.0.0.1", "255.255.255.255",
      "::1", "::", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "fe80::1", "fe80::1%eth0", "fc00::1", "fd00:ec2::254", "ff02::1", "2002:7f00:1::", "2001:db8::1", "2001::1", "",
      "pas une adresse",
    ];
    for (const ip of refusees) assert.equal(adressePublique(ip), false, ip);
    for (const ip of ["8.8.8.8", "172.32.0.1", "193.0.6.139", "2a01:4f8::1", "2606:4700::1111"]) assert.equal(adressePublique(ip), true, ip);
  });

  test("ni protocole exotique, ni identifiant, ni port, ni adresse déguisée", () => {
    for (const u of ["file:///etc/passwd", "ftp://exemple.fr/", "gopher://exemple.fr", "javascript:alert(1)", "https://moi:secret@exemple.fr/", "https://exemple.fr:8443/", "http://exemple.fr:22/", "http://127.0.0.1/", "http://2130706433/",
      "http://0x7f.1/", "http://017700000001/", "http://[::1]/", "http://localhost/", "http://base.internal/", "http://serveur/", "http://imprimante.local/", "pas une adresse"]) {
      assert.throws(() => verifierUrl(u), DestinationInterdite, u);
    }
    assert.equal(verifierUrl("https://exemple.fr:443/a#b").toString(), "https://exemple.fr/a");
  });

  test("une seule adresse interne parmi des publiques suffit à refuser", async () => {
    let connexions = 0;
    const piege = http.createServer(() => { connexions++; }).listen(0, "127.0.0.1");
    const reseau = { ...RESEAU_PUBLIC, resoudre: async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }] };
    await assert.rejects(recuperer("http://piege.fr/", { reseau }), /adresse non publique/);
    await assert.rejects(recuperer("http://piege.fr/", { reseau: { ...reseau, resoudre: async () => [{ address: "::ffff:127.0.0.1", family: 6 }] } }), DestinationInterdite);
    await assert.rejects(recuperer("http://vide.fr/", { reseau: { ...reseau, resoudre: async () => [] } }), DestinationInterdite);
    assert.equal(connexions, 0);
    piege.close();
  });
});

describe("robots.txt", () => {
  test("la règle la plus longue gagne, et l’autorisation à égalité", () => {
    const r = lireRobots("User-agent: *\nDisallow: /\nAllow: /mentions-legales\nAllow: /aide/\nDisallow: /aide/interne\n");
    assert.deepEqual(["/", "/produit", "/mentions-legales", "/aide/retour", "/aide/interne/x"].map((c) => r.autorise(c)), [false, false, true, true, false]);
    const egal = lireRobots("User-agent: *\nDisallow: /page\nAllow: /page");
    assert.equal(egal.autorise("/page"), true);
  });

  test("jokers, fin d’adresse et caractères codés", () => {
    assert.equal(correspond("/*?tri=", "/pneus?tri=prix"), true);
    assert.equal(correspond("/*.pdf$", "/a/b.pdf"), true);
    assert.equal(correspond("/*.pdf$", "/a/b.pdf?x=1"), false);
    assert.equal(correspond("/a*b*c$", "/abxbc"), true);
    assert.equal(correspond("/aa*aa$", "/aa"), false);
    const r = lireRobots("User-agent: *\nDisallow: /%7Eprive\nDisallow: /caf%c3%a9");
    assert.equal(r.autorise("/~prive"), false);
    assert.equal(r.autorise("/caf%C3%A9"), false);
  });

  test("notre groupe passe avant le groupe général, sous l’ancien nom aussi", () => {
    const texte = (nom: string) => `User-agent: Googlebot\nDisallow: /\n\nUser-agent: ${nom}\nUser-agent: Autre\nCrawl-delay: 10\nDisallow: /prive # note\n\nUser-agent: *\nDisallow: /tout`;
    for (const nom of [AGENT, "recoursfrance", "RECOURSFRANCEBOT/1.0"]) {
      const r = lireRobots(texte(nom));
      assert.equal(r.autorise("/prive/x"), false, nom);
      assert.equal(r.autorise("/tout"), true, nom);
      assert.equal(r.delaiMs, 10_000, nom);
    }
    assert.equal(lireRobots("User-agent: *\nDisallow:\n").autorise("/x"), true);
    assert.equal(lireRobots("Disallow: /\n").autorise("/x"), true, "une règle sans destinataire ne vise personne");
  });

  test("absent : ouvert ; refusé ou en panne : fermé", () => {
    assert.deepEqual([404, 410].map((s) => reglesDepuis(s, "").autorise("/")), [true, true]);
    assert.deepEqual([401, 403, 429, 500, 503, null].map((s) => reglesDepuis(s, "").autorise("/")), [false, false, false, false, false, false]);
  });
});

describe("lecteur de PDF", () => {
  test("lit un document, refuse les autres avec un motif", async () => {
    const r = await lirePdf(pdf([["Conditions générales de vente applicables aux particuliers"], ["Article 2 – Livraison sous cinq jours ouvrés, « à domicile »"]]));
    assert.ok("pages" in r);
    assert.equal(r.total, 2);
    assert.match(r.pages[1], /Livraison sous cinq jours ouvrés/);
    assert.deepEqual(await lirePdf(Buffer.from("<html>")), { motif: "ce n’est pas un PDF" });
    assert.deepEqual(await lirePdf(Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(300, 7)])), { motif: "document illisible" });
    assert.deepEqual(await lirePdf(pdf([["page"]])), { motif: "document sans texte (image numérisée)" });
    assert.deepEqual(await lirePdf(pdf([["x".repeat(80)]]), { octets: 50 }), { motif: "document trop volumineux" });
  });

  test("un document piégé est arrêté avant de remplir la mémoire", async () => {
    const piege = pdfPiege(700);
    assert.ok(piege.length < 1_000_000, "moins d’un mégaoctet sur le réseau");
    const debut = Date.now();
    const r = await lirePdf(piege, { delaiMs: 8_000, memoireMo: 250 });
    assert.ok("motif" in r, "aucun texte rendu");
    assert.ok(Date.now() - debut < 9_000);
    assert.ok(process.memoryUsage().rss < 900e6);
  });

  test("le lecteur n’a accès ni aux secrets, ni aux fichiers du projet", async () => {
    // Même programme, mêmes droits, mais qui essaie de lire le fichier .env.
    const { spawnSync } = await import("node:child_process");
    const racine = process.cwd();
    const essai = path.join(dossier(), "essai.mjs");
    writeFileSync(essai, `import{readFileSync}from"node:fs";import{execSync}from"node:child_process";const o={env:Object.keys(process.env).filter(k=>k!=="__CF_USER_TEXT_ENCODING")};for(const f of [${JSON.stringify(path.join(racine, "package.json"))},"/etc/passwd"]){try{readFileSync(f);o[f]="lu"}catch(e){o[f]=e.code}}try{execSync("id");o.commande="lancée"}catch(e){o.commande=e.code}console.log(JSON.stringify(o))`);
    const r = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${path.dirname(essai)}`, "--no-warnings", essai], { env: {} as NodeJS.ProcessEnv, encoding: "utf8" });
    const o = JSON.parse(r.stdout) as Record<string, unknown>;
    assert.deepEqual(o, { env: [], [path.join(racine, "package.json")]: "ERR_ACCESS_DENIED", "/etc/passwd": "ERR_ACCESS_DENIED", commande: "ERR_ACCESS_DENIED" });
  });
});

describe("choix des pages", () => {
  const c = (texte: string, url: string) => classer({ texte, url: `https://exemple.fr${url}` })?.type ?? null;
  test("les pages d’obligation et d’aide, rien d’autre", () => {
    assert.equal(c("CGV", "/x"), "CGV");
    assert.equal(c("Particuliers", "/sales-terms/individual/20261017.pdf"), "CGV");
    assert.equal(c("Mentions légales", "/ml"), "MENTIONS_LEGALES");
    assert.equal(c("Nous contacter", "/contact"), "CONTACT");
    assert.equal(c("Retours & remboursements", "/service/retours"), "RETOURS");
    assert.equal(c("Résilier mon abonnement", "/resilier"), "RESILIATION");
    for (const [t, u] of [["Mon panier", "/panier"], ["Se connecter", "/compte/connexion"], ["Pneus été", "/pneus/ete"], ["Rechercher", "/recherche"], ["Aide", "/recherche/aide"], ["Contact", "/contact.jpg"],
      ["Garantie", "/pneus?garantie=1&taille=2&marque=3"], ["Calendrier", "/agenda/2026/12"], ["Données personnelles", "/confidentialite"], ["Contact presse", "/presse/contact"]] as const) assert.equal(c(t, u), null, `${t} ${u}`);
  });

  test("le robot dit qui il est et comment le joindre", () => {
    assert.match(identiteRobot(), new RegExp(`${AGENT}/1\\.0; \\+https://.+/methodologie#robot; .+@.+`));
    // L'adresse qu'il donne doit mener à une explication, pas à une page vide.
    assert.match(readFileSync(path.join(process.cwd(), "src/app/methodologie/page.tsx"), "utf8"), /id: "robot"/);
  });

  test("Retry-After en secondes, en date, ou absent", () => {
    const maintenant = Date.parse("2026-12-25T10:00:00Z");
    assert.equal(delaiDemande("120", maintenant), 120_000);
    assert.equal(delaiDemande("Fri, 25 Dec 2026 11:00:00 GMT", maintenant), 3_600_000);
    assert.equal(delaiDemande(undefined, maintenant), 86_400_000);
    assert.equal(delaiDemande("999999999", maintenant), 30 * 86_400_000);
  });
});

describe("visites", () => {
  let s: ServeurFaux;
  const texte = "Texte de présentation suffisamment long pour être lu sans JavaScript. ".repeat(5);
  const legales = page("Mentions légales", `<p>Site édité par EXEMPLE, RCS Lille ${sirenExemple(5)}. ${texte}</p>`);
  let servis = 0;
  const sites: FauxSites = {
    "stable.fr": {
      "/": (q, r) => { if (q.headers["if-none-match"] === '"v1"') { r.writeHead(304); r.end(); } else { servis++; r.writeHead(200, { "content-type": "text/html", etag: '"v1"' }); r.end(page("Accueil", texte, `<a href="/mentions-legales">Mentions légales</a>`)); } },
      "/mentions-legales": legales,
    },
    ...sitePneus({ domaine: "pneus-exemple.fr", nom: "PNEUS EXEMPLE", siren: sirenExemple(12) }),
    "ferme.fr": { "/robots.txt": "User-agent: *\nDisallow: /", "/": page("Accueil", texte) },
    "ferme-pour-nous.fr": { "/robots.txt": `User-agent: ${AGENT}\nDisallow: /\n\nUser-agent: *\nAllow: /`, "/": page("Accueil", texte) },
    "lent.fr": { "/robots.txt": "User-agent: *\nCrawl-delay: 20", "/": page("Accueil", texte, `<a href="/mentions-legales">Mentions légales</a>`), "/mentions-legales": legales },
    "refus.fr": { "/": { statut: 403, corps: "Accès refusé" } },
    "occupe.fr": { "/robots.txt": { statut: 503, entetes: { "retry-after": "7200" } } },
    "essouffle.fr": { "/": page("Accueil", texte, `<a href="/mentions-legales">Mentions légales</a><a href="/contact">Contact</a><a href="/cgv">CGV</a>`), "/cgv": { statut: 429, entetes: { "retry-after": "3600" } }, "/mentions-legales": legales, "/contact": legales },
    "demenage.fr": { "/": { statut: 301, entetes: { location: "https://nouveau.fr/" } } },
    "nouveau.fr": { "/": page("Nouveau", texte) },
    "vers-interne.fr": { "/": { statut: 302, entetes: { location: "http://169.254.169.254/latest/meta-data/" } } },
    "lien-interne.fr": { "/": page("Accueil", texte, `<a href="/cgv">CGV</a><a href="/mentions-legales">Mentions légales</a>`), "/cgv": { statut: 302, entetes: { location: "http://base.internal/" } }, "/mentions-legales": legales },
    "boucle.fr": { "/": { statut: 302, entetes: { location: "/a" } }, "/a": { statut: 302, entetes: { location: "/" } } },
    "geant.fr": { "/": page("Accueil", texte, `<a href="/cgv">CGV</a><a href="/mentions-legales">Mentions légales</a>`), "/cgv": { entetes: { "content-encoding": "gzip" }, corps: gzipSync(Buffer.alloc(60_000_000, 0x20)), type: "text/html" }, "/mentions-legales": legales },
    "piege.fr": {
      "/": page("Accueil", texte, `<a href="/cgv">CGV</a><a href="/mentions-legales">Mentions légales</a><a href="/contact">Contact</a><a href="/livraison">Livraison</a>`),
      "/cgv": `<body>${"<b>".repeat(200_000)}`, "/mentions-legales": legales, "/contact": `<body>${"<i>".repeat(200_000)}`, "/livraison": page("Livraison", texte),
    },
    "script.fr": { "/": `<html><head><title>Boutique</title></head><body><div id="app"></div><script>rendre()</script></body></html>` },
    "formulaire.fr": { "/": page("Accueil", texte, `<a href="/contact">Contact</a>`), "/contact": page("Contact", `<form method="post"><label>Message <textarea></textarea></label><button>Envoyer</button></form>`) },
    "coupe.fr": { "/": (_q, r) => { r.writeHead(200, { "content-type": "text/html", "content-length": "5000" }); r.write("<html>"); setTimeout(() => r.destroy(), 20); } },
    "lourd.fr": {
      "/": page("Accueil", texte, Array.from({ length: 30 }, (_, i) => `<a href="/aide/livraison-${i}">Livraison ${i}</a><a href="/retours-${i}">Retours ${i}</a><a href="/garantie-${i}">Garantie ${i}</a><a href="/mediation-${i}">Médiation ${i}</a><a href="/resilier-${i}">Résilier ${i}</a><a href="/contact-${i}">Contact ${i}</a><a href="/cgv-${i}">CGV ${i}</a>`).join("")),
      ...Object.fromEntries(["aide/livraison", "retours", "garantie", "mediation", "resilier", "contact", "cgv"].flatMap((x) => Array.from({ length: 30 }, (_, i) => [`/${x}-${i}`, page(`${x} ${i}`, `${texte} ${x} ${i}`)]))),
    },
    "profond.fr": {
      "/": page("Accueil", texte, `<a href="/aide">Aide</a>`), "/aide": page("Aide", `${texte}<a href="/aide/retours">Retours</a>`), "/aide/retours": page("Retours", `${texte} un <a href="/aide/retours/garantie">Garantie</a>`), "/aide/retours/garantie": page("Garantie", texte),
    },
  };
  before(async () => { s = await servirFauxSites(sites, { "metadonnees.fr": ["169.254.169.254"], "melange.fr": ["127.0.0.1", "10.0.0.8"] }); });
  after(async () => { await s.fermer(); });
  const attentes: number[] = [];
  const lire = async (d: string, plus: Parameters<typeof visiter>[1] = {}): Promise<Visite> => {
    attentes.length = 0;
    s.journal.length = 0;
    return visiter(d, { reseau: s.reseau, attendre: async (ms) => { attentes.push(ms); }, ...plus });
  };

  test("un site normal : pages utiles, trois secondes entre deux, aucun panier ni compte", async () => {
    const v = await lire("https://www.Pneus-Exemple.fr/pneus?x=1");
    assert.equal(v.resultat, "LUE");
    assert.equal(v.domaine, "pneus-exemple.fr");
    assert.equal(v.https, true);
    const vues = s.chemins();
    for (const c of ["/panier", "/mon-compte", "/recherche", "/politique-de-confidentialite"]) assert.ok(!vues.includes(c), c);
    assert.ok(!vues.some((c) => c.startsWith("/pneus/")), "aucune page de catalogue");
    assert.ok(attentes.length === v.requetes - 1 && attentes.every((a) => a > 2_500), JSON.stringify(attentes));
    assert.ok(s.journal.every((j) => j.methode === "GET" && j.entetes["user-agent"] === identiteRobot() && !j.entetes.cookie && !j.entetes.authorization));
    const types = v.documents.map((d) => d.type);
    for (const t of ["ACCUEIL", "MENTIONS_LEGALES", "CGV", "CONTACT", "LIVRAISON"]) assert.ok(types.includes(t as never), t);
    // Les conditions des particuliers sont lues avant celles des professionnels.
    const pdfs = v.documents.filter((d) => d.format === "pdf").map((d) => d.url);
    assert.match(pdfs[0], /individual/);
  });

  test("douze documents au plus, quel que soit le réglage", async () => {
    const v = await lire("lourd.fr", { politique: { maxDocuments: 500, delaiMs: 1, profondeur: 9 } });
    assert.equal(v.documents.length, 12);
    assert.ok(attentes.every((a) => a > 2_500), "le délai ne descend jamais sous trois secondes");
  });

  test("deux clics de profondeur, pas trois", async () => {
    const v = await lire("profond.fr");
    assert.deepEqual(v.documents.map((d) => new URL(d.url).pathname), ["/", "/aide", "/aide/retours"]);
  });

  test("un site fermé aux robots n’est pas lu", async () => {
    for (const d of ["ferme.fr", "ferme-pour-nous.fr"]) {
      const v = await lire(d);
      assert.equal(v.resultat, "REFUSEE", d);
      assert.deepEqual(s.chemins(), ["/robots.txt"], d);
      assert.equal(v.documents.length, 0);
    }
    assert.equal((await lire("refus.fr")).resultat, "REFUSEE");
  });

  test("le délai demandé par le site s’applique", async () => {
    const v = await lire("lent.fr");
    assert.equal(v.resultat, "LUE");
    assert.ok(attentes.every((a) => a > 19_000), JSON.stringify(attentes));
  });

  test("un site occupé est laissé tranquille le temps qu’il demande", async () => {
    const a = await lire("occupe.fr");
    assert.deepEqual([a.resultat, a.revenirDansMs], ["OCCUPEE", 7_200_000]);
    const b = await lire("essouffle.fr");
    assert.deepEqual([b.resultat, b.revenirDansMs], ["OCCUPEE", 3_600_000]);
    assert.equal(s.chemins().at(-1), "/cgv", "la visite s’arrête à la première réponse 429");
  });

  test("une redirection ne sort ni du site, ni de l’Internet public", async () => {
    const ailleurs = await lire("demenage.fr");
    assert.equal(ailleurs.documents.length, 0);
    assert.match(ailleurs.motif!, /redirigé vers nouveau\.fr/);
    assert.equal((await lire("vers-interne.fr")).resultat, "DESTINATION_INTERDITE");
    const v = await lire("lien-interne.fr");
    assert.equal(v.resultat, "LUE");
    assert.deepEqual(v.documents.map((d) => d.type), ["ACCUEIL", "MENTIONS_LEGALES"], "la page piégée est sautée, les autres sont lues");
    assert.equal((await lire("metadonnees.fr")).resultat, "DESTINATION_INTERDITE");
    assert.equal((await lire("melange.fr")).resultat, "DESTINATION_INTERDITE");
    assert.equal((await lire("boucle.fr")).resultat, "DESTINATION_INTERDITE");
    assert.equal(s.journal.filter((j) => /169\.254|internal/.test(j.hote)).length, 0);
  });

  test("un document démesuré est abandonné, la visite continue", async () => {
    const v = await lire("geant.fr");
    assert.deepEqual(v.documents.map((d) => d.type), ["ACCUEIL", "MENTIONS_LEGALES"]);
    assert.ok(v.octets < 200_000);
    await assert.rejects(recuperer("https://geant.fr/cgv", { reseau: s.reseau, maxOctets: 4_000_000 }), ReponseExcessive);
  });

  test("une page écrite pour l’étouffer est abandonnée ; à la deuxième, il s’en va", async () => {
    const v = await lire("piege.fr");
    assert.equal(v.resultat, "LUE");
    assert.deepEqual(v.documents.map((d) => [d.type, d.lisible, d.motif]), [["ACCUEIL", true, null], ["CGV", false, "page trop complexe"], ["MENTIONS_LEGALES", true, null], ["CONTACT", false, "page trop complexe"]]);
    assert.ok(!s.chemins().includes("/livraison"));
  });

  test("une page construite par JavaScript est signalée vide, pas devinée", async () => {
    const v = await lire("script.fr");
    assert.deepEqual([v.documents[0].lisible, v.documents[0].motif], [false, "page vide sans JavaScript"]);
  });

  test("une page réduite à un formulaire de contact n’est pas une page vide", async () => {
    const v = await lire("formulaire.fr");
    assert.deepEqual(v.documents.map((d) => [d.type, d.lisible]), [["ACCUEIL", true], ["CONTACT", true]]);
  });

  test("connexion coupée, nom inexistant : injoignable", async () => {
    assert.equal((await lire("coupe.fr")).resultat, "INJOIGNABLE");
    assert.equal((await lire("nulle-part.fr")).resultat, "INJOIGNABLE");
  });

  test("un document inchangé n’est pas retéléchargé", async () => {
    const connus = new Map([
      ["https://stable.fr/", { etag: '"v1"', modifieLe: null, empreinte: "abc", type: "ACCUEIL" as const }],
      ["https://stable.fr/mentions-legales", { etag: null, modifieLe: null, empreinte: "ancienne", type: "MENTIONS_LEGALES" as const }],
    ]);
    const v = await lire("stable.fr", { connus });
    assert.equal(servis, 0);
    assert.equal(v.octets < 5_000, true);
    assert.deepEqual(v.documents.map((d) => [d.type, d.inchange, d.empreinte === "abc"]), [["ACCUEIL", true, true], ["MENTIONS_LEGALES", false, false]]);
  });
});
