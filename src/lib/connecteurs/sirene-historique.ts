/**
 * Sirene, la mémoire : anciens noms et numéros en double.
 *
 * Une facture de 2023 porte le nom de 2023. Si la société s'appelle autrement
 * aujourd'hui, son client ne la retrouve pas ; c'est la question à laquelle ces
 * deux fichiers répondent.
 */
import { ajouterJours, jourValide, versJour } from "../dates";
import { A_DES_FAITS, toucherPlusieurs } from "../collecte/fusion";
import type { Connecteur } from "../collecte/import";
import { cleNom } from "../publication/commun";

const SIREN = /^\d{9}$/;
/** Une créance se prescrit par cinq ans : au-delà, l'ancien nom n'est plus sur une facture à réclamer. */
export const ANCIEN_NOM_UTILE_ANS = 5;
/**
 * Et au-delà de dix ans, il n'est plus gardé du tout. L'historique complet
 * remonte à 1973 : des millions de lignes pour des noms que plus personne ne lit
 * sur un papier.
 */
export const ANCIEN_NOM_GARDE_ANS = 10;

export type AncienNom = { siren: string; nom: string; du: string | null; au: string };

/**
 * L'historique ferme une période à chaque changement, quel qu'il soit : la
 * plupart répètent le nom d'aujourd'hui. On ne garde que ce qui s'écrivait
 * vraiment autrement, à la forme juridique et à l'accent près.
 */
export const anciensNoms: Connecteur<AncienNom> = {
  nom: "sirene-historique",
  titre: "Sirene, anciens noms des sociétés",
  complet: true,
  tailleLot: 5_000,
  obligatoires: ["siren", "dateDebut", "dateFin", "denominationUniteLegale"],
  lire(b) {
    const siren = b.v("siren");
    if (!SIREN.test(siren)) return { rejet: "SIREN invalide" };
    const au = jourValide(b.v("dateFin"));
    const nom = b.v("denominationUniteLegale").toUpperCase();
    // Sans date de fin, c'est l'état actuel. Avec un nom de famille, c'est une personne.
    if (!au || !nom || nom === "[ND]" || b.v("nomUniteLegale") || cleNom(nom).length < 2) return null;
    if (au < ajouterJours(versJour(new Date())!, -ANCIEN_NOM_GARDE_ANS * 365)) return null;
    return { siren, nom, du: jourValide(b.v("dateDebut")), au };
  },
  cle: (l) => `${l.siren}${l.au}`,
  couverture: (l) => ({ annee: l.au.slice(0, 4) }),
  async appliquer(tx, lignes, ctx) {
    const noms = new Map(
      (await tx.entreprise.findMany({ where: { siren: { in: [...new Set(lignes.map((l) => l.siren))] } }, select: { siren: true, denomination: true } })).map((e) => [e.siren, cleNom(e.denomination)]),
    );
    const uniques = new Map<string, AncienNom & { ref: string }>();
    for (const l of lignes) {
      const ref = cleNom(l.nom);
      const actuel = noms.get(l.siren);
      if (actuel === undefined || actuel === ref) continue;
      const k = `${l.siren}|${ref}`;
      const deja = uniques.get(k);
      uniques.set(k, deja ? { ...(deja.au >= l.au ? deja : { ...l, ref }), du: [deja.du, l.du].filter(Boolean).sort()[0] ?? null, au: deja.au > l.au ? deja.au : l.au } : { ...l, ref });
    }
    const ecrits = await tx.$queryRawUnsafe<{ siren: string; cree: boolean; recent: boolean }[]>(
      `INSERT INTO "Fait" (id, "sujetType", "sujetCle", champ, perimetre, valeur, etat, "effetDu", "effetAu", "collecteLe", source, "sourceRef", "urlSource", extracteur, "lotId")
       SELECT 'c' || md5('ancien-nom:' || s.siren || ':' || s.ref), 'ENTREPRISE', s.siren, 'ancien_nom', '', to_jsonb(s.nom), 'CONNU', s.du, s.au, now(), 'SIRENE', s.ref, 'https://www.sirene.fr/', 'import', $2
       FROM jsonb_to_recordset($1::jsonb) AS s(siren text, nom text, ref text, du date, au date)
       ON CONFLICT ("sujetType", "sujetCle", champ, perimetre, source, "sourceRef") DO UPDATE SET
         "effetDu" = least("Fait"."effetDu", EXCLUDED."effetDu"), "effetAu" = greatest("Fait"."effetAu", EXCLUDED."effetAu"), "lotId" = EXCLUDED."lotId", "collecteLe" = now(), "remplaceLe" = NULL
       WHERE ("Fait"."effetDu", "Fait"."effetAu", "Fait"."remplaceLe") IS DISTINCT FROM (least("Fait"."effetDu", EXCLUDED."effetDu"), greatest("Fait"."effetAu", EXCLUDED."effetAu"), NULL)
       RETURNING "sujetCle" AS siren, (xmax = 0) AS cree, "effetAu" > now() - make_interval(years => ${ANCIEN_NOM_UTILE_ANS}) AS recent`,
      JSON.stringify([...uniques.values()]), ctx.lotId,
    );
    // Un nom quitté récemment peut suffire à rendre la fiche utile : elle est
    // composée même si l'on ne savait rien d'autre de la société.
    await toucherPlusieurs(tx, "ENTREPRISE", ecrits.filter((e) => e.recent).map((e) => e.siren), "Sirene : ancien nom", ctx.lotId, 60);
    await toucherPlusieurs(tx, "ENTREPRISE", ecrits.filter((e) => !e.recent).map((e) => e.siren), "Sirene : ancien nom", ctx.lotId, 80, A_DES_FAITS);
    const crees = ecrits.filter((e) => e.cree).length;
    return { crees, modifies: ecrits.length - crees, inchanges: lignes.length - ecrits.length };
  },
};

export type NumeroDouble = { siren: string; autre: string };

/** L'Insee a parfois inscrit deux fois la même entreprise. Chaque fiche renvoie à l'autre numéro. */
export const numerosDoubles: Connecteur<NumeroDouble> = {
  nom: "sirene-doublons",
  titre: "Sirene, entreprises inscrites deux fois",
  complet: true,
  obligatoires: ["siren", "sirenDoublon"],
  lire(b) {
    const [siren, autre] = [b.v("siren"), b.v("sirenDoublon")];
    if (!SIREN.test(siren) || !SIREN.test(autre)) return { rejet: "SIREN invalide" };
    return siren === autre ? null : { siren, autre };
  },
  cle: (l) => `${l.siren}${l.autre}`,
  async appliquer(tx, lignes, ctx) {
    const sens = [...new Map(lignes.flatMap((l) => [[`${l.siren}${l.autre}`, l], [`${l.autre}${l.siren}`, { siren: l.autre, autre: l.siren }]] as const)).values()];
    const ecrits = await tx.$queryRawUnsafe<{ siren: string; cree: boolean; revenu: boolean }[]>(
      `WITH avant AS (SELECT id FROM "Fait" WHERE champ = 'numero_double' AND source = 'SIRENE' AND "remplaceLe" IS NULL)
       INSERT INTO "Fait" (id, "sujetType", "sujetCle", champ, perimetre, valeur, etat, "collecteLe", source, "sourceRef", "urlSource", extracteur, "lotId")
       SELECT 'c' || md5('numero-double:' || s.siren || ':' || s.autre), 'ENTREPRISE', s.siren, 'numero_double', '', to_jsonb(s.autre), 'CONNU', now(), 'SIRENE', s.autre, 'https://www.sirene.fr/', 'import', $2
       FROM jsonb_to_recordset($1::jsonb) AS s(siren text, autre text)
       WHERE EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = s.siren) AND EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = s.autre)
       ON CONFLICT ("sujetType", "sujetCle", champ, perimetre, source, "sourceRef") DO UPDATE SET "lotId" = EXCLUDED."lotId", "remplaceLe" = NULL
       RETURNING "sujetCle" AS siren, (xmax = 0) AS cree, NOT EXISTS (SELECT 1 FROM avant WHERE avant.id = "Fait".id) AS revenu`,
      JSON.stringify(sens), ctx.lotId,
    );
    const neufs = ecrits.filter((e) => e.cree || e.revenu);
    await toucherPlusieurs(tx, "ENTREPRISE", neufs.map((e) => e.siren), "Sirene : numéro en double", ctx.lotId, 40);
    const crees = ecrits.filter((e) => e.cree).length;
    return { crees, modifies: neufs.length - crees, inchanges: lignes.length - Math.min(lignes.length, neufs.length) };
  },
  async finir(client, ctx) {
    const partis = await client.$queryRawUnsafe<{ siren: string }[]>(
      `UPDATE "Fait" SET "remplaceLe" = now() WHERE champ = 'numero_double' AND source = 'SIRENE' AND "remplaceLe" IS NULL AND "lotId" IS DISTINCT FROM $1 RETURNING "sujetCle" AS siren`, ctx.lotId,
    );
    await client.$transaction((tx) => toucherPlusieurs(tx, "ENTREPRISE", partis.map((p) => p.siren), "Sirene : numéro en double retiré", ctx.lotId, 40));
  },
};
