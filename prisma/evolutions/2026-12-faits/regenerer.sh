#!/bin/bash
# Réécrit monter.sql et descendre.sql après un changement de prisma/schema.prisma.
# Ne sert que pendant le développement : une fois l'évolution en production, on
# en ouvre une nouvelle dans un dossier voisin.
set -euo pipefail
ici="$(cd "$(dirname "$0")" && pwd)"; racine="$(cd "$ici/../../.." && pwd)"
cd "$racine"
corps() { npx prisma migrate diff --from-schema-datamodel "$1" --to-schema-datamodel "$2" --script 2>/dev/null; }
remplacer() { # fichier, contenu : garde tout ce qui précède la ligne repère
  python3 - "$1" "$2" <<'PY'
import sys
p, neuf = sys.argv[1], open(sys.argv[2], encoding="utf-8").read()
s = open(p, encoding="utf-8").read()
repere = "-- ▼ engendré, ne pas modifier à la main\n"
s = s[: s.index(repere) + len(repere)] + "\n" + neuf + "\nCOMMIT;\n"
open(p, "w", encoding="utf-8").write(s)
PY
}
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
corps "$ici/schema-avant.prisma" prisma/schema.prisma > "$tmp/tout.sql"
corps prisma/schema.prisma "$ici/schema-avant.prisma" > "$tmp/descendre.sql"
# Un index sur une table déjà pleine se pose à part, sans bloquer les écritures.
python3 - "$tmp/tout.sql" "$tmp/monter.sql" "$tmp/index.sql" <<'PY'
import re, sys
tout = open(sys.argv[1], encoding="utf-8").read()
motif = re.compile(r'-- CreateIndex\nCREATE INDEX ("\w+" ON "(?:Entreprise|Etablissement|Boutique|Signalement|Evenement|DecisionJustice)"[^;]*;)\n+')
open(sys.argv[2], "w", encoding="utf-8").write(motif.sub("", tout))
open(sys.argv[3], "w", encoding="utf-8").write("".join(f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {m}\n" for m in motif.findall(tout)))
PY
remplacer "$ici/monter.sql" "$tmp/monter.sql"
python3 - "$ici/monter-index.sql" "$tmp/index.sql" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
repere = "-- ▼ engendré, ne pas modifier à la main\n"
open(sys.argv[1], "w", encoding="utf-8").write(s[: s.index(repere) + len(repere)] + open(sys.argv[2], encoding="utf-8").read())
PY
remplacer "$ici/descendre.sql" "$tmp/descendre.sql"
