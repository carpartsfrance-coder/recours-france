/**
 * Recherche dans le catalogue. Une seule écriture pour la page de recherche,
 * l'entrée du parcours et l'API.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { normaliserDomaine } from "./boutiques";

/** Un index trigramme ne sait rien faire d'un motif de moins de trois caractères. */
export const LONGUEUR_MIN = 3;

/**
 * Ce que la saisie désigne.
 *
 * Neuf chiffres sont un SIREN, quatorze un SIRET, et ils se cherchent par
 * égalité. En deçà, la saisie est un nom qui contient des chiffres : « 7night »
 * cherché comme « 7 » renvoyait la moitié du catalogue.
 */
export function clausesRecherche(saisie: string): Prisma.EntrepriseWhereInput[] {
  const q = saisie.trim();
  const chiffres = q.replace(/[\s.]/g, "");
  if (/^\d{9}$/.test(chiffres)) return [{ siren: chiffres }];
  if (/^\d{14}$/.test(chiffres)) return [{ siren: chiffres.slice(0, 9) }];
  if (q.length < LONGUEUR_MIN) return [];
  const domaine = q.includes(".") ? normaliserDomaine(q) : null;
  return [
    { denomination: { contains: q, mode: "insensitive" } },
    { enseigne: { contains: q, mode: "insensitive" } },
    ...(domaine ? [{ boutiques: { some: { domaine } } }] : []),
  ];
}

export const CHAMPS_RESULTAT = {
  id: true, slug: true, siren: true, denomination: true, enseigne: true, commune: true, departement: true,
  codePostal: true, adresseSiege: true, secteur: true, naf: true, nafNomenclature: true, categorieJuridique: true,
  dateImmatriculation: true, etatAdministratif: true,
} satisfies Prisma.EntrepriseSelect;

export type ResultatRecherche = Prisma.EntrepriseGetPayload<{ select: typeof CHAMPS_RESULTAT }>;

/** Les SIREN retirés sont écartés après lecture : ils sont rares, et la requête reste servie par l'index. */
async function sansRetraits<T extends { siren: string }>(lignes: T[]): Promise<T[]> {
  if (lignes.length === 0) return lignes;
  const retraits = await prisma.retraitDiffusion.findMany({
    where: { sujetType: "ENTREPRISE", portee: "FICHE", leveLe: null, sujetCle: { in: lignes.map((l) => l.siren) } },
    select: { sujetCle: true },
  });
  const interdits = new Set(retraits.map((r) => r.sujetCle));
  return interdits.size ? lignes.filter((l) => !interdits.has(l.siren)) : lignes;
}

/**
 * Sans tri en base, et c'est voulu : avec « ORDER BY denomination LIMIT 25 »,
 * PostgreSQL remonte l'index alphabétique entier au lieu d'interroger les
 * trigrammes — 41 secondes mesurées en production sur « boulangerie ». Quelques
 * lignes se rangent en mémoire.
 */
export async function chercherEntreprises(
  saisie: string,
  { limite = 25, secteur, departement }: { limite?: number; secteur?: string; departement?: string } = {},
): Promise<ResultatRecherche[]> {
  const clauses = clausesRecherche(saisie);
  if (clauses.length === 0) return [];
  const lignes = await prisma.entreprise.findMany({
    where: { OR: clauses, ...(secteur ? { secteur } : {}), ...(departement ? { departement } : {}) },
    select: CHAMPS_RESULTAT,
    take: limite,
  });
  const cherche = saisie.trim().toLocaleLowerCase("fr");
  const rang = (e: ResultatRecherche) => {
    const nom = e.denomination.toLocaleLowerCase("fr");
    return nom === cherche ? 0 : nom.startsWith(cherche) ? 1 : 2;
  };
  return (await sansRetraits(lignes)).sort((a, b) => rang(a) - rang(b) || a.denomination.localeCompare(b.denomination, "fr") || a.siren.localeCompare(b.siren));
}

/** Plafonné : compter exactement les 12 892 « boulangerie » relit autant de pages que la recherche elle-même. */
export const PLAFOND_COMPTE = 1000;
export async function compterResultats(saisie: string, filtre: { secteur?: string; departement?: string } = {}): Promise<number> {
  const clauses = clausesRecherche(saisie);
  if (clauses.length === 0) return 0;
  const lignes = await prisma.entreprise.findMany({
    where: { OR: clauses, ...(filtre.secteur ? { secteur: filtre.secteur } : {}), ...(filtre.departement ? { departement: filtre.departement } : {}) },
    select: { id: true },
    take: PLAFOND_COMPTE + 1,
  });
  return lignes.length;
}
