import { absolu } from "@/lib/adresse";
import { aDesMontants, etatExercice, euros, nomExercice } from "@/lib/analyse/finances";
import { jourLong, versJour } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { formatSiren, formatSiret, sirenDepuisSlug } from "@/lib/format";
import { genererPdf, type DocumentPdf } from "@/lib/pdf";
import { lireFiche } from "@/lib/publication/lire";

export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { FORMULAIRE: "Formulaire", EMAIL: "Courriel", TELEPHONE: "Téléphone", ESPACE_CLIENT: "Espace client", PAGE_AIDE: "Aide", ADRESSE_RECLAMATION: "Adresse pour une réclamation", ADRESSE_RETOUR: "Adresse de retour" };

/** La fiche à imprimer ou à joindre à un courrier : le même contenu que la page, avec ses sources et ses dates. */
export async function GET(_requete: Request, { params }: { params: Promise<{ slug: string }> }) {
  const siren = sirenDepuisSlug((await params).slug);
  const f = siren ? await lireFiche(prisma, "ENTREPRISE", siren) : null;
  if (!f) return new Response("Fiche inconnue", { status: 404 });

  const c = f.contenu;
  const i = c.identite;
  const d = c.dossiers;
  type Bloc = DocumentPdf["blocs"][number];
  const ligne = (cle: string, valeur: string | null | undefined): Bloc[] => (valeur ? [{ type: "cle-valeur", cle, valeur }] : []);
  const partie = (titre: string, blocs: Bloc[]): Bloc[] => (blocs.length ? [{ type: "filet" }, { type: "titre", texte: titre }, ...blocs] : []);

  const pdf = genererPdf({
    titre: c.nom,
    sousTitre: `Fiche Recours France, SIREN ${formatSiren(i.siren)}, éditée le ${jourLong(versJour(new Date()))}`,
    piedDePage: `Recours France, service privé et indépendant. ${absolu(c.chemin)}`,
    blocs: [
      ...partie("Identité", [
        ...ligne("Nom officiel", c.raisonSociale ?? c.nom), ...ligne("SIREN", formatSiren(i.siren)), ...ligne("SIRET du siège", i.siretSiege ? formatSiret(i.siretSiege) : null), ...ligne("Forme juridique", i.formeJuridique),
        ...ligne("Activité", i.activite), ...ligne("Adresse du siège", i.adresse), ...ligne("État", i.active ? "En activité" : `Fermée${i.cesseeLe ? ` depuis le ${jourLong(i.cesseeLe)}` : ""}`),
      ]),
      ...partie("Contacts", [...c.contacts.flatMap((x) => (TYPES[x.type] ? ligne(TYPES[x.type], `${x.valeur} (relevé le ${jourLong(x.verifieLe)})`) : [])), ...ligne("Médiateur désigné", c.mediateur?.nom)]),
      ...partie("Procédures devant le tribunal", c.procedures.map((p) => ({ type: "puce" as const, texte: `${p.libelle}${p.ouverteLe ? `, ouverte le ${jourLong(p.ouverteLe)}` : ""} : dernière étape connue le ${jourLong(p.derniereEtapeLe)}.` }))),
      ...partie("Comptes déposés", (c.finances?.exercices ?? []).slice(0, 5).flatMap((e) => ligne(nomExercice(e), aDesMontants(e) ? [e.valeurs.chiffreAffaires !== undefined ? `chiffre d’affaires ${euros(e.valeurs.chiffreAffaires)}` : null, e.valeurs.resultatNet !== undefined ? `résultat ${euros(e.valeurs.resultatNet)}` : null].filter(Boolean).join(", ") || etatExercice(e) : etatExercice(e)))),
      ...partie("Dossiers de clients sur Recours France", d.total ? [
        ...ligne("Depuis le début", String(d.total)), ...ligne("Sur douze mois", String(d.douzeMois)), ...ligne("Réponse en trente jours", d.reponse30j ? `${d.reponse30j.pourcent} % sur ${d.reponse30j.sur} dossiers` : null),
        { type: "petit", texte: "Dossiers déclarés par des clients, sous leur responsabilité." },
      ] : []),
      ...partie("Sources", c.sources.map((s) => ({ type: "puce" as const, texte: `${s.nom} : ${s.objet}${s.vuLe ? `, lu le ${jourLong(s.vuLe)}` : ""}.` }))),
    ],
  });

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="recours-france-${i.siren}.pdf"`,
      // La page est la version à montrer dans une recherche, pas sa copie imprimable.
      Link: `<${absolu(c.chemin)}>; rel="canonical"`,
    },
  });
}
