/** D'où vient chaque ligne d'une fiche, et pourquoi Google la voit ou non. Sert à l'administration et à la ligne de commande. */
import { nomExercice } from "../analyse/finances";
import { jourLong } from "../dates";
import type { Client } from "../faits/retraits";
import { LIBELLES_CANAL } from "../parcours/parcours";
import { LIBELLES_SERVICE, libelleMotif } from "./decider";
import { lireFiche, type Lecture } from "./lire";
import { parcoursDe } from "./parcours";
import type { ContenuBoutique, ContenuEntreprise, Preuve } from "./types";

export type LigneExpliquee = { bloc: string; valeur: string; source: string; preuve: string | null; url: string | null; le: string | null };

const ligne = (bloc: string, valeur: string, p: Preuve | null): LigneExpliquee => ({ bloc, valeur, source: p?.source ?? "—", preuve: p?.texte ?? null, url: p?.url ?? null, le: p?.le ? jourLong(p.le) : null });

/** La phrase exacte d'où vient chaque règle. La fiche ne garde que la valeur ; l'extrait reste avec la version des conditions. */
export async function preuvesDesRegles(client: Client, c: ContenuEntreprise | ContenuBoutique | null): Promise<Map<string, string>> {
  if (c?.type !== "BOUTIQUE" || c.regles.length === 0) return new Map();
  const versions = await client.versionCgv.findMany({ where: { domaine: c.domaine, remplaceLe: null, url: { in: [...new Set(c.regles.map((r) => r.url))] } }, select: { url: true, regles: true } });
  const extraits = (v: (typeof versions)[number]) => Object.entries((v.regles ?? {}) as Record<string, { preuve?: { texte?: string; repere?: string } }>);
  return new Map(versions.flatMap((v) => extraits(v).flatMap(([cle, r]) => (r.preuve?.texte ? [[`${cle}|${v.url}`, `${r.preuve.repere ?? "page"} : ${r.preuve.texte}`] as const] : []))));
}

export function lignesDe(c: ContenuEntreprise | ContenuBoutique, preuves: Map<string, string> = new Map()): LigneExpliquee[] {
  const l: LigneExpliquee[] = [];
  for (const r of c.reponse) l.push(ligne("Réponse immédiate", r.texte, r.preuve));
  if (c.evenement) l.push(ligne("Événement important", `${c.evenement.titre} — ${c.evenement.consequence}`, c.evenement.preuve));
  for (const m of parcoursDe(c)) {
    l.push({ bloc: `Comment agir · ${m.libelle}`, valeur: `${m.interlocuteur}${m.canal ? ` · ${m.canal.valeur}` : " · aucun contact vérifié"}`, source: m.geste === "annonce" && m.source ? "Annonce légale" : m.source || m.canal ? "Site du professionnel" : "Règle générale", preuve: m.source?.texte ?? m.canal?.preuve ?? null, url: m.source?.url ?? m.canal?.urlSource ?? null, le: m.canal ? jourLong(m.canal.verifieLe) : null });
  }
  for (const x of c.contacts) l.push({ bloc: "Contact", valeur: `${LIBELLES_CANAL[x.type] ?? x.type} : ${x.valeur}`, source: x.domaine, preuve: x.preuve, url: x.urlSource, le: jourLong(x.verifieLe) });
  if (c.mediateur) l.push({ bloc: "Médiateur", valeur: c.mediateur.nom, source: "Désignation relevée", preuve: null, url: c.mediateur.urlSource, le: c.mediateur.verifieLe ? jourLong(c.mediateur.verifieLe) : null });
  if (c.type === "BOUTIQUE") {
    for (const r of c.regles) l.push({ bloc: "Conditions de vente", valeur: `${r.libelle} : ${r.valeur}`, source: c.domaine, preuve: preuves.get(`${r.cle}|${r.url}`) ?? null, url: r.url, le: r.versionDu ? jourLong(r.versionDu) : null });
    for (const v of [c.vendeur, ...c.choix, ...c.precedents]) if (v) l.push(ligne(v === c.vendeur ? "Vendeur" : c.choix.includes(v) ? "Vendeur possible" : "Ancien exploitant", `${v.nom ?? "société non affichée"} (${v.siren})`, v.preuve));
  } else {
    for (const e of c.finances?.exercices ?? []) l.push({ bloc: "Finances", valeur: nomExercice(e), source: e.sourceMontants ?? "Dépôt au registre", preuve: e.depotReference ?? null, url: e.depotUrl ?? null, le: null });
    for (const x of c.chronologie) l.push(ligne("Historique", `${jourLong(x.le)} · ${x.titre}${x.texte ? ` · ${x.texte}` : ""}`, x.preuve));
    for (const s of c.sites) l.push(ligne("Site", `${s.domaine} (${s.role.toLowerCase()}${s.au ? `, jusqu’au ${jourLong(s.au)}` : ""})`, s.preuve));
    for (const q of c.qualifications) l.push({ bloc: "Qualification", valeur: `${q.domaine} · ${q.organisme}`, source: "RGE", preuve: q.nom, url: q.url, le: `${jourLong(q.du)} → ${jourLong(q.au)}` });
  }
  if (c.dossiers.total) l.push({ bloc: "Dossiers Recours France", valeur: `${c.dossiers.total} au total`, source: "Recours France", preuve: null, url: null, le: null });
  return l;
}

export function decisionEnClair(d: Lecture<unknown>["decision"]): string[] {
  const services = d.services.map((s) => LIBELLES_SERVICE[s] ?? s);
  // Une fiche proposée l'est pour ses services : on ne les dit pas deux fois.
  const raisons = d.motifs.filter((m) => !m.startsWith("service:")).map(libelleMotif);
  return [
    d.robots.index ? "Google : proposée" : d.etat === "INDEXABLE" ? "Google : proposée" : "Google : consultable, pas proposée",
    ...(services.length ? [`Services rendus : ${services.join(" ; ")}`] : []),
    ...(raisons.length ? [`Pourquoi : ${raisons.join(" ; ")}`] : []),
    ...(d.sursisJusquau ? [`Maintenue jusqu’au ${jourLong(d.sursisJusquau.toISOString().slice(0, 10))}, le temps d’être complétée`] : []),
    `Version ${d.version}, dernier changement utile le ${jourLong(d.modifieeLe.toISOString().slice(0, 10))}`,
  ];
}

export async function expliquer(client: Client, cle: string, maintenant?: Date): Promise<string> {
  const siren = cle.replace(/\s/g, "");
  const f = /^\d{9}$/.test(siren) ? await lireFiche(client, "ENTREPRISE", siren, maintenant) : await lireFiche(client, "BOUTIQUE", cle.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, ""), maintenant);
  if (!f) return `${cle} : aucune fiche publique (inconnue, ou retirée).`;
  const c = f.contenu;
  const lignes = lignesDe(c, await preuvesDesRegles(client, c)).map((l) => `- ${l.bloc} : ${l.valeur}\n    ${[l.source, l.preuve && `« ${l.preuve.slice(0, 160)} »`, l.url, l.le].filter(Boolean).join(" · ")}`);
  return [`${c.nom} — ${c.chemin}`, `Titre : ${c.titre}`, `Description : ${c.description}`, `Lue ${f.origine === "version" ? "telle que publiée" : "à la volée : elle n’est pas enregistrée"}`, "", ...decisionEnClair(f.decision), "", ...lignes].join("\n");
}
