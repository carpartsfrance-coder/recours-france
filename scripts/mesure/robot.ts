/**
 * Ce que coûte la visite d'un site : temps, trafic, place en base.
 *
 *   npm run mesure:robot -- [--sites=400] [--parallele=30] [--attendre] [--sortie=releve.json]
 *
 * L'unité est le site, pas la fiche : les conditions de vente d'un réseau se
 * lisent une fois, quel que soit le nombre de ses magasins. De faux sites
 * marchands, au poids des vrais (22 Ko par page une fois comprimée, un document
 * PDF pour un site sur cinq), sont servis sur la machine et lus par le vrai robot.
 *
 * L'attente entre deux pages d'un même site est comptée, pas vécue : elle seule
 * prendrait des heures. Avec `--attendre`, elle est vécue.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { passer } from "../../src/lib/robot/file";
import { nombre, options } from "../collecte/garde";
import { servirFauxSites, type FauxSites, type PageFausse } from "../essais/faux-sites";
import { page, rcs, sirenExemple, sitePneus } from "../essais/sites-exemples";
import { avecBaseJetable } from "./base-jetable";
import { ouvrirRelais } from "./relais";

/** Une page d'accueil médiane pèse 22 Ko de HTML comprimé (Web Almanac 2025), six fois plus une fois dépliée. */
const PAGE_COMPRIMEE = 22_000;
const PDF_OCTETS = 300_000;

/** Ce que porte une vraie page en plus de son texte : menus, réglages, scripts en ligne. */
function habiller(html: string): string {
  const texte = gzipSync(html).length;
  const reglages = randomBytes(Math.max(0, Math.round((PAGE_COMPRIMEE - texte) * 0.87))).toString("hex");
  const menus = '<li class="menu__entree"><span class="menu__libelle">Rayon</span></li>'.repeat(1_100);
  return html.replace("</body>", `<ul class="menu">${menus}</ul><script type="application/json">"${reglages}"</script></body>`);
}

/** Un vrai serveur comprime ses pages, et la moitié disent « rien de neuf » quand on revient. */
function servie(contenu: string | Buffer, avecEtag: boolean): PageFausse {
  const html = typeof contenu === "string";
  const corps = html ? gzipSync(habiller(contenu)) : Buffer.concat([contenu, Buffer.from("\n%"), randomBytes(PDF_OCTETS).map((o) => (o === 10 || o === 13 ? 32 : o))]);
  const etag = `"${randomBytes(6).toString("hex")}"`;
  return (q, r) => {
    if (avecEtag && q.headers["if-none-match"] === etag) { r.writeHead(304); r.end(); return; }
    r.writeHead(200, { "content-type": html ? "text/html; charset=utf-8" : "application/pdf", ...(html ? { "content-encoding": "gzip" } : {}), ...(avecEtag ? { etag } : {}) });
    r.end(corps);
  };
}

const PIED = ["Mentions légales|/mentions-legales", "Conditions générales de vente|/cgv", "Livraison|/livraison", "Retours et remboursements|/retours", "Contact|/contact"].map((l) => l.split("|")).map(([t, u]) => `<a href="${u}">${t}</a>`).join(" ");
const CONDITIONS = `<h2>Livraison</h2><p>Les articles sont livrés sous 5 jours ouvrés.</p><h2>Droit de rétractation</h2><p>Le Client dispose d'un délai de 14 jours à compter de la réception. Les frais de retour sont à la charge du Client.</p><h2>Médiation</h2><p>En cas de litige, le Client peut saisir gratuitement le Médiateur Exemple, 1 rue des Essais, 75000 Paris, www.mediateur-exemple.fr.</p>`;

function fauxSites(combien: number): { sites: FauxSites; societes: { siren: string; nom: string; domaine: string }[] } {
  const sites: FauxSites = {};
  const societes = Array.from({ length: combien }, (_, i) => ({ siren: sirenExemple(100_000 + i), nom: `VENTE EXEMPLE ${i}`, domaine: `vente-${i}-exemple.fr` }));
  societes.forEach(({ siren, nom, domaine }, i) => {
    const bruts: FauxSites = i % 5 === 0
      ? sitePneus({ domaine, nom, siren })
      : { [domaine]: {
        "/": page("Boutique en ligne", `<p>Commandez en ligne, recevez chez vous.</p>`, PIED),
        "/mentions-legales": page("Mentions légales", `<h2>Éditeur du site</h2><p>Le site ${domaine} est édité par la société ${rcs(nom, siren)}.</p><h2>Hébergement</h2><p>Serveurs Exemple, RCS Lille ${sirenExemple(900_001)}.</p>`, PIED),
        "/cgv": page("Conditions générales de vente", `<p>Version en vigueur au 1er octobre 2026</p>${CONDITIONS}`, PIED),
        "/livraison": page("Livraison", "<h2>Délais</h2><p>Vos articles sont livrés sous 5 jours ouvrés.</p>", PIED),
        "/retours": page("Retours et remboursements", "<h2>Retourner un article</h2><p>Vous avez 14 jours. Les frais de retour sont à la charge du Client.</p>", PIED),
        "/contact": page("Contact", `<h2>Service client</h2><p>Par courriel : service.client@${domaine}</p><p>Par téléphone : 03 20 00 ${String(i % 100).padStart(2, "0")} 01, du lundi au vendredi de 9h à 18h.</p>`, PIED),
      } };
    for (const [hote, pages] of Object.entries(bruts)) sites[hote] = Object.fromEntries(Object.entries(pages).map(([chemin, p]) => [chemin, chemin !== "/robots.txt" && (typeof p === "string" || Buffer.isBuffer(p)) ? servie(p, i % 2 === 0) : p]));
  });
  return { sites, societes };
}

async function main() {
  const { o } = options();
  const combien = Math.min(5_000, Number(o.sites) || 400);
  const parallele = Math.min(40, Number(o.parallele) || 30);
  const { sites, societes } = fauxSites(combien);
  const serveur = await servirFauxSites(sites);
  try {
    await avecBaseJetable("robot", async ({ url, taille }) => {
      const relais = await ouvrirRelais(url);
      const client = new PrismaClient({ datasourceUrl: relais.url });
      try {
        await client.entreprise.createMany({ data: societes.map((s) => ({ siren: s.siren, slug: `${s.nom.toLowerCase().replaceAll(" ", "-")}-${s.siren}`, denomination: s.nom, secteur: "vente-distance", departement: "59" })) });
        await client.domaineWeb.createMany({ data: societes.map((s) => ({ domaine: s.domaine, origine: "mesure" })) });
        const passages = [];
        for (const nom of ["première visite", "relecture"]) {
          await client.domaineWeb.updateMany({ data: { prochainPassageLe: null } });
          const [place, avant] = [taille(), { ...relais.octets }];
          let attendu = 0;
          const depart = performance.now();
          const b = await passer(client, { limite: combien, parallele, dureeMaxMs: 3 * 3_600_000, reseau: serveur.reseau, ...(o.attendre ? {} : { attendre: async (ms: number) => { attendu += ms; } }) });
          const dureeMs = performance.now() - depart;
          const par = (n: number) => n / b.visites;
          const m = {
            passage: nom, sites: b.visites, lus: b.lues, erreurs: b.erreurs, parallele, documentsParSite: par(b.documents), requetesParSite: par(b.requetes), octetsRecusParSite: Math.round(par(b.octets)), contactsParSite: par(b.canaux),
            travailMsParSite: Math.round(par(dureeMs)), attenteMsParSite: Math.round(par(attendu)), versLaBaseParSite: Math.round(par(relais.octets.envoyes - avant.envoyes)), depuisLaBaseParSite: Math.round(par(relais.octets.recus - avant.recus)),
            baseParSiteOctets: Math.round(par(taille() - place)), memoireMo: Math.round(process.memoryUsage().rss / 1e6),
          };
          passages.push(m);
          const v = (n: number) => n.toFixed(1).replace(".", ",");
          console.log(`${nom.padEnd(16)} ${nombre(m.sites)} sites, ${nombre(m.lus)} lus, ${m.erreurs} erreur(s) · par site : ${v(m.requetesParSite)} requêtes, ${v(m.documentsParSite)} documents, ${nombre(Math.round(m.octetsRecusParSite / 1000))} Ko reçus, ${v(m.contactsParSite)} contacts, ${o.attendre ? "attente comprise" : `${v(m.attenteMsParSite / 1000)} s d’attente`}, ${m.travailMsParSite} ms de travail, +${v(m.baseParSiteOctets / 1000)} Ko en base`);
        }
        if (typeof o.sortie === "string") {
          await mkdir(path.dirname(path.resolve(o.sortie)), { recursive: true });
          await writeFile(o.sortie, `${JSON.stringify({ mesureLe: new Date().toISOString(), attenteVecue: Boolean(o.attendre), pageComprimeeOctets: PAGE_COMPRIMEE, pdfOctets: PDF_OCTETS, passages }, null, 1)}\n`);
        }
      } finally {
        await client.$disconnect();
        await relais.fermer();
      }
    });
  } finally {
    await serveur.fermer();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
