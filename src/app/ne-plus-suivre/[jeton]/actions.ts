"use server";

import { prisma } from "@/lib/db";
import { arreterSuivis } from "@/lib/suivis";

export type EtatArret = { succes?: boolean; message?: string; erreur?: string; restants?: number };

/** Le lien reçu par courriel tient lieu d'accès : qui l'a peut arrêter, et rien d'autre. */
export async function arreter(_precedent: EtatArret, donnees: FormData): Promise<EtatArret> {
  const quoi = String(donnees.get("quoi") ?? "");
  const b = await arreterSuivis(prisma, String(donnees.get("jeton") ?? ""), quoi === "tout" ? "tout" : { siren: quoi }).catch((e) => { console.error("[suivi] arrêt impossible", e); return null; });
  if (!b) return { erreur: "L’arrêt n’a pas pu être enregistré. Réessayez dans un instant." };
  if (b.arretes === 0) return { succes: true, restants: b.restants, message: "C’était déjà arrêté." };
  return {
    succes: true, restants: b.restants,
    message: quoi === "tout" ? "C’est arrêté. Vous ne recevrez plus d’email de suivi, et votre adresse est effacée de ces suivis."
      : `C’est arrêté. Vous ne recevrez plus d’email sur cette entreprise${b.restants ? "." : ", et votre adresse est effacée de nos suivis."}`,
  };
}
