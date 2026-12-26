import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { borner } from "../src/lib/indisponibilite";

/**
 * La base, pour une tâche de fond : sans limite de temps.
 *
 * Un `new PrismaClient()` tout simple accepte la limite de la base, et celle de
 * production coupe à douze secondes. Rien ne le montrait en local, où il n'y en a
 * pas. `tests/taches-sans-limite.test.ts` refuse tout script qui s'en passerait.
 */
export function ouvrirLaBase(adresse = process.env.DATABASE_URL): PrismaClient {
  const url = borner(adresse, 0);
  return url ? new PrismaClient({ datasourceUrl: url }) : new PrismaClient();
}
