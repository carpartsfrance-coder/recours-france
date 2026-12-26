#!/usr/bin/env bash
#
# Lance UNE commande du projet sur la base de production, depuis votre ordinateur.
#
#   bash scripts/sur-production.sh npm run publication -- etat
#   bash scripts/sur-production.sh prisma/evolutions/2026-12-faits/monter-index.sql
#
# L'adresse de la base est demandée puis lue avec « read -r -s » : elle ne
# s'affiche pas, ne passe pas par la ligne de commande et ne reste pas dans
# l'historique du terminal.
#
# Sans « oui » au clavier, la connexion est ouverte en lecture seule : c'est la
# base elle-même qui refuse d'écrire, quelle que soit la commande.
#
# Les envois de courriel sont coupés de force, comme dans synchro-prod.sh.
#
# Les réglages du fichier .env de cet ordinateur ne comptent pas : une fiche ou
# un plan de site calculés avec eux mentiraient. Si vous en avez changé un dans
# Render, donnez-le devant la commande :
#   REGLE_INDEXATION=services bash scripts/sur-production.sh npm run publication -- etat

set -euo pipefail
cd "$(dirname "$0")/.."

[ $# -gt 0 ] || { echo "Indiquez la commande à lancer, par exemple : bash scripts/sur-production.sh npm run publication -- etat"; exit 1; }

printf '\nURL de la base de PRODUCTION (Render → base → External Database URL)\n'
printf 'Elle ne s’affichera pas.\n> '
read -r -s DB
printf '\n'
DB="$(printf '%s' "$DB" | tr -d '\r\n" ')"
case "$DB" in
  postgresql://*@*/*|postgres://*@*/*) ;;
  *) echo "Adresse invalide : utilisez le bouton « copier » de Render."; exit 1 ;;
esac

MACHINE="$(printf '%s' "$DB" | sed -E 's|^[^@]*@([^/:?]+).*$|\1|')"
printf 'Base visée : %s\nCommande   : %s\nRègle      : %s\n' "$MACHINE" "$*" "${REGLE_INDEXATION:-origine}"
printf 'Autoriser cette commande à écrire ? (« oui », ou Entrée pour lire seulement) > '
read -r ACCORD

# Vide vaut « valeur par défaut » : le .env n'est lu que pour ce qui est absent.
for nom in REGLE_INDEXATION OUVERTURE_FICHES SURSIS_COLLECTE_JOURS SURSIS_BASCULE_JOURS FICHES_PAR_PUBLICATION SEUIL_DOSSIERS \
  SEUIL_COMPARABLES ETABLISSEMENTS_MAX COURRIELS_ESSAI PAGES_SUIVANTES LIENS_ENTRE_FICHES SELECTIONS SEUIL_LISTE LIENS_PAR_BLOC \
  VIVIER_CONTACTS SEUIL_CONSULTATIONS ESSAIS COMPTAGES COLLECTE_AUTO ROBOT_ACTIF SECRET_INTERNE PURGE_ADRESSE; do
  [ -n "${!nom+x}" ] || export "$nom="
done
export NODE_ENV="production" APP_URL="https://recours-france.fr"
export DATABASE_URL="$DB" MAIL_ENABLED="false" SMTP_HOST="" SMTP_USER="" SMTP_PASSWORD="" COLLECTE_ECRITURE=""
# La base coupe toute requête à douze secondes. Le site le veut ; une commande
# lancée ici peut demander des minutes.
SANS_LIMITE="-c%20statement_timeout%3D0"
case "$DB" in *\?*) SUITE="&" ;; *) SUITE="?" ;; esac
if [ "$ACCORD" = "oui" ]; then
  export COLLECTE_ECRITURE="oui"
  export DATABASE_URL="${DB}${SUITE}options=${SANS_LIMITE}"
else
  export DATABASE_URL="${DB}${SUITE}options=${SANS_LIMITE}%20-c%20default_transaction_read_only%3Don"
fi

case "$1" in
  *.sql)
    [ "$ACCORD" = "oui" ] || { echo "Ce fichier modifie la base : rien n’a été lancé."; exit 1; }
    exec psql "$DB" -X -v ON_ERROR_STOP=1 -f "$1"
    ;;
  *) exec "$@" ;;
esac
