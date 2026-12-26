/** Quelles fiches montrent ce dossier ? La société, et la boutique où il a été déposé. */
import type { Client } from "../faits/retraits";
import { toucher } from "../faits/retraits";
import type { CleFiche } from "./reconstruire";

export async function fichesDesDossiers(client: Client, ids: string[]): Promise<CleFiche[]> {
  if (!ids.length) return [];
  const lignes = await client.signalement.findMany({ where: { id: { in: ids } }, select: { entreprise: { select: { siren: true } }, boutique: { select: { domaine: true, entreprise: { select: { siren: true } } } } } });
  const fiches = new Map<string, CleFiche>();
  for (const l of lignes) {
    for (const siren of [l.entreprise?.siren, l.boutique?.entreprise?.siren]) if (siren) fiches.set(siren, { type: "ENTREPRISE", cle: siren });
    if (l.boutique) fiches.set(l.boutique.domaine, { type: "BOUTIQUE", cle: l.boutique.domaine });
  }
  return [...fiches.values()];
}

/** Depuis une tâche planifiée : la fiche se refera au prochain passage de la file, avant les imports. */
export async function noterDossiers(client: Client, ids: string[]): Promise<void> {
  for (const f of await fichesDesDossiers(client, ids)) await toucher(client, f.type, f.cle, "dossier modifié", 0);
}
