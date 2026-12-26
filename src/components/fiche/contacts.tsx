import type { ComponentType, SVGProps } from "react";
import { Carte, Colis, Document, Enveloppe, Epingle, Personne, Question, Retour, Telephone } from "@/components/refonte/icones";
import { jourLong } from "@/lib/dates";
import type { Geste } from "@/lib/mesure/comptages";
import type { Canal } from "@/lib/parcours/parcours";
import { typo } from "@/lib/typographie";
import { LienSortant } from "./commun";

/**
 * Les contacts relevés sur le site du professionnel.
 *
 * Chacun dit où il a été lu et quand. Un contact dont la date de contrôle est
 * dépassée n'arrive pas jusqu'ici : la lecture de la fiche l'a déjà retiré.
 */

type Icone = ComponentType<SVGProps<SVGSVGElement> & { taille?: number }>;
const ICONES: Record<string, Icone> = {
  FORMULAIRE: Document, EMAIL: Enveloppe, TELEPHONE: Telephone, ESPACE_CLIENT: Personne, PAGE_AIDE: Question,
  ADRESSE_RECLAMATION: Epingle, ADRESSE_RETOUR: Retour, SUIVI: Colis, RESILIATION: Carte,
};
const ACTIONS: Record<string, string> = {
  FORMULAIRE: "Écrire par le formulaire", ESPACE_CLIENT: "Ouvrir l’espace client", PAGE_AIDE: "Ouvrir la page d’aide", SUIVI: "Suivre une commande", RESILIATION: "Résilier en ligne",
};
const NOMS: Record<string, string> = {
  FORMULAIRE: "Formulaire", EMAIL: "Courriel", TELEPHONE: "Téléphone", ESPACE_CLIENT: "Espace client", PAGE_AIDE: "Aide",
  ADRESSE_RECLAMATION: "Adresse pour une réclamation", ADRESSE_RETOUR: "Adresse de retour", SUIVI: "Suivi", RESILIATION: "Résiliation",
};

const GESTES: Record<string, Geste> = { FORMULAIRE: "formulaire", ESPACE_CLIENT: "espace-client", PAGE_AIDE: "aide", SUIVI: "suivi", RESILIATION: "resiliation" };

/** « 04 42 00 00 02 » → « tel:+33442000002 ». Un numéro court reste tel quel. */
export function lienTelephone(valeur: string): string {
  const n = valeur.replace(/[^\d+]/g, "");
  return `tel:${/^0\d{9}$/.test(n) ? `+33${n.slice(1)}` : n}`;
}

function Valeur({ c }: { c: Canal }) {
  if (c.type === "EMAIL") return <a href={`mailto:${c.valeur}`}>{c.valeur}</a>;
  if (c.type === "TELEPHONE") return <a href={lienTelephone(c.valeur)}>{c.valeur}</a>;
  if (/^https?:\/\//.test(c.valeur)) return <LienSortant href={c.valeur} geste={GESTES[c.type]}>{ACTIONS[c.type] ?? c.libelle ?? "Ouvrir la page"}</LienSortant>;
  return <span>{c.valeur}</span>;
}

/** Horaires, coût, délai : ce qu'il faut savoir avant d'appeler ou d'écrire. */
const details = (c: Canal): string[] => [
  c.horaires, c.cout, c.delaiAnnonce ? `réponse annoncée sous ${c.delaiAnnonce}` : null, c.piecesJointes ? `pièces jointes : ${c.piecesJointes}` : null,
].filter((x): x is string => Boolean(x));

export function UnContact({ c, nomme = true, bref = false }: { c: Canal; nomme?: boolean; bref?: boolean }) {
  const Icone = ICONES[c.type] ?? Document;
  // En haut de fiche, seuls les horaires et le prix de l'appel comptent.
  const plus = bref ? [c.horaires, c.cout].filter((x): x is string => Boolean(x)) : details(c);
  return (
    <li className="rff-contact">
      <Icone taille={18} />
      <div>
        {nomme ? <span className="rff-contact__k">{typo(NOMS[c.type] ?? "Contact")}</span> : null}
        <span className="rff-contact__v"><Valeur c={c} /></span>
        {plus.length ? <span className="rff-contact__d">{typo(plus.join(" · "))}</span> : null}
      </div>
    </li>
  );
}

const JOINDRE = ["FORMULAIRE", "EMAIL", "TELEPHONE", "ESPACE_CLIENT", "PAGE_AIDE", "ADRESSE_RECLAMATION"];

/** Un contact par moyen, dans l'ordre où il laisse la meilleure trace écrite. */
export function pourJoindre(contacts: Canal[], max = 4): Canal[] {
  const general = (c: Canal) => (c.service === "tous" ? 0 : 1) + (c.motifs.length ? 1 : 0);
  return JOINDRE.flatMap((t) => contacts.filter((c) => c.type === t).sort((a, b) => general(a) - general(b)).slice(0, 1)).slice(0, max);
}

export function ListeContacts({ contacts, bref = false }: { contacts: Canal[]; bref?: boolean }) {
  return (
    <ul className="rff-contacts">
      {contacts.map((c) => <UnContact key={`${c.type}${c.service}${c.valeur}`} c={c} bref={bref} />)}
    </ul>
  );
}

/** « Relevé sur pneus.fr le 19 décembre 2026 » : jamais « vérifié » pour une simple reprise de registre. */
export function ReleveLe({ contacts }: { contacts: Canal[] }) {
  if (!contacts.length) return null;
  const domaines = [...new Set(contacts.map((c) => c.domaine))];
  const le = contacts.map((c) => c.verifieLe).sort()[0];
  return (
    <p className="rff-source">
      {typo(`Relevé sur ${domaines.slice(0, 2).join(" et ")}, le ${jourLong(le)}.`)}{" "}
      <LienSortant href={contacts[0].urlSource}>Voir la page</LienSortant>
    </p>
  );
}
