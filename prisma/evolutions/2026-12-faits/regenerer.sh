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
corps "$ici/schema-avant.prisma" prisma/schema.prisma > "$tmp/monter.sql"
corps prisma/schema.prisma "$ici/schema-avant.prisma" > "$tmp/descendre.sql"
remplacer "$ici/monter.sql" "$tmp/monter.sql"
remplacer "$ici/descendre.sql" "$tmp/descendre.sql"
