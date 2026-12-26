/**
 * De faux sites, servis en local, pour essayer le robot sans déranger personne.
 *
 * Un serveur HTTP et un serveur HTTPS répondent à la place de tous les noms de
 * domaine demandés. Le robot croit visiter « https://pneus-exemple.fr » : mêmes
 * adresses, mêmes redirections, même certificat vérifié. Rien ne sort de la
 * machine, et chaque requête reçue est notée pour être contrôlée ensuite.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Reseau } from "../../src/lib/robot/reseau";

export type PageFausse = string | Buffer | { statut?: number; type?: string; entetes?: Record<string, string>; corps?: string | Buffer } | ((q: IncomingMessage, r: ServerResponse) => void);
/** Domaine → chemin → page. Un domaine absent n'existe pas (échec de résolution). */
export type FauxSites = Record<string, Record<string, PageFausse>>;
export type Requete = { hote: string; chemin: string; ms: number; entetes: http.IncomingHttpHeaders; methode: string };

/** Le réseau du robot quand tous les sites sont sur cette machine. Un nom inconnu n'existe pas. */
export function reseauLocal(existe: (hote: string) => boolean, essai: NonNullable<Reseau["essai"]>, adresses: Record<string, string[]> = {}): Reseau {
  return {
    resoudre: async (hote) => {
      const nu = hote.replace(/^www\./, "");
      const donnees = adresses[hote] ?? adresses[nu];
      if (donnees) return donnees.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
      if (existe(hote) || existe(nu)) return [{ address: "127.0.0.1", family: 4 }];
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hote}`), { code: "ENOTFOUND" });
    },
    adresseAutorisee: (ip) => ip === "127.0.0.1",
    portAutorise: (p) => p === "",
    essai,
  };
}

/** Un certificat fait pour l'essai, valable deux jours, que personne d'autre ne reconnaît. */
export function certificatEssai(noms: string[]): { key: string; cert: string } {
  const dossier = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "recours-certificat-"));
  const [cle, certificat] = [path.join(dossier, "cle.pem"), path.join(dossier, "certificat.pem")];
  writeFileSync(path.join(dossier, "vide.cnf"), "[req]\ndistinguished_name=dn\n[dn]\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-keyout", cle, "-out", certificat, "-subj", "/CN=Essais locaux", "-addext", `subjectAltName=${noms.join(",")}`, "-config", path.join(dossier, "vide.cnf")], { stdio: "pipe" });
  const [key, cert] = [readFileSync(cle, "utf8"), readFileSync(certificat, "utf8")];
  rmSync(dossier, { recursive: true });
  return { key, cert };
}

export type ServeurFaux = { reseau: Reseau; journal: Requete[]; sites: FauxSites; chemins: (hote?: string) => string[]; fermer: () => Promise<void> };

export async function servirFauxSites(sites: FauxSites, adresses: Record<string, string[]> = {}): Promise<ServeurFaux> {
  const noms = [...new Set([...Object.keys(sites), ...Object.keys(adresses)])];
  const { key, cert } = certificatEssai(noms.length ? noms.flatMap((n) => [`DNS:${n}`, `DNS:*.${n}`]) : ["DNS:exemple.fr"]);

  const journal: Requete[] = [];
  const repondre = (q: IncomingMessage, r: ServerResponse) => {
    const hote = (q.headers.host ?? "").replace(/:\d+$/, "");
    const url = new URL(q.url ?? "/", `http://${hote}`);
    journal.push({ hote, chemin: url.pathname + url.search, ms: Date.now(), entetes: q.headers, methode: q.method ?? "" });
    const site = sites[hote] ?? sites[hote.replace(/^www\./, "")];
    const page = site?.[url.pathname + url.search] ?? site?.[url.pathname];
    if (page === undefined) { r.writeHead(404, { "content-type": "text/html; charset=utf-8" }); r.end("<html><body><h1>Page introuvable</h1></body></html>"); return; }
    if (typeof page === "function") return page(q, r);
    const p = typeof page === "string" || Buffer.isBuffer(page) ? { corps: page } : page;
    const corps = p.corps ?? "";
    const type = p.type ?? (Buffer.isBuffer(corps) ? "application/pdf" : url.pathname === "/robots.txt" ? "text/plain; charset=utf-8" : "text/html; charset=utf-8");
    r.writeHead(p.statut ?? 200, { "content-type": type, ...p.entetes });
    r.end(corps);
  };
  const serveurs = [http.createServer(repondre), https.createServer({ key, cert }, repondre)];
  await Promise.all(serveurs.map((s) => new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok))));
  const [portHttp, portHttps] = serveurs.map((s) => (s.address() as AddressInfo).port);

  return {
    reseau: reseauLocal((h) => Boolean(sites[h]), { http: portHttp, https: portHttps, autorite: cert }, adresses), journal, sites,
    chemins: (hote) => journal.filter((j) => !hote || j.hote === hote).map((j) => j.chemin),
    fermer: async () => { await Promise.all(serveurs.map((s) => new Promise<void>((ok) => { s.closeAllConnections(); s.close(() => ok()); }))); },
  };
}
