/**
 * Le rapport daté d'un essai, groupe par groupe.
 *
 * Chaque nombre dit d'où il vient : compté en entier dans notre base, estimé par
 * Google, ou observé sur le seul panel. Ce qui n'a pas été mesuré s'écrit « pas
 * mesuré », jamais zéro.
 */
import type { PrismaClient } from "@prisma/client";
import type { Client } from "../faits/retraits";
import { jourLong, versJour } from "../dates";
import { GESTES, type Geste } from "./comptages";
import { etatTechnique, type Reglages } from "./conduire";
import { decider, pct, points, SEUILS, type Constats, type LigneDecision, type Technique } from "./decisions";
import { chargerSuivies, jalonAtteint, type SuivieDatee } from "./releves";
import { bilanDuGroupe, comparer, JALONS, partAuJalon, partDe, type BilanGroupe, type Comparaison, type Jalon, type Part } from "./statistiques";

const JOUR_MS = 86_400_000;
export const ROLES: Record<string, string> = {
  A: "Service corrigé (témoin)", B: "Service corrigé et nouvelles données", C: "Service corrigé et liens entre fiches", D: "Les deux", P: "Déjà dans Google, surveillées", N: "Nouvelles pour Google",
};

export type Groupe = {
  groupe: string; role: string; fiches: number; grappes: number; panel: number;
  jalons: Record<Jalon, Part & { du: string | null; au: string | null }>;
  /** Le critère principal : dans l'index à J+30 et à J+60. */
  bilan: BilanGroupe;
  relues: Part; delaiMedianJours: number | null;
  /** Comptés dans notre base, sur toutes les fiches du groupe. */
  exhaustifs: { proposees: number; avecService: number; sorties: number; modifieesDepuis: number; /** null : les comptages du serveur ne tournaient pas. */ visitees: number | null; courriers: number; terminees: number; gestes: Partial<Record<Geste, number>>; contacts: number };
  /** Relevés de Google, arrondis et incomplets par nature. */
  estimations: { impressions: number; clics: number } | null;
};
export type Rapport = {
  nom: string; graine: string; figeLe: string; departLe: string | null; arreteLe: string | null; motifArret: string | null;
  etabliLe: string; jour: number | null; jalon: Jalon; reglages: Reglages; groupes: Groupe[];
  comparaisons: (Comparaison & { libelle: string; principale: boolean })[];
  technique: { initiale: Technique | null; actuelle: Technique | null; initialeEst: "avant" | "premiere-semaine" | null };
  decisions: LigneDecision[]; limites: string[];
};

const ORDRE = Object.keys(ROLES);
const mediane = (l: number[]): number | null => (l.length ? [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)] : null);

type LigneGroupe = { groupe: string; fiches: number; grappes: number; panel: number; proposees: number; avecService: number; sorties: number; modifieesDepuis: number; visitees: number; delais: number[] | null };

async function compterGroupes(client: Client, nom: string, depart: Date | null): Promise<LigneGroupe[]> {
  return client.$queryRawUnsafe<LigneGroupe[]>(
    `SELECT a.groupe, count(*)::int AS fiches, count(DISTINCT a.grappe)::int AS grappes, count(*) FILTER (WHERE a.panel)::int AS panel,
       count(*) FILTER (WHERE f.indexable)::int AS proposees, count(*) FILTER (WHERE f.indexable AND cardinality(f.services) > 0)::int AS "avecService", count(*) FILTER (WHERE f.indexable IS NOT TRUE)::int AS sorties,
       count(*) FILTER (WHERE f."modifieeLe" > $2::timestamp)::int AS "modifieesDepuis", count(a."premierPassageLe")::int AS visitees,
       array_agg((extract(epoch FROM a."premierPassageLe" - $2::timestamp) / 86400)::float8) FILTER (WHERE a."premierPassageLe" IS NOT NULL) AS delais
     FROM "AffectationEssai" a LEFT JOIN "FichePublique" f ON f.type = a.type AND f.cle = a.cle WHERE a.essai = $1 GROUP BY a.groupe ORDER BY a.groupe`, nom, depart,
  );
}

/** Dossiers ouverts depuis le départ sur les fiches de chaque groupe. Un nombre, jamais leur contenu. */
async function compterDemarches(client: Client, nom: string, depart: Date, fin: Date): Promise<Map<string, { courriers: number; terminees: number }>> {
  const essais = (process.env.COURRIELS_ESSAI ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const l = await client.$queryRawUnsafe<{ groupe: string; courriers: number; terminees: number }[]>(
    `SELECT a.groupe, count(*)::int AS courriers, count(*) FILTER (WHERE s."resolutionConfirmee")::int AS terminees FROM "Signalement" s
       LEFT JOIN "Boutique" b ON b.id = s."boutiqueId" LEFT JOIN "Entreprise" e ON e.id = s."entrepriseId"
       JOIN "AffectationEssai" a ON a.essai = $1 AND ((a.type = 'BOUTIQUE' AND a.cle = b.domaine) OR (a.type = 'ENTREPRISE' AND s."boutiqueId" IS NULL AND a.cle = e.siren))
     WHERE s."creeLe" BETWEEN $2 AND $3 AND NOT (lower(s.email) = ANY($4::text[])) GROUP BY a.groupe`, nom, depart, fin, essais,
  );
  return new Map(l.map((x) => [x.groupe, x]));
}

async function compterGestes(client: Client, depart: Date, fin: Date): Promise<Map<string, Partial<Record<Geste, number>>>> {
  const l = await client.$queryRawUnsafe<{ groupe: string; detail: string; n: number }[]>(`SELECT groupe, detail, sum(nombre)::int AS n FROM "EvenementAgrege" WHERE nom = 'geste' AND groupe <> '' AND jour BETWEEN $1::date AND $2::date GROUP BY groupe, detail`, depart, fin);
  const m = new Map<string, Partial<Record<Geste, number>>>();
  for (const x of l) if (GESTES.includes(x.detail as Geste)) m.set(x.groupe, { ...m.get(x.groupe), [x.detail]: x.n });
  return m;
}

/** Affichages et clics des périodes entièrement postérieures au départ. */
async function compterRecherche(client: Client, nom: string, depart: Date, fin: Date): Promise<Map<string, { impressions: number; clics: number }>> {
  const l = await client.$queryRawUnsafe<{ groupe: string; impressions: number; clics: number }[]>(
    `SELECT a.groupe, sum(m.impressions)::int AS impressions, sum(m.clics)::int AS clics FROM "MesureRecherche" m
       JOIN "AffectationEssai" a ON a.essai = $1 AND ((a.type = 'ENTREPRISE' AND a.cle = substring(m.chemin from '^/entreprises/.*([0-9]{9})$')) OR (a.type = 'BOUTIQUE' AND EXISTS (SELECT 1 FROM "FichePublique" f WHERE f.type = 'BOUTIQUE' AND f.cle = a.cle AND f.chemin = m.chemin)))
     WHERE m.jours = 1 AND m.jour > $2::date AND m.jour <= $3::date GROUP BY a.groupe`, nom, depart, fin,
  );
  return new Map(l.map((x) => [x.groupe, x]));
}

/** Ce qui doit arrêter une vague tout de suite, essai ou pas. */
export async function constaterSecurite(client: PrismaClient, maintenant: Date): Promise<Constats["securite"]> {
  const [[{ n }], publicationsBloquees, importsRefuses, attributionsEnDoute] = await Promise.all([
    client.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "RetraitDiffusion" r JOIN "FichePublique" f ON f.type::text = r."sujetType"::text AND f.cle = r."sujetCle" WHERE r.portee = 'FICHE' AND r."leveLe" IS NULL`),
    client.publication.count({ where: { etat: "BLOQUEE" } }),
    client.lot.count({ where: { etat: "REFUSE", debutLe: { gte: new Date(maintenant.getTime() - 7 * JOUR_MS) } } }),
    client.verification.count({ where: { type: "CHANGEMENT_EXPLOITANT", etat: "OUVERTE" } }),
  ]);
  return { retireesEnLigne: n, publicationsBloquees, importsRefuses, attributionsEnDoute };
}

/** Pages servies cette semaine, et à quoi les comparer. */
export async function constaterTechnique(client: Client, maintenant: Date, essai: { departLe: Date | null; initial: unknown } | null): Promise<Rapport["technique"]> {
  const depuis = (d: Date, jours: number) => new Date(d.getTime() + jours * JOUR_MS);
  const actuelle = await etatTechnique(client, depuis(maintenant, -6), maintenant);
  const avant = (essai?.initial as { technique?: Technique } | null)?.technique ?? null;
  if (avant && avant.pages >= SEUILS.pagesMin) return { initiale: avant, actuelle, initialeEst: "avant" };
  // Les comptages n'existaient pas avant le départ : la première semaine sert de repère, et on le dit.
  if (essai?.departLe && maintenant.getTime() - essai.departLe.getTime() > 14 * JOUR_MS) {
    const premiere = await etatTechnique(client, depuis(essai.departLe, 1), depuis(essai.departLe, 7));
    if (premiere.pages >= SEUILS.pagesMin) return { initiale: premiere, actuelle, initialeEst: "premiere-semaine" };
  }
  return { initiale: null, actuelle, initialeEst: null };
}

const COMPARAISONS: { essai: string; temoin: string; libelle: string; principale: boolean }[] = [
  { essai: "D", temoin: "A", libelle: "Tout, contre le témoin", principale: true },
  { essai: "B", temoin: "A", libelle: "Nouvelles données seules, contre le témoin", principale: false },
  { essai: "C", temoin: "A", libelle: "Liens seuls, contre le témoin", principale: false },
  { essai: "D", temoin: "B", libelle: "Les liens en plus des données", principale: false },
  { essai: "D", temoin: "C", libelle: "Les données en plus des liens", principale: false },
];

export async function construireRapport(client: PrismaClient, nom: string, maintenant = new Date()): Promise<Rapport> {
  const essai = await client.essai.findUnique({ where: { nom } });
  if (!essai) throw new Error(`L’essai « ${nom} » n’existe pas.`);
  const reglages = essai.reglages as Reglages;
  const depart = essai.departLe;
  // Après l'arrêt, les groupes redeviennent identiques : ce qui suit n'est plus comparable.
  const fin = essai.arreteLe && essai.arreteLe < maintenant ? essai.arreteLe : maintenant;
  const jour = depart ? Math.floor((fin.getTime() - depart.getTime()) / JOUR_MS) : null;
  const [lignes, suivies, demarches, gestes, recherche, securite, technique, serveur] = await Promise.all([
    compterGroupes(client, nom, depart), chargerSuivies(client, nom, depart ?? maintenant),
    depart ? compterDemarches(client, nom, depart, fin) : new Map<string, { courriers: number; terminees: number }>(),
    depart ? compterGestes(client, depart, fin) : new Map<string, Partial<Record<Geste, number>>>(),
    depart ? compterRecherche(client, nom, depart, fin) : new Map<string, { impressions: number; clics: number }>(),
    constaterSecurite(client, maintenant), constaterTechnique(client, maintenant, essai),
    client.evenementAgrege.aggregate({ where: { nom: "googlebot" }, _sum: { nombre: true } }),
  ]);
  const visitesVerifiees = Number(serveur._sum.nombre ?? 0) > 0;
  const parGroupe = new Map<string, SuivieDatee[]>();
  for (const s of suivies) parGroupe.set(s.groupe, [...(parGroupe.get(s.groupe) ?? []), s]);

  const groupes: Groupe[] = [...lignes].sort((a, b) => ORDRE.indexOf(a.groupe) - ORDRE.indexOf(b.groupe)).map((l) => {
    const siennes = parGroupe.get(l.groupe) ?? [];
    const g = gestes.get(l.groupe) ?? {};
    return {
      groupe: l.groupe, role: ROLES[l.groupe] ?? l.groupe, fiches: l.fiches, grappes: l.grappes, panel: l.panel,
      jalons: Object.fromEntries(JALONS.map((j) => {
        const dates = siennes.map((s) => s.mesurees[j]).filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime());
        return [j, { ...partAuJalon(siennes, j), du: versJour(dates[0]), au: versJour(dates.at(-1)) }];
      })) as Groupe["jalons"],
      bilan: bilanDuGroupe(siennes), relues: partDe(siennes.map((s) => s.relue)), delaiMedianJours: mediane(l.delais ?? []),
      exhaustifs: {
        proposees: l.proposees, avecService: l.avecService, sorties: l.sorties, modifieesDepuis: depart ? l.modifieesDepuis : 0, visitees: visitesVerifiees && depart ? l.visitees : null,
        courriers: demarches.get(l.groupe)?.courriers ?? 0, terminees: demarches.get(l.groupe)?.terminees ?? 0, gestes: g, contacts: Object.values(g).reduce((a, b) => a + b, 0),
      },
      estimations: recherche.get(l.groupe) ?? null,
    };
  });

  const comparaisons = COMPARAISONS.flatMap((c) => { const r = comparer(suivies, c.essai, c.temoin, { graine: essai.graine }); return r ? [{ ...r, libelle: c.libelle, principale: c.principale }] : []; });
  const principale = comparaisons.find((c) => c.principale) ?? null;
  const surveillees = (parGroupe.get("P") ?? []).filter((s) => s.issues.J0 === "oui");
  const deGroupes = (f: (l: SuivieDatee[]) => Part) => Object.fromEntries(["A", "B", "C", "D"].filter((g) => parGroupe.has(g)).map((g) => [g, f(parGroupe.get(g)!)]));
  const constats: Constats = {
    jour, securite, technique,
    historiques: surveillees.length ? { indexees: surveillees.length, perdues: surveillees.filter((s) => s.derniere === "non" || s.derniere === "autre").length, inconnues: surveillees.filter((s) => s.derniere === "inconnu").length } : null,
    relues: deGroupes((l) => partDe(l.map((s) => s.relue))),
    retour: deGroupes((l) => partDe(l.filter((s) => s.relue).map((s) => (s.derniere === "inconnu" ? null : s.derniere === "oui")))),
    principale, confirmation: !principale || jour === null || jour < 60 ? null : (parGroupe.get("D") ?? []).some((s) => s.issues.J90 !== "inconnu") ? "faite" : "attendue",
  };
  return {
    nom, graine: essai.graine, figeLe: essai.figeLe.toISOString(), departLe: depart?.toISOString() ?? null, arreteLe: essai.arreteLe?.toISOString() ?? null, motifArret: essai.motifArret,
    etabliLe: maintenant.toISOString(), jour, jalon: jalonAtteint(depart, fin), reglages, groupes, comparaisons, technique, decisions: decider(constats), limites: limitesDe(groupes, reglages, technique, visitesVerifiees),
  };
}

function limitesDe(groupes: Groupe[], r: Reglages, t: Rapport["technique"], visites: boolean): string[] {
  const l: string[] = [];
  if (r.sansHistorique) l.push("Le tirage n’a pas pu tenir compte du passé des fiches dans Google : aucun relevé n’était importé.");
  if (r.sansReleve) l.push("Aucun relevé d’indexation n’existait au départ : les gains et les pertes sont inconnus.");
  if (!visites) l.push("Aucun passage de Googlebot n’a été vérifié : le serveur ne compte pas encore, ou l’hébergeur ne transmet pas l’adresse du visiteur.");
  if (t.initialeEst === "premiere-semaine") l.push("Les durées et les erreurs sont comparées à la première semaine de l’essai, faute de mesure antérieure.");
  if (!t.initiale) l.push("Pas encore de mesure initiale des durées et des erreurs.");
  const seuls = groupes.filter((g) => "ABCD".includes(g.groupe) && g.panel < 100).map((g) => g.groupe);
  if (seuls.length) l.push(`Moins de cent fiches suivies dans ${seuls.length > 1 ? "les groupes" : "le groupe"} ${seuls.join(", ")} : seuls de très grands écarts seraient visibles.`);
  const croises = Object.entries(r.liens ?? {}).flatMap(([de, vers]) => Object.entries(vers).filter(([g]) => "ABCD".includes(de) && "ABCD".includes(g) && g !== de).map(([, n]) => n)).reduce((a, b) => a + b, 0);
  if (croises) l.push(`${croises === 1 ? "Un lien passe" : `${croises.toLocaleString("fr-FR")} liens passent`} d’un groupe à l’autre : l’effet des liens est un peu sous-estimé.`);
  l.push("Deux observations ne prouvent pas une présence continue entre les deux dates.");
  return l;
}

// ── En clair ─────────────────────────────────────────────────────────────────

const nf = (n: number) => n.toLocaleString("fr-FR");
const jourDe = (iso: string | null) => (iso ? jourLong(iso.slice(0, 10)) : "—");
export const part = (p: Part): string => (p.part === null ? "pas mesuré" : `${pct(p.part)} (${nf(p.oui)} sur ${nf(p.observees)}${p.inconnues ? `, ${nf(p.inconnues)} sans relevé : entre ${pct(p.basse)} et ${pct(p.haute)}` : ""})`);
export const ETATS_DECISION: Record<LigneDecision["etat"], string> = { arreter: "Arrêter", geler: "Geler", verifier: "Vérifier", avancer: "Avancer", rien: "Rien à signaler", inconnu: "Pas encore mesurable" };

export function enMarkdown(r: Rapport): string {
  const essai = r.groupes.filter((g) => "ABCD".includes(g.groupe));
  const lignes = [
    `# Essai « ${r.nom} » : rapport ${r.jalon === "J0" ? "d’avant départ" : `à ${r.jalon.replace("J", "J+")}`}`, "",
    `Établi le ${jourDe(r.etabliLe)}. Liste figée le ${jourDe(r.figeLe)}, graine « ${r.graine} ». ${r.departLe ? `Parti le ${jourDe(r.departLe)}, il y a ${r.jour} jours.` : "Pas encore parti."}${r.arreteLe ? ` Arrêté le ${jourDe(r.arreteLe)} : ${r.motifArret}.` : ""}`, "",
    "## Critère principal", "", "Part du panel présente dans l’index de Google, sous la bonne adresse, à J+30 **et** à J+60.", "",
    "| Groupe | Panel | Dans l’index | Gagnées | Perdues | Autre adresse choisie | Encore là à J+90 |", "|---|--:|---|--:|--:|--:|---|",
    ...essai.map((g) => `| ${g.groupe}. ${g.role} | ${nf(g.panel)} | ${part(g.bilan)} | ${nf(g.bilan.gagnees)} | ${nf(g.bilan.perdues)} | ${nf(g.bilan.autreAdresse)} | ${part(g.bilan.confirmees)} |`), "",
    "Écarts mesurés secteur par secteur, et corrigés du point de départ : si un groupe avait par hasard plus de fiches dans Google avant l’essai, cet avantage est retiré.", "",
    "| Comparaison | Écart | Intervalle à 95 % | Selon les inconnues | Plus petit écart visible |", "|---|--:|---|---|--:|",
    ...(r.comparaisons.length ? r.comparaisons.map((c) => `| ${c.principale ? `**${c.libelle}**` : c.libelle} (${c.essai} − ${c.temoin}) | ${points(c.ecart)} | ${points(c.bas)} à ${points(c.haut)} | ${points(c.pire)} à ${points(c.meilleur)} | ${points(c.visible).replace("+", "")} |`) : ["| Pas assez de relevés | — | — | — | — |"]), "",
    ...r.comparaisons.filter((c) => c.avertissements.length).map((c) => `- ${c.essai} − ${c.temoin} : ${c.avertissements.join(" ")}`), "",
    "## Dans l’index, jalon par jalon", "", `| Groupe | ${JALONS.map((j) => j.replace("J", "J+").replace("J+0", "J0")).join(" | ")} |`, `|---|${JALONS.map(() => "---").join("|")}|`,
    ...r.groupes.map((g) => `| ${g.groupe} | ${JALONS.map((j) => { const p = g.jalons[j]; return p.part === null ? "—" : `${pct(p.part)} de ${nf(p.observees)}${p.du ? `<br>${jourDe(p.du)}${p.au !== p.du ? ` au ${jourDe(p.au)}` : ""}` : ""}`; }).join(" | ")} |`), "",
    "## Le reste", "", "Comptés en entier dans notre base, sauf mention contraire.", "",
    `| Groupe | Fiches | Proposées | Sorties | Modifiées depuis | Relues par Google | Premier passage (médiane) | Contacts ouverts | Courriers | Réglés | Affichages (Google) | Clics (Google) |`, "|---|--:|--:|--:|--:|---|---|--:|--:|--:|--:|--:|",
    ...r.groupes.map((g) => { const e = g.exhaustifs; return `| ${g.groupe} | ${nf(g.fiches)} | ${nf(e.proposees)} | ${nf(e.sorties)} | ${nf(e.modifieesDepuis)} | ${e.visitees === null ? `panel : ${part(g.relues)}` : nf(e.visitees)} | ${g.delaiMedianJours === null ? "—" : `${nf(Math.round(g.delaiMedianJours))} jours`} | ${nf(e.contacts)} | ${nf(e.courriers)} | ${nf(e.terminees)} | ${g.estimations ? nf(g.estimations.impressions) : "pas mesuré"} | ${g.estimations ? nf(g.estimations.clics) : "pas mesuré"} |`; }), "",
    "## Décisions", "", "| Ce qu’on regarde | État | Constat | À faire |", "|---|---|---|---|", ...r.decisions.map((d) => `| ${d.observation} | **${ETATS_DECISION[d.etat]}** | ${d.constat} | ${d.action} |`), "",
    "## Limites", "", ...r.limites.map((x) => `- ${x}`), "",
  ];
  return `${lignes.join("\n")}\n`;
}
