/** Mesurer avant d'ouvrir : qui entrerait, qui sortirait, pourquoi — sans rien écrire. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { composerEntreprise } from "../src/lib/publication/composer-entreprise";
import { neutraliser, regrouperDoublons, ressemblance, signature, textePrincipal } from "../src/lib/publication/doublons";
import { rapport, simuler } from "../src/lib/publication/simuler";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";
import { annonce, canal, entreprise, MAINTENANT, SIREN } from "./aide/fiches";

let base: BaseEssai;
before(async () => { base = await baseNeuve(); });
after(() => base.fermer());

const societe = (i: number, plus: Record<string, unknown> = {}) => ({ siren: siren(i), slug: `societe-essai-${i}-${siren(i)}`, denomination: `SOCIETE ESSAI ${i}`, naf: "47.91A", nafNomenclature: "NAFRev2", categorieJuridique: "5710", commune: "LYON", communeSlug: "lyon", departement: "69", secteur: "vente-distance", etatAdministratif: "ACTIVE" as const, dateImmatriculation: new Date("2015-01-01"), ...plus });

test("entrées, sorties immédiates et sorties à terme, avec leurs raisons", async () => {
  await base.prisma.entreprise.createMany({ data: [societe(1), societe(2), societe(3, { categorieJuridique: "7210", naf: "84.11Z", secteur: "administration" }), societe(4)] });
  const ids = new Map((await base.prisma.entreprise.findMany({ select: { id: true, siren: true } })).map((e) => [e.siren, e.id]));
  // 1 : des contacts relevés (entre). 2 : une boutique rattachée, sans rien d'autre (sortira). 3 : une mairie rattachée à un site (sort aussitôt).
  const { id, ...c } = canal("site-1.fr", { siren: siren(1) }) as unknown as Record<string, unknown>; void id;
  await base.prisma.canalContact.create({ data: c as never });
  await base.prisma.boutique.createMany({ data: [{ domaine: "site-2.fr", nom: "Site 2", slug: "site-2-fr", entrepriseId: ids.get(siren(2)), rattachementSource: "wikidata" }, { domaine: "mairie-essai.fr", nom: "Mairie Essai", slug: "mairie-essai-fr", entrepriseId: ids.get(siren(3)), rattachementSource: "wikidata" }] });
  await base.prisma.$executeRawUnsafe(`ANALYZE "Entreprise"`);

  const r = await simuler(base.prisma, { maintenant: MAINTENANT });
  assert.deepEqual(r.lues, { ENTREPRISE: 3, BOUTIQUE: 2 }, "la quatrième société n’a que son identité : elle n’est même pas lue");
  assert.deepEqual([r.avant, r.entrees.total, r.sortiesImmediates.total, r.sortiesATerme.total, r.apres], [2, 1, 1, 1, 2]);
  assert.deepEqual(Object.keys(r.entrees.motifs), ["service:parcours_verifie"]);
  assert.deepEqual(r.entrees.motifs["service:parcours_verifie"].exemples, [`/entreprises/societe-essai-1-${siren(1)}`]);
  assert.deepEqual(r.sortiesImmediates.motifs["pas-une-boutique"].exemples, ["/boutiques/mairie-essai-fr"]);
  assert.deepEqual(r.parSource.SITE, { entrees: 1, seule: 1 });
  assert.equal(r.societesEnBase, 4);

  // Aucune liste n'est encore calculée : ce que la règle d'origine propose vient du décompte de chaque nuit.
  assert.deepEqual(r.listes!.departement, { avant: 1, apres: 1, entrees: 0, sorties: 0, enSursis: 1 });
  await base.prisma.compteurAnnuaire.createMany({ data: [{ secteur: "vente-distance", departement: "", nombre: 3 }, { secteur: "vente-distance", departement: "69", nombre: 3 }, { secteur: "travaux", departement: "13", nombre: 2 }] });
  const listes = (await simuler(base.prisma, { maintenant: MAINTENANT })).listes!;
  assert.deepEqual(listes.secteur, { avant: 1, apres: 1, entrees: 0, sorties: 0, enSursis: 0 });
  assert.deepEqual(listes.departement, { avant: 2, apres: 2, entrees: 0, sorties: 0, enSursis: 2 }, "deux listes courtes, gardées cent quatre-vingts jours");
  assert.deepEqual([listes.commune.apres, listes.boutiques.apres], [0, 0], "une seule fiche : trop peu pour être proposée");

  const texte = rapport(r);
  assert.match(texte, /Rien n’a été modifié/);
  assert.match(texte, /\| Secteur et département \| 1 \|/);
  assert.match(texte, /\| Entrées \| \+1 \|/);
  assert.match(texte, /180 jours pour être complétées/);
  for (const t of ["fichePublique", "versionFiche", "publication", "ficheTouchee", "purgeAttente"] as const) assert.equal(await (base.prisma[t] as unknown as { count: () => Promise<number> }).count(), 0, `${t} : la simulation n’écrit rien`);
});

test("un échantillon est le même à chaque tirage", async () => {
  const a = await simuler(base.prisma, { maintenant: MAINTENANT, echantillon: 2 });
  const b = await simuler(base.prisma, { maintenant: MAINTENANT, echantillon: 2 });
  assert.deepEqual([a.lues, a.candidates], [{ ENTREPRISE: 2, BOUTIQUE: 2 }, { ENTREPRISE: 3, BOUTIQUE: 2 }]);
  assert.deepEqual({ ...a, dureeMs: 0 }, { ...b, dureeMs: 0 });
  assert.match(rapport(a), /échantillon ; 3 et 2 en tout/);
  assert.equal(a.listes, null, "un échantillon ne dit rien des listes");
});

test("deux fiches au même texte se reconnaissent, deux faits différents les séparent", () => {
  const fiche = (n: number, plus: Parameters<typeof entreprise>[0]) => {
    const d = entreprise(plus);
    d.e = { ...d.e, siren: siren(n), slug: `s-${siren(n)}`, denomination: `NOM NUMERO ${n}`, commune: ["LYON", "PARIS", "LILLE"][n % 3] } as typeof d.e;
    return composerEntreprise(d, MAINTENANT).contenu;
  };
  void SIREN;
  const mots = (c: ReturnType<typeof fiche>) => signature(neutraliser(textePrincipal(c), c, false));
  const [a, b] = [fiche(1, { canaux: [canal("un-essai.fr")] }), fiche(2, { canaux: [canal("un-essai.fr")] })];
  assert.ok(ressemblance(mots(a), mots(b)) > 0.95, "le nom, la ville et le numéro ne suffisent pas à distinguer deux fiches");
  const c = fiche(3, { canaux: [canal("un-essai.fr")], annonces: [annonce("A-20240302-12", "vente", "2024-03-02", { vente: { enseigne: "Literie du Nord", commune: "ROUBAIX" } }), annonce("B-20220110-7", "modification", "2022-01-10", { texte: "modification survenue sur la dénomination et le capital" })] });
  const fiches = [a, b, c].map((x) => ({ cle: x.chemin, signature: mots(x) }));
  const groupes = regrouperDoublons(fiches);
  assert.deepEqual(groupes, [[a.chemin, b.chemin]], "une histoire propre suffit à distinguer la troisième");
  assert.deepEqual(regrouperDoublons([{ cle: "x", signature: signature("un deux trois quatre cinq six".split(" ")) }, { cle: "y", signature: signature("sept huit neuf dix onze douze".split(" ")) }]), []);
});
