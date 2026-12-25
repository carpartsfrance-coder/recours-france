/** L'alerte envoyée au consommateur quand l'entreprise entre en procédure : la bonne date, au bon moment, une seule fois. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { reconstituer, type AnnonceJugement } from "../src/lib/connecteurs/procedures";
import { versDate, versJour } from "../src/lib/dates";
import { alerteVeille, type ProcedureConnue } from "../src/lib/veille";

const LE = new Date("2026-12-25T08:00:00Z");
const dossier = (plus = {}) => ({ relancesEnvoyees: [] as string[], statut: "EN_COURS", closLe: null, resolutionConfirmee: false, ...plus });
const ancienne = (id: string, le: string, titre: string, detail: string | null = null) => ({ id, titre, detail, date: versDate(le), procedureCollective: true });
const societe = (evenements: ReturnType<typeof ancienne>[], procedures?: ProcedureConnue[], plus = {}) => ({ denomination: "ATELIER DU PORT", etatAdministratif: "ACTIVE", dateCessation: null, evenements, procedures, ...plus });
const reconstituees = (...a: [id: string, le: string, nature: string, complement?: string][]): ProcedureConnue[] =>
  reconstituer(a.map(([id, publieeLe, nature, complement]): AnnonceJugement => ({ id, publieeLe, jugementLe: null, nature, tribunal: null, complement: complement ?? null, url: null })))
    .map((p) => ({ ...p, declarationAvant: p.declarationAvant ? versDate(p.declarationAvant) : null }));
const OUVERTURE = "Jugement d'ouverture de liquidation judiciaire";

test("deux mois de calendrier, et non soixante jours", () => {
  const a = alerteVeille(dossier(), societe([ancienne("e1", "2026-12-03", OUVERTURE)]), LE)!;
  assert.equal(versJour(a.echeance), "2027-02-03");
  assert.match(a.constat, /parue au BODACC le 3 décembre 2026 : jugement d'ouverture de liquidation judiciaire\.$/);
  assert.match(a.action, /au liquidateur avant le 3 février 2027/);
  // Le 31 décembre n'a pas de jumeau en février : c'est le dernier jour du mois.
  assert.equal(versJour(alerteVeille(dossier(), societe([ancienne("e1", "2026-12-31", OUVERTURE)]), new Date("2027-01-05T08:00:00Z"))!.echeance), "2027-02-28");
});

test("rien n’est dit d’irrémédiable : une demande tardive reste possible", () => {
  const { action } = alerteVeille(dossier(), societe([ancienne("e1", "2026-12-03", OUVERTURE)]), LE)!;
  assert.match(action, /en principe écartée des remboursements/);
  assert.match(action, /juge-commissaire/);
  assert.doesNotMatch(action, /éteint|définitivement|ne peut plus/);
});

test("une clôture, un plan ou une répartition n’ouvrent aucun délai", () => {
  for (const nature of ["Jugement de clôture pour insuffisance d'actif", "Jugement arrêtant le plan de redressement", "Dépôt de l'état des créances", "Jugement modifiant le plan de continuation"]) {
    assert.equal(alerteVeille(dossier(), societe([ancienne("e1", "2026-12-10", nature)]), LE), null, nature);
  }
  // L'ouverture a six mois ; l'étape de la semaine dernière ne relance pas le délai.
  assert.equal(alerteVeille(dossier(), societe([ancienne("e2", "2026-12-18", "Dépôt de l'état des créances"), ancienne("e1", "2026-06-10", OUVERTURE)]), LE), null);
  // Ouverte puis annulée en appel.
  assert.equal(alerteVeille(dossier(), societe([ancienne("e2", "2026-12-18", "Arrêt de la cour d'appel infirmant une décision soumise à publicité"), ancienne("e1", "2026-12-01", OUVERTURE)]), LE), null);
});

test("les procédures reconstituées font foi, et nomment à qui écrire", () => {
  const p = reconstituees(["A-20261205-10", "2026-12-05", "Jugement d'ouverture d'une procédure de redressement judiciaire", "Mandataire judiciaire : SELARL DU PORT, 3 rue des Quais 13000 Marseille."]);
  const a = alerteVeille(dossier(), societe([], p), LE)!;
  assert.equal(a.cle, "procedure:2026-12-05");
  assert.match(a.action, /au mandataire judiciaire, SELARL DU PORT, avant le 5 février 2027/);
  // La procédure est close depuis : l'ancienne annonce d'ouverture ne suffit plus.
  const close = reconstituees(["A-20261205-10", "2026-12-05", OUVERTURE], ["A-20261220-11", "2026-12-20", "Jugement de clôture pour extinction du passif"]);
  assert.equal(alerteVeille(dossier(), societe([ancienne("e1", "2026-12-05", OUVERTURE)], close), LE), null);
});

test("une seule alerte par ouverture, même si une ancienne version l’a déjà envoyée", () => {
  const e = [ancienne("evt-1", "2026-12-05", OUVERTURE)];
  assert.equal(alerteVeille(dossier({ relancesEnvoyees: ["procedure:2026-12-05"] }), societe(e), LE), null);
  assert.equal(alerteVeille(dossier({ relancesEnvoyees: ["procedure:evt-1"] }), societe(e, reconstituees(["A-20261205-10", "2026-12-05", OUVERTURE])), LE), null);
  // Une alerte d'une procédure ancienne n'empêche pas de prévenir pour la nouvelle.
  const deux = [ancienne("evt-2", "2026-12-05", OUVERTURE), ancienne("evt-0", "2019-03-05", "Jugement d'ouverture d'une procédure de redressement judiciaire"), ancienne("evt-01", "2020-03-05", "Jugement de clôture pour extinction du passif")];
  assert.equal(alerteVeille(dossier({ relancesEnvoyees: ["procedure:evt-0"] }), societe(deux), LE)?.cle, "procedure:2026-12-05");
});

test("un dossier clos ne reçoit rien ; une cessation se dit une fois", () => {
  const e = societe([ancienne("e1", "2026-12-03", OUVERTURE)]);
  for (const plus of [{ closLe: LE }, { resolutionConfirmee: true }, { statut: "RESOLU" }]) assert.equal(alerteVeille(dossier(plus), e, LE), null);
  const cessee = societe([], undefined, { etatAdministratif: "CESSEE", dateCessation: versDate("2026-11-30") });
  assert.equal(alerteVeille(dossier(), cessee, LE)?.type, "cessation");
  assert.equal(alerteVeille(dossier({ relancesEnvoyees: ["cessation"] }), cessee, LE), null);
});
