/** Ce que l'État reçoit comme signalements dans un domaine. National, anonyme, daté. */
import type { PrismaClient } from "@prisma/client";
import { SOURCE_TENDANCES } from "./connecteurs/signalconso";
import { versJour, type Jour } from "./dates";
import { DOMAINES, DOMAINE_DU_SECTEUR } from "./referentiels/signalconso";

export type Tendance = { domaine: string; du: string; au: string; recus: number; evolution: number | null; reponse: { pourcent: number; sur: number } | null; objets: { libelle: string; nombre: number }[]; vuLe: Jour };

/** Au-delà, un chiffre annuel ne décrit plus le présent. */
const PERIME_JOURS = 400;

export async function tendanceDuSecteur(client: Pick<PrismaClient, "indicateurAgrege">, secteur: string, maintenant = new Date()): Promise<Tendance | null> {
  const domaine = DOMAINE_DU_SECTEUR[secteur];
  if (!domaine) return null;
  const lignes = await client.indicateurAgrege.findMany({ where: { source: SOURCE_TENDANCES, OR: [{ cle: domaine }, { cle: { startsWith: `${domaine}|` } }] }, orderBy: [{ periode: "desc" }, { valeur: "desc" }, { cle: "asc" }] });
  const periode = lignes[0]?.periode;
  if (!periode) return null;
  const [du, au] = periode.split("/");
  const actuelles = lignes.filter((l) => l.periode === periode);
  const total = actuelles.find((l) => l.cle === domaine);
  if (!total || maintenant.getTime() - Date.parse(`${au}-28T00:00:00Z`) > PERIME_JOURS * 86_400_000) return null;
  const avant = lignes.find((l) => l.cle === domaine && l.periode !== periode);
  const taux = actuelles.find((l) => l.cle === `${domaine}|reponse`);
  return {
    domaine: DOMAINES[domaine], du, au, recus: Number(total.valeur), evolution: avant ? Math.round((100 * (Number(total.valeur) - Number(avant.valeur))) / Number(avant.valeur)) : null,
    reponse: taux ? { pourcent: Math.round(Number(taux.valeur)), sur: taux.effectif ?? 0 } : null,
    objets: actuelles.filter((l) => l.cle.startsWith(`${domaine}|objet|`)).map((l) => ({ libelle: l.cle.split("|").slice(2).join("|"), nombre: Number(l.valeur) })), vuLe: versJour(total.collecteLe)!,
  };
}
