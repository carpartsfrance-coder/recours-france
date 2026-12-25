# Journal des travaux SEO et données

Pour reprendre le travail : lire ce fichier, puis [DIAGNOSTIC.md](DIAGNOSTIC.md). Le cahier des charges est la
référence ; les cases ci-dessous suivent son ordre.

## Règles à ne pas oublier

- Rien en production, aucun `push` sans l'accord du propriétaire. Branche locale `claude/amazing-bohr-voiras`.
- Aucune collecte massive en direct. Les connecteurs se testent sur des exemples locaux.
- Les outils d'essai refusent toute base qui n'est pas locale et nommée comme telle (`scripts/essais/base-locale.ts`).
- Sociétés fictives : SIREN commençant par `00`.

## Étapes

- [x] Environnement isolé, version de référence construite, inventaire figé, mesures de départ
- [x] Diagnostic ([DIAGNOSTIC.md](DIAGNOSTIC.md))
- [ ] P0 : pannes, diffusion, erreurs factuelles
- [ ] Modèle de faits, migration additive, retour arrière
- [ ] P1 : imports (Sirene, BODACC, INPI), robot, décision de publication, plan de site
- [ ] Pages recomposées, annuaire paginé, maillage
- [ ] P2 : autres sources, administration, mesure d'impact
- [ ] Tests bloquants, démonstration, charge, captures
- [ ] Livraison

## Décisions prises

| Date | Décision | Raison |
|---|---|---|
| 25 déc. | Next 16.3.1 → 16.4.6, zod, sharp | failles critiques publiées ; commit séparé, réversible seul |
| 25 déc. | `parse5` ajouté | lire une page comme un navigateur, sans expression régulière fragile |

## Reste à signaler au propriétaire

- `nodemailer` 7 a des failles corrigées seulement en version majeure 11 : à traiter à part.
- Avant le 5 janvier 2027 : archiver le dernier stock Sirene à double codification NAF.
