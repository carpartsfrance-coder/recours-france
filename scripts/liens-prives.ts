/**
 * Ferme les liens privés ouverts avant une date.
 *
 * Jusqu'au correctif de décembre 2026, la page publique d'un dossier affichait
 * son lien privé : ces liens ont pu être ouverts par d'autres. Les fermer une
 * fois, juste après la mise en ligne du correctif, règle la question. Personne
 * ne perd son dossier : la page d'un lien fermé propose d'en recevoir un nouveau
 * par courriel. Vérifiez d'abord que les courriels partent (npm run essai:courriel).
 *
 * Dit aussi combien de dossiers ont une adresse mal écrite, sans jamais la montrer.
 *
 *   npm run liens-prives                       compte, n'écrit rien
 *   npm run liens-prives -- --appliquer        ferme ceux ouverts jusqu'à maintenant
 *   npm run liens-prives -- --avant=2026-12-28T10:00:00Z --appliquer
 */
import { ouvrirLaBase } from "./base";
import { adressesMalEcrites, fermerLiensPrives } from "../src/lib/liens-prives";
import { autoriserEcriture, nombre, options } from "./collecte/garde";

const prisma = ouvrirLaBase();

async function main() {
  const { o } = options();
  const avant = typeof o.avant === "string" ? new Date(o.avant) : new Date();
  if (Number.isNaN(avant.getTime())) throw new Error("Date illisible : écrivez par exemple --avant=2026-12-28T10:00:00Z");
  const appliquer = o.appliquer === true;
  autoriserEcriture(!appliquer);
  const { liens, dossiers } = await fermerLiensPrives(prisma, avant, appliquer);
  console.log(`${nombre(liens)} liens privés encore ouverts, pour ${nombre(dossiers)} dossiers, créés avant le ${avant.toISOString()}.`);
  console.log(appliquer ? "Ils sont fermés. Chaque personne peut en demander un nouveau depuis « Mon espace »." : "Rien n’a été modifié. Ajoutez --appliquer pour les fermer.");
  const douteuses = await adressesMalEcrites(prisma);
  console.log(douteuses
    ? `Attention, dossiers à l’adresse mal écrite, une virgule à la place d’un point par exemple : ${nombre(douteuses)}. Ne rallumez les rappels qu’avec la nouvelle version du site : l’ancienne écrirait chez quelqu’un d’autre.`
    : "Aucune adresse mal écrite : les rappels peuvent être rallumés.");
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
