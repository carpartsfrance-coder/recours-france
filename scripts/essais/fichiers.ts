/** Petits fichiers officiels de synthèse. Les SIREN commencent par « 00 » : aucun n'existe. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";

export const dossier = (): string => mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "recours-essai-"));

const champ = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function csv(chemin: string, colonnes: string[], lignes: Record<string, unknown>[]): string {
  writeFileSync(chemin, [colonnes.join(","), ...lignes.map((l) => colonnes.map((c) => champ(l[c])).join(","))].join("\n") + "\n");
  return chemin;
}

export function jsonl(chemin: string, lignes: unknown[]): string {
  writeFileSync(chemin, lignes.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return chemin;
}

/** Un zip à une entrée, comme ceux de l'Insee. */
export function zip(chemin: string, nom: string, contenu: string): string {
  const donnees = Buffer.from(contenu);
  const compresse = deflateRawSync(donnees);
  const n = Buffer.from(nom);
  const crc = crc32(donnees);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(compresse.length, 18); local.writeUInt32LE(donnees.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(compresse.length, 20); central.writeUInt32LE(donnees.length, 24); central.writeUInt16LE(n.length, 28);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(46 + n.length, 12); fin.writeUInt32LE(30 + n.length + compresse.length, 16);
  writeFileSync(chemin, Buffer.concat([local, n, compresse, central, n, fin]));
  return chemin;
}

export const COLONNES_COMPTES = ["siren", "date_cloture_exercice", "chiffre_d_affaires", "marge_brute", "ebe", "ebit", "resultat_net", "taux_d_endettement", "ratio_de_liquidite", "autonomie_financiere", "type_bilan", "confidentiality"];

export const COLONNES_UNITES = [
  "siren", "statutDiffusionUniteLegale", "dateCreationUniteLegale", "sigleUniteLegale", "trancheEffectifsUniteLegale", "anneeEffectifsUniteLegale",
  "dateDernierTraitementUniteLegale", "dateDebut", "etatAdministratifUniteLegale", "denominationUniteLegale", "categorieJuridiqueUniteLegale",
  "activitePrincipaleUniteLegale", "nomenclatureActivitePrincipaleUniteLegale", "activitePrincipaleNAF25UniteLegale",
];
export const siren = (n: number): string => `00${String(n).padStart(7, "0")}`;
export const unite = (n: number, plus: Record<string, unknown> = {}): Record<string, unknown> => ({
  siren: siren(n), statutDiffusionUniteLegale: "O", dateCreationUniteLegale: "2015-03-02", trancheEffectifsUniteLegale: "03", anneeEffectifsUniteLegale: "2024",
  dateDernierTraitementUniteLegale: "2026-06-01T10:00:00", dateDebut: "2015-03-02", etatAdministratifUniteLegale: "A", denominationUniteLegale: `Société Essai ${n}`,
  categorieJuridiqueUniteLegale: "5710", activitePrincipaleUniteLegale: "47.91A", nomenclatureActivitePrincipaleUniteLegale: "NAFRev2", activitePrincipaleNAF25UniteLegale: "47.91Y", ...plus,
});

export const COLONNES_ETABLISSEMENTS = [
  "siren", "nic", "siret", "statutDiffusionEtablissement", "dateCreationEtablissement", "dateDernierTraitementEtablissement", "etablissementSiege",
  "numeroVoieEtablissement", "indiceRepetitionEtablissement", "typeVoieEtablissement", "libelleVoieEtablissement", "codePostalEtablissement",
  "libelleCommuneEtablissement", "codeCommuneEtablissement", "dateDebut", "etatAdministratifEtablissement", "enseigne1Etablissement", "enseigne2Etablissement",
  "enseigne3Etablissement", "denominationUsuelleEtablissement", "activitePrincipaleEtablissement", "nomenclatureActivitePrincipaleEtablissement", "activitePrincipaleNAF25Etablissement",
];
export const etablissement = (n: number, nic: string, plus: Record<string, unknown> = {}): Record<string, unknown> => ({
  siren: siren(n), nic, siret: `${siren(n)}${nic}`, statutDiffusionEtablissement: "O", dateCreationEtablissement: "2015-03-02",
  dateDernierTraitementEtablissement: "2026-06-01T10:00:00", etablissementSiege: "true", numeroVoieEtablissement: "12", typeVoieEtablissement: "RUE",
  libelleVoieEtablissement: "DES ESSAIS", codePostalEtablissement: "62340", libelleCommuneEtablissement: "GUINES", codeCommuneEtablissement: "62397", dateDebut: "2015-03-02",
  etatAdministratifEtablissement: "A", activitePrincipaleEtablissement: "47.91A", nomenclatureActivitePrincipaleEtablissement: "NAFRev2", activitePrincipaleNAF25Etablissement: "47.91Y", ...plus,
});

/** Une annonce telle que la rend l'API du BODACC. */
export function annonce(numero: number, familleavis: string, plus: Record<string, unknown> = {}): Record<string, unknown> {
  const { n, de, denomination = null, publicationavis = "A", dateparution = "2026-01-21", parution = String(dateparution).replaceAll("-", ""), personnes, ...reste } = plus as { n?: number; de?: string } & Record<string, unknown>;
  const s = de ?? (n === undefined ? null : siren(n));
  const espace = s ? `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}` : null;
  return {
    id: `${publicationavis}${parution}${numero}`, publicationavis, parution, dateparution, numeroannonce: numero, typeavis: "annonce", typeavis_lib: "Avis initial",
    familleavis, familleavis_lib: familleavis, tribunal: "Greffe du Tribunal de Commerce de Lille", commercant: denomination, registre: s ? [espace, s] : null,
    listepersonnes: personnes === undefined && s
      ? JSON.stringify({ personne: { "@typePersonne": "pm", numeroImmatriculation: { numeroIdentification: espace, codeRCS: "RCS" }, denomination: denomination ?? `Société Essai ${n}` } })
      : personnes ? JSON.stringify(personnes) : null,
    listeetablissements: null, jugement: null, acte: null, modificationsgenerales: null, radiationaurcs: null, depot: null, listeprecedentexploitant: null,
    listeprecedentproprietaire: null, divers: null, parutionavisprecedent: null, url_complete: `https://www.bodacc.fr/pages/annonces-commerciales-detail/?q.id=id:${publicationavis}${parution}${numero}`,
    ...reste,
  };
}
