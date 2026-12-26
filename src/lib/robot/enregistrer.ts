/**
 * Garder ce qu'une visite a appris, et oublier ce qu'elle a démenti.
 *
 * Un contact vu en mars et disparu en juin envoie des gens dans le vide. Quand
 * une page relue ne le montre plus, il est retiré ; quand on n'a pas pu relire
 * la page, il finit par expirer. Un choix fait par une personne dans
 * l'administration n'est jamais défait par le robot.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { nomDepuisDomaine, RATTACHEMENTS_PROUVES, RATTACHEMENT_EN_DOUTE } from "../boutiques";
import { versDate, versJour } from "../dates";
import { HUMAIN, ouvrirVerification } from "../faits/verifications";
import { toucherPlusieurs, type Tx } from "../collecte/fusion";
import { jugerDesignations, reconnaitre } from "../mediateurs";
import { EXTRACTEUR, type Extraction, type Identite, type Role } from "./extraire";
import { HUMAINES, INTERLOCUTEURS, PISTES, rattacher, type Rattachement, type RattachementActuel } from "./rattachement";
import { VALIDITE } from "./validite";
import type { Visite } from "./visite";

const JOUR = 86_400_000;
/** Reprise après échec, en jours. */
const REPRISES = [1, 3, 7, 14, 30];

export type BilanVisite = { resultat: Visite["resultat"]; motif: string | null; documents: number; nouveaux: number; canaux: number; canauxRetires: number; rattachement: Rattachement | null; verifications: number };

const melange = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export async function enregistrerVisite(client: PrismaClient, v: Visite, e: Extraction | null, maintenant = new Date(), lotId: string | null = null): Promise<BilanVisite> {
  // La lecture a pris une demi-minute au site comme au robot. Base occupée, on
  // attend son tour : par défaut, Prisma abandonne au bout de deux secondes, la
  // visite serait perdue et le site ne serait revu que le lendemain.
  return client.$transaction((tx) => ecrire(tx, v, e, maintenant, lotId), { timeout: 180_000, maxWait: 180_000 });
}

/** Ce que l'on sait d'un domaine à cet instant, sans les dates de contrôle. */
async function photographier(tx: Tx, domaine: string): Promise<string> {
  const vivant = { domaine, remplaceLe: null };
  return JSON.stringify([
    await tx.canalContact.findMany({ where: vivant, orderBy: { id: "asc" }, omit: { verifieLe: true, echeanceLe: true, lotId: true, documentId: true } }),
    await tx.versionCgv.findMany({ where: vivant, orderBy: { id: "asc" }, omit: { verifieLe: true, lotId: true, documentId: true } }),
    await tx.designationMediateur.findMany({ where: vivant, orderBy: { id: "asc" }, omit: { verifieLe: true, lotId: true, documentId: true } }),
    await tx.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: domaine }, orderBy: { id: "asc" }, omit: { verifieLe: true, lotId: true } }),
    await tx.fait.findMany({ where: { sujetType: "DOMAINE", sujetCle: domaine, remplaceLe: null }, orderBy: { id: "asc" }, omit: { verifieLe: true, prochaineVerificationLe: true, lotId: true } }),
  ]);
}

/** Où en est chaque page : relue, inchangée, ou disparue. */
type Pages = { relues: Set<string>; inchangees: string[]; ids: Map<string, string> };

async function ecrire(tx: Tx, v: Visite, e: Extraction | null, maintenant: Date, lotId: string | null): Promise<BilanVisite> {
  const dans = (jours: number) => new Date(maintenant.getTime() + jours * JOUR);
  const bilan: BilanVisite = { resultat: v.resultat, motif: v.motif, documents: v.documents.length, nouveaux: 0, canaux: 0, canauxRetires: 0, rattachement: null, verifications: 0 };
  if (!(await planifier(tx, v, e, maintenant)) || !e) return bilan;

  const avant = await photographier(tx, v.domaine);
  const pages = await rangerDocuments(tx, v, e, maintenant, lotId, bilan);

  // ── Qui exploite ───────────────────────────────────────────────────────────
  const boutique = await tx.boutique.findUnique({ where: { domaine: v.domaine }, include: { entreprise: { select: { siren: true } } } });
  const { r, actuel } = await enregistrerRelations(tx, v.domaine, boutique, e.identites, pages, maintenant, lotId, bilan);
  // Un site qui ne nomme personne laisse les choses en l'état : la société déjà
  // établie garde ses contacts, une simple piste n'en gagne pas.
  const etabli = actuel && RATTACHEMENTS_PROUVES.has(actuel.source ?? "") ? actuel.siren : null;
  const exploitant = r ? r.exploitant : etabli;

  // ── Contacts ───────────────────────────────────────────────────────────────
  const connus = await tx.canalContact.findMany({ where: { domaine: v.domaine } });
  const vus = new Set<string>();
  const revu = { verifieLe: maintenant, echeanceLe: dans(VALIDITE.contact) };
  for (const c of e.canaux.slice(0, 40)) {
    const destinataires = c.destinataires === "INCONNU" ? "PARTICULIERS" : c.destinataires;
    const cle = { domaine: v.domaine, service: c.service, destinataires, type: c.type, valeur: c.valeur };
    const deja = connus.find((k) => k.service === cle.service && k.destinataires === cle.destinataires && k.type === cle.type && k.valeur === cle.valeur);
    if (deja) vus.add(deja.id);
    const donnees = {
      ...revu, siren: exploitant, motifs: c.motifs, libelle: c.libelle, horaires: c.horaires, cout: c.cout, justificatifs: c.justificatifs, piecesJointes: c.piecesJointes, etapes: c.etapes,
      delaiAnnonce: c.delaiAnnonce, documentId: pages.ids.get(c.preuve.url) ?? null, urlSource: c.preuve.url, preuve: `${c.preuve.repere} : ${c.preuve.texte}`.slice(0, 400),
      versionDu: c.versionDu ? versDate(c.versionDu) : null, extracteur: EXTRACTEUR, lotId,
    };
    // Un contact refusé ou vérifié par une personne garde sa décision, et l'échéance la plus lointaine.
    if (deja && (deja.controle === "REFUSE" || deja.controle === "VALIDE")) {
      await tx.canalContact.update({ where: { id: deja.id }, data: { ...revu, echeanceLe: deja.echeanceLe > revu.echeanceLe ? deja.echeanceLe : revu.echeanceLe, siren: exploitant ?? deja.siren } });
    }
    else await tx.canalContact.upsert({ where: { domaine_service_destinataires_type_valeur: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: { ...donnees, remplaceLe: null, etat: "CONNU" } });
    bilan.canaux++;
  }
  for (const k of connus) {
    if (vus.has(k.id) || k.remplaceLe || k.controle === "VALIDE") continue;
    if (pages.inchangees.includes(k.urlSource)) await tx.canalContact.update({ where: { id: k.id }, data: { ...revu, siren: exploitant ?? k.siren } });
    else if (pages.relues.has(k.urlSource)) { await tx.canalContact.update({ where: { id: k.id }, data: { remplaceLe: maintenant } }); bilan.canauxRetires++; }
  }

  // ── Conditions ─────────────────────────────────────────────────────────────
  for (const c of e.conditions) {
    const cle = { domaine: v.domaine, destinataires: c.destinataires, empreinte: c.empreinte };
    const donnees = { url: c.url, type: c.type, documentId: pages.ids.get(c.url) ?? null, siren: exploitant, versionDu: c.versionDu ? versDate(c.versionDu) : null, regles: c.regles as unknown as Prisma.InputJsonValue, extracteur: EXTRACTEUR, verifieLe: maintenant, remplaceLe: null, lotId };
    await tx.versionCgv.upsert({ where: { domaine_destinataires_empreinte: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: donnees });
    await tx.versionCgv.updateMany({ where: { domaine: v.domaine, url: c.url, empreinte: { not: c.empreinte }, remplaceLe: null }, data: { remplaceLe: maintenant } });
  }
  const empreintes = e.conditions.map((c) => c.empreinte);
  await tx.versionCgv.updateMany({ where: { domaine: v.domaine, url: { in: [...pages.relues] }, empreinte: { notIn: empreintes }, remplaceLe: null }, data: { remplaceLe: maintenant } });
  await tx.versionCgv.updateMany({ where: { domaine: v.domaine, url: { in: pages.inchangees }, remplaceLe: null }, data: { verifieLe: maintenant } });

  // ── Médiateur ──────────────────────────────────────────────────────────────
  bilan.verifications += await enregistrerMediateurs(tx, v.domaine, exploitant, e, pages, maintenant, lotId);

  // ── Services et offre ──────────────────────────────────────────────────────
  const faits: { champ: string; valeur: Prisma.InputJsonValue; url: string; preuve: string }[] = [
    ...e.services.map((s) => ({ champ: `service.${s.service}`, valeur: { facturePar: s.facturePar, versionDu: s.versionDu }, url: s.url, preuve: s.preuve })),
    ...(e.offre ? [{ champ: "offre", valeur: e.offre.cle, url: v.urlFinale ?? "", preuve: "produit le plus cité sur les pages lues" }] : []),
    ...(e.placeDeMarche ? [{ champ: "place-de-marche", valeur: true, url: e.placeDeMarche.url, preuve: `${e.placeDeMarche.repere} : ${e.placeDeMarche.texte}` }] : []),
  ];
  const duSite = { sujetType: "DOMAINE" as const, sujetCle: v.domaine, source: "SITE" };
  for (const f of faits) {
    const cle = { ...duSite, champ: f.champ, perimetre: "", sourceRef: v.domaine };
    const donnees = { valeur: f.valeur, etat: "CONNU" as const, urlSource: f.url, preuve: f.preuve.slice(0, 400), extracteur: EXTRACTEUR, verifieLe: maintenant, prochaineVerificationLe: dans(VALIDITE.conditions), remplaceLe: null, lotId };
    await tx.fait.upsert({ where: { sujetType_sujetCle_champ_perimetre_source_sourceRef: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: donnees });
  }
  const autres = { ...duSite, remplaceLe: null, champ: { notIn: faits.map((f) => f.champ) } };
  await tx.fait.updateMany({ where: { ...autres, urlSource: { in: [...pages.relues] } }, data: { remplaceLe: maintenant } });
  await tx.fait.updateMany({ where: { ...autres, urlSource: { in: pages.inchangees } }, data: { verifieLe: maintenant, prochaineVerificationLe: dans(VALIDITE.conditions) } });

  // ── La boutique et les fiches à recomposer ─────────────────────────────────
  const vend = await vendEnLigne(tx, v.domaine);
  if (exploitant && r?.etat === "CONFIRMEE") {
    const societe = await tx.entreprise.findUnique({ where: { siren: exploitant }, select: { id: true } });
    const lien = { entrepriseId: societe?.id ?? null, rattachementSource: r.changement?.du ? "bodacc" : "mentions-legales", rattachementLe: maintenant };
    // Même société, mais jusqu'ici sur la foi d'une base contributive, ou mise en
    // doute par une lecture précédente : le site vient de le prouver, et un
    // prochain changement devra être daté.
    const source = boutique?.rattachementSource ?? "import";
    if (boutique && (boutique.entreprise?.siren !== exploitant || PISTES.has(source) || source === RATTACHEMENT_EN_DOUTE)) await tx.boutique.update({ where: { id: boutique.id }, data: lien });
    else if (!boutique && societe) await creerBoutique(tx, v.domaine, lien);
    await tx.domaineWeb.update({ where: { domaine: v.domaine }, data: { verifie: true } });
  } else if (boutique && r?.dementi && lienDuSite(boutique)) {
    // Le site cite quelqu'un d'autre, sans que rien l'ait encore confirmé : on ne
    // donne plus l'ancienne société pour le vendeur, ni la nouvelle.
    await tx.boutique.update({ where: { id: boutique.id }, data: { rattachementSource: RATTACHEMENT_EN_DOUTE } });
  }
  // Sans changement, la fiche garde sa date de modification : seules ses dates
  // de contrôle seront rafraîchies, quand la file aura le temps.
  const change = (await photographier(tx, v.domaine)) !== avant;
  const [raison, priorite] = r?.changement?.confirme ? ["Changement d’exploitant", 10] : change ? ["Le site du vendeur a changé", 30] : [SANS_CHANGEMENT, 80];
  if (boutique || vend) await toucherPlusieurs(tx, "BOUTIQUE", [v.domaine], raison, lotId, priorite);
  await toucherPlusieurs(tx, "ENTREPRISE", [exploitant, actuel?.siren, ...(r?.choix ?? [])].filter((s): s is string => Boolean(s)), raison, lotId, priorite);
  return bilan;
}
export const SANS_CHANGEMENT = "Contrôle du site sans changement";

/** Note le passage et fixe le suivant. Rend faux s'il n'y a rien à garder. */
async function planifier(tx: Tx, v: Visite, e: Extraction | null, maintenant: Date): Promise<boolean> {
  const dans = (jours: number) => new Date(maintenant.getTime() + jours * JOUR);
  const avant = await tx.domaineWeb.upsert({ where: { domaine: v.domaine }, create: { domaine: v.domaine, origine: "robot" }, update: {} });
  const poser = (data: Prisma.DomaineWebUpdateInput) =>
    tx.domaineWeb.update({ where: { domaine: v.domaine }, data: { dernierPassageLe: maintenant, urlFinale: v.urlFinale ?? undefined, statutHttp: v.statutHttp ?? undefined, https: v.https ?? undefined, robotsEtat: v.robotsEtat || undefined, motifSuspension: v.motif, ...data } });
  switch (v.resultat) {
    case "OCCUPEE": {
      const retour = new Date(maintenant.getTime() + Math.max(3_600_000, v.revenirDansMs ?? JOUR));
      await poser({ suspenduJusquau: retour, prochainPassageLe: retour });
      return false;
    }
    case "INJOIGNABLE": {
      const retour = dans(REPRISES[Math.min(avant.echecs, REPRISES.length - 1)]);
      await poser({ echecs: { increment: 1 }, suspenduJusquau: retour, prochainPassageLe: retour });
      return false;
    }
    case "REFUSEE": case "DESTINATION_INTERDITE":
      await poser({ suspenduJusquau: null, prochainPassageLe: dans(v.resultat === "REFUSEE" ? 90 : 180) });
      return false;
  }
  const vide = !e || v.documents.length === 0;
  // Un mois entre deux passages, étalé pour ne pas revenir partout le même jour.
  await poser({ echecs: 0, suspenduJusquau: null, prochainPassageLe: dans(vide ? 60 : 26 + (melange(v.domaine) % 10)) });
  return !vide;
}

/** On garde l'adresse et l'empreinte d'un document, jamais son texte. */
async function rangerDocuments(tx: Tx, v: Visite, e: Extraction, maintenant: Date, lotId: string | null, bilan: BilanVisite): Promise<Pages> {
  const ids = new Map<string, string>();
  for (const d of v.documents) {
    const cgv = e.conditions.find((c) => c.url === d.url);
    const commun = { etag: d.etag, modifieLeHttp: d.modifieLe, lisible: d.lisible, motif: d.motif, verifieLe: maintenant, remplaceLe: null };
    const x = await tx.documentPublic.upsert({
      where: { url_empreinte: { url: d.url, empreinte: d.empreinte } },
      create: { ...commun, octets: d.octets, domaine: v.domaine, url: d.url, type: d.type, format: d.format, titre: d.titre, empreinte: d.empreinte, destinataires: cgv?.destinataires ?? "INCONNU", versionDu: cgv?.versionDu ? versDate(cgv.versionDu) : null, lotId, premierVuLe: maintenant },
      update: commun,
    });
    if (x.premierVuLe.getTime() === maintenant.getTime()) bilan.nouveaux++;
    ids.set(d.url, x.id);
    await tx.documentPublic.updateMany({ where: { url: d.url, empreinte: { not: d.empreinte }, remplaceLe: null }, data: { remplaceLe: maintenant } });
  }
  await tx.documentPublic.updateMany({ where: { url: { in: v.disparus }, remplaceLe: null }, data: { remplaceLe: maintenant } });
  return { ids, relues: new Set([...v.documents.filter((d) => !d.inchange && d.lisible).map((d) => d.url), ...v.disparus]), inchangees: v.documents.filter((d) => d.inchange).map((d) => d.url) };
}

type LienBoutique = { rattachementSource: string | null; rattachementLe: Date | null; entreprise: { siren: string } | null };
/** Établi par une lecture du site ou une cession publiée : une autre lecture peut le démentir. Une décision humaine, non. */
const lienDuSite = (b: LienBoutique): boolean => b.entreprise !== null && RATTACHEMENTS_PROUVES.has(b.rattachementSource ?? "") && !HUMAINES.has(b.rattachementSource ?? "");

async function enregistrerRelations(
  tx: Tx, domaine: string, boutique: LienBoutique | null, extraites: Identite[], pages: Pages, maintenant: Date, lotId: string | null, bilan: BilanVisite,
): Promise<{ r: Rattachement | null; actuel: RattachementActuel | null }> {
  const connues = await tx.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: domaine, source: "SITE" } });
  // Ce qu'une personne a tranché : une société refusée ne se propose plus, une
  // société retenue garde son état, quoi que les mentions du site laissent croire.
  const tranchees = new Map(connues.filter((x) => x.extracteur === HUMAIN).map((x) => [`${x.role}|${x.versCle}`, x]));
  const refusee = (i: Pick<Identite, "role" | "siren">) => tranchees.get(`${i.role}|${i.siren}`)?.etat === "REFUSEE";
  const enCours = connues.filter((x) => !x.au && x.etat !== "REFUSEE");
  const confirmee = enCours.filter((x) => ["VENDEUR", "EDITEUR", "EXPLOITANT"].includes(x.role) && x.etat === "CONFIRMEE").sort((a, b) => Number(b.role === "VENDEUR") - Number(a.role === "VENDEUR"))[0];
  const actuel: RattachementActuel | null = boutique?.entreprise ? { siren: boutique.entreprise.siren, source: boutique.rattachementSource } : confirmee ? { siren: confirmee.versCle, source: "mentions-legales" } : null;
  // Une page inchangée prouve toujours ce qu'elle prouvait : sans elle, changer
  // les seules conditions de vente ferait disparaître l'éditeur.
  const identites: Identite[] = [
    ...extraites,
    ...enCours.filter((x) => x.urlSource && pages.inchangees.includes(x.urlSource) && !extraites.some((i) => i.siren === x.versCle && i.role === x.role))
      .map((x) => ({ siren: x.versCle, siret: null, role: x.role as Role, denomination: null, preuve: { texte: (x.preuve ?? "").split(" : ").slice(1).join(" : "), repere: (x.preuve ?? "").split(" : ")[0], url: x.urlSource! } })),
  ].filter((i) => !refusee(i));
  const sirens = [...new Set(identites.map((i) => i.siren))];
  if (sirens.length === 0) return { r: null, actuel };

  const [societes, reprises] = await Promise.all([
    tx.entreprise.findMany({ where: { siren: { in: sirens } }, select: { siren: true, denomination: true, etatAdministratif: true } }),
    actuel ? tx.relationActeur.findMany({ where: { role: "SUCCESSEUR", deType: "ENTREPRISE", deCle: { in: sirens }, versType: "ENTREPRISE", versCle: actuel.siren, etat: "CONFIRMEE" } }) : [],
  ]);
  const r = rattacher(
    identites, new Map(societes.map((c) => [c.siren, { siren: c.siren, denomination: c.denomination, active: c.etatAdministratif === "ACTIVE" }])), actuel,
    reprises.map((x) => ({ de: x.deCle, vers: x.versCle, du: versJour(x.du) })), new Map(enCours.map((x) => [x.versCle, (maintenant.getTime() - x.collecteLe.getTime()) / JOUR])),
  );
  bilan.rattachement = r;
  const changement = r.changement;
  const relevees = new Set<string>();
  for (const x of r.relations) {
    const cle = { deType: "DOMAINE" as const, deCle: domaine, role: x.role, versType: "ENTREPRISE" as const, versCle: x.siren, perimetre: "", source: "SITE", sourceRef: domaine };
    relevees.add(`${x.role}|${x.siren}`);
    if (tranchees.has(`${x.role}|${x.siren}`)) {
      await tx.relationActeur.update({ where: { deType_deCle_role_versType_versCle_perimetre_source_sourceRef: cle }, data: { verifieLe: maintenant, au: null } });
      continue;
    }
    const donnees = {
      etat: changement?.vers === x.siren && !changement.confirme ? ("PROBABLE" as const) : x.etat, urlSource: x.preuve.url, preuve: `${x.preuve.repere} : ${x.preuve.texte}`.slice(0, 400), extracteur: EXTRACTEUR, verifieLe: maintenant, au: null, lotId,
      ...(changement?.vers === x.siren && changement.du ? { du: versDate(changement.du) } : {}),
    };
    await tx.relationActeur.upsert({ where: { deType_deCle_role_versType_versCle_perimetre_source_sourceRef: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: donnees });
  }
  // Une société que le site ne cite plus : la relation a une fin, elle ne
  // disparaît pas. Celui qui a acheté l'an dernier en a encore besoin. La fin
  // retenue est le dernier jour où on l'a vue, pas celui où l'on s'en aperçoit,
  // à moins qu'une vente publiée ne donne la date exacte.
  const vendue = changement?.confirme && changement.du ? versDate(changement.du) : null;
  for (const a of enCours) {
    if (relevees.has(`${a.role}|${a.versCle}`) || a.extracteur === HUMAIN || !a.urlSource || !pages.relues.has(a.urlSource)) continue;
    await tx.relationActeur.update({ where: { id: a.id }, data: { au: vendue ?? a.verifieLe ?? a.collecteLe } });
  }
  if (r.dementi && actuel) {
    const sienne = connues.filter((x) => x.versCle === actuel.siren && (INTERLOCUTEURS as string[]).includes(x.role));
    if (vendue) await tx.relationActeur.updateMany({ where: { id: { in: sienne.filter((x) => x.au && x.extracteur !== HUMAIN).map((x) => x.id) } }, data: { au: vendue } });
    // Elle n'était connue que par la boutique : sans cette ligne, sa période
    // serait perdue, et avec elle le bon interlocuteur des anciens achats.
    if (sienne.length === 0 && boutique?.rattachementLe && lienDuSite(boutique)) {
      const vue = boutique.rattachementLe;
      await tx.relationActeur.create({ data: { deType: "DOMAINE", deCle: domaine, role: "EXPLOITANT", versType: "ENTREPRISE", versCle: actuel.siren, source: "SITE", sourceRef: domaine, etat: "CONFIRMEE", preuve: "Société citée par le site lors d’une lecture précédente", extracteur: EXTRACTEUR, collecteLe: vue, verifieLe: vue, au: vendue ?? vue, lotId } });
    }
  }
  if ((changement && !changement.confirme) || r.etat === "A_CONTROLER" || r.etat === "CONTRADICTOIRE") {
    const ouverte = await ouvrirVerification(tx, {
      type: changement ? "CHANGEMENT_EXPLOITANT" : "RATTACHEMENT_SITE", sujetType: "DOMAINE", sujetCle: domaine, champ: "exploitant", cause: r.raison, priorite: changement ? 10 : 40,
      sources: r.relations.map((x) => ({ source: `Site ${domaine}`, role: x.role, valeur: x.siren, url: x.preuve.url, date: versJour(maintenant), preuve: x.preuve.texte })),
      actuelle: actuel?.siren ?? null, proposee: changement?.vers ?? r.choix,
    });
    if (ouverte) bilan.verifications++;
  } else if (r.etat === "CONFIRMEE") {
    // La question s'est réglée d'elle-même : on la ferme, sans l'effacer.
    await tx.verification.updateMany({ where: { sujetType: "DOMAINE", sujetCle: domaine, champ: "exploitant", etat: "OUVERTE" }, data: { etat: "EXPIREE", decision: r.raison, traiteLe: maintenant, traitePar: "robot" } });
  }
  return { r, actuel };
}

/**
 * Un site qui ne publie aucune condition de vente n'est pas une boutique : une
 * commune ou un lycée ont aussi un nom de domaine.
 */
const vendEnLigne = async (tx: Tx, domaine: string): Promise<boolean> => (await tx.documentPublic.count({ where: { domaine, type: "CGV", remplaceLe: null } })) > 0;

export async function creerBoutique(tx: Tx, domaine: string, lien: { entrepriseId?: string | null; rattachementSource?: string; rattachementLe?: Date }): Promise<void> {
  if ((await tx.boutique.count({ where: { domaine } })) || !(await vendEnLigne(tx, domaine))) return;
  await tx.boutique.create({ data: { domaine, nom: nomDepuisDomaine(domaine), slug: domaine.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), ...lien } });
}

/**
 * Une personne a jugé ce que ce site écrit d'un médiateur. Le site change de
 * mains, son texte reste : la décision suit le site, pas la société.
 */
export async function suivreLeSite(tx: Tx, domaine: string, siren: string, { toutes = false } = {}): Promise<void> {
  const citees = await tx.designationMediateur.findMany({ where: { domaine, remplaceLe: null, siren: { not: siren }, ...(toutes ? {} : { extracteur: HUMAIN }) } });
  for (const { id, destinataires, nomCite } of citees) {
    await tx.designationMediateur.deleteMany({ where: { domaine, siren, destinataires, nomCite } });
    await tx.designationMediateur.update({ where: { id }, data: { siren } });
  }
}

/** Les médiateurs cités par les pages lues, comparés à la liste officielle. */
async function enregistrerMediateurs(tx: Tx, domaine: string, siren: string | null, e: Extraction, pages: Pages, maintenant: Date, lotId: string | null): Promise<number> {
  const reference = e.mediateurs.length ? await tx.mediateur.findMany({ where: { retireLe: null } }) : [];
  const revus = new Set<string>();
  await suivreLeSite(tx, domaine, siren ?? "");
  for (const c of e.mediateurs) {
    const trouve = reconnaitre(reference, c);
    const cle = { domaine, siren: siren ?? "", destinataires: c.destinataires === "INCONNU" ? ("PARTICULIERS" as const) : c.destinataires, nomCite: c.nom.slice(0, 160) };
    const deja = await tx.designationMediateur.findUnique({ where: { domaine_siren_destinataires_nomCite: cle } });
    // Rapproché à la main : le choix tient tant que ce médiateur reste sur la liste.
    const choisi = deja?.extracteur === HUMAIN ? reference.find((m) => m.id === deja.mediateurId) : undefined;
    if (choisi) { await tx.designationMediateur.update({ where: { id: deja!.id }, data: { verifieLe: maintenant, remplaceLe: null, lotId } }); revus.add(deja!.id); continue; }
    // Une décision humaine reste.
    if (deja?.etat === "REFUSEE") { await tx.designationMediateur.update({ where: { id: deja.id }, data: { verifieLe: maintenant } }); revus.add(deja.id); continue; }
    const donnees = {
      urlCitee: c.url, adresseCitee: c.adresse, mediateurId: trouve?.id ?? null, referenceLe: trouve ? (trouve.cecmcVerifieLe ?? trouve.verifieLe) : null, documentId: pages.ids.get(c.preuve.url) ?? null, urlSource: c.preuve.url,
      preuve: `${c.preuve.repere} : ${c.preuve.texte}`.slice(0, 400), versionDu: c.versionDu ? versDate(c.versionDu) : null, extracteur: EXTRACTEUR, verifieLe: maintenant, remplaceLe: null, lotId,
    };
    const x = await tx.designationMediateur.upsert({ where: { domaine_siren_destinataires_nomCite: cle }, create: { ...cle, ...donnees, etat: "A_CONTROLER", collecteLe: maintenant }, update: donnees });
    revus.add(x.id);
  }
  const vivantes = { domaine, remplaceLe: null, etat: { not: "REFUSEE" as const } };
  await tx.designationMediateur.updateMany({ where: { ...vivantes, id: { notIn: [...revus] }, urlSource: { in: [...pages.relues] } }, data: { remplaceLe: maintenant } });
  await tx.designationMediateur.updateMany({ where: { ...vivantes, urlSource: { in: pages.inchangees } }, data: { verifieLe: maintenant } });

  return (await jugerDesignations(tx, domaine, maintenant, "robot")) ? 1 : 0;
}
