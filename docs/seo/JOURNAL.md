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
- [x] P0, partie commune : pannes en 503, SIREN inconnu en 404, retraits, connexions perdues
- [ ] P0, partie visible : libellés, médiateur, boutiques (avec la recomposition des pages)
- [x] Modèle de faits, migration additive, retour arrière (`prisma/evolutions/2026-12-faits/`)
- [x] P1 : imports Sirene, BODACC, INPI (`npm run collecte:importer -- <source> <fichier>`)
- [x] P1 : analyses financières et parcours de réclamation (`src/lib/analyse`, `src/lib/parcours`)
- [x] P1 : robot des sites (`npm run robot -- <domaine> --simulation`)
- [x] P1 : décision de publication, versions, simulation, plan de site (`npm run publication`, `npm run plan`)
- [x] Pages entreprise et boutique recomposées à partir de la version publiée
- [x] Annuaire paginé, accueil, liens entre fiches, graphe des liens (`npm run mesure:graphe`)
- [x] Chaîne de la nuit : collecte, robot, fiches, cache, compteurs, plan de site (`npm run nuit`)
- [ ] P2 : autres sources, administration, mesure d'impact
- [ ] Tests bloquants, démonstration, charge, captures
- [ ] Livraison (`docs/seo/MISE-EN-SERVICE.md`, `docs/seo/PROTOCOLE.md`)

## Décisions prises

| Date | Décision | Raison |
|---|---|---|
| 25 déc. | Next 16.3.1 → 16.4.6, zod, sharp | failles critiques publiées ; commit séparé, réversible seul |
| 25 déc. | `parse5` ajouté | lire une page comme un navigateur, sans expression régulière fragile |
| 25 déc. | `unpdf` ajouté | lire les conditions de vente en PDF, dans un processus à part et limité |
| 25 déc. | NAF 2025 dans une colonne à part | la renumérotation de janvier 2027 ne doit changer aucune adresse |
| 25 déc. | Anciens lecteurs de sites remplacés par le robot | ils acceptaient n'importe quelle adresse, y compris interne |
| 25 déc. | Une page = une version publiée, écrite d'un bloc | titre, texte, liens, données structurées et plan de site disent la même chose |
| 25 déc. | Règle d'indexation inchangée par défaut (`REGLE_INDEXATION=origine`) | le propriétaire relit la simulation avant de changer |
| 25 déc. | Une boutique dont le vendeur n'est pas prouvé reste dans « Vente à distance » | une piste ne décide ni du rayon, ni de la démarche |
| 25 déc. | Les listes se lisent en direct ; seuls les totaux sont calculés la nuit | aucune page de liste à effacer du cache quand une fiche se retire |
| 25 déc. | Une commune sans fiche documentée répond, mais aucun lien n'y mène | cent mille pages vides n'aident ni le lecteur ni Google |
| 25 déc. | Déclaration de créance : deux mois de calendrier, et une dette « écartée des remboursements », plus « éteinte » | la loi a changé en 2005 ; un relevé de forclusion reste possible six mois |
| 25 déc. | La nuit ne va rien chercher dehors sans `COLLECTE_AUTO` ni `ROBOT_ACTIF` | c'est au propriétaire de choisir les sources à ouvrir |
| 25 déc. | Pages 2 et suivantes : même statut que la page 1, leur propre adresse de référence | c'est le chemin durable vers chaque fiche |

## Ce qui a été vérifié

| Étape | Essais | Commande |
|---|---|---|
| Migration aller-retour, index sans blocage | 2 | `npm test` |
| Imports, BODACC, comptes | 37 | idem |
| Analyses, parcours, référentiels, graphique | 34 | idem |
| Pannes, routes et disponibilité | 7 | idem |
| Robot : réseau, lecture, enregistrement | 68 | idem |
| Contacts et médiateur affichés | 3 | idem |
| Composition, décision, versions, simulation, plan de site | 52 | idem |
| Annuaire, pages, liens, graphe | 31 | idem |
| Alerte de procédure collective | 6 | idem |
| Chaîne de la nuit, relecture d'une seule société | 6 | idem |

Parcours complet du site d'essai par les seuls liens HTML, sans JavaScript (120 053 sociétés fictives, 18 minutes) :
38 751 pages ouvertes, aucun lien cassé ; 27 491 sociétés et 1 891 boutiques à proposer à Google, **toutes atteintes**,
la moitié en 3 clics, 95 % en 4, la plus lointaine en 5 ; 1 476 numéros de page hors bornes essayés, tous en 404 ;
30 405 adresses au plan de site, sans doublon, toutes atteintes aussi par un lien
([relevé](releves/apres-graphe-volume.json)).

Débits relevés sur 100 000 sociétés fictives : 7 370 unités légales par seconde à la création, 13 492 au rejeu sans
changement ; 7 831 établissements ; 1 857 annonces BODACC.

## Reste à signaler au propriétaire

- `nodemailer` 7 a des failles corrigées seulement en version majeure 11 : à traiter à part.
- Avant le 5 janvier 2027 : archiver le dernier stock Sirene à double codification NAF.
