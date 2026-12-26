/**
 * Le temps qui passe n'est pas une nouveauté.
 *
 * Une page qui citerait la date du jour, ou un âge calculé, semblerait modifiée
 * chaque nuit : la date annoncée à Google perdrait tout sens. Une fiche ne peut
 * changer sans donnée nouvelle que le jour qu'elle a elle-même annoncé (contact
 * à revérifier, qualification finie, délai passé). Vérifié sur la vitrine, qui
 * réunit tous les cas de figure, puis sur le cas qui avait échappé.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { poserVitrine } from "../scripts/essais/vitrine";
import { ajouterJours, versDate } from "../src/lib/dates";
import { chargerBoutiques, chargerEntreprises, type DonneesBoutique, type DonneesEntreprise } from "../src/lib/publication/charger";
import type { FicheComposee } from "../src/lib/publication/types";
import { composerBoutique } from "../src/lib/publication/composer-boutique";
import { composerEntreprise } from "../src/lib/publication/composer-entreprise";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { MAINTENANT, SIREN, boutique, j, societe } from "./aide/fiches";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(async () => { await base?.fermer(); });

type Donnees = DonneesEntreprise | DonneesBoutique;
const composee = (d: Donnees, le: Date): FicheComposee => ("e" in d ? composerEntreprise(d, le) : composerBoutique(d, le));

/** Ce qui diffère entre deux contenus, pour un message lisible. */
function differences(a: unknown, b: unknown, ou = ""): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return [`${ou} : ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => differences((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${ou}.${k}`));
}

test("sans donnée nouvelle, une fiche ne change que le jour annoncé", async () => {
  await poserVitrine(base.prisma, MAINTENANT);
  const [societes, sites] = await Promise.all([base.prisma.entreprise.findMany({ select: { siren: true } }), base.prisma.boutique.findMany({ select: { domaine: true } })]);
  const toutes = [...(await chargerEntreprises(base.prisma, societes.map((e) => e.siren))), ...(await chargerBoutiques(base.prisma, sites.map((b) => b.domaine)))] as [string, Donnees][];
  assert.ok(toutes.length > 30, `${toutes.length} fiches`);
  let echeances = 0;
  for (const [cle, d] of toutes) {
    let le = MAINTENANT;
    // D'échéance en échéance, sur quatre ans : la veille de chacune, rien n'a bougé.
    for (let tour = 0; tour < 25; tour++) {
      const avant = composee(d, le);
      const fin = avant.revoirLe ?? ajouterJours(le.toISOString().slice(0, 10), 900);
      const veille = new Date(versDate(ajouterJours(fin, -1)).getTime() + 8 * 3_600_000);
      if (veille > le) {
        const apres = composee(d, veille);
        assert.equal(apres.empreinte, avant.empreinte, `${cle}, entre le ${le.toISOString().slice(0, 10)} et le ${veille.toISOString().slice(0, 10)} : ${differences(avant.contenu, apres.contenu).slice(0, 3).join(" ; ")}`);
      }
      // Et le jour dit, la page faite dans la nuit vaut pour toute la journée :
      // personne n'y reviendra à l'heure exacte où un contact périme.
      const [nuit, soir] = [5, 23 * 60 + 55].map((minutes) => composee(d, new Date(versDate(fin).getTime() + minutes * 60_000)));
      assert.equal(soir.empreinte, nuit.empreinte, `${cle}, au cours du ${fin} : ${differences(nuit.contenu, soir.contenu).slice(0, 3).join(" ; ")}`);
      assert.equal(soir.revoirLe, nuit.revoirLe, `${cle}, prochaine échéance vue le ${fin}`);
      if (!avant.revoirLe) break;
      echeances++;
      le = new Date(versDate(fin).getTime() + 8 * 3_600_000);
      if (le.getTime() > MAINTENANT.getTime() + 4 * 365 * 86_400_000) break;
    }
  }
  assert.ok(echeances > 50, `${echeances} échéances traversées`);
});

test("la fermeture du vendeur porte sa vraie date, ou aucune", () => {
  const fermee = (cesseeLe: Date | null) => boutique(
    { societes: new Map([[SIREN, societe(SIREN, { active: false, cesseeLe })]]) },
    { entreprise: { siren: SIREN }, entrepriseId: "e1", rattachementSource: "manuel", rattachementLe: j("2026-06-01") } as never,
  );
  const [sans, avec] = [composerBoutique(fermee(null), MAINTENANT), composerBoutique(fermee(j("2025-03-14")), MAINTENANT)];
  assert.equal(sans.contenu.evenement?.cle, "cessation");
  assert.equal(sans.contenu.evenement?.le, null, "le jour du calcul n’est pas une date de fermeture");
  assert.equal(avec.contenu.evenement?.le, "2025-03-14");
  assert.match(avec.contenu.evenement!.texte, /cessée depuis le 14 mars 2025/);
  const demain = new Date(MAINTENANT.getTime() + 86_400_000);
  assert.equal(composerBoutique(fermee(null), demain).empreinte, sans.empreinte);
});
