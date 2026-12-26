import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { silenceDeLaBase } from "@/lib/indisponibilite";

/**
 * Sonde de vie, pour l'hébergeur.
 *
 * À ne pas confondre avec /api/sante, qui surveille les chaînes planifiées et
 * répond 503 dès qu'une tâche prend du retard. C'est le bon comportement pour
 * une alerte — mais si l'hébergeur s'en sert comme sonde, il conclut que le
 * service est mort et le redémarre en boucle, alors qu'il répond parfaitement.
 *
 * Celle-ci ne décide que d'une chose : faut-il redémarrer le processus. Un
 * schéma manquant ne se soigne pas par un redémarrage — d'où le 200 dans ce cas.
 * Une base tombée non plus : le site repart seul à son retour, et d'ici là il
 * sert les pages qu'il a en mémoire. Un redémarrage les lui ferait perdre, et
 * l'hébergeur cesserait de lui envoyer les visiteurs.
 *
 * Deux exceptions. Tant que la base n'a jamais répondu, c'est non : une mise en
 * ligne qui vise la mauvaise base ne doit pas remplacer un site qui marche. Et
 * après une demi-heure de silence, on laisse l'hébergeur tenter son remède.
 *
 * Elle dit aussi si le schéma est là. Elle se contentait d'un `SELECT 1`, qui
 * réussit sur une base sans la moindre table : l'hébergeur annonçait « service
 * live 🎉 » pendant que chaque page lisant une table renvoyait 500. Un diagnostic
 * d'une ligne, ici, valait plusieurs allers-retours de déploiement.
 */
export const dynamic = "force-dynamic";

/** L'hébergeur compte la sonde pour manquée au bout de cinq secondes : on répond avant. */
const PATIENCE_MS = 3_000;
const TENIR_MS = 30 * 60_000;
/** La base vient de répondre à quelqu'un : un jour d'affluence, la sonde ne refait pas la queue pour le demander. */
const RECENT_MS = 10_000;

let connues = 0;

/** Zéro table signifie que `prisma db push` n'a jamais tourné sur cette base ; `null`, qu'elle ne répond pas à temps. */
async function compterLesTables(): Promise<number | null> {
  let minuteur: NodeJS.Timeout | undefined;
  const attente = new Promise<null>((r) => { minuteur = setTimeout(() => r(null), PATIENCE_MS); });
  const lue = prisma.$queryRaw<{ tables: bigint }[]>`SELECT count(*) AS tables FROM information_schema.tables WHERE table_schema = 'public'`
    .then(([l]) => (connues = Number(l.tables)), () => null);
  return Promise.race([lue, attente]).finally(() => clearTimeout(minuteur));
}

export async function GET() {
  const silence = silenceDeLaBase();
  const recente = connues > 0 && silence !== null && silence < RECENT_MS;
  const tables = recente ? connues : await compterLesTables();

  if (tables === null) {
    return NextResponse.json(
      { etat: "base injoignable", secondes: silence === null ? null : Math.round(silence / 1000) },
      { status: silence !== null && silence < TENIR_MS ? 200 : 503 },
    );
  }

  if (tables === 0) {
    return NextResponse.json({
      etat: "vivant",
      schema: "absent",
      remede: "npx prisma db push — la base répond mais ne contient aucune table",
    });
  }

  return NextResponse.json({ etat: "vivant", schema: "présent", tables });
}
