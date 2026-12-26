/**
 * Le site ne dit pas qu'il écrit à l'entreprise, puisqu'il ne le fait pas.
 *
 * La fin d'un dépôt affichait « Alerte de l'entreprise, en cours », et les pages
 * légales la promettaient aussi : aucun programme n'envoyait rien. Les deux
 * écrans du dépôt, eux, se vérifient dans un vrai navigateur (`essai:navigateur`).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ouvrir } from "../scripts/essais/pages";
import { RACINE } from "./aide/base";

const PROMESSES = /pourra être (informée|alertée|prévenue)|peut être (informée|alertée|prévenue)|transmettra le lien|alerte (de l['’])?entreprise|adresse professionnelle vérifiée/i;

test("aucun texte du site n’annonce un message à l’entreprise", () => {
  const src = path.join(RACINE, "src");
  const fichiers = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  assert.ok(fichiers.length > 200, "les fichiers du site n’ont pas été trouvés");
  assert.deepEqual(fichiers.filter((f) => PROMESSES.test(readFileSync(path.join(src, f), "utf8"))), []);
});

test("les pages légales et l’aide disent toutes que l’entreprise n’est pas prévenue", async () => {
  const lire = async (chemin: string) => { const p = await ouvrir(chemin); assert.equal(p.status, 200, chemin); return p.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "); };
  assert.match(await lire("/mentions-legales"), /ne s’accompagne d’aucun message à l’entreprise/);
  const donnees = await lire("/donnees-personnelles");
  assert.match(donnees, /ne les prévient pas de leur publication/);
  assert.match(donnees, /Suivi d’une entreprise : jusqu’à ce que vous l’arrêtiez/);
});
