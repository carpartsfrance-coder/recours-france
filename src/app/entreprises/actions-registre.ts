"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { empreinteIp } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatSiren } from "@/lib/format";
import { estRetiree } from "@/lib/fiche";
import { rechercherEntreprises, synchroniserEntreprise } from "@/lib/sources";
import { versEntreprise } from "@/lib/sources/recherche-entreprises";

/**
 * Le registre public, sur demande seulement.
 *
 * L'interroger pendant l'affichage de la recherche avait trois défauts : la
 * page attendait un service tiers, chaque robot en déclenchait l'appel, et les
 * sociétés trouvées paraissaient en liens vers des fiches qui n'existaient pas.
 * C'est désormais un bouton, envoyé en POST : un robot ne le presse pas.
 */
export type EtatRegistre = {
  erreur?: string;
  requete?: string;
  resultats?: { siren: string; sirenLisible: string; nom: string; detail: string; slug: string | null }[];
};

/** Dix appels par minute et par visiteur : assez pour chercher, trop peu pour aspirer. */
const PAR_MINUTE = 10;
const appels = new Map<string, number[]>();
async function autorise(): Promise<boolean> {
  const cle = empreinteIp((await headers()).get("x-forwarded-for")?.split(",")[0]) ?? "inconnu";
  const maintenant = Date.now();
  const recents = (appels.get(cle) ?? []).filter((t) => maintenant - t < 60_000);
  if (recents.length >= PAR_MINUTE) return false;
  if (appels.size > 5_000) appels.clear();
  appels.set(cle, [...recents, maintenant]);
  return true;
}

export async function chercherAuRegistre(_: EtatRegistre, donnees: FormData): Promise<EtatRegistre> {
  const requete = String(donnees.get("q") ?? "").trim().slice(0, 120);
  if (requete.length < 3) return { erreur: "Saisissez au moins trois caractères." };
  if (!(await autorise())) return { requete, erreur: "Trop de recherches à la suite. Réessayez dans une minute." };
  try {
    const api = await rechercherEntreprises(requete, { parPage: 10 });
    const sirens = api.resultats.map((r) => r.siren);
    const connues = new Map(
      (await prisma.entreprise.findMany({ where: { siren: { in: sirens } }, select: { siren: true, slug: true } })).map((e) => [e.siren, e.slug]),
    );
    return {
      requete,
      resultats: api.resultats.map((r) => {
        const e = versEntreprise(r);
        return {
          siren: r.siren,
          sirenLisible: formatSiren(r.siren),
          nom: e.denomination,
          detail: [e.nafLibelle, e.commune].filter(Boolean).join(" · "),
          slug: connues.get(r.siren) ?? null,
        };
      }),
    };
  } catch {
    return { requete, erreur: "Le registre public ne répond pas pour l’instant. Réessayez dans quelques minutes." };
  }
}

/** Constitue la fiche demandée, puis ouvre le parcours de réclamation. */
export async function ouvrirDepuisRegistre(donnees: FormData): Promise<void> {
  const siren = String(donnees.get("siren") ?? "").replace(/\D/g, "");
  if (!/^\d{9}$/.test(siren)) redirect("/signaler");
  let e = await prisma.entreprise.findUnique({ where: { siren }, select: { slug: true } });
  if (!e && (await autorise()) && !(await estRetiree(siren))) {
    await synchroniserEntreprise(siren).catch(() => null);
    e = await prisma.entreprise.findUnique({ where: { siren }, select: { slug: true } });
  }
  redirect(e ? `/signaler/${e.slug}` : "/signaler/autre");
}
