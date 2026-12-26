/**
 * Un dossier vient de changer : sa fiche se refait tout de suite.
 *
 * Quelqu'un qui publie son litige doit le voir aussitôt ; quelqu'un qui le
 * retire doit le voir disparaître. Un échec ici ne fait jamais échouer l'action
 * elle-même, déjà enregistrée : la fiche part alors dans la file.
 */
import { revalidatePath } from "next/cache";
import { prisma } from "../db";
import { toucher } from "../faits/retraits";
import { fichesDesDossiers } from "./dossiers";
import { rafraichirFiche, type CleFiche } from "./reconstruire";

export async function refaireFiches(fiches: CleFiche[]): Promise<void> {
  for (const f of fiches) {
    try {
      for (const chemin of await rafraichirFiche(prisma, f.type, f.cle)) revalidatePath(chemin);
    } catch (e) {
      console.error(`[publication] ${f.type} ${f.cle} : reprise dans la file`, e instanceof Error ? e.message : e);
      await toucher(prisma, f.type, f.cle, "reprise", 0).catch(() => undefined);
    }
  }
}

export async function apresDossier(signalementId: string): Promise<void> {
  try {
    await refaireFiches(await fichesDesDossiers(prisma, [signalementId]));
  } catch (e) {
    console.error("[publication] fiches du dossier introuvables", e instanceof Error ? e.message : e);
  }
}
