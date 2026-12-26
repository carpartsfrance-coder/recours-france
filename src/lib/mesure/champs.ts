/**
 * Compter combien de fiches ont vraiment chaque champ.
 *
 * On ne relit jamais les treize millions de fiches : un échantillon de vingt
 * mille suffit à situer un pourcentage à moins d'un point. Tout se passe dans
 * une transaction en lecture seule, avec une durée maximale par requête.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { SOURCES } from "../connecteurs";
import { CHAMPS, CONNUS, GISEMENTS, POUR_TOUTES, TOTAUX, VUES, type Champ, type Flux } from "../matrice";

export type Population = {
  /** Fiches actives, ou boutiques, dans toute la base : une estimation. */
  total: number;
  echantillon: number;
  /** Fiches proposées à Google aujourd'hui. */
  proposees: number;
  echantillonProposees: number;
};
export type Couverture = { champ: Champ; toutes: number | null; proposees: number | null };
export type ReleveChamps = { entreprises: Population; boutiques: Population; lignes: Couverture[]; totaux: { nom: string; nombre: number }[] };

type Tx = Prisma.TransactionClient;
type Sujet = "ENTREPRISE" | "BOUTIQUE";

/** Assez de pages pour garder ensuite un tirage au hasard, sans tout lire. */
async function tirer(tx: Tx, table: "Entreprise" | "Boutique", cle: string, condition: string, nombre: number): Promise<{ cles: string[]; total: number }> {
  const [{ lignes }] = await tx.$queryRawUnsafe<{ lignes: number }[]>(`SELECT greatest(reltuples, 0)::float8 AS lignes FROM pg_class WHERE oid = '"${table}"'::regclass`);
  // Une table neuve n'a pas encore de statistiques, et une petite se lit en entier.
  const petite = lignes < nombre * 20;
  const part = petite ? 100 : Math.min(100, (nombre * 8 * 100) / lignes);
  const source = petite ? `"${table}"` : `"${table}" TABLESAMPLE SYSTEM (${part.toFixed(4)}) REPEATABLE (42)`;
  const [{ vues, bonnes }] = await tx.$queryRawUnsafe<{ vues: number; bonnes: number }[]>(`SELECT count(*)::float8 AS vues, (count(*) FILTER (WHERE ${condition}))::float8 AS bonnes FROM ${source}`);
  const cles = await tx.$queryRawUnsafe<{ cle: string }[]>(`SELECT ${cle} AS cle FROM ${source} WHERE ${condition} ORDER BY md5(${cle}) LIMIT ${nombre}`);
  return { cles: cles.map((x) => x.cle), total: petite ? bonnes : vues ? Math.round((lignes * bonnes) / vues) : 0 };
}

async function proposees(tx: Tx, type: Sujet, nombre: number): Promise<{ cles: string[]; total: number }> {
  // L'anneau est un rang tiré du hachage de la clé : ses premiers forment déjà un tirage.
  const [total, cles] = [await tx.fichePublique.count({ where: { type, etat: "INDEXABLE" } }), await tx.fichePublique.findMany({ where: { type, etat: "INDEXABLE" }, orderBy: { anneau: "asc" }, take: nombre, select: { cle: true } })];
  return { cles: cles.map((x) => x.cle), total };
}

async function compter(tx: Tx, sujet: Sujet, cles: string[]): Promise<Map<Champ, number>> {
  const parVue = new Map<keyof typeof VUES, Champ[]>();
  for (const c of CHAMPS) if (c.mesure && VUES[c.mesure.vue].sujet === sujet) parVue.set(c.mesure.vue, [...(parVue.get(c.mesure.vue) ?? []), c]);
  const r = new Map<Champ, number>();
  if (cles.length === 0) return r;
  for (const [vue, champs] of parVue) {
    const { de, cle } = VUES[vue];
    const [ligne] = await tx.$queryRawUnsafe<Record<string, number>[]>(`SELECT ${champs.map((c, i) => `(count(DISTINCT ${cle}) FILTER (WHERE ${c.mesure!.si}))::int AS c${i}`).join(", ")} FROM ${de}`, cles);
    champs.forEach((c, i) => r.set(c, ligne[`c${i}`] / cles.length));
  }
  return r;
}

export async function mesurerChamps(client: PrismaClient, { echantillon = 20_000, delaiMs = 60_000 }: { echantillon?: number; delaiMs?: number } = {}): Promise<ReleveChamps> {
  const n = Math.max(1, Math.min(100_000, Math.round(echantillon)));
  return client.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.round(delaiMs)}`);
    const e = await tirer(tx, "Entreprise", "siren", `"etatAdministratif" = 'ACTIVE'`, n);
    const b = await tirer(tx, "Boutique", "domaine", "true", n);
    const ep = await proposees(tx, "ENTREPRISE", n);
    const bp = await proposees(tx, "BOUTIQUE", n);
    const toutes = new Map([...(await compter(tx, "ENTREPRISE", e.cles)), ...(await compter(tx, "BOUTIQUE", b.cles))]);
    const enLigne = new Map([...(await compter(tx, "ENTREPRISE", ep.cles)), ...(await compter(tx, "BOUTIQUE", bp.cles))]);
    const totaux = [];
    for (const t of TOTAUX) totaux.push({ nom: t.nom, nombre: Number((await tx.$queryRawUnsafe<{ count: bigint }[]>(t.sql))[0].count) });
    return {
      entreprises: { total: e.total, echantillon: e.cles.length, proposees: ep.total, echantillonProposees: ep.cles.length },
      boutiques: { total: b.total, echantillon: b.cles.length, proposees: bp.total, echantillonProposees: bp.cles.length },
      lignes: CHAMPS.map((champ) => ({ champ, toutes: toutes.get(champ) ?? null, proposees: enLigne.get(champ) ?? null })),
      totaux,
    };
  }, { timeout: 30 * 60_000, maxWait: 10_000 });
}

// ── Le document ──────────────────────────────────────────────────────────────

const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const nombre = (n: number): string => nf.format(n).replace(/\u202f/g, " ");
const part = (p: number | null): string => (p === null ? "—" : p === 0 ? "0 %" : p < 0.001 ? "< 0,1 %" : `${(p * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
const cellule = (s: string): string => s.replace(/\|/g, "/");

function tableau(entetes: string[], lignes: string[][]): string {
  return [`| ${entetes.join(" | ")} |`, `|${entetes.map(() => "---").join("|")}|`, ...lignes.map((l) => `| ${l.map(cellule).join(" | ")} |`)].join("\n");
}

const SUJET = (c: Champ): Sujet | null => (c.mesure ? VUES[c.mesure.vue].sujet : null);

export function documentChamps(r: ReleveChamps | null, { le, base }: { le: string; base: string | null }): string {
  const total = (c: Champ) => (SUJET(c) === "BOUTIQUE" ? r!.boutiques.total : r!.entreprises.total);
  const flux = [...new Set(CHAMPS.map((c) => c.flux))] as Flux[];
  const parties = flux.map((f) => {
    const lignes = (r?.lignes ?? CHAMPS.map((champ) => ({ champ, toutes: null, proposees: null }))).filter((l) => l.champ.flux === f);
    const corps = lignes.map(({ champ: c, toutes, proposees: p }) => [
      c.nom,
      ...(r ? [`${part(toutes)}${SUJET(c) === "BOUTIQUE" ? " des boutiques" : ""}`, part(p), toutes !== null && POUR_TOUTES.has(c.nom) ? `≈ ${nombre(total(c) * (1 - toutes))}` : "—"] : [CONNUS[c.nom] ?? (c.mesure ? "à mesurer" : "—")]),
      c.etat, `${c.ecran}${c.note ? `. ${c.note[0].toUpperCase()}${c.note.slice(1)}` : ""}`,
    ]);
    return `### ${f}\n\n${tableau(["Champ", ...(r ? ["Fiches qui l’ont", "Parmi celles proposées à Google", "Fiches sans ce champ"] : ["Connu en production avant ces travaux"]), "État", "Où, et sous quelle condition"], corps)}`;
  });
  const populations = r ? [
    `Mesuré le ${le} sur la base « ${base} », par tirage : ${nombre(r.entreprises.echantillon)} sociétés actives sur ≈ ${nombre(r.entreprises.total)}, ${nombre(r.boutiques.echantillon)} boutiques sur ≈ ${nombre(r.boutiques.total)}, ${nombre(r.entreprises.echantillonProposees)} fiches de société proposées à Google sur ${nombre(r.entreprises.proposees)}, ${nombre(r.boutiques.echantillonProposees)} fiches de boutique sur ${nombre(r.boutiques.proposees)}.`,
    "Avec vingt mille fiches tirées, un pourcentage est juste à moins d’un point près.",
    tableau(["Table commune à tout le site", "Lignes"], r.totaux.map((t) => [t.nom, nombre(t.nombre)])),
  ].join("\n\n") : "Aucune mesure de couverture dans cette version : elle n’a de sens que sur la vraie base. La commande ci-dessus réécrit ce document avec les pourcentages.";

  return `# Matrice des champs

Ce document dit, pour chaque information demandée : d’où elle vient, combien de fiches l’ont, si elle est en place et où
le visiteur la voit. Il est écrit par une commande, à partir de \`src/lib/matrice.ts\`. Ne pas le corriger à la main.

\`\`\`bash
npm run mesure:champs -- --sortie=docs/seo/MATRICE-CHAMPS.md
\`\`\`

La commande ne fait que lire : une transaction en lecture seule, sur un tirage, avec une durée maximale par requête.

## Ce que veulent dire les états

- **affiché** : une phrase, une ligne ou un bouton le montre ;
- **utilisé** : il décide d’une règle, sans être montré tel quel ;
- **stocké** : gardé, mais pas montré ; la raison est écrite ;
- **écarté** : volontairement ni gardé ni montré.

Une case vide ne veut jamais dire « rien à signaler » : la fiche se tait, ou dit que l’information n’est pas publique.

## Ce qu’il reste à aller chercher, du plus utile au moins utile

Rangé par service rendu au consommateur, puis par nombre de fiches. Tous les connecteurs sont écrits et testés ; il
reste à les ouvrir, dans cet ordre.

${tableau(["", "Source", "Ce que le consommateur y gagne", "Fiches améliorables", "D’où vient ce nombre", "Coût"], GISEMENTS.map((g, i) => [String(i + 1), `${g.source}<br>\`${g.commande}\``, g.gain, g.fiches, g.calcul, g.cout]))}

Les durées sont calculées à partir des débits mesurés sur des bases fictives de 100 000 sociétés. Elles sont à revoir
après le premier vrai fichier.

## Les sources

Aucune de ces sources n’a pu être lue pendant ces travaux : le réseau de la machine d’essai les refuse. Les connecteurs
suivent leur description publique et refusent un fichier dont les colonnes ne correspondent pas : rien n’est alors
importé, et l’ancienne version reste en place.

${tableau(["Nom", "Éditeur", "Licence annoncée", "Rythme", "À confirmer sur le premier vrai fichier"], Object.entries(SOURCES).map(([nom, x]) => [`[\`${nom}\`](${x.page})`, x.editeur, x.licence, x.cadence, x.aConfirmer ?? "le débit et le volume"]))}

## Champ par champ

${populations}

${parties.join("\n\n")}
`;
}
