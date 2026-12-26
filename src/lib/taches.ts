/**
 * Tâches planifiées : exécution tracée et surveillance mutuelle.
 *
 * Le problème que ce module résout n'est pas de faire tourner les tâches — un
 * cron suffit — mais de rendre visible le jour où elles s'arrêtent. La promesse
 * centrale de la plateforme est « chaque donnée porte sa source et sa date de
 * vérification » : si la synchronisation meurt sans bruit, les dates se figent
 * et la promesse devient fausse alors que le site continue de l'afficher.
 *
 * D'où la surveillance croisée : chaque tâche qui s'exécute vérifie l'état des
 * autres et alerte pour elles. Tant qu'une seule survit, les autres ne peuvent
 * pas mourir en silence. La mort simultanée de toutes reste détectable de
 * l'extérieur par /api/sante.
 */
import { prisma } from "./db";
import { envoyer, gabarit, versTexte } from "./mailer";
import { robotActif, sourcesChoisies } from "./options";

/** `attendue` : une fonction éteinte ne doit pas passer pour une tâche en panne. */
type Tache = { libelle: string; toleranceHeures: number; attendue?: () => boolean };

export type NomTache = "sync" | "scores" | "compteurs" | "purge" | "relances" | "contestations" | "collecte" | "robot" | "decisions" | "fiches" | "cache" | "plan" | "mesure";

export const TACHES: Record<NomTache, Tache> = {
  // Les imports de la nuit remplacent la synchronisation fiche à fiche.
  sync: { libelle: "Synchronisation des sources publiques", toleranceHeures: 36, attendue: () => sourcesChoisies().length === 0 },
  // Plus aucune page n'affiche ces indices : leur retard n'est pas une panne.
  scores: { libelle: "Recalcul des indices", toleranceHeures: 36, attendue: () => false },
  compteurs: { libelle: "Recalcul des décomptes de l'annuaire", toleranceHeures: 36 },
  purge: { libelle: "Purge des données arrivées à terme", toleranceHeures: 36 },
  relances: { libelle: "Rappels d'échéance aux consommateurs", toleranceHeures: 36 },
  contestations: { libelle: "Traitement des contestations échues", toleranceHeures: 36 },
  collecte: { libelle: "Import des sources publiques", toleranceHeures: 36, attendue: () => sourcesChoisies().length > 0 },
  robot: { libelle: "Visite des sites des professionnels", toleranceHeures: 36, attendue: robotActif },
  decisions: { libelle: "Relecture des corrections faites à la main", toleranceHeures: 36 },
  fiches: { libelle: "Mise à jour des fiches publiées", toleranceHeures: 36 },
  cache: { libelle: "Effacement des pages changées", toleranceHeures: 36, attendue: () => Boolean(process.env.SECRET_INTERNE) },
  plan: { libelle: "Plan de site", toleranceHeures: 36 },
  mesure: { libelle: "Relevés de mesure", toleranceHeures: 36 },
};

const HEURE = 60 * 60 * 1000;
/** On prévient dès le premier retard, puis une fois par semaine : un cron cassé ne doit pas inonder la boîte. */
const SILENCE_ENTRE_ALERTES = 7 * 24 * HEURE;

export type EtatTache = {
  nom: NomTache;
  libelle: string;
  derniereReussite: Date | null;
  heuresDepuis: number | null;
  enRetard: boolean;
  jamaisExecutee: boolean;
};

export type Bilan = { traites?: number; echecs?: number; detail?: string };

/** Enveloppe une tâche : trace le début, la fin, le résultat, puis surveille les autres. */
export async function executerTache(
  nom: NomTache,
  travail: () => Promise<Bilan | void>,
): Promise<void> {
  const execution = await prisma.executionTache.create({ data: { nom } });
  try {
    const bilan: Bilan = (await travail()) ?? {};
    await prisma.executionTache.update({
      where: { id: execution.id },
      data: {
        finLe: new Date(),
        statut: "SUCCES",
        traites: bilan.traites ?? 0,
        echecs: bilan.echecs ?? 0,
        detail: bilan.detail ?? null,
      },
    });
  } catch (erreur) {
    await prisma.executionTache.update({
      where: { id: execution.id },
      data: { finLe: new Date(), statut: "ECHEC", detail: String(erreur).slice(0, 500) },
    });
    throw erreur;
  } finally {
    // Se produit même si la tâche a échoué : c'est justement là qu'il faut
    // savoir si les autres tournent encore.
    // Le message du serveur peut citer une adresse : on n'écrit que le fait.
    await surveillerLesAutres(nom).catch(() => console.error("[taches] l'alerte sur les autres tâches n'a pas pu être envoyée"));
  }
}

export async function etatDesTaches(): Promise<EtatTache[]> {
  const noms = (Object.keys(TACHES) as NomTache[]).filter((n) => TACHES[n].attendue?.() ?? true);
  const dernieres = await Promise.all(
    noms.map((nom) =>
      prisma.executionTache.findFirst({
        where: { nom, statut: "SUCCES" },
        orderBy: { finLe: "desc" },
        select: { finLe: true },
      }),
    ),
  );

  return noms.map((nom, i) => {
    const reussite = dernieres[i]?.finLe ?? null;
    const heures = reussite ? (Date.now() - reussite.getTime()) / HEURE : null;
    return {
      nom,
      libelle: TACHES[nom].libelle,
      derniereReussite: reussite,
      heuresDepuis: heures === null ? null : Math.floor(heures),
      enRetard: heures === null || heures > TACHES[nom].toleranceHeures,
      jamaisExecutee: reussite === null,
    };
  });
}

/** Prévient la personne qui exploite le site. Muet si aucune adresse n'est configurée. */
export async function prevenir(objet: string, lignes: string[]): Promise<void> {
  const destinataire = process.env.ALERTE_EMAIL || process.env.MAIL_REPLY_TO;
  if (!destinataire || lignes.length === 0) return;
  const echapper = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = gabarit(objet, `<ul>${lignes.map((l) => `<li>${echapper(l)}</li>`).join("")}</ul>`);
  await envoyer({ destinataire, sujet: `[Recours France] ${objet}`, html, texte: versTexte(html) });
}

/**
 * Un seul courriel pour toutes les tâches arrêtées, sauf celle qui vient de s'exécuter.
 *
 * Une tâche jamais lancée n'est pas arrêtée, elle n'est pas installée : /api/sante et
 * l'administration le montrent, un courriel n'apprendrait rien.
 */
async function surveillerLesAutres(declencheur: NomTache): Promise<void> {
  if (!(process.env.ALERTE_EMAIL || process.env.MAIL_REPLY_TO)) return;

  const aDire: { nom: NomTache; constat: string }[] = [];
  for (const tache of await etatDesTaches()) {
    if (!tache.enRetard || tache.nom === declencheur) continue;
    if (tache.jamaisExecutee && !(await prisma.executionTache.findFirst({ where: { nom: tache.nom }, select: { id: true } }))) continue;
    const alerteRecente = await prisma.executionTache.findFirst({
      where: { nom: `alerte:${tache.nom}`, debutLe: { gt: new Date(Date.now() - SILENCE_ENTRE_ALERTES) } },
      select: { id: true },
    });
    if (alerteRecente) continue;
    aDire.push({
      nom: tache.nom,
      constat: tache.jamaisExecutee
        ? `${tache.libelle} : lancée, mais n'a jamais abouti.`
        : `${tache.libelle} : dernière réussite il y a ${tache.heuresDepuis} heures (tolérance : ${TACHES[tache.nom].toleranceHeures} h).`,
    });
  }
  if (!aDire.length) return;

  await prevenir(aDire.length > 1 ? "Des tâches planifiées ne tournent plus" : "Une tâche planifiée ne tourne plus", aDire.map((t) => t.constat));
  await prisma.executionTache.createMany({
    data: aDire.map((t) => ({ nom: `alerte:${t.nom}`, finLe: new Date(), statut: "SUCCES", detail: t.constat })),
  });
}
