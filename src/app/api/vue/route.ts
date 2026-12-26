import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { GESTES, noterGeste, type Geste } from "@/lib/mesure/comptages";
import { allumee } from "@/lib/options";

/**
 * Comptage des consultations de fiche, et des contacts qu'elles servent à joindre.
 *
 * Le navigateur signale la consultation ici, et les incréments sont regroupés :
 * cent visiteurs sur cent fiches font une écriture, pas cent.
 *
 * Le compteur passait par Prisma, qui datait la fiche du jour à chaque visite.
 * Or cette date servait de date de modification dans le plan de site et rangeait
 * la liste des boutiques : une fiche paraissait « mise à jour » parce qu'un
 * robot l'avait lue. L'écriture est désormais directe et ne touche que le
 * compteur, plus un décompte par jour — le seul qui permette de dire « les plus
 * consultées ce mois-ci » sans inventer un classement.
 */
export const dynamic = "force-dynamic";

type Attente = { type: "ENTREPRISE" | "BOUTIQUE"; cle: string; n: number };
const ATTENTE = new Map<string, Attente>();
let dernierVidage = Date.now();

const DELAI_VIDAGE = 30_000;
const SEUIL_VIDAGE = 200;

async function vider() {
  if (ATTENTE.size === 0) return;
  const lot = [...ATTENTE.values()];
  ATTENTE.clear();
  dernierVidage = Date.now();
  const lignes = JSON.stringify(lot);
  const source = `jsonb_to_recordset($1::jsonb) AS x(type text, cle text, n int)`;
  // Une fiche disparue entre-temps ne doit pas faire échouer le lot : la
  // jointure l'écarte d'elle-même.
  await prisma
    .$transaction([
      prisma.$executeRawUnsafe(`UPDATE "Entreprise" e SET vues = e.vues + x.n FROM ${source} WHERE x.type = 'ENTREPRISE' AND e.siren = x.cle`, lignes),
      prisma.$executeRawUnsafe(`UPDATE "Boutique" b SET vues = b.vues + x.n FROM ${source} WHERE x.type = 'BOUTIQUE' AND b.domaine = x.cle`, lignes),
      prisma.$executeRawUnsafe(
        `INSERT INTO "ConsultationJour" (type, cle, jour, nombre)
         SELECT x.type::"TypeFiche", x.cle, current_date, x.n FROM ${source}
         WHERE (x.type = 'ENTREPRISE' AND EXISTS (SELECT 1 FROM "Entreprise" e WHERE e.siren = x.cle))
            OR (x.type = 'BOUTIQUE' AND EXISTS (SELECT 1 FROM "Boutique" b WHERE b.domaine = x.cle))
         ON CONFLICT (type, cle, jour) DO UPDATE SET nombre = "ConsultationJour".nombre + EXCLUDED.nombre`,
        lignes,
      ),
    ])
    .catch(() => undefined);
}

/** Les robots qui exécutent du JavaScript ne sont pas des visiteurs. */
const ROBOTS = /bot|crawl|spider|slurp|inspectiontool|lighthouse|headless|preview/i;

export async function POST(requete: Request) {
  let corps: { siren?: unknown; domaine?: unknown; geste?: unknown };
  try {
    corps = await requete.json();
  } catch {
    return NextResponse.json({ erreur: "corps illisible" }, { status: 400 });
  }
  const { siren, domaine, geste } = corps ?? {};
  const cible: Omit<Attente, "n"> | null =
    typeof siren === "string" && /^\d{9}$/.test(siren)
      ? { type: "ENTREPRISE", cle: siren }
      : typeof domaine === "string" && domaine.length <= 253 && /^[a-z0-9.-]+$/.test(domaine)
        ? { type: "BOUTIQUE", cle: domaine }
        : null;
  if (!cible) return NextResponse.json({ erreur: "siren ou domaine attendu" }, { status: 400 });
  if (ROBOTS.test(requete.headers.get("user-agent") ?? "")) return new NextResponse(null, { status: 204 });

  // Un contact ouvert n'est pas une visite de plus. Il attend l'écriture de la minute, avec les autres comptages.
  if (geste !== undefined) {
    if (!GESTES.includes(geste as Geste)) return NextResponse.json({ erreur: "geste inconnu" }, { status: 400 });
    if (allumee("COMPTAGES")) noterGeste(cible.type, cible.cle, geste as Geste);
    return new NextResponse(null, { status: 204 });
  }

  const cle = `${cible.type}:${cible.cle}`;
  ATTENTE.set(cle, { ...cible, n: (ATTENTE.get(cle)?.n ?? 0) + 1 });

  // Pas de minuterie : elle survivrait mal à un redémarrage et compliquerait
  // les tests. Le vidage se déclenche sur la requête suivante.
  if (ATTENTE.size >= SEUIL_VIDAGE || Date.now() - dernierVidage > DELAI_VIDAGE) await vider();

  return new NextResponse(null, { status: 204 });
}
