"use server";

import type { EtatAction } from "@/components/formulaire-action";
import { boutiqueParSlug } from "@/lib/boutiques";
import { RECU, donneesCorrection, schemaCorrection } from "@/lib/corrections";
import { prisma } from "@/lib/db";
import { envoyerAccuseDemande } from "@/lib/emails";

/** Enregistre une erreur signalée sur une boutique. Rien n'est publié ni modifié : une personne examine. */
export async function signalerErreurBoutique(_precedent: EtatAction, donnees: FormData): Promise<EtatAction> {
  const analyse = schemaCorrection.safeParse(Object.fromEntries(donnees.entries()));
  if (!analyse.success) return { erreur: analyse.error.issues[0]?.message ?? "Certains champs doivent être corrigés." };
  const d = analyse.data;

  const boutique = await boutiqueParSlug(d.slug);
  if (!boutique) return { erreur: "Boutique inconnue." };

  await prisma.correctionBoutique.create({ data: { domaine: boutique.domaine, ...donneesCorrection(d) } });
  await envoyerAccuseDemande(
    d.email,
    "Signalement d’erreur enregistré",
    `Votre signalement d’erreur sur la fiche de ${boutique.domaine} (« ${d.champ} ») a bien été enregistré. Nous l’examinons sous 15 jours et nous vous répondons à cette adresse.`,
  ).catch(() => undefined);
  return { succes: true, message: RECU };
}
