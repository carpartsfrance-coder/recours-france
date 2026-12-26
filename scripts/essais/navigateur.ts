/**
 * Le site construit, vu dans un vrai navigateur, au téléphone et à l'ordinateur.
 *
 * Trois choses que les autres essais ne voient pas : le parcours d'un premier
 * visiteur, du bouton de la fiche au courrier prêt à envoyer ; le suivi d'une
 * entreprise, de la demande au courriel qui l'arrête en un clic ; et l'aspect des
 * pages dans chaque situation. Site local de démonstration seulement. L'adresse
 * donnée finit par « .invalid » : aucun courriel ne peut arriver nulle part.
 * Aucun lien extérieur n'est ouvert ; dossier et suivis sont effacés à la fin.
 *
 *   npm run build && npm run essai:navigateur -- [--sortie=dossier] [--echelle=2] [--sans-captures] [--port=3310]
 *
 * L'essai lance lui-même le site ; `--site=http://localhost:3310` en vise un déjà lancé,
 * sur la même base que celle de l'essai.
 *
 * Playwright n'est pas une dépendance du projet : installez-le à côté
 * (npm install --no-save playwright && npx playwright install chromium).
 */
import "./reglages";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import type { Message } from "../../src/lib/mailer";
import { envoyerSuivis } from "../../src/lib/suivis";
import { options } from "../collecte/garde";
import { exigerBaseLocale } from "./base-locale";
import { lancerSite, type SiteLance } from "./serveur";

/** Ce que le site ne fait pas, et n'a donc pas le droit d'écrire. */
const PREVENUE = /alerte|en cours|peut être informée|pourra être informée/i;
const RECIT = "Commande payée le 3 décembre, jamais reçue. Le service client ne répond plus à mes messages.";

/** Deux entreprises dont la vitrine porte des annonces légales. */
const SUIVIES = ["/entreprises/meubles-du-nord-exemple-000001057", "/entreprises/maison-des-lilas-exemple-000001032"];

/** Une page par situation que le cahier des charges demande de regarder. */
const SITUATIONS: [string, string][] = [
  ["riche", "/entreprises/pneus-exemple-000001016"],
  ["comptes-confidentiels", "/entreprises/maison-des-lilas-exemple-000001032"],
  ["homonyme", "/entreprises/pneus-exemple-000001024"],
  ["sans-litige", "/entreprises/salon-exemple-000001099"],
  ["petite-sans-chiffres", "/entreprises/petite-entreprise-exemple-000001222"],
  ["cessee", "/entreprises/meubles-du-nord-exemple-000001057"],
  ["incertaine", "/boutiques/velos-exemple-fr"],
  ["vendeur-change", "/boutiques/electro-exemple-fr"],
  ["place-de-marche", "/boutiques/marche-exemple-fr"],
  ["boutique-riche", "/boutiques/pneus-exemple-fr"],
  ["annuaire", "/annuaire/automobile/13-bouches-du-rhone"],
  ["boutiques", "/boutiques"],
  ["recherche-site", "/entreprises?q=pneus-exemple.fr"],
  ["signaler-site", "/signaler?q=pneus-exemple.fr"],
  ["accueil", "/"],
];

/** Une capture ne fait pas défiler la page : les images du bas attendraient toujours d'être demandées. */
const TOUT_CHARGER = `(async () => { for (const i of document.images) i.loading = "eager"; await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))); })()`;

const ECRANS = [
  { nom: "telephone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { nom: "ordinateur", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
];

/**
 * Dans la page : ce qui sort de l'écran sans pouvoir défiler, les mots de deux
 * éléments voisins écrits sans espace, et les liens vers d'autres sites.
 * Écrit en texte : le navigateur l'exécute tel quel.
 */
const REGARDER = `(() => {
  const bloc = (n) => { let e = n.parentElement; while (e && getComputedStyle(e).display.startsWith("inline")) e = e.parentElement; return e; };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const noeuds = [];
  while (w.nextNode()) {
    const n = w.currentNode, e = n.parentElement;
    if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(e.tagName)) continue;
    if (!n.data.trim()) { if (noeuds.length) noeuds[noeuds.length - 1].espace = true; continue; }
    if (e.checkVisibility && !e.checkVisibility()) continue;
    noeuds.push({ n, e, espace: false });
  }
  const colles = [], dehors = [];
  noeuds.forEach((b, i) => {
    const a = noeuds[i - 1];
    if (a && !a.espace && a.e !== b.e && /[\\p{L}\\d]$/u.test(a.n.data) && /^[\\p{L}\\d]/u.test(b.n.data) && bloc(a.n) === bloc(b.n)) {
      const entre = document.createRange(); entre.setStartAfter(a.n); entre.setEndBefore(b.n);
      if (!entre.cloneContents().querySelector("br")) colles.push(a.n.data.slice(-20) + "|" + b.n.data.slice(0, 20));
    }
    // Un texte réservé aux lecteurs d'écran tient dans un carré d'un pixel : personne ne le voit dépasser.
    for (let e = b.e; e; e = e.parentElement) { const c = e.getBoundingClientRect(); if (c.width <= 1 && c.height <= 1 && getComputedStyle(e).overflowX !== "visible") return; }
    const z = document.createRange(); z.selectNodeContents(b.n);
    for (const q of z.getClientRects()) {
      if (q.width < 2 || q.right <= innerWidth + 1) continue;
      let e = b.e, defile = false;
      while (e) { const o = getComputedStyle(e).overflowX; if (o === "auto" || o === "scroll") defile = true; e = e.parentElement; }
      if (!defile) dehors.push(b.n.data.trim().slice(0, 40) + " (+" + Math.round(q.right - innerWidth) + " px)");
      break;
    }
  });
  const liens = [...document.querySelectorAll("a[href^='http']")].filter((a) => a.origin !== location.origin);
  return {
    deborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    colles: [...new Set(colles)], dehors: [...new Set(dehors)],
    dehorsMalFaits: liens.filter((a) => a.protocol !== "https:" || a.target !== "_blank" || !a.rel.includes("noopener")).map((a) => a.href),
    sites: [...new Set(liens.map((a) => a.hostname))],
  };
})()`;

async function main() {
  const { o } = options();
  exigerBaseLocale();
  const lance: SiteLance | null = typeof o.site === "string" ? null : await lancerSite(Number(o.port ?? 3310));
  const site = lance?.site ?? String(o.site).replace(/\/+$/, "");
  if (!["localhost", "127.0.0.1"].includes(new URL(site).hostname)) throw new Error("Cet essai dépose un dossier : il ne vise qu’un site local.");
  const sortie = path.resolve(typeof o.sortie === "string" ? o.sortie : "captures");
  mkdirSync(sortie, { recursive: true });
  let rates = 0;
  const dire = (ok: boolean, quoi: string) => { if (!ok) rates++; console.log(`  ${ok ? "✓" : "✗"} ${quoi}`); };

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { chromium } = require("playwright");
  const nav = await chromium.launch();
  const prisma = new PrismaClient();
  try {
    for (const ecran of ECRANS) {
      console.log(`\nPremier visiteur, ${ecran.nom}`);
      // Une adresse par passage : deux dossiers identiques de la même personne ne comptent qu'une fois.
      const courriel = `camille-${ecran.nom}@exemple.invalid`;
      const contexte = await nav.newContext({ ...ecran, deviceScaleFactor: Number(o.echelle ?? 2), locale: "fr-FR", permissions: ["clipboard-read", "clipboard-write"] });
      const page = await contexte.newPage();
      const erreurs: string[] = [];
      const dehors: string[] = [];
      page.on("pageerror", (e: Error) => erreurs.push(e.message));
      page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") erreurs.push(m.text()); });
      page.on("request", (r: { url(): string }) => { const u = new URL(r.url()); if (u.protocol.startsWith("http") && u.origin !== site) dehors.push(u.origin); });
      const photo = async (nom: string) => { await page.evaluate("window.scrollTo(0, 0)"); await page.evaluate(TOUT_CHARGER); await page.screenshot({ path: path.join(sortie, `parcours-${nom}-${ecran.nom}.png`), fullPage: true }); };
      const haut = async (titre: string) => { const b = await page.getByRole("heading", { name: titre }).boundingBox(); return b !== null && b.y >= 0 && b.y < ecran.viewport.height; };
      const texte = async () => (await page.locator("body").innerText()).replace(/[\s  ]+/g, " ");

      // Une fiche sans avis ni comptes : le visiteur doit trouver quoi faire sans chercher.
      const fiche = "/entreprises/salon-exemple-000001099";
      await page.goto(`${site}${fiche}`, { waitUntil: "load" });
      const depart = page.locator(`main a[href^="/signaler/"]:visible`).first();
      dire(await depart.isVisible(), `le premier bouton est visible : « ${(await depart.innerText()).trim().replace(/\s+/g, " ")} »`);
      await depart.click();
      await page.waitForURL(/\/signaler\//);
      await page.getByRole("radiogroup", { name: "Nature du litige" }).waitFor();
      dire(/salon exemple/i.test(await texte()), "le formulaire vise la bonne entreprise");
      await photo("1-choix");

      const natures = page.getByRole("radiogroup", { name: "Nature du litige" }).getByRole("radio");
      await natures.nth(1).click();
      await page.getByRole("radiogroup", { name: "Précisez votre situation" }).getByRole("radio").first().click();
      await page.getByRole("radiogroup", { name: "Période" }).getByRole("radio").first().click();
      const recit = page.getByRole("textbox", { name: "Description des faits" });
      const suite = page.getByRole("button", { name: "Prévisualiser mon litige" });
      dire((await recit.inputValue()) === "", "le récit est vide : l’exemple n’est qu’une aide grisée");
      await suite.click();
      dire(/Décrivez les faits en une phrase ou deux/.test(await texte()), "sans récit, on lui dit ce qui manque");
      await recit.fill(RECIT);
      await page.getByRole("radiogroup", { name: "Solution souhaitée" }).getByRole("radio", { name: "Un remboursement" }).click();
      await natures.nth(0).click();
      await natures.nth(1).click();
      dire((await recit.inputValue()) === RECIT, "changer de nature de litige garde ce qu’il a écrit");
      await photo("2-recit");
      await suite.click();

      await page.getByLabel("Votre adresse électronique").waitFor();
      dire(await haut("Vérifiez ce qui sera publié"), "l’étape suivante s’ouvre sur son titre");
      dire(/Commande non reçue/.test(await texte()) && !(await texte()).includes(RECIT), "il voit ce qui sera public, sans son récit");
      await page.getByLabel("Votre adresse électronique").fill(courriel);
      await page.locator(".rfp-confirme").click({ position: { x: 14, y: 14 } });
      dire(/C’est vous qui écrivez à l’entreprise/.test(await texte()) && !PREVENUE.test(await texte()), "il sait que l’entreprise ne sera pas prévenue");
      await photo("3-verification");
      await page.getByRole("button", { name: "Publier mon litige" }).click();
      await page.getByRole("heading", { name: "Votre litige est en ligne" }).waitFor({ timeout: 20_000 });
      dire(await haut("Votre litige est en ligne"), "le dernier écran s’ouvre sur sa confirmation");
      dire(!PREVENUE.test(await texte()), "et n’annonce aucune alerte à l’entreprise");
      await photo("4-fin");

      const suivi = await page.getByRole("link", { name: "Ouvrir mon dossier" }).getAttribute("href");
      const courrier = page.getByRole("link", { name: "Préparer mon courrier" });
      dire(/^\/mon-espace\/dossier\/[\w-]{20,}$/.test(suivi ?? ""), "le dernier écran donne le lien privé du dossier");
      const reference = (await texte()).match(/RF-\d{4}-\d{2}-\d{5}/)?.[0] ?? "";
      await courrier.click();
      await page.getByRole("heading", { name: "Votre courrier de réclamation" }).waitFor();
      const lettre = await texte();
      dire(/salon exemple/i.test(lettre) && /recommandé avec avis de réception/.test(lettre), "le courrier est prêt, à un clic");
      await photo("5-courrier");

      // Le dossier est public tout de suite, sans rien de privé.
      await page.goto(`${site}${fiche}`, { waitUntil: "load" });
      const html = await page.content();
      dire(Boolean(reference) && html.includes(reference), "son dossier paraît aussitôt sur la fiche");
      dire(!html.includes(courriel) && !html.includes("Commande payée le 3") && !html.includes((suivi ?? "?").split("/").pop()!), "ni son adresse, ni son récit, ni son lien privé n’y figurent");
      await photo("6-fiche");

      // Il change d'avis : tout disparaît.
      await page.goto(`${site}${suivi}`, { waitUntil: "load" });
      dire((await texte()).includes(RECIT), "son récit est dans son dossier privé, tel qu’il l’a écrit");
      await photo("7-dossier");
      await page.getByText("Je demande la suppression définitive").click();
      await page.getByRole("button", { name: "Supprimer mon signalement" }).click();
      await page.waitForFunction("!/Suppression…/.test(document.body.innerText)");
      await page.waitForTimeout(500);
      const apres = await page.goto(`${site}${fiche}`, { waitUntil: "load" });
      dire(apres.status() === 200 && !(await page.content()).includes(reference), "supprimé, il disparaît aussitôt de la fiche");
      const prive = await contexte.request.get(`${site}${suivi}`);
      dire(!(await prive.text()).includes(RECIT), `et son lien privé n’ouvre plus rien (${prive.status()})`);
      dire(erreurs.length === 0, erreurs.length ? `erreurs du navigateur : ${[...new Set(erreurs)].join(" ; ")}` : "aucune erreur dans le navigateur");
      dire(dehors.length === 0, dehors.length ? `demandes extérieures : ${[...new Set(dehors)].join(", ")}` : "aucune demande vers un autre site");
      await contexte.close();
    }

    for (const ecran of ECRANS) {
      console.log(`\nSuivre une entreprise, ${ecran.nom}`);
      const courriel = `suivi-${ecran.nom}@exemple.invalid`;
      const siens = { where: { email: courriel } };
      const restants = () => prisma.suiviEntreprise.count(siens);
      const ouvrirContexte = async (plus: Record<string, unknown> = {}, robot = false) => {
        const c = await nav.newContext({ ...ecran, deviceScaleFactor: Number(o.echelle ?? 2), locale: "fr-FR", ...plus });
        // Ce navigateur se déclare conduit par un programme ; celui d'une personne, non.
        if (!robot) await c.addInitScript("Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })");
        return { c, page: await c.newPage() };
      };
      const lire = async (page: { locator(s: string): { innerText(): Promise<string> } }) => (await page.locator("main").innerText()).replace(/\s+/g, " ");
      // Une seule entreprise les fois suivantes : au-delà de dix demandes par minute, le site refuse.
      const demander = async (chemins = SUIVIES.slice(0, 1)) => {
        for (const chemin of chemins) {
          await visiteur.page.goto(`${site}${chemin}/suivre`, { waitUntil: "load" });
          await visiteur.page.getByLabel("Votre adresse email").fill(courriel);
          await visiteur.page.locator("main form button[type=submit]").click();
          await visiteur.page.getByRole("status").waitFor();
        }
      };
      const visiteur = await ouvrirContexte();
      const erreurs: string[] = [];
      visiteur.page.on("pageerror", (e: Error) => erreurs.push(e.message));
      visiteur.page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") erreurs.push(m.text()); });
      const photo = (nom: string) => visiteur.page.screenshot({ path: path.join(sortie, `suivi-${nom}-${ecran.nom}.png`), fullPage: true });
      try {
        await visiteur.page.goto(`${site}${SUIVIES[0]}/suivre`, { waitUntil: "load" });
        dire(/Ces emails ne partent pas en ce moment/.test(await lire(visiteur.page)), "tant que rien ne part, la page le dit");
        await photo("1-demande");
        await demander(SUIVIES);
        dire((await restants()) === SUIVIES.length, `la demande est gardée : « ${(await visiteur.page.getByRole("status").innerText()).slice(0, 60)}… »`);
        await photo("2-reponse");

        // La vraie nuit compose le courriel ; on le lit au lieu de l'envoyer.
        const recevoir = async () => {
          const recus: Message[] = [];
          await prisma.suiviEntreprise.updateMany({ ...siens, data: { creeLe: new Date("2026-01-10"), dernierEssaiLe: null, annoncesEnvoyees: [] } });
          await envoyerSuivis(prisma, { maintenant: new Date(), plafond: 50, envoyer: async (m) => { recus.push(m); return { envoye: true }; } });
          return recus.find((m) => m.destinataire === courriel)!;
        };
        const lettre = await recevoir();
        dire(/^Nouvelles annonces légales sur 2 entreprises/.test(lettre.sujet), `un seul courriel : « ${lettre.sujet} »`);
        await visiteur.page.setContent(lettre.html);
        await photo("3-courriel");

        /** Le lien du courriel, ouvert sur le site de l'essai. */
        const lien = (m: Message, quoi: string) => { const u = new URL(m.texte.match(new RegExp(`https?://\\S+\\?${quoi}\\S*`))![0]); return `${site}${u.pathname}${u.search}`; };
        const robot = await ouvrirContexte({}, true);
        await robot.page.goto(lien(lettre, "tout=oui"), { waitUntil: "networkidle" });
        await robot.c.request.get(lien(lettre, "tout=oui"));
        dire((await restants()) === SUIVIES.length, "un contrôle automatique du lien n’arrête rien");
        await robot.c.close();

        await visiteur.page.goto(lien(lettre, "entreprise="), { waitUntil: "load" });
        await visiteur.page.getByRole("status").waitFor();
        dire(/C’est arrêté/.test(await lire(visiteur.page)) && (await restants()) === 1, "un clic dans le courriel arrête cette entreprise, sans rien presser d’autre");
        await photo("4-une-arretee");
        await visiteur.page.getByRole("button", { name: "Arrêter tous mes suivis" }).click();
        await visiteur.page.getByText("votre adresse est effacée").waitFor();
        dire((await restants()) === 0, "et un bouton arrête le reste : l’adresse est effacée");

        await demander();
        await visiteur.page.goto(lien(await recevoir(), "tout=oui"), { waitUntil: "load" });
        await visiteur.page.getByText("votre adresse est effacée").waitFor();
        dire((await restants()) === 0, "« Arrêter tous mes suivis » : un seul clic aussi");
        await photo("5-tout-arrete");

        await demander();
        const muet = await ouvrirContexte({ javaScriptEnabled: false });
        await muet.page.goto(lien(await recevoir(), "tout=oui"), { waitUntil: "load" });
        const avant = await lire(muet.page);
        await muet.page.getByRole("button", { name: "Arrêter tous mes suivis" }).click();
        await muet.page.getByRole("status").waitFor();
        dire(!/ne recevrez plus|arrêté/.test(avant) && (await restants()) === 0, "sans JavaScript, le bouton de la page suffit, et rien n’est dit arrêté avant");
        await muet.c.close();
        dire(erreurs.length === 0, erreurs.length ? `erreurs du navigateur : ${[...new Set(erreurs)].join(" ; ")}` : "aucune erreur dans le navigateur");
      } finally { await prisma.suiviEntreprise.deleteMany(siens); await visiteur.c.close(); }
    }

    if (o["sans-captures"] !== true) {
      console.log("\nSituations");
      const sites = new Set<string>();
      for (const ecran of ECRANS) {
        const contexte = await nav.newContext({ ...ecran, deviceScaleFactor: Number(o.echelle ?? 2), locale: "fr-FR" });
        for (const [nom, chemin] of SITUATIONS) {
          const page = await contexte.newPage();
          const erreurs: string[] = [];
          page.on("pageerror", (e: Error) => erreurs.push(e.message));
          page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") erreurs.push(m.text()); });
          const r = await page.goto(`${site}${chemin}`, { waitUntil: "load" });
          const vu = (await page.evaluate(REGARDER)) as { deborde: number; colles: string[]; dehors: string[]; dehorsMalFaits: string[]; sites: string[] };
          vu.sites.forEach((x) => sites.add(x));
          const defauts = [
            vu.deborde ? `déborde de ${vu.deborde} px` : "", vu.dehors.length ? `sort de l’écran : ${vu.dehors.join(" ; ")}` : "", vu.colles.length ? `mots collés : ${vu.colles.join(" ; ")}` : "",
            vu.dehorsMalFaits.length ? `liens extérieurs à revoir : ${vu.dehorsMalFaits.join(" ; ")}` : "", erreurs[0] ?? "",
          ].filter(Boolean);
          await page.evaluate(TOUT_CHARGER);
          await page.screenshot({ path: path.join(sortie, `${nom}-${ecran.nom}.png`), fullPage: true });
          dire(r.status() === 200 && defauts.length === 0, `${nom}, ${ecran.nom} : ${r.status()}${defauts.length ? `, ${defauts.join(" — ")}` : ""}`);
          await page.close();
        }
        await contexte.close();
      }
      console.log(`  Sites extérieurs cités, non ouverts : ${[...sites].sort().join(", ")}`);
    }
  } finally { await nav.close(); await prisma.$disconnect(); await lance?.arreter(); }
  console.log(rates ? `\n${rates} contrôle(s) en échec.` : `\nTous les contrôles sont réussis. Captures dans ${sortie}`);
  if (rates) process.exitCode = 1;
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
