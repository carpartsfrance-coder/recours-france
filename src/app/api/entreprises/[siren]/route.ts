import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { lireFiche } from "@/lib/publication/lire";

export const dynamic = "force-dynamic";

/**
 * API publique en lecture : le contenu d'une fiche, tel qu'il est publié.
 *
 * Elle lit la même version composée que la page. Elle relisait auparavant les
 * tables brutes : une société retirée y restait lisible, un compte confidentiel
 * pouvait y paraître, et une note sur cent y accompagnait chaque entreprise.
 * Aucune donnée personnelle, aucun texte libre de client, aucune note.
 */
export async function GET(_requete: Request, { params }: { params: Promise<{ siren: string }> }) {
  const siren = (await params).siren.replace(/\D/g, "");
  const f = /^\d{9}$/.test(siren) ? await lireFiche(prisma, "ENTREPRISE", siren) : null;
  if (!f) return NextResponse.json({ erreur: "Fiche inconnue" }, { status: 404, headers: { "Cache-Control": "no-store" } });

  const { contenu: c, decision } = f;
  const i = c.identite;
  const d = c.dossiers;
  return NextResponse.json(
    {
      entreprise: {
        siren: i.siren, siretSiege: i.siretSiege, denomination: c.raisonSociale ?? c.nom, nomCourant: c.nom, autresNoms: c.autresNoms, formeJuridique: i.formeJuridique, naf: i.naf, nafNomenclature: i.nomenclature, naf2025: i.naf25,
        nafLibelle: i.activite, secteur: c.secteur, dateImmatriculation: i.creeeLe, dateCessation: i.cesseeLe, capital: i.capital, trancheEffectif: i.effectif, greffe: i.greffe,
        adresseSiege: i.adresse, codePostal: i.codePostal, commune: i.commune, departement: i.departement, etatAdministratif: i.active ? "ACTIVE" : "CESSEE",
      },
      sites: c.sites.map((s) => ({ domaine: s.domaine, role: s.role, confirme: s.prouve, du: s.du, au: s.au, source: s.preuve?.source ?? null })),
      contacts: c.contacts.map(({ type, service, valeur, horaires, cout, urlSource, versionDu, verifieLe }) => ({ type, service, valeur, horaires, cout, urlSource, versionDu, verifieLe })),
      // Déclaré par l'entreprise elle-même. Jamais déduit de son métier.
      mediateur: c.mediateur ? { nom: c.mediateur.nom, siteWeb: c.mediateur.siteWeb, urlSource: c.mediateur.urlSource, verifieLe: c.mediateur.verifieLe } : null,
      dossiers: {
        total: d.total, douzeMois: d.douzeMois, trenteJours: d.trenteJours, resolus: d.resolus, reponseEnTrenteJours: d.reponse30j, solutions: d.solutions, delaiReponse: d.delaiReponse, delaiSolution: d.delaiSolution, motifs: d.motifs,
        avertissement: "Dossiers déclarés par des clients, sous leur responsabilité. Un taux ou un délai absent signifie que l’effectif est insuffisant.",
      },
      comptesAnnuels: c.finances?.exercices ?? [],
      procedures: c.procedures,
      evenements: c.chronologie.map((e) => ({ date: e.le, titre: e.titre, detail: e.texte, source: e.preuve.source, urlSource: e.preuve.url })),
      etablissements: c.etablissements,
      qualifications: c.qualifications,
      sources: c.sources,
      modifieeLe: decision.modifieeLe,
      fiche: c.chemin,
      licence: "Données publiques réutilisées depuis Sirene (Insee), l’INPI et le BODACC (DILA). Recours France est un service privé et indépendant, sans mission de service public.",
    },
    // La page HTML est la seule version à proposer dans une recherche.
    { headers: { "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" } },
  );
}
