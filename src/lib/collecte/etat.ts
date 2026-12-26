/** Où en est chaque source : ce qu'elle a donné, depuis quand, et ce qui coince. Lecture seule. */
import type { Lot, PrismaClient } from "@prisma/client";
import { SOURCES, type Source } from "../connecteurs";
import { robotActif, sourcesChoisies } from "../options";
import { bientotPerimes } from "../robot/file";

export type EtatSource = {
  nom: string;
  source: Source;
  dernier: Lot | null;
  /** Un essai plus récent que le dernier import réussi. */
  arrete: Lot | null;
  jours: number | null;
  /** « jamais » n'est pas une panne : personne n'a encore choisi cette source. */
  etat: "a-jour" | "en-retard" | "jamais";
  misesDeCote: number;
  automatique: boolean;
};

export async function etatDesSources(client: PrismaClient, maintenant = new Date()): Promise<EtatSource[]> {
  const choisies = new Set(sourcesChoisies());
  const erreurs = new Map((await client.erreurCollecte.groupBy({ by: ["source"], where: { resolueLe: null }, _count: { _all: true } })).map((e) => [e.source, e._count._all]));
  return Promise.all(Object.entries(SOURCES).map(async ([nom, source]) => {
    const [dernier, essai] = await Promise.all([
      client.lot.findFirst({ where: { source: nom, etat: "APPLIQUE" }, orderBy: { finLe: "desc" } }),
      client.lot.findFirst({ where: { source: nom, etat: { in: ["EN_COURS", "INTERROMPU", "REFUSE"] } }, orderBy: { debutLe: "desc" } }),
    ]);
    const jours = dernier?.finLe ? Math.floor((maintenant.getTime() - dernier.finLe.getTime()) / 86_400_000) : null;
    return {
      nom, source, dernier, arrete: essai && (!dernier || essai.debutLe > dernier.debutLe) ? essai : null, jours,
      etat: jours === null ? "jamais" as const : jours > source.toleranceJours ? "en-retard" as const : "a-jour" as const,
      misesDeCote: erreurs.get(nom) ?? 0, automatique: choisies.has(nom),
    };
  }));
}

export type EtatRobot = { actif: boolean; connus: number; aVisiter: number; semaine: number; fermes: number; enPanne: number; /** Contacts sur le point de s'effacer, faute de relecture. */ enRetard: number };
export async function etatDuRobot(client: PrismaClient, maintenant = new Date()): Promise<EtatRobot> {
  const [connus, aVisiter, semaine, fermes, enPanne, enRetard] = await Promise.all([
    client.domaineWeb.count(),
    client.domaineWeb.count({ where: { dernierPassageLe: null } }),
    client.domaineWeb.count({ where: { dernierPassageLe: { gte: new Date(maintenant.getTime() - 7 * 86_400_000) } } }),
    client.domaineWeb.count({ where: { motifSuspension: { contains: "robots" } } }),
    client.domaineWeb.count({ where: { echecs: { gt: 0 } } }),
    bientotPerimes(client),
  ]);
  return { actif: robotActif(), connus, aVisiter, semaine, fermes, enPanne, enRetard };
}
