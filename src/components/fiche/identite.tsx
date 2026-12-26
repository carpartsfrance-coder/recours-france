import { BoutonCopier } from "@/components/fiche-entreprise/copier";
import { jourLong } from "@/lib/dates";
import { formatMontant, formatSiren, formatSiret } from "@/lib/format";
import type { ContenuEntreprise, EtablissementPublic } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";
import { Repli, pluriel } from "./commun";

/** L'identité légale : ce qu'il faut recopier dans une lettre, et où sont les établissements. */

type Ligne = { k: string; v: string; copie?: { valeur: string; libelle: string }; note?: string };

function lignes(c: ContenuEntreprise): Ligne[] {
  const i = c.identite;
  const l: (Ligne | null)[] = [
    { k: "Nom officiel", v: c.raisonSociale ?? c.nom },
    c.autresNoms.length ? { k: c.autresNoms.length > 1 ? "Autres noms" : "Autre nom", v: c.autresNoms.slice(0, 6).join(", ") } : null,
    c.anciensNoms.length ? { k: c.anciensNoms.length > 1 ? "Anciens noms" : "Ancien nom", v: c.anciensNoms.map((a) => `${a.nom}${a.jusquAu ? ` (jusqu’au ${jourLong(a.jusquAu)})` : ""}`).join(", ") } : null,
    { k: "SIREN", v: formatSiren(i.siren), copie: { valeur: i.siren, libelle: "le SIREN" } },
    c.autreNumero ? { k: "Autre SIREN", v: formatSiren(c.autreNumero.siren), copie: { valeur: c.autreNumero.siren, libelle: "l’autre SIREN" }, note: "l’Insee a inscrit deux fois cette entreprise" } : null,
    i.siretSiege ? { k: "SIRET du siège", v: formatSiret(i.siretSiege), copie: { valeur: i.siretSiege, libelle: "le SIRET" } } : null,
    i.tva ? { k: "TVA", v: i.tva, copie: { valeur: i.tva, libelle: "le numéro de TVA" } } : null,
    i.adresse ? { k: "Siège", v: i.adresse, copie: { valeur: `${c.raisonSociale ?? c.nom}, ${i.adresse}`, libelle: "l’adresse" } } : i.adresseMasquee ? { k: "Siège", v: i.commune ?? "Adresse non diffusée", note: "L’adresse complète n’est pas diffusée, à la demande de l’entreprise." } : i.commune ? { k: "Siège", v: i.commune } : null,
    i.activite ? { k: "Activité", v: i.activite, note: i.naf && i.naf25 ? `code ${i.naf}, remplacé par ${i.naf25} au 1er janvier 2027` : i.naf || i.naf25 ? `code ${i.naf ?? i.naf25}` : undefined } : null,
    i.activiteDeclaree ? { k: "Activité déclarée", v: i.activiteDeclaree, note: "dans ses propres mots, au registre national des entreprises" } : null,
    i.formeJuridique ? { k: "Forme", v: i.formeJuridique } : null,
    i.creeeLe ? { k: "Création", v: jourLong(i.creeeLe) } : null,
    i.immatriculation ? { k: "Immatriculation", v: `${jourLong(i.immatriculation.le)}${i.immatriculation.registre ? `, au ${i.immatriculation.registre}` : ""}` } : null,
    { k: "État", v: i.active ? "En activité" : i.cesseeLe ? `Fermée depuis le ${jourLong(i.cesseeLe)}` : "Fermée", note: i.etatVuLe ? `selon Sirene, le ${jourLong(i.etatVuLe)}` : undefined },
    i.effectif ? { k: "Effectif", v: i.effectif } : null,
    i.capital ? { k: "Capital", v: formatMontant(i.capital, i.devise && i.devise !== "EUR" ? i.devise : "€"), note: i.capitalVariable ? "capital variable : ce montant peut changer sans formalité" : undefined } : null,
    i.greffe ? { k: "Greffe", v: i.greffe } : null,
  ];
  return l.filter((x): x is Ligne => x !== null);
}

function Tableau({ liste, titre }: { liste: EtablissementPublic[]; titre: string }) {
  return (
    <div className="rff-tableau rff-tableau--pile">
      <table>
        <caption>{typo(titre)}</caption>
        <thead><tr><th scope="col">Établissement</th><th scope="col">SIRET</th><th scope="col">État</th></tr></thead>
        <tbody>
          {liste.map((e) => (
            <tr key={e.siret}>
              <th scope="row">{e.enseigne ?? e.commune ?? "Établissement"} <span className="rff-petit">{typo([e.siege ? "Siège" : null, e.adresse ?? (e.enseigne ? e.commune : null)].filter(Boolean).join(", "))}</span></th>
              <td data-l="SIRET : ">{formatSiret(e.siret)}</td>
              <td>{typo(e.actif ? (e.creeLe ? `ouvert depuis le ${jourLong(e.creeLe)}` : "ouvert") : e.fermeLe ? `fermé depuis le ${jourLong(e.fermeLe)}` : "fermé")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const VISIBLES = 5;

export function Identite({ c }: { c: ContenuEntreprise }) {
  const { liste, ouverts, fermes } = c.etablissements;
  const compte = [ouverts ? pluriel(ouverts, "établissement ouvert", "établissements ouverts") : null, fermes ? pluriel(fermes, "fermé") : null].filter(Boolean).join(", ");
  return (
    <>
      <dl className="rff-id">
        {lignes(c).map((l) => (
          <div key={l.k}>
            <dt className="rff-k">{typo(l.k)}</dt>
            <dd>
              <span>{typo(l.v)}</span>
              {l.copie ? <BoutonCopier valeur={l.copie.valeur} libelle={l.copie.libelle} /> : null}
              {l.note ? <span className="rff-petit">{typo(l.note)}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {liste.length > 1 ? (
        <>
          <Tableau liste={liste.slice(0, VISIBLES)} titre={compte} />
          {liste.length > VISIBLES ? (
            <Repli titre={`Voir ${pluriel(liste.length - VISIBLES, "autre établissement", "autres établissements")}`}>
              <Tableau liste={liste.slice(VISIBLES)} titre="Autres établissements" />
            </Repli>
          ) : null}
          {ouverts + fermes > liste.length ? <p className="rff-source">{typo(`Les ${liste.length} premiers sont affichés, sur ${(ouverts + fermes).toLocaleString("fr-FR")}.`)}</p> : null}
        </>
      ) : null}
    </>
  );
}
