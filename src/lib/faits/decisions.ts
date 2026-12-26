/**
 * Trancher une question de la file de vérification.
 *
 * Chaque type de question a sa façon d'être réglé : confirmer une société,
 * reconnaître un médiateur, autoriser une décision à paraître. Tout se passe
 * dans une seule transaction, et la question se referme avec le nom de la
 * personne et son motif. Deux personnes sur la même question : la seconde est
 * prévenue, elle n'écrase rien.
 */
import type { CanalContact, Mediateur, Prisma, PrismaClient, RoleRelation, Verification } from "@prisma/client";
import { toucherPlusieurs } from "../collecte/fusion";
import { QUESTION_DECISION } from "../connecteurs/dgccrf";
import { relierEnseigne } from "../connecteurs/rappelconso";
import { communeEnTitre, formatSiren } from "../format";
import { cleMediateur, jugerDesignations, relireDesignations } from "../mediateurs";
import { creerBoutique } from "../robot/enregistrer";
import type { CleFiche } from "../publication/reconstruire";
import { leverCorrection, QUESTION_CONTACT, QUESTION_CORRECTION } from "./corrections";
import { refuserExploitants, retenirExploitant, ROLES_EXPLOITANT, societeUtilisable } from "./exploitant";
import { toucher } from "./retraits";
import { HUMAIN, type SourceComparee, type TypeDeQuestion } from "./verifications";

type Tx = Prisma.TransactionClient;
export class DecisionImpossible extends Error {}
export type Choix = { valeur: string; libelle: string; detail: string | null };
export type Demande = { id: string; decision: "valider" | "refuser" | "reporter" | "expirer"; choix?: string | null; motif?: string; auteur: string; maintenant?: Date };
type Faire = (tx: Tx, v: Verification, c: { choix: string; auteur: string; motif: string; maintenant: Date }) => Promise<CleFiche[]>;

export type TypeQuestion = {
  titre: string;
  /** Ce que la personne doit regarder, et ce que « valider » fera. */
  consigne: string;
  valider: string;
  refuser: string | null;
  /** Ce qu'il faut choisir avant de valider. */
  choix: "societe" | "mediateur" | "citation" | null;
  surValider: Faire;
  surRefuser?: Faire;
};

/** Plusieurs sociétés vendent sous ce nom : c'est au client de lire sa facture. */
export const PLUSIEURS = "plusieurs";
const estSiren = (s: unknown): s is string => typeof s === "string" && /^\d{9}$/.test(s);
/** Les sociétés à qui un client pourrait écrire, dans l'ordre où elles comptent. L'hébergeur et l'agence web n'en sont pas. */
function citees(v: Pick<Verification, "sources" | "valeurProposee">): { siren: string; role: RoleRelation | null }[] {
  const rang = (r: RoleRelation | null) => (r ? ROLES_EXPLOITANT.indexOf(r) : ROLES_EXPLOITANT.length);
  const lues = [
    ...(v.sources as SourceComparee[]).filter((s) => !s.role || ROLES_EXPLOITANT.includes(s.role)).map((s) => ({ siren: s.valeur, role: s.role ?? null })),
    ...(Array.isArray(v.valeurProposee) ? v.valeurProposee : [v.valeurProposee]).map((s) => ({ siren: s, role: null })),
  ].filter((x): x is { siren: string; role: RoleRelation | null } => estSiren(x.siren)).sort((a, b) => rang(a.role) - rang(b.role));
  return lues.filter((x, i) => lues.findIndex((y) => y.siren === x.siren) === i);
}
const sirensDe = (v: Pick<Verification, "sources" | "valeurProposee">): string[] => citees(v).map((x) => x.siren);
const exiger = async (tx: Tx, siren: string) => {
  const s = await societeUtilisable(tx, siren);
  if (typeof s === "string") throw new DecisionImpossible(s);
  return s;
};
const societe = (cle: string): CleFiche => ({ type: "ENTREPRISE", cle });
const unique = (l: CleFiche[]): CleFiche[] => l.filter((x, i) => l.findIndex((y) => y.type === x.type && y.cle === x.cle) === i);

/** La boutique, et les sociétés qui répondent aujourd'hui de ce site. */
async function fichesDuDomaine(tx: Tx, domaine: string): Promise<CleFiche[]> {
  const [b, liens] = await Promise.all([
    tx.boutique.findUnique({ where: { domaine }, select: { entreprise: { select: { siren: true } } } }),
    tx.relationActeur.findMany({ where: { deType: "DOMAINE", deCle: domaine, versType: "ENTREPRISE", role: { in: ROLES_EXPLOITANT }, au: null, etat: "CONFIRMEE" }, select: { versCle: true }, take: 20 }),
  ]);
  return [{ type: "BOUTIQUE", cle: domaine }, ...[...new Set([b?.entreprise?.siren, ...liens.map((l) => l.versCle)])].filter(estSiren).map(societe)];
}

const exploitant: Pick<TypeQuestion, "choix" | "surValider" | "surRefuser"> = {
  choix: "societe",
  async surValider(tx, v, { choix, maintenant }) {
    if (choix === PLUSIEURS) { await creerBoutique(tx, v.sujetCle, {}); return fichesDuDomaine(tx, v.sujetCle); }
    const r = await retenirExploitant(tx, { domaine: v.sujetCle, siren: choix, maintenant });
    if (typeof r === "string") throw new DecisionImpossible(r);
    if (v.type !== "RATTACHEMENT_SITE") return r;
    // Choisir l'une, c'est écarter celles citées dans le même rôle. L'éditeur
    // d'un site dont on vient de nommer le vendeur, lui, reste son éditeur.
    const liste = citees(v);
    const role = liste.find((x) => x.siren === choix)?.role ?? liste[0]?.role ?? null;
    const ecartees = liste.filter((x) => x.siren !== choix && x.role === role).map((x) => x.siren);
    return ecartees.length ? unique([...r, ...(await refuserExploitants(tx, { domaine: v.sujetCle, sirens: ecartees, maintenant }))]) : r;
  },
  async surRefuser(tx, v, { maintenant }) {
    // Pour un changement, seule la nouvelle société est refusée : l'actuelle reste.
    const proposes = sirensDe(v).filter((s) => v.type !== "CHANGEMENT_EXPLOITANT" || s !== v.valeurActuelle);
    return refuserExploitants(tx, { domaine: v.sujetCle, sirens: proposes, maintenant });
  },
};

const vivantes = (domaine: string) => ({ domaine, remplaceLe: null, etat: { not: "REFUSEE" as const }, destinataires: { not: "PROFESSIONNELS" as const } });
async function refuserCitations(tx: Tx, domaine: string, sauf: string | null, { auteur, maintenant }: { auteur: string; maintenant: Date }): Promise<CleFiche[]> {
  await tx.designationMediateur.updateMany({ where: { ...vivantes(domaine), ...(sauf ? { id: { not: sauf } } : {}) }, data: { etat: "REFUSEE", extracteur: HUMAIN, verifieLe: maintenant } });
  await jugerDesignations(tx, domaine, maintenant, auteur);
  return fichesDuDomaine(tx, domaine);
}

export const TYPES_QUESTION: Record<TypeDeQuestion, TypeQuestion> = {
  CHANGEMENT_EXPLOITANT: {
    titre: "Un site a changé de vendeur", valider: "C’est bien elle", refuser: "Non, rien n’a changé", ...exploitant,
    consigne: "Ouvrez les mentions légales du site. La société choisie devient celle à qui écrire ; l’ancienne garde ses dates et ses dossiers.",
  },
  RATTACHEMENT_SITE: {
    titre: "Quelle société tient ce site ?", valider: "Retenir ce choix", refuser: "Aucune de celles-ci", ...exploitant,
    consigne: "Cherchez qui vend, pas qui héberge. Si plusieurs sociétés vendent vraiment sous ce nom, laissez le client choisir d’après sa facture.",
  },
  MEDIATEUR_INCONNU: {
    titre: "Médiateur absent de la liste officielle", valider: "C’est celui-ci", refuser: "Pas un médiateur reconnu", choix: "mediateur",
    consigne: "Le site l’écrit peut-être autrement. Le choix vaut aussi pour les autres sites qui emploient le même nom.",
    async surValider(tx, v, { choix, auteur, maintenant }) {
      const m = await tx.mediateur.findFirst({ where: { id: choix, retireLe: null } });
      if (!m) throw new DecisionImpossible("Ce médiateur n’est plus sur la liste officielle.");
      const citees = await tx.designationMediateur.findMany({ where: { ...vivantes(v.sujetCle), mediateurId: null } });
      await tx.designationMediateur.updateMany({ where: { id: { in: citees.map((d) => d.id) } }, data: { mediateurId: m.id, referenceLe: m.cecmcVerifieLe ?? m.verifieLe, extracteur: HUMAIN, verifieLe: maintenant } });
      // Un nom fait de mots courants (« service de médiation ») ne désigne personne ailleurs.
      const noms = citees.map((d) => d.nomCite).filter((n) => cleMediateur(n).length >= 3 && ![m.nom, ...m.alias].some((x) => cleMediateur(x) === cleMediateur(n)));
      if (noms.length) await tx.mediateur.update({ where: { id: m.id }, data: { alias: { push: [...new Set(noms)] } } });
      const autres = (await relireDesignations(tx, maintenant, auteur)).filter((d) => d !== v.sujetCle);
      await jugerDesignations(tx, v.sujetCle, maintenant, auteur);
      if (autres.length) await toucherPlusieurs(tx, "BOUTIQUE", autres, "médiateur reconnu", null, 40);
      return fichesDuDomaine(tx, v.sujetCle);
    },
    surRefuser: (tx, v, c) => refuserCitations(tx, v.sujetCle, null, c),
  },
  MEDIATEUR_CONTRADICTOIRE: {
    titre: "Un site cite plusieurs médiateurs", valider: "Garder celui-ci", refuser: "N’en garder aucun", choix: "citation",
    consigne: "Lisez les conditions de vente en vigueur : un seul médiateur vaut pour les particuliers. Les autres citations ne seront plus montrées.",
    async surValider(tx, v, c) {
      const d = await tx.designationMediateur.findFirst({ where: { ...vivantes(v.sujetCle), id: c.choix } });
      if (!d) throw new DecisionImpossible("Cette citation n’est plus sur le site.");
      return refuserCitations(tx, v.sujetCle, d.id, c);
    },
    surRefuser: (tx, v, c) => refuserCitations(tx, v.sujetCle, null, c),
  },
  [QUESTION_DECISION]: {
    titre: "Sanction ou injonction officielle", valider: "Publier sur cette société", refuser: "Ne pas publier", choix: "societe",
    consigne: "Lisez la décision sur le site officiel : la bonne société, le bon objet, une décision toujours en vigueur. Rien ne paraît avant.",
    async surValider(tx, v, { choix, maintenant }) {
      const s = await exiger(tx, choix);
      // Une personne physique n'a pas de fiche de sanction chez nous, même publiée ailleurs.
      if (s.categorieJuridique?.startsWith("1")) throw new DecisionImpossible("C’est une personne physique : sa sanction ne se publie pas ici.");
      const { count } = await tx.decisionAdministrative.updateMany({ where: { id: v.sujetCle, controle: { not: "EXPIRE" } }, data: { siren: choix, rapprochement: "CONFIRMEE", controle: "VALIDE", verifieLe: maintenant } });
      if (count === 0) throw new DecisionImpossible("Cette décision n’est plus publiée par la source officielle.");
      return [societe(choix)];
    },
    async surRefuser(tx, v, { maintenant }) {
      const d = await tx.decisionAdministrative.findUnique({ where: { id: v.sujetCle } });
      await tx.decisionAdministrative.updateMany({ where: { id: v.sujetCle }, data: { controle: "REFUSE", verifieLe: maintenant } });
      return d?.siren ? [societe(d.siren)] : [];
    },
  },
  ENSEIGNE_SANS_SOCIETE: {
    titre: "Une enseigne citée par des rappels", valider: "Cette société en répond", refuser: "Aucune société précise", choix: "societe",
    consigne: "Choisissez la société qui répond de l’enseigne en France. Tous les rappels qui la citent paraîtront sur sa fiche.",
    async surValider(tx, v, { choix, maintenant }) {
      await exiger(tx, choix);
      const cle = { deType: "ENSEIGNE" as const, deCle: v.sujetCle, role: "ENSEIGNE" as const, versType: "ENTREPRISE" as const, versCle: choix, perimetre: "", source: "RECOURS_FRANCE", sourceRef: "verification" };
      const donnees = { etat: "CONFIRMEE" as const, extracteur: HUMAIN, verifieLe: maintenant, au: null };
      await tx.relationActeur.upsert({ where: { deType_deCle_role_versType_versCle_perimetre_source_sourceRef: cle }, create: { ...cle, ...donnees, collecteLe: maintenant }, update: donnees });
      await relierEnseigne(tx, v.sujetCle);
      return [societe(choix)];
    },
  },
  COMPTES_INCOHERENTS: {
    titre: "Un bilan qui ne s’équilibre pas", valider: "Vu, laisser sans montant", refuser: null, choix: null,
    consigne: "Les montants ne sont pas publiés. Ils reviendront seuls si l’entreprise dépose des comptes corrigés.",
    surValider: async () => [],
  },
  [QUESTION_CORRECTION]: {
    titre: "Une correction à relire", valider: "Suivre la source", refuser: "Garder notre correction", choix: null,
    consigne: "Allez voir la source : laquelle des deux valeurs est juste aujourd’hui ? « Garder » vaut pour un an.",
    surValider: (tx, v, { auteur, motif, maintenant }) => leverCorrection(tx, v.cibleId!, motif, auteur, maintenant),
    async surRefuser(tx, v, { auteur, maintenant }) {
      await tx.fait.updateMany({
        where: { id: v.cibleId!, remplaceLe: null },
        data: { avant: v.valeurProposee ?? undefined, controleLe: maintenant, controlePar: auteur, verifieLe: maintenant, prochaineVerificationLe: new Date(maintenant.getTime() + 365 * 86_400_000) },
      });
      return [societe(v.sujetCle)];
    },
  },
  [QUESTION_CONTACT]: {
    titre: "Un contact vérifié à la main arrive à échéance", valider: "Toujours bon", refuser: "Ne plus le montrer", choix: null,
    consigne: "Ouvrez la page ou appelez : le contact est-il toujours le bon ?",
    async surValider(tx, v, { maintenant }) {
      await tx.canalContact.updateMany({ where: { id: v.cibleId! }, data: { verifieLe: maintenant, echeanceLe: new Date(maintenant.getTime() + VALIDITE_HUMAINE_JOURS * 86_400_000) } });
      return fichesDuDomaine(tx, v.sujetCle);
    },
    async surRefuser(tx, v) {
      await tx.canalContact.updateMany({ where: { id: v.cibleId! }, data: { controle: "REFUSE" } });
      return fichesDuDomaine(tx, v.sujetCle);
    },
  },
};
/** Un contact vérifié par une personne tient six mois ; un contact lu par le robot, quatre. */
export const VALIDITE_HUMAINE_JOURS = 180;

/** Une question posée par une version plus récente du site n'est pas connue ici : elle se ferme, sans plus. */
const typeDe = (v: Pick<Verification, "type">): TypeQuestion | null => TYPES_QUESTION[v.type as TypeDeQuestion] ?? null;
const REPORT_JOURS = 30;
const APRES: Record<Demande["decision"], string> = { valider: "Décision enregistrée.", refuser: "Refus enregistré.", reporter: "Question reportée d’un mois.", expirer: "Question fermée, sans rien changer." };

export async function trancher(client: PrismaClient, d: Demande): Promise<{ message: string; fiches: CleFiche[]; question: Verification }> {
  const maintenant = d.maintenant ?? new Date();
  const motif = (d.motif ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (d.decision !== "valider" && d.decision !== "reporter" && motif.length < 5) throw new DecisionImpossible("Dites pourquoi, en quelques mots : la personne suivante en aura besoin.");
  return client.$transaction(async (tx) => {
    // La ligne est tenue jusqu'à la fin : deux personnes ne tranchent pas en même temps.
    await tx.$queryRawUnsafe(`SELECT 1 AS n FROM "Verification" WHERE id = $1 FOR UPDATE`, d.id);
    const v = await tx.verification.findUnique({ where: { id: d.id } });
    if (!v) throw new DecisionImpossible("Question introuvable.");
    if (v.etat !== "OUVERTE") throw new DecisionImpossible(`Déjà réglée${v.traitePar ? ` par ${v.traitePar}` : ""}${v.decision ? ` : ${v.decision}` : "."}`);
    if (d.decision === "reporter") {
      const question = await tx.verification.update({ where: { id: v.id }, data: { reporteeJusquau: new Date(maintenant.getTime() + REPORT_JOURS * 86_400_000), decision: `Reportée par ${d.auteur}${motif ? ` : ${motif}` : ""}` } });
      return { message: APRES.reporter, fiches: [], question };
    }
    const type = typeDe(v);
    const choix = (d.choix ?? "").replace(/[\s\u00a0]/g, "");
    let fiches: CleFiche[] = [];
    if (d.decision === "valider") {
      if (!type) throw new DecisionImpossible("Cette question ne se règle pas ici.");
      if (type.choix && !choix) throw new DecisionImpossible(type.choix === "societe" ? "Choisissez une société, ou écrivez son SIREN." : "Choisissez un médiateur.");
      fiches = await type.surValider(tx, v, { choix, auteur: d.auteur, motif, maintenant });
    } else if (d.decision === "refuser") {
      if (!type?.refuser) throw new DecisionImpossible("Cette question ne se refuse pas : fermez-la.");
      fiches = (await type.surRefuser?.(tx, v, { choix, auteur: d.auteur, motif, maintenant })) ?? [];
    }
    const dit = [d.decision === "valider" && type?.choix === "societe" && choix !== PLUSIEURS ? `SIREN ${formatSiren(choix)}` : d.decision === "valider" && choix === PLUSIEURS ? "Plusieurs vendeurs : le client choisit" : null, motif || null].filter(Boolean).join(" · ");
    const question = await tx.verification.update({
      where: { id: v.id },
      data: { etat: d.decision === "expirer" ? "EXPIREE" : d.decision === "refuser" ? "REFUSEE" : "VALIDEE", decision: dit || "Vérifié à la source", traiteLe: maintenant, traitePar: d.auteur },
    });
    // Le site les refait dans la seconde ; si l'écriture échoue, la nuit s'en charge.
    for (const f of fiches) await toucher(tx, f.type, f.cle, "décision humaine", 5);
    return { message: APRES[d.decision], fiches, question };
  }, { timeout: 30_000 });
}

/** Une question reportée attend son jour : elle ne compte pas dans la file. */
export const questionsAVoir = (maintenant = new Date()) => ({ etat: "OUVERTE", OR: [{ reporteeJusquau: null }, { reporteeJusquau: { lte: maintenant } }] }) satisfies Prisma.VerificationWhereInput;

// ── Ce que la page montre ────────────────────────────────────────────────────

export type SocieteCitee = { siren: string; nom: string; detail: string; slug: string };
export type QuestionAffichee = { v: Verification; type: TypeQuestion | null; choix: Choix[] };

/** Les sociétés nommées par un lot de questions, en une requête. */
export async function preparerQuestions(client: PrismaClient, questions: Verification[]): Promise<{ questions: QuestionAffichee[]; societes: Map<string, SocieteCitee>; mediateurs: Pick<Mediateur, "id" | "nom">[] }> {
  type Candidate = { siren: string; nom: string; commune?: string | null; motif?: string; etablissements?: number | null };
  const candidates = (v: Verification): Candidate[] => { const p = v.valeurProposee as { candidates?: Candidate[] } | null; return p && typeof p === "object" && !Array.isArray(p) && Array.isArray(p.candidates) ? p.candidates : []; };
  const sirens = [...new Set(questions.flatMap((v) => [...sirensDe(v), estSiren(v.valeurActuelle) ? v.valeurActuelle : "", v.sujetType === "ENTREPRISE" ? v.sujetCle : "", ...candidates(v).map((c) => c.siren)]))].filter(Boolean);
  const domaines = questions.filter((v) => v.type === "MEDIATEUR_CONTRADICTOIRE").map((v) => v.sujetCle);
  const [lignes, citations, mediateurs] = await Promise.all([
    client.entreprise.findMany({ where: { siren: { in: sirens } }, select: { siren: true, denomination: true, commune: true, etatAdministratif: true, slug: true } }),
    domaines.length ? client.designationMediateur.findMany({ where: { domaine: { in: domaines }, remplaceLe: null, etat: { not: "REFUSEE" }, destinataires: { not: "PROFESSIONNELS" } }, orderBy: { nomCite: "asc" } }) : [],
    questions.some((v) => typeDe(v)?.choix === "mediateur") ? client.mediateur.findMany({ where: { retireLe: null }, select: { id: true, nom: true }, orderBy: { nom: "asc" } }) : [],
  ]);
  const societes = new Map<string, SocieteCitee>(lignes.map((e) => [e.siren, { siren: e.siren, nom: e.denomination, detail: [e.commune ? communeEnTitre(e.commune) : null, e.etatAdministratif === "ACTIVE" ? "active" : "fermée"].filter(Boolean).join(", "), slug: e.slug }]));
  return {
    societes, mediateurs,
    questions: questions.map((v) => {
      const type = typeDe(v);
      const choix: Choix[] = [];
      if (type?.choix === "societe") {
        const proposes = candidates(v);
        for (const siren of proposes.length ? proposes.map((c) => c.siren) : sirensDe(v)) {
          const s = societes.get(siren);
          const p = proposes.find((c) => c.siren === siren);
          choix.push({ valeur: siren, libelle: s?.nom ?? p?.nom ?? "Société absente du catalogue", detail: [formatSiren(siren), s?.detail, p?.motif, p?.etablissements ? `${p.etablissements} établissement${p.etablissements > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ") });
        }
        if (v.type === "RATTACHEMENT_SITE" && choix.length > 1) choix.push({ valeur: PLUSIEURS, libelle: "Plusieurs vendent sous ce nom", detail: "la page demande au client de lire sa facture" });
      }
      if (type?.choix === "citation") for (const c of citations.filter((x) => x.domaine === v.sujetCle)) choix.push({ valeur: c.id, libelle: c.nomCite, detail: c.mediateurId ? "sur la liste officielle" : "absent de la liste officielle" });
      return { v, type, choix };
    }),
  };
}

// ── Contacts ─────────────────────────────────────────────────────────────────

/** Montrer, cacher ou confirmer un contact lu par le robot. Il n'y reviendra pas de lui-même. */
export async function controlerContact(client: PrismaClient, o: { id: string; decision: "cacher" | "montrer" | "confirmer"; maintenant?: Date }): Promise<{ fiches: CleFiche[]; contact: CanalContact } | null> {
  const maintenant = o.maintenant ?? new Date();
  return client.$transaction(async (tx) => {
    const k = await tx.canalContact.findUnique({ where: { id: o.id } });
    if (!k) return null;
    const contact = await tx.canalContact.update({
      where: { id: k.id },
      data: o.decision === "cacher" ? { controle: "REFUSE" } : o.decision === "montrer" ? { controle: "AUTOMATIQUE" }
        : { controle: "VALIDE", verifieLe: maintenant, echeanceLe: new Date(maintenant.getTime() + VALIDITE_HUMAINE_JOURS * 86_400_000) },
    });
    return { fiches: await fichesDuDomaine(tx, k.domaine), contact };
  });
}
