/**
 * Les adresses techniques, appelées comme le ferait un visiteur.
 *
 * Elles ouvrent la base par `src/lib/db`, qui lit son adresse une seule fois :
 * la base d'essai est donc créée avant de charger quoi que ce soit d'autre.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { baseNeuve, type BaseEssai } from "./aide/base";
import { siren } from "./aide/fichiers";

let base: BaseEssai;
before(async () => {
  base = await baseNeuve();
  process.env.DATABASE_URL = base.url;
});
after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await base.fermer();
});
beforeEach(() => base.prisma.$executeRawUnsafe(`TRUNCATE "FichePublique", "JeuPlan", "FichierPlan", "RetraitDiffusion", "Boutique", "Entreprise" CASCADE`));

const adresses = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);

describe("plan de site", () => {
  test("un fichier part en clair : c’est le serveur qui compresse", async () => {
    const { anneauDe, partitionDe } = await import("../src/lib/publication/commun");
    const { preparerPlan } = await import("../src/lib/publication/plan");
    const { GET } = await import("../src/app/api/plan/[nom]/route");
    await base.prisma.fichePublique.createMany({
      data: [1, 2, 3].map((n) => ({
        type: "ENTREPRISE" as const, cle: siren(n), chemin: `/entreprises/societe-${siren(n)}`, etat: "INDEXABLE" as const, indexable: true, dansAnnuaire: true, dansPlan: true, motifs: [], services: [], sourcesDecisives: [],
        libelle: "x", libelleTri: "x", anneau: anneauDe(`ENTREPRISE:${siren(n)}`), partition: partitionDe(`ENTREPRISE:${siren(n)}`), empreinte: "x", modifieeLe: new Date("2026-12-01"),
      })),
    });
    await preparerPlan(base.prisma);
    const demander = (nom: string, entetes: Record<string, string> = {}) => GET(new Request("http://essai.local/", { headers: { "accept-encoding": "gzip", ...entetes } }), { params: Promise.resolve({ nom }) });
    const r = await demander("entreprises");
    // Un en-tête posé ici serait retiré par Next, et les octets compressés deux fois.
    assert.deepEqual([r.status, r.headers.get("content-encoding"), r.headers.get("content-type")], [200, null, "application/xml; charset=utf-8"]);
    const xml = await r.text();
    assert.ok(xml.startsWith("<?xml"));
    assert.equal(adresses(xml).length, 3);
    const suivant = await demander("entreprises", { "if-none-match": r.headers.get("etag")! });
    assert.deepEqual([suivant.status, await suivant.text()], [304, ""]);
    assert.equal((await demander("inconnu")).status, 404);
  });
});
