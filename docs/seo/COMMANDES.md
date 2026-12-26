# Commandes

« Je veux… », la commande, la durée relevée, et ce qu'elle ne fait pas.

Chacune a été lancée une fois, telle qu'écrite ici, depuis une copie toute neuve du projet et une base vide
(26 décembre 2026, 4 cœurs, 16 Go). Elles se tapent à la racine du projet et visent la base nommée par `DATABASE_URL`, dans
votre fichier `.env`.

**Sur la vraie base**, mettez `bash scripts/sur-production.sh` devant. L'adresse est demandée sans s'afficher ; sans
« oui » de votre part, la connexion est en lecture seule.

**Sans risque** : tout ce qui porte `--simulation` ou `simuler`, et toutes les commandes `etat`, `liste`, `lister`, `voir`,
`expliquer`, `controler` et `mesure:…`. Elles lisent. Une commande `essai:…` refuse toute base qui n'est pas locale.

## Installer et essayer

| Je veux | Commande | Durée |
|---|---|--:|
| Installer | `npm ci` | @@01 |
| Créer les tables et leurs index dans une base locale vide | `npm run db:push && npm run db:index-annuaire` | @@02 |
| Voir toute la chaîne marcher, de la source à la page | `npm run demo` | @@04 |
| Garder les 72 sociétés fictives pour regarder le site | `npm run demo -- vitrine`, puis `npm run dev` | @@05 |
| Vérifier le code | `npm run typecheck` · `npm test` | @@03 · @@T |
| Construire le site | `npm run build` | @@20 |

`npm run demo` crée ses propres données et **vide la base qu'on lui donne** : elle exige une base locale au nom d'essai.

Pour partir d'une copie locale de l'ancienne base et lui ajouter les nouvelles tables :

```bash
psql "$BASE_LOCALE" -v ON_ERROR_STOP=1 -f prisma/evolutions/2026-12-faits/monter-index.sql
```
```bash
psql "$BASE_LOCALE" -v ON_ERROR_STOP=1 -f prisma/evolutions/2026-12-faits/monter.sql
```

Sur 120 053 sociétés : @@29 puis @@30. `descendre.sql` les retire (@@31).

## Mettre à jour une source

| Je veux | Commande | Durée |
|---|---|--:|
| Voir les sources, leur fichier et ce qu'il leur manque | `npm run collecte:importer -- liste` | @@06 |
| Lire un fichier sans rien garder | `npm run collecte:importer -- bodacc annonces.jsonl --simulation` | @@07 |
| L'importer | `npm run collecte:importer -- bodacc annonces.jsonl` | @@08 |
| Rejouer un lot déjà passé | la même, avec `--forcer` | @@09 |
| Rejouer les lignes mises de côté | `npm run collecte:rejouer -- bodacc --tout` | @@10 |
| Voir les lots, leurs débits, leurs erreurs | `npm run collecte:etat` | @@11 |

Durées pour 500 annonces. Aux grandes tailles : [CHARGE.md](CHARGE.md).

Un import coupé, même par Ctrl-C, rend sa place aussitôt. Relancez la même commande : il reprend où il s'était arrêté.
Un fichier tronqué, une colonne disparue ou une chute anormale du nombre de lignes le font refuser avant toute écriture.
Sans nom de fichier, la source est téléchargée : cela demande Internet, et n'a pas pu être essayé ici.

## Une société, un site

| Je veux | Commande | Durée |
|---|---|--:|
| Savoir pourquoi une fiche est, ou n'est pas, proposée à Google | `npm run publication -- expliquer 327125878` (ou `allopneus.com`) | @@13 |
| Reconstruire une fiche tout de suite | `npm run publication -- rafraichir 327125878` | @@14 |
| Relire une société auprès des registres | `npm run sync -- --siren=327125878` | Internet |
| Voir ce que le robot retiendrait d'un site | `npm run robot -- allopneus.com --simulation` | Internet |
| Voir les retraits en vigueur | `npm run retraits -- liste` | @@28 |

`expliquer` affiche chaque valeur avec sa source, la phrase qui la prouve, le bloc où elle s'affiche et la décision prise.
Les deux commandes marquées « Internet » ont été essayées sur des doublures locales : ni les registres ni les sites
marchands ne sont joignables depuis la machine d'essai.

## Les fiches et Google

| Je veux | Commande | Durée |
|---|---|--:|
| Connaître l'effet d'une règle avant de l'appliquer | `npm run publication -- simuler --regle=services --echantillon=50 --sortie=simulation.md` | @@15 |
| Recalculer fiches, annuaire et plan de site | `npm run nuit -- --seulement=fiches,compteurs,plan` | @@12 |
| Savoir où l'on en est | `npm run publication -- etat` · `… -- lister` | @@16 · @@17 |
| Relire une publication : ce qu'elle ajoute, change, retire | `npm run publication -- voir <numéro>` | @@25 |
| Accepter une publication retenue par le garde-fou | `npm run publication -- activer <numéro> --accord` | — |
| Refaire le plan de site | `npm run plan -- preparer` | @@21 |
| Contrôler le plan de site et ses pages | `npm run plan -- controler --adresse=http://localhost:3000` | @@22 |
| Mesurer les liens internes d'après la base | `npm run mesure:graphe` | @@18 |
| Suivre tous les liens du site, page par page | `npm run mesure:explorer -- --base=http://localhost:3000` | @@23 |
| Relever un échantillon de pages : statut, titre, consigne, canonique | `npm run mesure:relever -- --base=http://localhost:3000 --sortie=pages.json` | @@24 |
| Refaire la matrice des champs avec la couverture de la base | `npm run mesure:champs -- --sortie=matrice.md` | @@19 |

« L'échantillon autorisé » de Google passe par votre propre compte, en lecture seule : `npm run mesure:google --
inspecter`, 2 000 adresses par jour au plus. Mode d'emploi : [PROTOCOLE.md](PROTOCOLE.md). Le vrai compte n'a pas été
essayé, faute d'accès.

## Revenir en arrière

| Je veux | Commande | Durée |
|---|---|--:|
| Annuler une publication : chaque fiche reprend sa version d'avant | `npm run publication -- annuler <numéro>` | @@26 |
| La refaire, une fois la cause corrigée | `npm run publication -- initialiser`, puis la nuit | — |
| Remettre le plan de site précédent | `npm run plan -- restaurer` | @@27 |
| Revenir à la règle du 30 septembre | `REGLE_INDEXATION=origine` dans Render, puis la nuit | — |
| Éteindre une fonction | son interrupteur à `non` : `PAGES_SUIVANTES`, `LIENS_ENTRE_FICHES`, `SELECTIONS`, `ESSAIS`, `COMPTAGES`, `MEMOIRE_PAGES` | — |
| Arrêter le robot ou une source | vider `ROBOT_ACTIF`, ou retirer la source de `COLLECTE_AUTO` | — |
| Remettre l'ancien site | [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), « Remettre l'ancien site » | 5 min |

Un retrait demandé par une personne ou par l'Insee ne s'annule jamais par un retour en arrière : la fiche reste absente.

## Mesurer

| Je veux | Commande | Durée |
|---|---|--:|
| Le temps de réponse des pages, à froid et à chaud | `npm run mesure:performances -- --base=http://localhost:3000` | 2 à 4 min |
| La tenue en charge : robot, relecture, foule, adresses inventées | `npm run mesure:charge` | 3 min |
| La tenue pendant une panne de la base | `npm run mesure:panne` | 2 min |
| Le coût des gros imports | `npm run mesure:imports` | @@M |
| Deux versions du site sur les mêmes sociétés | `npm run mesure:comparer -- --avant=http://localhost:3301 --apres=http://localhost:3311` | 7 min pour 7 447 adresses |
| Une base de dix millions de sociétés fictives | `npm run essai:grand-stock` | 4 min 32 s |

## Erreurs rencontrées pendant ces essais

@@E
