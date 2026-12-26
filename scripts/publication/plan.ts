/**
 * Le plan de site en ligne de commande.
 *
 *   npm run plan -- preparer [--sans-activer] [--accord]
 *   npm run plan -- etat
 *   npm run plan -- controler --adresse=http://localhost:3200 [--echantillon=100]
 *   npm run plan -- restaurer                    remet l'ensemble précédent
 *   npm run plan -- desactiver                   rend la main à l'ancien plan, calculé à la demande
 *
 * « controler » lit le site par HTTP, comme un moteur : l'index, chaque fichier,
 * puis un échantillon de pages dont il vérifie la réponse, l'adresse canonique et
 * l'absence de « noindex ».
 */
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { ADRESSES_MAX, desactiverPlan, OCTETS_MAX, preparerPlan, restaurerPlan } from "../../src/lib/publication/plan";
import { autoriserEcriture, duree, nombre, options } from "../collecte/garde";

const prisma = new PrismaClient();

async function controler(adresse: string, echantillon: number): Promise<number> {
  const debut = Date.now();
  let defauts = 0;
  const signaler = (m: string) => { defauts++; if (defauts <= 40) console.log(`  ✗ ${m}`); };
  const demander = async (url: string) => { const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "RecoursFrance-controle/1.0" } }); return { r, corps: await r.text() }; };
  // Une connexion que le serveur vient de fermer n'est pas un défaut du plan : on redemande une fois.
  const lire = (url: string) => demander(url).catch(() => demander(url));
  const locaux = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&")).pathname);
  const { r, corps } = await lire(`${adresse}/sitemap-index.xml`);
  if (r.status !== 200) throw new Error(`L’index répond ${r.status}.`);
  const fichiers = locaux(corps);
  if (!fichiers.length) signaler("l’index ne cite aucun fichier");
  const vues = new Map<string, string>();
  // Tirage au hachage : le même échantillon à chaque contrôle, réparti sur tous les fichiers. Il se
  // fait fichier par fichier : trier un million d'adresses d'un coup figeait l'outil plusieurs secondes.
  let tirage: [string, string][] = [];
  for (const f of fichiers) {
    const { r: rf, corps: xml } = await lire(adresse + f);
    const liste = locaux(xml);
    if (rf.status !== 200) signaler(`${f} répond ${rf.status}`);
    if (!xml.startsWith("<?xml") || !xml.trimEnd().endsWith("</urlset>")) signaler(`${f} n’est pas un fichier XML lisible`);
    else if (!liste.length) signaler(`${f} est vide`);
    if (liste.length > ADRESSES_MAX || Buffer.byteLength(xml) > OCTETS_MAX) signaler(`${f} dépasse les limites du protocole`);
    for (const c of liste) { if (vues.has(c)) signaler(`${c} est dans ${vues.get(c)} et dans ${f}`); vues.set(c, f); tirage.push([createHash("md5").update(c).digest("hex"), c]); }
    tirage = tirage.sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, echantillon);
    console.log(`  ${f} : ${nombre(liste.length)} adresses, ${nombre(Math.round(Buffer.byteLength(xml) / 1024))} Ko`);
  }
  const file = tirage.map(([, c]) => c);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = file.pop(); c; c = file.pop()) {
      const lue = await lire(adresse + c).catch((e: Error) => { signaler(`${c} ne répond pas : ${e.message}`); return null; });
      if (!lue) continue;
      const { r: rp, corps: html } = lue;
      if (rp.status !== 200) { signaler(`${c} répond ${rp.status}`); continue; }
      const canonique = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
      if (!canonique || (new URL(canonique).pathname.replace(/\/$/, "") || "/") !== c) signaler(`${c} a pour adresse canonique ${canonique ?? "rien"}`);
      if (/<meta name="(?:robots|googlebot)" content="[^"]*noindex/.test(html) || /noindex/.test(rp.headers.get("x-robots-tag") ?? "")) signaler(`${c} est dans le plan mais interdit l’indexation`);
    }
  }));
  console.log(`${nombre(vues.size)} adresses, ${fichiers.length} fichiers, ${tirage.length} pages ouvertes en ${duree(Date.now() - debut)} : ${defauts ? `${defauts} défauts` : "aucun défaut"}.`);
  return defauts;
}

async function main() {
  const { libres: [action], o } = options();
  switch (action) {
    case "preparer": {
      autoriserEcriture(false);
      const b = await preparerPlan(prisma, { activer: !o["sans-activer"], accord: o.accord === true });
      for (const f of b.fichiers) console.log(`  /sitemap-${f.nom}.xml : ${nombre(f.adresses)} adresses, ${nombre(Math.round(f.octets / 1024))} Ko`);
      for (const a of b.anomalies) console.log(`  ! ${a}`);
      console.log(`Plan ${b.id} ${b.etat === "ACTIF" ? "en ligne" : b.etat === "PREPARE" ? "prêt, pas encore en ligne" : "refusé"} : ${nombre(b.adresses)} adresses, ${duree(b.dureeMs)}.`);
      if (b.etat === "REFUSE") process.exitCode = 1;
      return;
    }
    case "etat": {
      const jeux = await prisma.jeuPlan.findMany({ orderBy: { creeLe: "desc" }, take: 5, include: { contenus: { select: { nom: true, adresses: true, modifieLe: true }, orderBy: { nom: "asc" } } } });
      if (!jeux.some((j) => j.etat === "ACTIF")) console.log("Aucun ensemble en ligne : le site sert l’ancien plan, calculé à la demande.");
      for (const j of jeux) console.log(`${j.id}  ${j.creeLe.toISOString().slice(0, 16).replace("T", " ")}  ${j.etat.padEnd(8)} ${nombre(j.adresses)} adresses, ${j.fichiers} fichiers${j.etat === "ACTIF" ? `\n${j.contenus.map((f) => `    ${f.nom} : ${nombre(f.adresses)}${f.modifieLe ? `, dernier changement ${f.modifieLe.toISOString().slice(0, 10)}` : ""}`).join("\n")}` : ""}`);
      return;
    }
    case "controler": if (typeof o.adresse !== "string") throw new Error("Précisez --adresse=http://localhost:3200"); if (await controler(o.adresse.replace(/\/+$/, ""), Number(o.echantillon ?? 100))) process.exitCode = 1; return;
    case "restaurer": { autoriserEcriture(false); const id = await restaurerPlan(prisma); console.log(id ? `Le plan ${id} est de nouveau en ligne.` : "Aucun plan précédent."); return; }
    case "desactiver": autoriserEcriture(false); console.log((await desactiverPlan(prisma)) ? "L’ancien plan de site répond de nouveau." : "Aucun plan n’était en ligne."); return;
    default: console.log("Actions : preparer, etat, controler, restaurer, desactiver"); process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
