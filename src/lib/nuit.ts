/**
 * La chaîne de la nuit.
 *
 * Ce que le site montre dépend de travaux qui se suivent : lire les sources,
 * visiter des sites, recomposer les fiches touchées, effacer du cache celles
 * qui ont changé, prévenir ceux qui les suivent, refaire les listes, puis le plan
 * de site. Dans un autre ordre, le plan ou un courriel annoncerait un changement
 * que la page ne montre pas encore. La mesure vient en dernier : elle
 * photographie ce que Google va trouver.
 *
 * Une étape qui échoue n'arrête pas les suivantes : une source en panne ne doit
 * pas empêcher de retirer une fiche. La commande se termine tout de même en
 * erreur, et la personne qui exploite le site reçoit un seul message.
 *
 * Une étape qui tue le programme, elle, emporte la nuit. La fois d'après, elle
 * passe en dernier : si elle recommence, les fiches auront été publiées avant.
 */
import { rm } from "node:fs/promises";
import type { PrismaClient } from "@prisma/client";
import { ImportRefuse, importer, rejouerErreurs } from "./collecte/import";
import { avecVerrou, VerrouPris } from "./collecte/verrou";
import { DOSSIER_COLLECTE, SOURCES, type Source } from "./connecteurs";
import { versJour, type Jour } from "./dates";
import { relireDecisions } from "./faits/corrections";
import { envoiReelActif, envoyer, type Message } from "./mailer";
import { photographier } from "./mesure/conduire";
import { budgetInspections, inspecterPages, releverPerformances } from "./mesure/relever-google";
import { panelARelever } from "./mesure/releves";
import { SearchConsole } from "./mesure/search-console";
import { reglage, robotActif, sourcesChoisies, suivisEteints, suivisParNuit } from "./options";
import { recalculerAnnuaire } from "./publication/annuaire";
import { preparerPlan } from "./publication/plan";
import { purger } from "./publication/purge";
import { reconstruire, toucherTout } from "./publication/reconstruire";
import { recalculerSelections } from "./publication/selections";
import { alimenter, bientotPerimes, passer } from "./robot/file";
import { envoyerSuivis } from "./suivis";
import { executerTache, prevenir, type Bilan, type NomTache } from "./taches";

type Courriel = { actif: () => boolean; envoyer: (m: Message) => Promise<{ envoye: boolean }> };

export type OptionsNuit = {
  /** Ne faire que ces étapes, ou toutes sauf celles-ci. */
  seulement?: string[];
  sans?: string[];
  maintenant?: Date;
  dire?: (texte: string) => void;
  /** Les essais apportent leurs propres sources. */
  sources?: Record<string, Source>;
  choisies?: string[];
  dossier?: string;
  searchConsole?: () => SearchConsole | null;
  /** Les essais lisent les courriels au lieu de les envoyer. */
  courriel?: Courriel;
};
type Contexte = { client: PrismaClient; maintenant: Date; aujourdhui: Jour; dire: (texte: string) => void; sources: Record<string, Source>; choisies: string[]; dossier: string; searchConsole: () => SearchConsole | null; courriel: Courriel };
type Etape = { nom: NomTache; quoi: string; /** Pourquoi elle ne tourne pas, ou null. */ eteinte?: (c: Contexte) => string | null; faire: (c: Contexte) => Promise<Bilan & { aSurveiller?: string[] }> };

const nf = (n: number) => n.toLocaleString("fr-FR");
const entier = (nom: string, defaut: number, max: number) => Math.floor(reglage(nom, defaut, { min: 1, max }));

export const ETAPES: Etape[] = [
  {
    nom: "collecte", quoi: "Lire les sources publiques",
    eteinte: (c) => (c.choisies.length ? null : "aucune source choisie (COLLECTE_AUTO)"),
    async faire(c) {
      const pannes: string[] = [];
      let traites = 0;
      for (const nom of c.choisies) {
        const s = c.sources[nom];
        if (!s?.obtenir) { pannes.push(`${nom} : source inconnue ou sans téléchargement`); continue; }
        try {
          const arrivages = await s.obtenir(c.client, { aujourdhui: c.aujourdhui, dossier: c.dossier });
          if (arrivages.length === 0) c.dire(`    ${nom} : rien de neuf`);
          for (const a of arrivages) {
            if (a.note) c.dire(`    ${nom} : ${a.note}`);
            const { lot, dejaApplique } = await importer(c.client, s.connecteur, a.chemin, { millesime: a.millesime, attendues: a.attendues, fenetre: a.fenetre, url: a.url });
            traites += lot.creees + lot.modifiees;
            c.dire(`    ${nom} : ${dejaApplique ? "déjà appliqué" : `${nf(lot.lues)} lignes, ${nf(lot.creees)} créées, ${nf(lot.modifiees)} modifiées`}`);
            // Appliqué : l'empreinte est gardée en base, le fichier ne sert plus.
            await rm(a.chemin, { force: true });
          }
        } catch (e) {
          pannes.push(`${nom} : ${(e instanceof ImportRefuse ? e.lot.motif : (e as Error).message)?.slice(0, 200) ?? "échec"}`);
          c.dire(`    ${pannes.at(-1)}`);
        }
      }
      const r = await rejouerErreurs(c.client, Object.values(c.sources).map((s) => s.connecteur));
      if (r.examinees) c.dire(`    lignes mises de côté : ${nf(r.resolues)} reprises sur ${nf(r.examinees)}`);
      // Les autres sources ont été lues : l'échec sert à ce qu'une personne regarde.
      if (pannes.length) throw new Error(pannes.join(" ; "));
      return { traites, detail: `${c.choisies.length} source(s)` };
    },
  },
  {
    nom: "robot", quoi: "Visiter des sites", eteinte: () => (robotActif() ? null : "robot éteint (ROBOT_ACTIF)"),
    async faire(c) {
      const ajoutes = await alimenter(c.client);
      const b = await passer(c.client, { limite: entier("ROBOT_PAR_NUIT", 600, 20_000), parallele: entier("ROBOT_PARALLELE", 6, 40), dureeMaxMs: entier("ROBOT_DUREE_MINUTES", 90, 600) * 60_000 });
      c.dire(`    ${nf(b.visites)} sites, ${nf(b.lues)} lus, ${nf(b.canaux)} contacts, ${nf(b.verifications)} question(s) ; ${nf(ajoutes)} domaine(s) ajouté(s) à la file`);
      const retard = await bientotPerimes(c.client);
      if (retard) c.dire(`    ${nf(retard)} site(s) à relire avant que leurs contacts ne s’effacent : augmentez ROBOT_PAR_NUIT et ROBOT_PARALLELE`);
      return { traites: b.visites, echecs: b.erreurs, detail: `${b.lues} lus, ${b.refusees} fermés aux robots, ${b.injoignables} injoignables${retard ? `, ${nf(retard)} à relire vite` : ""}` };
    },
  },
  {
    // Après les imports, avant les fiches : la source dit peut-être enfin la
    // même chose que nous, ou autre chose encore.
    nom: "decisions", quoi: "Relire les corrections faites à la main",
    async faire(c) {
      const b = await relireDecisions(c.client, c.maintenant);
      c.dire(`    ${nf(b.relues)} corrections relues, ${nf(b.sansObjet)} devenues inutiles, ${nf(b.aRevoir)} question(s) posée(s)${b.expirees ? `, ${nf(b.expirees)} question(s) sans objet fermée(s)` : ""}`);
      return { traites: b.relues, detail: `${b.sansObjet} inutiles, ${b.aRevoir} à revoir` };
    },
  },
  {
    nom: "fiches", quoi: "Recomposer les fiches touchées",
    async faire(c) {
      // La toute première fois, rien n'est encore inscrit : tout est à composer.
      if ((await c.client.fichePublique.count({ where: { type: { not: "ANNUAIRE" } } })) === 0) {
        const n = await toucherTout(c.client, "première composition");
        c.dire(`    première fois : ${nf(n.entreprises)} sociétés et ${nf(n.boutiques)} boutiques inscrites`);
      }
      const b = await reconstruire(c.client, { maintenant: c.maintenant });
      const bloquees = b.publications.filter((p) => p.etat === "BLOQUEE");
      c.dire(`    ${nf(b.lues)} relues, ${nf(b.nouvelles)} nouvelles, ${nf(b.modifiees)} modifiées ; entrées ${nf(b.entrees)}, sorties ${nf(b.sorties)}`);
      return {
        traites: b.nouvelles + b.modifiees, echecs: bloquees.length, detail: `entrées ${b.entrees}, sorties ${b.sorties}`,
        aSurveiller: bloquees.map((p) => `Publication ${p.id} retenue : ${nf(p.sorties)} fiches sortiraient de Google. À relire : npm run publication -- voir ${p.id}`),
      };
    },
  },
  {
    nom: "cache", quoi: "Effacer du cache les pages changées", eteinte: () => (process.env.SECRET_INTERNE ? null : "aucun secret (SECRET_INTERNE) : les pages se renouvellent seules sous six heures"),
    async faire(c) {
      const b = await purger(c.client);
      c.dire(`    ${nf(b.effacees)} pages effacées, ${nf(b.restantes)} en attente`);
      if (b.motif) throw new Error(`cache non effacé : ${b.motif}, ${nf(b.restantes)} pages en attente`);
      return { traites: b.effacees };
    },
  },
  {
    nom: "suivis", quoi: "Prévenir ceux qui suivent une entreprise", eteinte: (c) => suivisEteints(c.choisies, c.courriel.actif()),
    async faire(c) {
      const b = await envoyerSuivis(c.client, { maintenant: c.maintenant, plafond: suivisParNuit(), envoyer: c.courriel.envoyer });
      c.dire(`    ${nf(b.envoyes)} courriel(s) parti(s)${b.echecs ? `, ${nf(b.echecs)} en échec` : ""}${b.enAttente ? `, ${nf(b.enAttente)} pour la nuit prochaine` : ""}`);
      if (b.motif && b.envoyes === 0) throw new Error(`aucun courriel n’est parti (${b.motif}). Nouvel essai la nuit prochaine.`);
      const aSurveiller: string[] = [];
      if (b.motif) aSurveiller.push(`Suivi des entreprises : ${nf(b.envoyes)} courriel(s) partis, ${nf(b.echecs)} en échec (${b.motif}). Nouvel essai la nuit prochaine.`);
      if (b.arret === "plafond") aSurveiller.push(`Suivi des entreprises : ${nf(b.enAttente)} personne(s) attendent leur courriel, la limite de ${nf(suivisParNuit())} par nuit est atteinte. La suite part la nuit prochaine. Avant d’augmenter SUIVIS_PAR_NUIT, vérifiez combien de courriels par jour accepte votre service d’envoi.`);
      return { traites: b.envoyes, echecs: b.echecs, detail: `${b.enAttente} en attente`, aSurveiller };
    },
  },
  {
    nom: "compteurs", quoi: "Refaire l’annuaire et les sélections",
    async faire(c) {
      const a = await recalculerAnnuaire(c.client, { maintenant: c.maintenant });
      const s = await recalculerSelections(c.client);
      c.dire(`    ${nf(a.pages)} listes, ${nf(a.proposees)} proposées à Google ; ${Object.keys(s).length} sélections`);
      return { traites: a.pages, detail: `${a.pages} listes, ${Object.keys(s).length} sélections` };
    },
  },
  {
    nom: "plan", quoi: "Refaire le plan de site",
    async faire(c) {
      const b = await preparerPlan(c.client, { activer: true });
      c.dire(`    ${nf(b.adresses)} adresses, ${b.fichiers.length} fichiers`);
      if (b.etat === "REFUSE") throw new Error(`plan de site refusé, l’ancien reste en ligne : ${b.anomalies.join(" ; ")}`);
      return { traites: b.adresses, detail: `${b.fichiers.length} fichiers` };
    },
  },
  {
    nom: "mesure", quoi: "Compter les fiches et relever ce qu’en dit Google",
    async faire(c) {
      await photographier(c.client, c.maintenant);
      const sc = c.searchConsole();
      if (!sc) { c.dire("    fiches comptées ; pas d’accès à la Search Console (SEARCH_CONSOLE_COMPTE)"); return { detail: "fiches comptées" }; }
      const { jours } = await releverPerformances(c.client, sc, { maintenant: c.maintenant });
      const panel = await panelARelever(c.client, c.maintenant);
      if (!panel?.chemins.length) { c.dire(`    ${nf(jours)} jour(s) de recherche relevé(s) ; aucun panel à relever`); return { traites: jours, detail: `${jours} jours` }; }
      const b = await inspecterPages(c.client, sc, panel.chemins, { budget: await budgetInspections(c.client, c.maintenant) });
      c.dire(`    ${nf(jours)} jour(s) de recherche ; panel de « ${panel.essai} » à ${panel.jalon!.replace("J", "J+")} : ${nf(b.faites)} pages relevées, ${nf(b.restantes)} restantes${b.arret ? ` (${b.arret})` : ""}`);
      return { traites: b.faites, detail: `${jours} jours, ${b.faites} pages, ${b.restantes} restantes` };
    },
  },
];

const VERROU_S = 15 * 60;

/** Commencées la dernière fois, et jamais finies : mémoire pleine, machine coupée, arrêt à la main. */
async function interrompues(client: PrismaClient): Promise<Set<string>> {
  const dernieres = await client.$queryRaw<{ nom: string; finie: boolean }[]>`SELECT DISTINCT ON (nom) nom, "finLe" IS NOT NULL AS finie FROM "ExecutionTache" WHERE nom = ANY(${ETAPES.map((e) => e.nom)}) ORDER BY nom, "debutLe" DESC`;
  return new Set(dernieres.filter((x) => !x.finie).map((x) => x.nom));
}

export type EtapeFaite = { nom: NomTache; etat: "FAITE" | "ETEINTE" | "ECHEC"; dureeMs: number; motif: string | null };
export type BilanNuit = { etapes: EtapeFaite[]; aSurveiller: string[]; dureeMs: number; occupee: boolean };

export async function nuit(client: PrismaClient, o: OptionsNuit = {}): Promise<BilanNuit> {
  const inconnues = [...(o.seulement ?? []), ...(o.sans ?? [])].filter((n) => !ETAPES.some((e) => e.nom === n));
  if (inconnues.length) throw new Error(`Étape inconnue : ${inconnues.join(", ")}. Étapes : ${ETAPES.map((e) => e.nom).join(", ")}`);
  const debut = Date.now();
  const maintenant = o.maintenant ?? new Date();
  const c: Contexte = { client, maintenant, aujourdhui: versJour(maintenant)!, dire: o.dire ?? (() => undefined), sources: o.sources ?? SOURCES, choisies: o.choisies ?? sourcesChoisies(), dossier: o.dossier ?? DOSSIER_COLLECTE, searchConsole: o.searchConsole ?? (() => SearchConsole.depuisEnvironnement()), courriel: o.courriel ?? { actif: envoiReelActif, envoyer } };
  const faites: EtapeFaite[] = [];
  const aSurveiller: string[] = [];
  const derouler = async (prolonger: () => Promise<void>) => {
    const voulues = ETAPES.filter((e) => (!o.seulement || o.seulement.includes(e.nom)) && !o.sans?.includes(e.nom));
    const arretees = await interrompues(client);
    const aRisque = voulues.filter((e) => arretees.has(e.nom));
    for (const e of aRisque) {
      const dit = `${e.quoi} : arrêtée net la dernière fois (mémoire pleine, machine coupée ou arrêt à la main). Elle passe en dernier cette fois-ci.`;
      aSurveiller.push(dit);
      c.dire(`  ! ${dit}`);
    }
    for (const e of [...voulues.filter((x) => !arretees.has(x.nom)), ...aRisque]) {
      const motif = e.eteinte?.(c) ?? null;
      if (motif) { faites.push({ nom: e.nom, etat: "ETEINTE", dureeMs: 0, motif }); c.dire(`  – ${e.quoi} : ${motif}`); continue; }
      await prolonger();
      c.dire(`  • ${e.quoi}`);
      const t = Date.now();
      try {
        await executerTache(e.nom, async () => { const b = await e.faire(c); aSurveiller.push(...(b.aSurveiller ?? [])); return b; });
        faites.push({ nom: e.nom, etat: "FAITE", dureeMs: Date.now() - t, motif: null });
      } catch (x) {
        const dit = String((x as Error).message ?? x).slice(0, 600);
        faites.push({ nom: e.nom, etat: "ECHEC", dureeMs: Date.now() - t, motif: dit });
        aSurveiller.push(`${e.quoi} : ${dit}`);
        c.dire(`    échec : ${dit}`);
      }
    }
  };
  try {
    // Un quart d'heure, prolongé chaque minute tant que le programme vit : tué net,
    // par manque de mémoire par exemple, il ne bloque pas la nuit suivante.
    await avecVerrou(client, "nuit", async (v) => {
      const battement = setInterval(() => void v.prolonger().catch(() => undefined), 60_000);
      try { await derouler(() => v.prolonger()); } finally { clearInterval(battement); }
    }, VERROU_S);
  } catch (e) {
    if (!(e instanceof VerrouPris)) throw e;
    return { etapes: [], aSurveiller: [], dureeMs: Date.now() - debut, occupee: true };
  }
  await prevenir("Travaux de la nuit : à regarder", aSurveiller).catch((e) => c.dire(`  message non envoyé : ${(e as Error).message}`));
  return { etapes: faites, aSurveiller, dureeMs: Date.now() - debut, occupee: false };
}
