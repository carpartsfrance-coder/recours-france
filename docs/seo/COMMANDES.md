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
| Installer | `npm ci` | 16 s |
| Créer les tables et leurs index dans une base locale vide | `npm run db:push && npm run db:index-annuaire` | 2,5 s |
| Voir toute la chaîne marcher, de la source à la page | `npm run demo` | 13 s |
| Garder les 72 sociétés fictives pour regarder le site | `npm run demo -- vitrine`, puis `npm run dev` | 3,7 s, puis 3 s |
| Vérifier le code | `npm run typecheck` · `npm test` | 19 s · 1 min 50 s |
| Construire le site | `npm run build` | 26 s |

`TRI_ESSAI=en-US npm test` refait tous les essais avec l'ordre alphabétique de l'hébergeur, qui n'est pas celui d'une base
locale.

`npm run demo` crée ses propres données et **vide la base qu'on lui donne** : elle exige une base locale au nom d'essai.

Pour partir d'une copie locale de l'ancienne base et lui ajouter les nouvelles tables :

```bash
psql "$BASE_LOCALE" -v ON_ERROR_STOP=1 -f prisma/evolutions/2026-12-faits/monter-index.sql
```
```bash
psql "$BASE_LOCALE" -v ON_ERROR_STOP=1 -f prisma/evolutions/2026-12-faits/monter.sql
```

Sur 120 053 sociétés : 0,1 s puis 0,1 s. `descendre.sql` les retire (0,1 s).

## Mettre à jour une source

| Je veux | Commande | Durée |
|---|---|--:|
| Voir les sources, leur fichier et ce qu'il leur manque | `npm run collecte:importer -- liste` | 0,5 s |
| Lire un fichier sans rien garder | `npm run collecte:importer -- bodacc annonces.jsonl --simulation` | 0,9 s |
| L'importer | `npm run collecte:importer -- bodacc annonces.jsonl` | 0,8 s |
| Rejouer un lot déjà passé | la même, avec `--forcer` | 0,6 s |
| Rejouer les lignes mises de côté | `npm run collecte:rejouer -- bodacc --tout` | 0,5 s |
| Voir les lots, leurs débits, leurs erreurs | `npm run collecte:etat` | 0,7 s |

Durées pour 500 annonces. Aux grandes tailles : [CHARGE.md](CHARGE.md).

Un import coupé, même par Ctrl-C, rend sa place aussitôt. Relancez la même commande : il reprend où il s'était arrêté.
Un fichier tronqué, une colonne disparue ou une chute anormale du nombre de lignes le font refuser avant toute écriture.
Sans nom de fichier, la source est téléchargée : cela demande Internet, et n'a pas pu être essayé ici.

## Une société, un site

| Je veux | Commande | Durée |
|---|---|--:|
| Savoir pourquoi une fiche est, ou n'est pas, proposée à Google | `npm run publication -- expliquer 327125878` (ou `allopneus.com`) | 0,6 s |
| Reconstruire une fiche tout de suite | `npm run publication -- rafraichir 327125878` | 0,6 s |
| Relire une société auprès des registres | `npm run sync -- --siren=327125878` | Internet |
| Voir ce que le robot retiendrait d'un site | `npm run robot -- allopneus.com --simulation` | Internet |
| Voir les retraits en vigueur | `npm run retraits -- liste` | 0,4 s |

`expliquer` affiche chaque valeur avec sa source, la phrase qui la prouve, le bloc où elle s'affiche et la décision prise.
Les deux commandes marquées « Internet » ont été essayées sur des doublures locales : ni les registres ni les sites
marchands ne sont joignables depuis la machine d'essai.

## Les personnes qui suivent une entreprise

| Je veux | Commande | Durée |
|---|---|--:|
| Savoir combien elles sont, et combien de courriels attendent | `npm run suivis` | 0,5 s |
| Effacer les demandes de quelqu'un qui vous écrit | `npm run suivis -- arreter nom@exemple.fr` | 0,5 s |

Aucune des deux n'envoie de courriel : seule la tâche de nuit le fait, une fois le BODACC lu
([MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), étape 8).

## Les fiches et Google

| Je veux | Commande | Durée |
|---|---|--:|
| Connaître l'effet d'une règle avant de l'appliquer | `npm run publication -- simuler --regle=services --echantillon=50 --sortie=simulation.md` | 0,7 s |
| Recalculer fiches, annuaire et plan de site | `npm run nuit -- --seulement=fiches,compteurs,plan` | 1,0 s |
| Savoir où l'on en est | `npm run publication -- etat` · `… -- lister` | 0,5 s · 0,5 s |
| Relire une publication : ce qu'elle ajoute, change, retire | `npm run publication -- voir <numéro>` | 0,5 s |
| Accepter une publication retenue par le garde-fou | `npm run publication -- activer <numéro> --accord` | — |
| Refaire le plan de site | `npm run plan -- preparer` | 0,5 s |
| Contrôler le plan de site et ses pages | `npm run plan -- controler --adresse=http://localhost:3000` | 2,4 s |
| Mesurer les liens internes d'après la base | `npm run mesure:graphe` | 0,6 s |
| Suivre tous les liens du site, page par page | `npm run mesure:explorer -- --base=http://localhost:3000` | 7,8 s |
| Relever un échantillon de pages : statut, titre, consigne, canonique, et si Googlebot reçoit la même page qu'un visiteur | `npm run mesure:relever -- --base=http://localhost:3000 --sortie=pages.json` | 2,1 s |
| Refaire la matrice des champs avec la couverture de la base | `npm run mesure:champs -- --sortie=matrice.md` | 0,7 s |

« L'échantillon autorisé » de Google passe par votre propre compte, en lecture seule : `npm run mesure:google --
inspecter`, 2 000 adresses par jour au plus. Mode d'emploi : [PROTOCOLE.md](PROTOCOLE.md). Le vrai compte n'a pas été
essayé, faute d'accès.

## Revenir en arrière

| Je veux | Commande | Durée |
|---|---|--:|
| Annuler une publication : chaque fiche reprend sa version d'avant | `npm run publication -- annuler <numéro>` | 0,5 s |
| La refaire, une fois la cause corrigée | `npm run publication -- initialiser`, puis la nuit | — |
| Remettre le plan de site précédent | `npm run plan -- restaurer` | 0,4 s |
| Revenir à la règle du 30 septembre | `REGLE_INDEXATION=origine` dans Render, puis la nuit | — |
| Éteindre une fonction | son interrupteur à `non` : `PAGES_SUIVANTES`, `LIENS_ENTRE_FICHES`, `SELECTIONS`, `ESSAIS`, `COMPTAGES`, `MEMOIRE_PAGES`, `PAGES_A_LA_FOIS` | — |
| Arrêter les courriels de suivi | `SUIVIS_PAR_NUIT=0` dans Render ; les demandes restent | — |
| Arrêter le robot ou une source | vider `ROBOT_ACTIF`, ou retirer la source de `COLLECTE_AUTO` | — |
| Remettre l'ancien site | [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), « Remettre l'ancien site » | 5 min |

Un retrait demandé par une personne ou par l'Insee ne s'annule jamais par un retour en arrière : la fiche reste absente.

## Mesurer

| Je veux | Commande | Durée |
|---|---|--:|
| Le temps de réponse des pages, à froid et à chaud | `npm run mesure:performances -- --base=http://localhost:3000` | 4 min 30 s |
| La tenue en charge : robot, relecture, foule, adresses inventées | `npm run mesure:charge -- --base=http://localhost:3000 --foule=100,600` | 1 min 15 s |
| La tenue pendant une panne de la base | `npm run mesure:panne` | 2 min |
| Le coût des gros imports | `npm run mesure:imports` | 1 min 30 s |
| Ce que demande le robot, par site | `npm run mesure:robot -- --sites=240 --parallele=12` | 1 min 53 s |
| Deux versions du site sur les mêmes sociétés | `npm run mesure:comparer -- --avant=http://localhost:3301 --apres=http://localhost:3311` | 7 min pour 7 447 adresses |
| Une base de dix millions de sociétés fictives | `npm run essai:grand-stock` | 4 min 32 s |

## Erreurs rencontrées pendant ces essais

Au premier passage, une seule commande a échoué : la démonstration reprenait un réglage laissé dans le fichier `.env` de
l'ordinateur. Elle les ignore maintenant, comme tous les essais. Au second passage, les trente-deux ont réussi. Les deux commandes
de suivi, ajoutées ensuite, aussi.

**Pas essayé ici**, faute d'accès : télécharger une source officielle, relire une société auprès des vrais registres, visiter
un vrai site, interroger la vraie Search Console, envoyer un vrai courriel. Les quatre premières ont été jouées contre une
doublure locale ; les courriels se sont écrits dans un dossier, au lieu de partir.

Ces durées sont celles d'une petite base. Pour la vraie, voir [CHARGE.md](CHARGE.md) et
[MISE-EN-SERVICE.md](MISE-EN-SERVICE.md).
