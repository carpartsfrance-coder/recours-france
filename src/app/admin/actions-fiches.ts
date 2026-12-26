"use server";

/**
 * Décisions prises sur les données des fiches : questions tranchées,
 * corrections, contacts, retraits, publications retenues.
 *
 * Chaque action passe par la même porte que le reste de l'administration,
 * laisse une ligne au journal, et refait aussitôt les fiches touchées.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { exigerAdmin, journaliser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { normaliserDomaine } from "@/lib/boutiques";
import { jourValide } from "@/lib/dates";
import { champCorrigeable, leverCorrection, poserCorrection } from "@/lib/faits/corrections";
import { controlerContact, DecisionImpossible, trancher } from "@/lib/faits/decisions";
import { retenirExploitant } from "@/lib/faits/exploitant";
import { CHAMPS_MASQUABLES, fichesLiees, lever, ORIGINES_A_LA_MAIN, retirer } from "@/lib/faits/retraits";
import { arreterEssai } from "@/lib/mesure/conduire";
import { robotActif } from "@/lib/options";
import { refaireFiches } from "@/lib/publication/apres";
import { purger } from "@/lib/publication/purge";
import { activer, annuler } from "@/lib/publication/versions";
import { mettreEnFile } from "@/lib/robot/file";
import type { EtatAdmin } from "./actions";

const texte = (d: FormData, nom: string): string => String(d.get(nom) ?? "").trim();
const MOTIF_ATTENDU = "Dites pourquoi, en quelques mots : la personne suivante en aura besoin.";
const siren = z.string().regex(/^\d{9}$/);

export async function trancherQuestion(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const decision = z.enum(["valider", "refuser", "reporter", "expirer"]).safeParse(texte(donnees, "decision"));
  if (!decision.success) return { erreur: "Décision inconnue." };
  try {
    // Un numéro écrit à la main passe devant la case cochée.
    const { question, fiches } = await trancher(prisma, { id: texte(donnees, "id"), decision: decision.data, choix: texte(donnees, "autre") || texte(donnees, "choix"), motif: texte(donnees, "motif"), auteur: admin.nom });
    await journaliser(admin.id, `verification.${decision.data}`, question.sujetType.toLowerCase(), question.sujetCle, `${question.type} : ${question.decision ?? ""}`.slice(0, 500));
    await refaireFiches(fiches);
  } catch (e) {
    if (e instanceof DecisionImpossible) return { erreur: e.message };
    throw e;
  }
  revalidatePath("/admin/verifications");
  revalidatePath("/admin/fiches");
  return { succes: true, message: "Enregistré." };
}

export async function corrigerFiche(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const cle = siren.safeParse(texte(donnees, "siren"));
  if (!cle.success) return { erreur: "Société introuvable." };
  const motif = texte(donnees, "motif");
  if (motif.length < 5) return { erreur: MOTIF_ATTENDU };
  const url = texte(donnees, "urlSource");
  if (url && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url)) return { erreur: "L’adresse de la preuve doit commencer par https://" };
  const revoirLe = texte(donnees, "revoirLe");
  if (revoirLe && !jourValide(revoirLe)) return { erreur: "Date de relecture invalide." };
  const r = await poserCorrection(prisma, { siren: cle.data, champ: texte(donnees, "champ"), saisie: texte(donnees, "valeur"), motif, urlSource: url || null, revoirLe: jourValide(revoirLe), auteur: admin.nom });
  if ("erreur" in r) return { erreur: r.erreur };
  await journaliser(admin.id, "fiche.corriger", "entreprise", cle.data, `${texte(donnees, "champ")} : ${r.avant ?? "rien"} → ${r.valeur}`.slice(0, 500));
  await refaireFiches(r.fiches);
  revalidatePath("/admin/fiches");
  return { succes: true, message: `${champCorrigeable(texte(donnees, "champ"))?.libelle} corrigé. L’import suivant ne l’effacera pas.` };
}

export async function retirerCorrection(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const motif = texte(donnees, "motif");
  if (motif.length < 5) return { erreur: MOTIF_ATTENDU };
  const fiches = await leverCorrection(prisma, texte(donnees, "id"), motif, admin.nom);
  if (!fiches.length) return { erreur: "Cette correction a déjà été retirée." };
  await journaliser(admin.id, "fiche.correction-retiree", "entreprise", fiches[0].cle, motif.slice(0, 500));
  await refaireFiches(fiches);
  revalidatePath("/admin/fiches");
  return { succes: true, message: "La source reprend la main." };
}

export async function deciderContact(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const decision = z.enum(["cacher", "montrer", "confirmer"]).safeParse(texte(donnees, "decision"));
  if (!decision.success) return { erreur: "Décision inconnue." };
  const r = await controlerContact(prisma, { id: texte(donnees, "id"), decision: decision.data });
  if (!r) return { erreur: "Ce contact n’existe plus." };
  await journaliser(admin.id, `contact.${decision.data}`, "domaine", r.contact.domaine, r.contact.valeur.slice(0, 300));
  await refaireFiches(r.fiches);
  revalidatePath("/admin/fiches");
  return { succes: true, message: { cacher: "Caché.", montrer: "De nouveau montré.", confirmer: "Confirmé pour six mois." }[decision.data] };
}

const schemaRetrait = z.object({
  type: z.enum(["ENTREPRISE", "BOUTIQUE"]),
  cle: z.string().min(3).max(253),
  portee: z.enum(["FICHE", "ADRESSE", "CHAMP"]),
  origine: z.enum(ORIGINES_A_LA_MAIN),
  champ: z.string().max(40).default(""),
  motif: z.string().min(5, MOTIF_ATTENDU).max(500),
});

export async function retirerDuSite(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  // Le menu propose « toute la fiche », « l'adresse », ou une information précise.
  const quoi = texte(donnees, "quoi");
  const analyse = schemaRetrait.safeParse({ type: texte(donnees, "type"), cle: texte(donnees, "cle"), origine: texte(donnees, "origine"), motif: texte(donnees, "motif"), ...(quoi === "FICHE" || quoi === "ADRESSE" ? { portee: quoi } : { portee: "CHAMP", champ: quoi }) });
  if (!analyse.success) return { erreur: analyse.error.issues[0]?.message ?? "Demande incomplète." };
  const d = analyse.data;
  if (d.portee === "CHAMP" && !CHAMPS_MASQUABLES.some((c) => c.champ === d.champ)) return { erreur: "Choisissez ce qui doit disparaître." };
  // Un entrepreneur n'est connu que par son enseigne : la cacher laisserait son nom de famille à la place.
  if (d.champ === "enseigne" && d.type === "ENTREPRISE" && (await prisma.entreprise.findUnique({ where: { siren: d.cle }, select: { categorieJuridique: true } }))?.categorieJuridique === "1000") return { erreur: "Cet entrepreneur n’est connu que par ce nom : retirez toute la fiche." };
  // Une fiche entière ne part pas d'un clic malheureux : on recopie son numéro.
  if (d.portee === "FICHE") {
    const copie = texte(donnees, "confirmation");
    if ((d.type === "ENTREPRISE" ? copie.replace(/\D/g, "") : normaliserDomaine(copie)) !== d.cle) return { erreur: `Pour retirer toute la fiche, recopiez ${d.type === "ENTREPRISE" ? "son SIREN" : "son nom de domaine"}.` };
  }
  const chemins = await prisma.$transaction((tx) => retirer(tx, { ...d, champ: d.champ || undefined, auteur: admin.nom }), { timeout: 30_000 });
  await journaliser(admin.id, "fiche.retirer", d.type.toLowerCase(), d.cle, `${d.portee}${d.champ ? ` ${d.champ}` : ""}, ${d.origine} : ${d.motif}`.slice(0, 500));
  // Un contact masqué l'est sur la société et sur ses sites : les deux se refont.
  if (d.portee !== "FICHE") await refaireFiches(await fichesLiees(prisma, d.type, d.cle));
  for (const c of new Set(chemins)) revalidatePath(c);
  revalidatePath("/admin/fiches");
  return { succes: true, message: `Retiré. ${chemins.length} ${chemins.length > 1 ? "pages mises" : "page mise"} à jour.` };
}

export async function remettreSurLeSite(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const motif = texte(donnees, "motif");
  if (motif.length < 5) return { erreur: MOTIF_ATTENDU };
  const r = await prisma.retraitDiffusion.findUnique({ where: { id: texte(donnees, "id") } });
  if (!r || r.leveLe) return { erreur: "Ce retrait a déjà été levé." };
  // Un statut de diffusion se change à l'Insee, pas ici.
  if (r.origine === "SIRENE" || (r.sujetType !== "ENTREPRISE" && r.sujetType !== "BOUTIQUE")) return { erreur: "Ce retrait vient de Sirene : seul l’Insee peut le lever." };
  await lever(prisma, { type: r.sujetType, cle: r.sujetCle, origine: r.origine, portee: r.portee, champ: r.champ }, motif);
  await journaliser(admin.id, "fiche.remettre", r.sujetType.toLowerCase(), r.sujetCle, `${r.portee}${r.champ ? ` ${r.champ}` : ""} : ${motif}`.slice(0, 500));
  await refaireFiches(await fichesLiees(prisma, r.sujetType, r.sujetCle));
  revalidatePath("/admin/fiches");
  return { succes: true, message: r.origine === "OPPOSITION" && r.portee === "FICHE" ? "Levé. La société reviendra au prochain import Sirene." : "Levé." };
}

export async function deciderPublicationRetenue(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const id = texte(donnees, "id");
  const decision = z.enum(["accorder", "annuler"]).safeParse(texte(donnees, "decision"));
  const p = await prisma.publication.findUnique({ where: { id } });
  if (!decision.success || !p) return { erreur: "Publication introuvable." };
  let message: string;
  if (decision.data === "accorder") {
    if (p.etat !== "BLOQUEE") return { erreur: "Cette publication n’attend plus d’accord." };
    message = `${await activer(prisma, id, { accord: true })} fiches mises à jour.`;
  } else {
    const a = await annuler(prisma, id);
    message = `${a.restaurees} fiches rendues à leur état d’avant${a.effacees ? `, ${a.effacees} retirées` : ""}.`;
  }
  await journaliser(admin.id, `publication.${decision.data}`, "publication", id, message);
  const purge = await purger(prisma);
  revalidatePath("/admin/donnees");
  return { succes: true, message: `${message}${purge.motif ? " Les pages se renouvelleront seules sous six heures." : ""}` };
}

/** Arrêter ne casse rien : chaque fiche retrouve la page complète. C'est repartir qui demande un nouveau tirage. */
export async function arreterEssaiEnCours(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const motif = texte(donnees, "motif");
  if (motif.length < 5) return { erreur: MOTIF_ATTENDU };
  const nom = texte(donnees, "nom");
  if (!(await prisma.essai.findFirst({ where: { nom, departLe: { not: null }, arreteLe: null }, select: { nom: true } }))) return { erreur: "Cet essai n’est plus en cours." };
  const { touchees } = await arreterEssai(prisma, nom, motif);
  await journaliser(admin.id, "essai.arreter", "essai", nom, motif.slice(0, 500));
  revalidatePath("/admin/mesure");
  return { succes: true, message: `Arrêté. ${touchees.toLocaleString("fr-FR")} fiches retrouveront la page complète cette nuit.` };
}

const cleDe = (d: FormData) => {
  const [type, cle] = [texte(d, "type"), texte(d, "cle")];
  return type === "ENTREPRISE" && siren.safeParse(cle).success ? { type, cle } as const : type === "BOUTIQUE" && normaliserDomaine(cle) === cle ? { type, cle } as const : null;
};

export async function refaireFiche(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  await exigerAdmin();
  const cle = cleDe(donnees);
  if (!cle) return { erreur: "Fiche introuvable." };
  await refaireFiches([cle]);
  revalidatePath("/admin/fiches");
  return { succes: true, message: "Fiche recalculée." };
}

/** Le robot repasse au prochain départ de nuit, pas à l'instant : le site visité n'a pas à subir nos clics. */
export async function revoirSite(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const domaine = normaliserDomaine(texte(donnees, "domaine"));
  if (!domaine) return { erreur: "Site introuvable." };
  if (!(await mettreEnFile(prisma, domaine, "administration", 1))) return { erreur: "Ce site héberge les pages de beaucoup de sociétés : le robot ne le visite pas." };
  await journaliser(admin.id, "site.revoir", "domaine", domaine);
  return { succes: true, message: robotActif() ? "Le site sera relu cette nuit." : "Noté. Le robot est éteint : le site sera relu quand il sera allumé." };
}

export async function nommerVendeur(_precedent: EtatAdmin, donnees: FormData): Promise<EtatAdmin> {
  const admin = await exigerAdmin();
  const domaine = normaliserDomaine(texte(donnees, "domaine"));
  const choix = texte(donnees, "vendeur").replace(/\D/g, "");
  const motif = texte(donnees, "motif");
  if (!domaine) return { erreur: "Site introuvable." };
  if (motif.length < 5) return { erreur: MOTIF_ATTENDU };
  try {
    // Une question est déjà posée sur ce site : y répondre la referme.
    const ouverte = await prisma.verification.findFirst({ where: { sujetType: "DOMAINE", sujetCle: domaine, champ: "exploitant", etat: "OUVERTE" } });
    const fiches = ouverte
      ? (await trancher(prisma, { id: ouverte.id, decision: "valider", choix, motif, auteur: admin.nom })).fiches
      : await prisma.$transaction((tx) => retenirExploitant(tx, { domaine, siren: choix, maintenant: new Date() }), { timeout: 30_000 });
    if (typeof fiches === "string") return { erreur: fiches };
    await journaliser(admin.id, "site.vendeur", "domaine", domaine, `SIREN ${choix} : ${motif}`.slice(0, 500));
    await refaireFiches(fiches);
  } catch (e) {
    if (e instanceof DecisionImpossible) return { erreur: e.message };
    throw e;
  }
  revalidatePath("/admin/fiches");
  return { succes: true, message: "Vendeur enregistré. L’ancien garde ses dates et ses dossiers." };
}
