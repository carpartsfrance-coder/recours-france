/**
 * BODACC : ce que la loi oblige à publier sur une entreprise.
 *
 * Chaque annonce est gardée une fois, sous l'identifiant de sa parution
 * (« C-20260121-801 »). Le reste s'en déduit et se recalcule : dépôts de
 * comptes, procédures, changements d'exploitant. Recalculer plutôt que cumuler
 * a un avantage décisif — l'ordre d'arrivée ne compte pas. Un rectificatif reçu
 * avant l'annonce qu'il corrige donne le même résultat que l'inverse.
 *
 * Rien n'est gardé de l'identité des personnes : une annonce visant un
 * commerçant individuel ne laisse que son rôle.
 */
import { createHash } from "node:crypto";
import { toucherNommantes } from "../faits/nommantes";
import type { Client } from "../faits/retraits";
import { ajouterJours, jourValide, lireDateFr, versDate, versJour, type Jour } from "../dates";
import type { Brut } from "../collecte/fichiers";
import { fusionner, toucherPlusieurs, type Tx } from "../collecte/fusion";
import type { Connecteur } from "../collecte/import";
import { reconstituer, type AnnonceJugement } from "./procedures";

export type Partie = { siren: string; role: string; denomination: string | null };
export type Contenu = {
  titre: string;
  depot?: { cloture: Jour; perimetres: ("SOCIAL" | "CONSOLIDE")[]; confidentialite: "CONFIDENTIEL" | "RESULTAT_CONFIDENTIEL" | "INCONNUE"; mention: string | null };
  jugement?: { nature: string; date: Jour | null; complement: string | null };
  vente?: { enseigne: string | null; activite: string | null; commune: string | null; adresse: string | null; origine: string | null; categorie: string | null; dateEffet: Jour | null };
  texte?: string | null;
};
export type Annonce = {
  id: string;
  bulletin: string;
  parution: string;
  numero: number;
  datePublication: Jour;
  typeAvis: "INITIAL" | "RECTIFICATIF" | "ANNULATION";
  famille: string;
  nature: string | null;
  dateEffet: Jour | null;
  tribunal: string | null;
  viseId: string | null;
  contenu: Contenu;
  url: string;
  parties: Partie[];
};

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet | null => {
  if (!v) return null;
  if (typeof v === "string") {
    try { return objet(JSON.parse(v)); } catch { return null; }
  }
  return typeof v === "object" && !Array.isArray(v) ? (v as Objet) : null;
};
const liste = (v: unknown): Objet[] => (Array.isArray(v) ? v : v ? [v] : []).map(objet).filter((x): x is Objet => x !== null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : typeof v === "number" ? String(v) : null);
const date = (v: unknown): Jour | null => { const t = txt(v); return t ? (jourValide(t) ?? lireDateFr(t)) : null; };
const plat = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** « 20260121 » ou « 121 » de l'année de parution : même numéro. */
function numeroParution(brut: string | null, publieeLe: Jour | null): string | null {
  const n = (brut ?? "").replace(/\D/g, "");
  if (n.length === 8) return n;
  return n.length > 0 && n.length <= 4 && publieeLe ? `${publieeLe.slice(0, 4)}${n.padStart(4, "0")}` : null;
}
const lettre = (v: string | null): string | null => (v ?? "").toUpperCase().match(/\b([ABC])\b/)?.[1] ?? null;

function sirensDe(personne: Objet): string | null {
  const immat = objet(personne.numeroImmatriculation);
  const n = (txt(immat?.numeroIdentification) ?? txt(immat?.numeroIdentificationRCS) ?? txt(personne.numeroIdentification) ?? "").replace(/\D/g, "");
  return n.length === 9 ? n : null;
}

function parties(source: unknown, role: string): Partie[] {
  return liste(objet(source)?.personne ?? source).flatMap((p) => {
    const siren = sirensDe(p);
    if (!siren) return [];
    const morale = (txt(p["@typePersonne"]) ?? txt(p.typePersonne) ?? "").toLowerCase() !== "pp" && Boolean(txt(p.denomination));
    return [{ siren, role, denomination: morale ? txt(p.denomination) : null }];
  });
}

const ROLES: Record<string, string> = {
  dpc: "DEPOSANT", collective: "DEBITEUR", conciliation: "DEBITEUR", retablissement_professionnel: "DEBITEUR", vente: "ACQUEREUR",
  immatriculation: "EXPLOITANT", creation: "EXPLOITANT", modification: "CONCERNE", radiation: "RADIE",
};
export const LIBELLES_FAMILLE_BODACC: Record<string, string> = {
  dpc: "Dépôt des comptes annuels", modification: "Modification enregistrée", creation: "Création d’établissement", immatriculation: "Immatriculation",
  radiation: "Radiation du registre", collective: "Procédure collective", vente: "Vente ou cession", conciliation: "Procédure de conciliation",
  retablissement_professionnel: "Rétablissement professionnel", divers: "Annonce diverse",
};

/**
 * Ce que la mention prouve, et rien de plus.
 *
 * L'article L. 232-25 a plusieurs alinéas : le premier couvre tous les comptes,
 * le deuxième le seul compte de résultat. Sans précision, on retient qu'une
 * déclaration existe.
 */
export function lireConfidentialite(mention: string | null): "CONFIDENTIEL" | "RESULTAT_CONFIDENTIEL" | "INCONNUE" {
  const m = plat(mention ?? "");
  if (!/confidentialit/.test(m)) return "INCONNUE";
  const premier = /premier alinea|1er alinea/.test(m);
  const deuxieme = /(deuxieme|second|2e|2eme) alinea|compte de resultat/.test(m);
  return deuxieme && !premier ? "RESULTAT_CONFIDENTIEL" : "CONFIDENTIEL";
}

export function lireAnnonce(b: Brut): Annonce | { rejet: string } {
  const j = (b.json ?? {}) as Objet;
  const lire = (nom: string): unknown => j[nom];
  const datePublication = date(lire("dateparution"));
  if (!datePublication) return { rejet: "date de parution illisible" };
  const bulletin = lettre(txt(lire("publicationavis")));
  const numero = Number(txt(lire("numeroannonce")) ?? NaN);
  const parution = numeroParution(txt(lire("parution")), datePublication);
  if (!bulletin || !parution || !Number.isInteger(numero) || numero <= 0) return { rejet: "référence de parution incomplète" };

  const famille = (txt(lire("familleavis")) ?? "divers").toLowerCase();
  const type = plat(`${txt(lire("typeavis")) ?? ""} ${txt(lire("typeavis_lib")) ?? ""}`);
  const typeAvis = /annul/.test(type) ? "ANNULATION" : /rectif/.test(type) ? "RECTIFICATIF" : "INITIAL";

  const precedent = objet(lire("parutionavisprecedent"));
  const visee = precedent
    ? [lettre(txt(precedent.nomPublication)) ?? bulletin, numeroParution(txt(precedent.numeroParution), date(precedent.dateParution)), txt(precedent.numeroAnnonce)?.replace(/\D/g, "")]
    : null;
  const viseId = visee && visee[1] && visee[2] ? `${visee[0]}-${visee[1]}-${Number(visee[2])}` : null;

  // Le registre donne les numéros même quand le détail des personnes manque.
  const anciens = [...parties(lire("listeprecedentproprietaire"), "VENDEUR"), ...parties(lire("listeprecedentexploitant"), "PRECEDENT_EXPLOITANT")];
  const principales = parties(lire("listepersonnes"), ROLES[famille] ?? "CONCERNE");
  const registre = (Array.isArray(lire("registre")) ? (lire("registre") as unknown[]) : (txt(lire("registre")) ?? "").split(/[,;]/))
    .map((r) => String(r).replace(/\D/g, "")).filter((r) => r.length === 9);
  for (const siren of new Set(registre)) {
    if (![...anciens, ...principales].some((p) => p.siren === siren)) principales.push({ siren, role: ROLES[famille] ?? "CONCERNE", denomination: null });
  }

  const contenu: Contenu = { titre: LIBELLES_FAMILLE_BODACC[famille] ?? txt(lire("familleavis_lib")) ?? "Annonce légale" };
  let nature: string | null = null;
  let dateEffet: Jour | null = null;

  const depot = objet(lire("depot"));
  if (famille === "dpc") {
    const cloture = date(depot?.dateCloture);
    const libelle = plat(`${txt(depot?.typeDepot) ?? ""}`);
    nature = txt(depot?.typeDepot);
    if (cloture) {
      const mention = txt(depot?.descriptif);
      const consolide = /consolid|combin/.test(libelle);
      const social = !consolide || /annuels|sociaux/.test(libelle);
      contenu.depot = {
        cloture, confidentialite: lireConfidentialite(mention), mention: mention && /confidentialit/i.test(mention) ? mention.slice(0, 300) : null,
        perimetres: [...(social ? (["SOCIAL"] as const) : []), ...(consolide ? (["CONSOLIDE"] as const) : [])],
      };
    }
  }
  const jugement = objet(lire("jugement"));
  if (jugement) {
    nature = txt(jugement.nature) ?? txt(jugement.famille);
    dateEffet = date(jugement.date);
    contenu.titre = nature ?? contenu.titre;
    contenu.jugement = { nature: nature ?? "Jugement", date: dateEffet, complement: txt(jugement.complementJugement)?.slice(0, 1200) ?? null };
  }
  const acte = objet(lire("acte"));
  const etablissement = liste(objet(lire("listeetablissements"))?.etablissement ?? lire("listeetablissements"))[0] ?? null;
  if (famille === "vente" || anciens.length) {
    const vente = objet(acte?.vente) ?? acte;
    const adresse = objet(etablissement?.adresse) ?? {};
    dateEffet = date(acte?.dateCommencementActivite) ?? date(acte?.dateEffet) ?? date(vente?.dateCommencementActivite) ?? dateEffet;
    contenu.vente = {
      enseigne: txt(etablissement?.enseigne) ?? txt(etablissement?.nomCommercial), activite: txt(etablissement?.activite)?.slice(0, 300) ?? null,
      commune: txt(adresse.ville), adresse: [adresse.numeroVoie, adresse.typeVoie, adresse.nomVoie].map(txt).filter(Boolean).join(" ") || null,
      origine: txt(etablissement?.origineFonds)?.slice(0, 200) ?? null, categorie: txt(vente?.categorieVente) ?? null, dateEffet,
    };
  }
  const radiation = objet(lire("radiationaurcs"));
  if (famille === "radiation") {
    dateEffet = date(objet(radiation?.radiationPM)?.dateEffet) ?? date(radiation?.dateCessationActivite) ?? date(objet(radiation?.radiationPP)?.dateCessationActivitePP);
    contenu.texte = null;
  }
  const modification = objet(lire("modificationsgenerales"));
  if (famille === "modification") {
    // Le descriptif nomme souvent les dirigeants. On n'en garde que la nature.
    contenu.texte = resumerModification(txt(modification?.descriptif) ?? txt(modification?.dateEffet));
    dateEffet = date(modification?.dateEffet) ?? date(modification?.dateCommencementActivite) ?? dateEffet;
  }

  const lien = txt(lire("url_complete"));
  return {
    id: `${bulletin}-${parution}-${numero}`, bulletin, parution, numero, datePublication, typeAvis, famille, nature, dateEffet,
    tribunal: txt(lire("tribunal")), viseId, contenu,
    url: lien && /^https:\/\/(www\.)?bodacc\.fr\//.test(lien) ? lien : `https://www.bodacc.fr/pages/annonces-commerciales/?q=${sansTirets(bulletin, parution, numero)}`,
    parties: [...principales, ...anciens].filter((p, i, t) => t.findIndex((x) => x.siren === p.siren && x.role === p.role) === i),
  };
}
const sansTirets = (b: string, p: string, n: number): string => `${b}${p}${n}`;

/** Les modifications utiles à un client, sans les noms qui les accompagnent. */
const MODIFICATIONS: [RegExp, string][] = [
  [/denomination/, "changement de dénomination"], [/transfert|siege social/, "transfert du siège"], [/nom commercial|enseigne/, "changement de nom commercial"],
  [/dissolution/, "dissolution"], [/liquidation amiable|cloture de la liquidation/, "liquidation amiable"], [/fusion|transmission universelle|apport partiel/, "fusion ou transmission de patrimoine"],
  [/activite|objet social/, "modification de l’activité"], [/capital/, "modification du capital"], [/forme juridique/, "changement de forme juridique"],
  [/administration|gerant|president|directeur|commissaire/, "changement de dirigeants"],
];
/**
 * Des tournures où « dissolution », « activité » ou « capital » annoncent autre
 * chose : une société qui décide de ne pas se dissoudre ne se dissout pas.
 * `null` : la phrase ne dit rien d'assez sûr pour être résumée.
 */
const TOURNURES: [RegExp, string | null][] = [
  [/malgre[^.;]*(moitie|pertes?\b|actif net|capitaux propres)|\b(non|ne pas|pas lieu a|sans)[ -](la |une )?(dissolution|dissoudre)/, "poursuite de l’activité malgré des capitaux propres inférieurs à la moitié du capital"],
  [/reconstitution[^.;]*(actif net|capitaux propres)/, "reconstitution des capitaux propres"],
  [/(annulation|revocation|retractation)[^.;]{0,40}dissolution/, "annulation de la dissolution"],
  [/reprise[^.;]{0,30}activite/, "reprise de l’activité"], [/mise en sommeil/, "mise en sommeil"], [/cessation[^.;]*activite/, null],
];
export function resumerModification(texte: string | null): string | null {
  if (!texte) return null;
  const particulieres = new Set<string>();
  const reste = plat(texte).split(/[.;]/).filter((phrase) => {
    const t = TOURNURES.find(([m]) => m.test(phrase));
    if (t?.[1]) particulieres.add(t[1]);
    return !t;
  }).join(" ; ");
  const vues = [...particulieres, ...MODIFICATIONS.filter(([m]) => m.test(reste)).map(([, l]) => l)];
  return vues.length ? [...new Set(vues)].slice(0, 4).join(", ") : null;
}

export const bodacc: Connecteur<Annonce> = {
  nom: "bodacc",
  titre: "BODACC, annonces commerciales",
  complet: false,
  tailleLot: 500,
  obligatoires: ["publicationavis", "parution", "dateparution", "numeroannonce", "typeavis", "familleavis", "registre"],
  lire: lireAnnonce,
  cle: (l) => l.id,
  couverture: (l) => ({ annee: l.datePublication.slice(0, 4) }),
  async appliquer(tx, lignes, ctx) {
    const { crees, modifies } = await enregistrer(tx, lignes, ctx.lotId);
    return { crees: crees.length, modifies: modifies.length, inchanges: lignes.length - crees.length - modifies.length, rapproches: lignes.reduce((n, l) => n + Number(l.parties.length > 0), 0) };
  },
};

/** Enregistre des annonces, d'où qu'elles viennent, puis recalcule ce qui en dépend. */
export async function enregistrer(tx: Tx, lignes: Annonce[], lotId: string | null) {
  const empreinte = (l: Annonce) => createHash("sha256").update(JSON.stringify({ ...l, url: undefined })).digest("hex").slice(0, 32);
  const { crees, modifies } = await fusionner(
    tx,
    {
      table: "AnnonceLegale",
      cle: ["id"],
      colonnes: {
        id: "text", bulletin: "text", parution: "text", numero: "int", datePublication: "date", typeAvis: '"TypeAvisLegal"', famille: "text", nature: "text",
        dateEffet: "date", tribunal: "text", viseId: "text", contenu: "jsonb", empreinte: "text", url: "text", lotId: "text",
      },
      suivi: ["url", "lotId"],
      retour: "id",
    },
    lignes.map((l) => ({ ...l, empreinte: empreinte(l), lotId })),
  );
  const ecrites = new Set([...crees, ...modifies]);
  const changees = lignes.filter((l) => ecrites.has(l.id));
  if (changees.length === 0) return { crees, modifies };

  await tx.partieAnnonce.deleteMany({ where: { annonceId: { in: modifies } } });
  const siennes = [...new Map(changees.map((l) => [l.id, l])).values()].flatMap((l) => l.parties.map((p) => ({ annonceId: l.id, ...p })));
  if (siennes.length) await tx.partieAnnonce.createMany({ data: siennes, skipDuplicates: true });

  const ids = await appliquerRectifications(tx, [...ecrites]);
  const concernes = await tx.partieAnnonce.findMany({ where: { annonceId: { in: ids } }, select: { siren: true } });
  const sirens = [...new Set(concernes.map((p) => p.siren))];
  await deduire(tx, sirens, lotId);

  const urgentes = new Set(["collective", "vente", "radiation", "conciliation", "retablissement_professionnel"]);
  const prioritaires = changees.filter((l) => urgentes.has(l.famille) || l.typeAvis === "ANNULATION").flatMap((l) => l.parties.map((p) => p.siren));
  await toucherPlusieurs(tx, "ENTREPRISE", prioritaires, "BODACC : événement", lotId, 10);
  // La boutique d'une société en liquidation doit le dire le même jour qu'elle.
  await toucherNommantes(tx, prioritaires, "BODACC : événement chez une société citée", { priorite: 10, lotId });
  await toucherPlusieurs(tx, "ENTREPRISE", sirens, "BODACC : annonce", lotId, 40);
  return { crees, modifies };
}

type Lien = { id: string; viseId: string | null; typeAvis: string; etat: string };

/**
 * L'état final d'annonces qui se corrigent les unes les autres.
 *
 * Un rectificatif peut lui-même être annulé : l'annonce d'origine redevient
 * alors valable.
 */
export function etatsFinaux(annonces: Pick<Lien, "id" | "viseId" | "typeAvis">[]): Map<string, "ACTIVE" | "RECTIFIEE" | "ANNULEE"> {
  const etats = new Map<string, "ACTIVE" | "RECTIFIEE" | "ANNULEE">();
  const enCours = new Set<string>();
  const etat = (id: string): "ACTIVE" | "RECTIFIEE" | "ANNULEE" => {
    const connu = etats.get(id);
    if (connu) return connu;
    if (enCours.has(id)) return "ACTIVE";
    enCours.add(id);
    const effectives = annonces.filter((a) => a.viseId === id && a.id !== id && etat(a.id) !== "ANNULEE");
    const e = effectives.some((a) => a.typeAvis === "ANNULATION") ? "ANNULEE" : effectives.some((a) => a.typeAvis === "RECTIFICATIF") ? "RECTIFIEE" : "ACTIVE";
    enCours.delete(id);
    etats.set(id, e);
    return e;
  };
  for (const a of annonces) etat(a.id);
  return etats;
}

/** Met à jour l'état des annonces liées à celles d'un paquet ; rend toutes celles qu'il faut relire. */
async function appliquerRectifications(tx: Tx, ids: string[]): Promise<string[]> {
  const liees = await tx.$queryRawUnsafe<Lien[]>(
    `WITH RECURSIVE groupe AS (
       SELECT id, "viseId" FROM "AnnonceLegale" WHERE id = ANY($1::text[])
       UNION
       SELECT a.id, a."viseId" FROM "AnnonceLegale" a JOIN groupe g ON a.id = g."viseId" OR a."viseId" = g.id
     ) SELECT a.id, a."viseId", a."typeAvis"::text AS "typeAvis", a.etat::text AS etat FROM "AnnonceLegale" a WHERE a.id IN (SELECT id FROM groupe)`,
    ids,
  );
  const etats = etatsFinaux(liees);
  const changements = liees.filter((l) => etats.get(l.id) !== l.etat).map((l) => ({ id: l.id, etat: etats.get(l.id) }));
  if (changements.length) {
    await tx.$executeRawUnsafe(
      `UPDATE "AnnonceLegale" a SET etat = s.etat::"EtatAnnonce" FROM jsonb_to_recordset($1::jsonb) AS s(id text, etat text) WHERE a.id = s.id`,
      JSON.stringify(changements),
    );
  }
  return liees.map((l) => l.id);
}

/** Recalcule, pour des sociétés, tout ce qui se déduit de leurs annonces. */
export async function deduire(tx: Tx, sirens: string[], lotId: string | null) {
  if (sirens.length === 0) return;
  const parts = await tx.partieAnnonce.findMany({ where: { siren: { in: sirens } }, select: { siren: true, role: true, annonce: true } });
  const parSiren = new Map<string, typeof parts>();
  for (const p of parts) parSiren.set(p.siren, [...(parSiren.get(p.siren) ?? []), p]);

  const depots: Record<string, unknown>[] = [];
  const procedures: Record<string, unknown>[] = [];
  for (const siren of sirens) {
    const siennes = (parSiren.get(siren) ?? []).filter((p) => p.annonce.typeAvis !== "ANNULATION" && p.annonce.etat === "ACTIVE");

    const parExercice = new Map<string, Record<string, unknown>>();
    for (const { role, annonce: a } of [...siennes].sort((x, y) => x.annonce.datePublication.getTime() - y.annonce.datePublication.getTime())) {
      const d = (a.contenu as Contenu).depot;
      if (role !== "DEPOSANT" || !d) continue;
      for (const perimetre of d.perimetres) {
        parExercice.set(`${d.cloture}|${perimetre}`, {
          siren, dateCloture: d.cloture, perimetre, typeBilan: perimetre === "CONSOLIDE" ? "CONSOLIDE" : "INCONNU", confidentialite: d.confidentialite,
          publicationLe: versJour(a.datePublication), depotReference: a.id, depotUrl: a.url, depotAnnule: false, lotDepotId: lotId,
        });
      }
    }
    depots.push(...parExercice.values());

    const jugements: AnnonceJugement[] = siennes
      .filter((p) => p.role === "DEBITEUR" && (p.annonce.contenu as Contenu).jugement)
      .map(({ annonce: a }) => {
        const j = (a.contenu as Contenu).jugement!;
        return { id: a.id, publieeLe: versJour(a.datePublication)!, jugementLe: j.date, nature: j.nature, tribunal: a.tribunal, complement: j.complement, url: a.url };
      });
    for (const p of reconstituer(jugements)) procedures.push({ siren, ...p });
  }

  if (depots.length) {
    await fusionner(
      tx,
      {
        table: "ExerciceComptable",
        cle: ["siren", "dateCloture", "perimetre"],
        colonnes: {
          siren: "text", dateCloture: "date", perimetre: '"PerimetreComptes"', typeBilan: '"TypeBilan"', confidentialite: '"ConfidentialiteComptes"',
          publicationLe: "date", depotReference: "text", depotUrl: "text", depotAnnule: "boolean", lotDepotId: "text",
        },
        suivi: ["lotDepotId", "depotUrl"],
        proteger: { colonnes: ["confidentialite"], si: `"ExerciceComptable"."depotLe" IS NOT NULL` },
        creation: ["typeBilan"],
        calculees: { id: `'c' || md5('exercice:' || s.siren || s."dateCloture" || s.perimetre)` },
        aChaqueFois: { verifieLe: "now()" },
        retour: "siren",
      },
      depots,
    );
  }
  // La mention du BODACC ne contredit pas des montants publiés par l'INPI : si
  // les chiffres sont là, le registre les a rendus publics.
  await tx.$executeRawUnsafe(
    `UPDATE "ExerciceComptable" SET confidentialite = CASE WHEN "resultatNet" IS NULL AND "chiffreAffaires" IS NULL THEN 'RESULTAT_CONFIDENTIEL' ELSE 'PUBLIC' END::"ConfidentialiteComptes"
     WHERE siren = ANY($1::text[]) AND "sourceMontants" IS NOT NULL AND confidentialite IN ('CONFIDENTIEL', 'INCONNUE')`,
    sirens,
  );
  // Un dépôt dont l'annonce a été annulée ou corrigée n'est plus confirmé.
  await tx.$executeRawUnsafe(
    `UPDATE "ExerciceComptable" x SET "depotAnnule" = true, "publicationLe" = NULL, "verifieLe" = now()
     WHERE x.siren = ANY($1::text[]) AND x."depotReference" IS NOT NULL AND NOT x."depotAnnule"
       AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS s(siren text, "dateCloture" date, perimetre text)
         WHERE s.siren = x.siren AND s."dateCloture" = x."dateCloture" AND s.perimetre = x.perimetre::text)`,
    sirens, JSON.stringify(depots),
  );

  await tx.procedureCollective.deleteMany({ where: { siren: { in: sirens } } });
  if (procedures.length) {
    await tx.procedureCollective.createMany({
      data: (procedures as unknown as (ReturnType<typeof reconstituer>[number] & { siren: string })[]).map((p) => ({
        siren: p.siren, ouverture: p.ouverture, ouverteLe: p.ouverteLe ? versDate(p.ouverteLe) : null, phase: p.phase, derniereEtapeLe: versDate(p.derniereEtapeLe),
        derniereAnnonce: p.derniereAnnonce, tribunal: p.tribunal, enCours: p.enCours, suiviComplet: p.suiviComplet,
        declarationAvant: p.declarationAvant ? versDate(p.declarationAvant) : null, etapes: p.etapes, professionnels: p.professionnels,
      })),
    });
  }
  await deduireSuccessions(tx, sirens, lotId);
}

/** Qui a repris quoi, et quand : une relation par annonce de vente. */
async function deduireSuccessions(tx: Tx, sirens: string[], lotId: string | null) {
  const ventes = await tx.annonceLegale.findMany({
    where: { parties: { some: { siren: { in: sirens }, role: { in: ["VENDEUR", "PRECEDENT_EXPLOITANT", "ACQUEREUR", "EXPLOITANT"] } } }, AND: { parties: { some: { role: { in: ["VENDEUR", "PRECEDENT_EXPLOITANT"] } } } } },
    include: { parties: true },
  });
  const relations: Record<string, unknown>[] = [];
  for (const a of ventes) {
    if (a.typeAvis === "ANNULATION") continue;
    const v = (a.contenu as Contenu).vente;
    const nouveaux = a.parties.filter((p) => p.role === "ACQUEREUR" || p.role === "EXPLOITANT");
    const anciens = a.parties.filter((p) => p.role === "VENDEUR" || p.role === "PRECEDENT_EXPLOITANT");
    for (const n of nouveaux) for (const o of anciens) {
      if (n.siren === o.siren) continue;
      relations.push({
        deType: "ENTREPRISE", deCle: n.siren, role: "SUCCESSEUR", versType: "ENTREPRISE", versCle: o.siren,
        perimetre: [v?.enseigne, v?.commune].filter(Boolean).join(", ").slice(0, 120), du: v?.dateEffet ?? versJour(a.dateEffet), etat: a.etat === "ACTIVE" ? "CONFIRMEE" : "RETIREE",
        source: "BODACC", sourceRef: a.id, urlSource: a.url, preuve: `Annonce BODACC ${a.bulletin} n° ${a.numero} du ${versJour(a.datePublication)}`, extracteur: "bodacc-1", lotId,
      });
    }
  }
  if (relations.length === 0) return;
  await fusionner(
    tx,
    {
      table: "RelationActeur",
      cle: ["deType", "deCle", "role", "versType", "versCle", "perimetre", "source", "sourceRef"],
      colonnes: {
        deType: '"TypeSujet"', deCle: "text", role: '"RoleRelation"', versType: '"TypeSujet"', versCle: "text", perimetre: "text", du: "timestamp", etat: '"EtatRelation"',
        source: "text", sourceRef: "text", urlSource: "text", preuve: "text", extracteur: "text", lotId: "text",
      },
      suivi: ["lotId", "extracteur", "urlSource"],
      calculees: { id: `'c' || md5('relation:' || s."deCle" || s."versCle" || s.perimetre || s."sourceRef")` },
      aChaqueFois: { verifieLe: "now()" },
      retour: `"deCle"`,
    },
    relations,
  );
}

/** Pour la synchronisation d'une seule fiche : des lignes d'API, sans fichier. */
export function depuisApi(lignes: Record<string, unknown>[]): Annonce[] {
  return lignes
    .map((json) => lireAnnonce({ json, colonnes: Object.keys(json).length, v: (n) => (typeof json[n] === "string" ? (json[n] as string) : "") }))
    .filter((a): a is Annonce => !("rejet" in a));
}

/** Fenêtre à relire : la source publie parfois en retard. */
export const FENETRE_BODACC_JOURS = 10;
export async function fenetreBodacc(client: Client, aujourdhui: Jour): Promise<{ debut: Jour; fin: Jour }> {
  const dernier = await client.lot.findFirst({ where: { source: "bodacc", etat: "APPLIQUE" }, orderBy: { fenetreFin: "desc" }, select: { fenetreFin: true } });
  const fin = versJour(dernier?.fenetreFin) ?? ajouterJours(aujourdhui, -FENETRE_BODACC_JOURS);
  return { debut: ajouterJours(fin < aujourdhui ? fin : aujourdhui, -FENETRE_BODACC_JOURS), fin: aujourdhui };
}
