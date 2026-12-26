/**
 * Une page déjà en mémoire cesse-t-elle vraiment de nommer une société retirée ?
 *
 * Les autres essais composent les pages sans serveur. Ici le site construit
 * tourne pour de bon, avec ses pages en mémoire : on y met toutes les fiches, on
 * retire une société puis un site dans la base, comme le ferait un import de
 * nuit, et l'on regarde ce que reçoit le visiteur suivant. Puis on retire une
 * société que personne ne redemande, et l'on redémarre le site. Tout revient en
 * place à la fin. Base et site locaux seulement.
 *
 *   npm run build && npm run essai:cache -- [--siren=000001032] [--domaine=pneus-exemple.fr] [--port=3310]
 *
 * L'essai lance lui-même le site. Pour en viser un déjà lancé, sans le
 * redémarrage : SECRET_INTERNE=<le sien> npm run essai:cache -- --site=http://localhost:3310
 */
import "./reglages";
import { PrismaClient } from "@prisma/client";
import { lever, retirer } from "../../src/lib/faits/retraits";
import { purger } from "../../src/lib/publication/purge";
import { reconstruire } from "../../src/lib/publication/reconstruire";
import { duree, options } from "../collecte/garde";
import { visiter, type Visite } from "../mesure/visiteur";
import { exigerBaseLocale } from "./base-locale";
import { lancerSite, type SiteLance } from "./serveur";

const MAX = 600;

async function main() {
  exigerBaseLocale();
  const { o } = options();
  const texte = (v: string | true | undefined, defaut: string) => (typeof v === "string" ? v : defaut);
  const lance: SiteLance | null = typeof o.site === "string" ? null : await lancerSite(Number(o.port ?? 3310));
  if (lance) process.env.SECRET_INTERNE = lance.secret;
  const site = lance?.site ?? texte(o.site, "").replace(/\/+$/, "");
  const prisma = new PrismaClient();
  let rates = 0;
  const dire = (ok: boolean, quoi: string) => { if (!ok) rates++; console.log(`  ${ok ? "✓" : "✗"} ${quoi}`); };

  try {
    if (!process.env.SECRET_INTERNE) throw new Error("Posez SECRET_INTERNE : la même valeur que celle du site visé.");
    const societe = await prisma.entreprise.findUniqueOrThrow({ where: { siren: texte(o.siren, "000001032") }, select: { siren: true, slug: true, denomination: true } });
    const boutique = await prisma.boutique.findUniqueOrThrow({ where: { domaine: texte(o.domaine, "pneus-exemple.fr") }, select: { domaine: true, slug: true } });
    const fiches = [
      ...(await prisma.entreprise.findMany({ select: { slug: true }, orderBy: { siren: "asc" }, take: MAX })).map((e) => `/entreprises/${e.slug}`),
      ...(await prisma.boutique.findMany({ select: { slug: true }, orderBy: { domaine: "asc" }, take: MAX })).map((b) => `/boutiques/${b.slug}`),
    ];
    const ouvrir = (chemin: string) => visiter(`${site}${chemin}`, "visiteur", false);
    const enMemoire = (v: Visite) => v.entetes["x-nextjs-cache"] === "HIT";
    // Une page effacée n'est pas gardée tout de suite : elle était peut-être déjà en préparation. On repart d'une mémoire neuve.
    const memoireNeuve = () => (lance ? lance.redemarrer() : new Promise<void>((r) => setTimeout(r, 31_000)));

    for (const c of [
      { type: "ENTREPRISE" as const, cle: societe.siren, chemin: `/entreprises/${societe.slug}`, nom: societe.denomination, motifs: [societe.denomination, societe.siren, societe.slug], ailleurs: [`/api/entreprises/${societe.siren}`, `/entreprises/${societe.slug}/fiche.pdf`, `/entreprises/${societe.slug}/dossiers`, `/signaler/${societe.slug}`] },
      { type: "BOUTIQUE" as const, cle: boutique.domaine, chemin: `/boutiques/${boutique.slug}`, nom: boutique.domaine, motifs: [boutique.domaine, `/boutiques/${boutique.slug}`], ailleurs: [`/boutiques/${boutique.slug}/signaler-une-erreur`] },
    ]) {
      console.log(`\n${c.nom}`);
      // L'adresse demandée revient dans le corps d'une page « introuvable » : c'est le visiteur qui l'a écrite.
      const nomme = (v: Visite) => { const corps = v.statut === 404 ? decodeURIComponent(new URL(v.adresse).pathname).split("/").filter(Boolean).reduce((t, x) => t.replaceAll(x, ""), v.corps) : v.corps; return c.motifs.some((m) => corps.toLowerCase().includes(m.toLowerCase())); };

      // La première demande fabrique la page, la seconde la prend en mémoire.
      if (c.type === "BOUTIQUE") await memoireNeuve();
      // Un moteur ne repasse souvent qu'une fois sur une ancienne adresse : la toute première réponse doit être la bonne.
      const ancienne = c.type === "BOUTIQUE" ? c.chemin.toUpperCase().replace("/BOUTIQUES/", "/boutiques/") : `/entreprises/ancien-nom-${c.cle}`;
      const renvoi = await ouvrir(ancienne);
      dire(renvoi.statut === 308 && renvoi.entetes.location === c.chemin, `une ancienne adresse renvoie à la fiche, et à elle seule, dès la première visite (${renvoi.statut} vers ${renvoi.entetes.location})`);
      const avant = new Map<string, Visite>();
      for (const f of fiches) { await ouvrir(f); avant.set(f, await ouvrir(f)); }
      const pages = fiches.filter((f) => avant.get(f)!.statut === 200);
      dire(pages.length > 1 && pages.every((f) => enMemoire(avant.get(f)!)), `${pages.length} fiches sont en mémoire`);
      const nommantes = pages.filter((f) => f !== c.chemin && nomme(avant.get(f)!));
      dire(avant.get(c.chemin)?.statut === 200 && nommantes.length > 0, `sa fiche répond, et ${nommantes.length} autres la nomment : ${nommantes.join(", ")}`);

      const depart = performance.now();
      // Une opposition efface la société de la base : seule une modération se lève sans la réimporter.
      const demande = { type: c.type, cle: c.cle, origine: "MODERATION" as const, motif: "essai du cache", auteur: "essai" };
      const chemins = await retirer(prisma, demande);
      const effacees = await purger(prisma, { adresse: site });
      dire(effacees.motif === null, `retrait enregistré, ${effacees.effacees} pages effacées en ${duree(performance.now() - depart)}${effacees.motif ? ` : ${effacees.motif}` : ""}`);
      dire(nommantes.every((f) => chemins.includes(f)), "toutes celles qui la nommaient en font partie");

      // Le visiteur suivant, et celui dont le navigateur a gardé la page d'avant.
      const suivant = await ouvrir(c.chemin);
      dire(suivant.statut === 404 && !nomme(suivant), `sa fiche répond ${suivant.statut} dès la demande suivante`);
      const garde = avant.get(c.chemin)!.entetes.etag;
      const revenu = await fetch(`${site}${c.chemin}`, { headers: garde ? { "if-none-match": garde } : {}, redirect: "manual" });
      dire(Boolean(garde) && revenu.status === 404, `un navigateur qui l’avait gardée reçoit ${revenu.status}, pas « inchangée »`);
      const restent: string[] = [];
      for (const f of nommantes) { const v = await ouvrir(f); if (v.statut !== 200 || nomme(v)) restent.push(`${f} (${v.statut})`); }
      dire(restent.length === 0, restent.length ? `encore nommée sur ${restent.join(", ")}` : "les autres fiches restent en ligne et ne la nomment plus");
      const autour: string[] = [];
      for (const a of c.ailleurs) { const v = await ouvrir(a); if (v.statut !== 404 || nomme(v)) autour.push(`${a} (${v.statut})`); }
      dire(autour.length === 0, autour.length ? `répond encore : ${autour.join(", ")}` : "ses formulaires, son PDF et ses données ne répondent plus");

      await lever(prisma, demande, "fin de l’essai");
      await reconstruire(prisma);
      await purger(prisma, { adresse: site });
      const revenues: string[] = [];
      for (const f of [c.chemin, ...nommantes]) { const v = await ouvrir(f); if (v.statut !== 200 || !nomme(v)) revenues.push(`${f} (${v.statut})`); }
      dire(revenues.length === 0, revenues.length ? `n’est pas revenue sur ${revenues.join(", ")}` : "retrait levé : tout revient");
    }

    if (lance) {
      console.log("\nLe site redémarre juste après un retrait");
      const chemin = `/entreprises/${societe.slug}`;
      const demande = { type: "ENTREPRISE" as const, cle: societe.siren, origine: "MODERATION" as const, motif: "essai du cache", auteur: "essai" };
      await memoireNeuve();
      await ouvrir(chemin);
      dire(enMemoire(await ouvrir(chemin)), "la fiche est en mémoire");
      await retirer(prisma, demande);
      const effacees = await purger(prisma, { adresse: site });
      dire(effacees.motif === null, "elle est retirée, et personne ne la redemande");
      await lance.redemarrer();
      const apres = await ouvrir(chemin);
      dire(apres.statut === 404, `après le redémarrage, elle répond ${apres.statut}`);
      await lever(prisma, demande, "fin de l’essai");
      await reconstruire(prisma);
      await purger(prisma, { adresse: site });
      dire((await ouvrir(chemin)).statut === 200, "retrait levé : elle revient");
    }
  } finally { await prisma.$disconnect(); await lance?.arreter(); }
  console.log(rates ? `\n${rates} contrôle(s) en échec.` : "\nTous les contrôles sont réussis.");
  if (rates) process.exitCode = 1;
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
