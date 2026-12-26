/**
 * Les demandes de « Suivre cette entreprise ».
 *
 *   npm run suivis                              combien de personnes, combien de courriels en attente
 *   npm run suivis -- arreter lea@exemple.fr    efface toutes les demandes d'une adresse
 *
 * La seconde sert à qui vous écrit au lieu d'ouvrir le lien de ses courriels.
 * Rien ne part d'ici : c'est la tâche de nuit qui envoie.
 */
import { PrismaClient } from "@prisma/client";
import { effacerSuivisDe, etatSuivis } from "../src/lib/suivis";
import { autoriserEcriture, nombre, options } from "./collecte/garde";

const prisma = new PrismaClient();

async function main() {
  const [ordre, adresse, ...trop] = options().libres;
  if (!ordre) {
    const e = await etatSuivis(prisma);
    console.log(`${nombre(e.demandes)} demande(s) de suivi : ${nombre(e.personnes)} personne(s), ${nombre(e.entreprises)} entreprise(s).`);
    console.log(`${nombre(e.aServir)} personne(s) ont un courriel à recevoir, d’après les annonces déjà lues.`);
    console.log(e.enService ? "Les courriels de suivi partent." : "Les courriels de suivi ne partent pas en ce moment, et la page « Suivre » le dit.");
    return;
  }
  if (ordre !== "arreter" || !adresse || trop.length) throw new Error("Écrivez « npm run suivis », ou « npm run suivis -- arreter nom@exemple.fr ».");
  autoriserEcriture(false);
  const effacees = await effacerSuivisDe(prisma, adresse);
  console.log(effacees ? `${nombre(effacees)} demande(s) effacée(s). Cette adresse ne recevra plus de courriel de suivi.` : "Aucune demande à cette adresse. Vérifiez qu’elle est écrite comme la personne l’avait donnée.");
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
