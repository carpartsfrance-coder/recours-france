/**
 * Qualifications RGE : noms des organismes, et périodes continues.
 */
import { ajouterJours, type Jour } from "../dates";

const ORGANISMES: Record<string, string> = {
  qualibat: "Qualibat", qualitenr: "Qualit’EnR", "qualit-enr": "Qualit’EnR", qualifelec: "Qualifelec", certibat: "Certibat", cerqual: "Cerqual",
  lne: "LNE", opqibi: "OPQIBI", opqtecc: "OPQTECC", cnoa: "Ordre des architectes", eurovent: "Eurovent Certita", afnor: "AFNOR Certification",
};
/** La source écrit le nom du dossier d'envoi, en minuscules. */
export const nomOrganisme = (o: string): string => ORGANISMES[o.trim().toLowerCase()] ?? (/[A-Z]/.test(o) ? o.trim() : o.trim().charAt(0).toUpperCase() + o.trim().slice(1));

type Certificat = { siret: string; organisme: string; code: string; domaine: string; nom: string; du: Jour; au: Jour; url: string | null };

/** Un renouvellement signé quelques semaines après l'échéance ne crée pas de trou aux yeux de l'organisme. */
const CHEVAUCHEMENT_JOURS = 31;

/**
 * Un certificat renouvelé chaque année se lit comme une seule période. La
 * question du client est « l'était-elle le jour de mon devis ? », pas « combien
 * de fois a-t-elle renouvelé ? ».
 */
export function periodesContinues<C extends Certificat>(certificats: C[]): C[] {
  const cle = (c: Certificat) => [c.siret, c.organisme.toLowerCase(), c.code, c.domaine].join("|");
  const triees = [...certificats].sort((a, b) => cle(a).localeCompare(cle(b)) || a.du.localeCompare(b.du) || a.au.localeCompare(b.au));
  const periodes: C[] = [];
  for (const c of triees) {
    const p = periodes.at(-1);
    if (p && cle(p) === cle(c) && c.du <= ajouterJours(p.au, CHEVAUCHEMENT_JOURS)) periodes[periodes.length - 1] = { ...p, nom: c.nom, url: c.url ?? p.url, au: c.au > p.au ? c.au : p.au };
    else periodes.push(c);
  }
  return periodes;
}
