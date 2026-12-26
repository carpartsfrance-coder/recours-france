#!/usr/bin/env bash
#
# Pose les nouvelles tables sur une base qui ne les a pas encore. Ensuite, ne fait rien.
#
# Lancé chez l'hébergeur par la tâche de nuit, avant elle (render-nuit.yaml). L'ancien
# site peut rester en ligne pendant ce temps : il ne voit pas ces tables, et rien
# d'existant n'est modifié. Coupé en route, il se relance sans risque : les index sont
# repris, et les tables viennent toutes ensemble, ou pas du tout.

set -euo pipefail
cd "$(dirname "$0")/.."

: "${DATABASE_URL:?DATABASE_URL absente}"
[ "${COLLECTE_ECRITURE:-}" = "oui" ] || { echo "Rien n'a été fait : COLLECTE_ECRITURE=oui manque." >&2; exit 1; }

# psql n'accepte pas les paramètres de connexion propres à Prisma.
URL="${DATABASE_URL%%\?*}"
lire() { psql "$URL" -X -At -v ON_ERROR_STOP=1 -c "$1"; }

if [ "$(lire "SELECT to_regclass('\"FichePublique\"') IS NOT NULL")" = "t" ]; then
  echo "Base déjà prête."
  exit 0
fi
# Une base vide, ou une autre base que celle du site : on s'arrête avant d'écrire.
[ "$(lire "SELECT to_regclass('\"Entreprise\"') IS NOT NULL AND to_regclass('\"Boutique\"') IS NOT NULL")" = "t" ] \
  || { echo "Rien n'a été fait : cette base n'est pas celle du site." >&2; exit 1; }

DOSSIER=prisma/evolutions/2026-12-faits
echo "Index des boutiques…"
psql "$URL" -X -q -v ON_ERROR_STOP=1 -f "$DOSSIER/monter-index.sql"
echo "Nouvelles tables…"
# Le fichier abandonne au bout de cinq secondes si une table est occupée : on réessaie.
for essai in 1 2 3 4 5; do
  psql "$URL" -X -q -v ON_ERROR_STOP=1 -f "$DOSSIER/monter.sql" && { echo "Base prête."; exit 0; }
  echo "Une table était occupée, essai $essai sur 5." >&2
  sleep "${ATTENTE:-20}"
done
echo "Les tables n'ont pas pu être posées. Rien n'a été modifié ; relancez la tâche." >&2
exit 1
