# Charge, débits et coûts

Ce que le site, la nuit, les imports et le robot demandent vraiment, et ce que cela coûte.

Tout a été mesuré sur des sociétés **fictives**, jusqu'à dix millions. Les chiffres marqués « petite machine » viennent
d'une machine réellement bridée à 512 Mo de mémoire et un demi-processeur, comme l'offre Starter de Render à 7 $ par mois.
La base, elle, tournait à côté, sans bride : c'est le cas aussi chez Render.

## En bref

- **La petite machine suffit pour la nuit.** Dix millions de sociétés en base, plus d'un million de fiches publiées : une
  nuit ordinaire dure 2 min 34 s et occupe 357 Mo.
- **La toute première publication d'un million de fiches** y prend une heure. Rien à surveiller : coupée, elle reprend.
- **Pour le site, prenez la machine au-dessus pendant la montée** (Standard, 25 $). La petite ouvre 9 à 12 fiches
  nouvelles par seconde, comme l'ancien site ; celle au-dessus, 27 à 34. C'est la vitesse à laquelle Google pourra les lire.
- **Une foule ne fait plus tomber le site.** À 600 visiteurs à la fois dans la petite machine, l'ancien ne répond plus à
  temps au contrôle de l'hébergeur, qui le redémarre. Maintenant, les visiteurs attendent leur tour et le contrôle passe.
- **Le vrai frein est le robot**, pas l'argent : un site se relit chaque mois. Pour garder à jour les 185 000 sites
  connus, il faut 2 500 visites par nuit, contre 600 dans le réglage de départ.
- **Un million de fiches enrichies coûte 3 à 5 $ de stockage par mois.** Aucune source n'est payante.

## 1. Ce que tient le site

Un robot ouvre 1 000 fiches jamais lues, puis les relit. Ensuite viennent des visiteurs, tous en même temps, pendant vingt
secondes, puis 1 000 adresses inventées. Un second essai durcit la foule : une page sur deux n'a jamais été ouverte.

| | Ancien site, petite machine | Nouveau, petite machine | Nouveau, 2 Go et 1 processeur |
|---|---:|---:|---:|
| Fiches jamais ouvertes, 4 à la fois | 11 par seconde (0,32 s) | 11 par seconde (0,38 s) | 33 par seconde (0,11 s) |
| Fiches déjà ouvertes | 73 par seconde | 69 par seconde | 180 par seconde |
| **100 visiteurs à la fois** : pages servies | 34 par seconde | 42 par seconde | 121 par seconde |
| Attente de la moitié ; des 5 % les moins bien servis | 2,3 s ; 5,8 s | 2,2 s ; 3,8 s | 0,8 s ; 1,1 s |
| **600 visiteurs à la fois** : pages servies | 39 par seconde | 49 par seconde | 133 par seconde |
| Attente de la moitié ; des 5 % les moins bien servis | 7,1 s ; 30,6 s | 11,9 s ; 12,8 s | 4,5 s ; 4,7 s |
| Contrôles de l'hébergeur manqués ; attente au pire | **27 sur 34** ; 30 s | aucun ; 0,3 s | aucun ; 0,1 s |
| **600 visiteurs, une page sur deux jamais ouverte** | 16 par seconde | 20 par seconde | 53 par seconde |
| Attente de la moitié ; des 5 % ; au pire | 27 s ; 50 s ; 54 s | 26 s ; 31 s ; 31 s | 11 s ; 11 s ; 12 s |
| Contrôles de l'hébergeur manqués ; attente au pire | **48 sur 53** ; 48 s | aucun ; 0,4 s | aucun ; 0,1 s |
| Visiteurs à qui l'on demande de revenir | aucun | 4 % | aucun |
| Sociétés inventées | **1 000 erreurs** | 1 000 « introuvable » | 1 000 « introuvable » |
| Mémoire au plus haut | 401 Mo | 188 Mo | 281 Mo |
| Place prise sur le disque par fiche | 229 Ko | 0 | 0 |

Entre parenthèses, l'attente de la moitié des demandes. L'hébergeur contrôle le site sans arrêt : sans réponse en cinq
secondes, il compte un échec, et finit par redémarrer la machine ([Render](https://render.com/docs/health-checks)).

**La file d'attente.** Le nouveau site laisse entrer tout le monde, puis prépare douze pages à la fois. Les autres visiteurs
patientent, trente secondes au plus ; au-delà, il leur est demandé de revenir. Sans elle, il pouvait tomber aussi : chaque
page en préparation occupe de la mémoire. L'ancien site, une fois, s'est arrêté ainsi. Elle se règle avec `PAGES_A_LA_FOIS`.

**Le vrai trafic, relevé le 27 décembre.** La nuit après la mise en ligne, les robots ont demandé 60 000 à 65 000 pages par heure. La petite machine de
Render en a servi **17 à 18 par seconde**, au maximum de son processeur, et la moitié des pages a mis 0,9 à 1,9 s. Ce sont des pages presque toujours jamais
ouvertes : la mémoire des pages n'y peut rien.

**Les robots à part** (en ligne depuis le 27 décembre, 9 h 44 en heure universelle). Même mélange qu'en ligne dans la machine bridée, l'ancienne et la nouvelle file côte à côte, 28 secondes après
8 de mise en route : 21 robots qui ne s'arrêtent jamais, 8,7 pages par seconde demandées par des robots sans nom, une personne et Google.

| Attente de la moitié ; des 5 % les moins bien servis | Une seule file | Robots à part |
|---|---:|---:|
| Une personne | 2,0 s ; 2,5 s | **0,2 s ; 0,4 s** |
| Google | 2,1 s ; 2,3 s | **0,2 s ; 0,5 s** |
| Robots qui disent leur nom | 1,7 à 2,0 s ; 2,5 s | 1,6 à 1,7 s ; 2,3 s |
| Pages servies, en tout | 25 par seconde | 25 par seconde |

Ici, chaque page des robots sans nom vient d'une adresse différente : le cas le plus difficile, la file les prend pour des visiteurs. Venus de quatre adresses, ils
sont reconnus au bout d'une demi-minute, et une personne attend 0,14 s au lieu de 1,5 s. **La limite :** si les robots sans nom demandaient à eux seuls plus que ce
que la machine peut préparer, les visiteurs attendraient de nouveau.

**Si chaque visiteur arrive par sa propre connexion**, au lieu de passer par celles de l'hébergeur, le nouveau site donne les
mêmes temps. L'ancien manque 53 contrôles sur 58.

**Comment lire ces nombres.** La machine d'essai est louée : sa vitesse change de 20 à 35 % d'une heure à l'autre. Dans la
même matinée, la petite machine a ouvert de 9 à 12 fiches nouvelles par seconde. Ce sont donc les écarts entre colonnes,
mesurées l'une après l'autre, qui comptent.

Travail du processeur par fiche jamais ouverte, sur un ordinateur à quatre cœurs : 24 millièmes de seconde pour une société,
contre 31 à 32 avant. **À dire franchement :** pour une boutique, c'est un peu plus qu'avant, 20 contre 17. Sa page contient
davantage : la preuve de chaque contact, les conditions de vente, le vendeur.

Ouvrir un million de fiches une première fois demande donc 23 à 31 heures à la petite machine, 8 à 10 à celle au-dessus.
Google les étale sur des semaines, et ralentit de lui-même quand un site répond lentement ou en erreur
([Google](https://developers.google.com/crawling/docs/crawl-budget)).

### Avec dix millions de sociétés en base

Ordinateur à quatre cœurs, pages jamais ouvertes puis déjà ouvertes, en millièmes de seconde.

| Page | Première fois | Ensuite | 20 visiteurs à la fois |
|---|---:|---:|---:|
| Accueil | 24 | 18 | 189 |
| Fiche d'une société publiée | 27 | 6 | 45 |
| Fiche sans autre donnée que l'identité | 27 | 5 | 47 |
| Boutique | 25 | 5 | 55 |
| Rayon, département | 17 à 27 | 19 à 29 | 247 à 414 |
| Commune | 11 | 10 | 157 |
| Recherche par numéro, par nom exact | 10, 140 | 10, 133 | 136, 912 |
| Société inconnue (introuvable) | 12 | 14 | 119 |

Relevés complets, avant et après : [performances](releves/apres-performances.json), [charge](releves/apres-charge.json),
[petite machine](releves/petite-machine.json).

### Avec de vraies grandes villes

Dans la première base d'essai, les sociétés étaient réparties également entre les villes. Dans la vraie, une sur dix est à
Paris, et c'est là que votre site tombait en erreur jusqu'au 26 décembre. Mesures refaites avec Paris, Marseille et Nice à leur taille, en remettant la
base et le site à froid avant chaque page. Comme chez vous, la base coupe à douze secondes ([relevé](releves/grandes-villes.json)).

| Page, première ouverture | Site avant le correctif | Site en ligne, avec `0a3ea98` | Nouvelle version |
|---|---:|---:|---:|
| Annuaire, « autre », Paris | **erreur 500**, 12,2 s | 0,3 s | 0,3 s |
| Le même, ville de Paris | **erreur 500**, 12,2 s | 0,5 s | 0,3 s |
| Annuaire, « autre », Bouches-du-Rhône | 5,8 s | 0,4 s | 0,3 s |
| Annuaire, restauration, Paris | 3,6 s | 0,3 s | 0,3 s |
| Trois fiches de sociétés, statistiques de la base absentes | **erreur 500**, 12,3 s | 1,4 à 1,9 s | 0,3 s |

« Statistiques absentes » : la base tient un résumé de ses tables pour choisir le chemin le plus court. Sans lui, ou quand il se
trompe de dix fois comme sur Paris, les fiches de ce premier site tombent aussi. On ne peut pas voir d'ici l'état de la vraie base ;
les deux programmes corrigés tiennent dans tous les états essayés.

Sur votre vraie base, plus lente, les grandes pages d'annuaire demandent 2 à 3,5 s à la première visite, et les fiches moins d'une
seconde ([DIAGNOSTIC.md](DIAGNOSTIC.md), 3.2).

## 2. La nuit

| | Durée | Mémoire |
|---|---:|---:|
| **Première publication**, 120 000 sociétés, petite machine | 3 min 11 s : 81 998 fiches lues, 29 383 publiées | 140 Mo |
| **Première publication**, 10 000 000 de sociétés, petite machine | 58 min 31 s : 1 241 534 fiches lues, 1 125 014 publiées | 356 Mo |
| La même, ordinateur à quatre cœurs | 34 min 17 s : 1 241 534 fiches lues, 1 125 014 publiées | 372 Mo |
| **Nuit ordinaire**, 10 000 000 de sociétés, petite machine | 2 min 34 s | 357 Mo |

**Sur la vraie base**, le 26 décembre : 22 min 16 s pour la première publication (267 474 fiches lues, 80 776 publiées), 208 Mo de mémoire.
L'annuaire y a pris 12 min 24 s, bien plus qu'ici : l'essai nettoyait sa base (`VACUUM`), la vraie ne l'avait jamais été. La nuit le
fait maintenant.

La nuit ordinaire, en détail : 20 000 fiches relues en 78 s, 296 727 listes de l'annuaire en 48 s, un plan de site de
1 137 748 adresses en 24 s.

Elle ne relit que ce qui a changé. Au départ, avant toute source nouvelle, la vraie base compte environ 255 000 fiches à
publier ou à écarter, plus une dizaine de milliers pour les décisions de justice reçues depuis : comptez un quart d'heure dans
la petite machine.

**La limite de douze secondes** de votre base aurait coupé ces calculs. Toutes les commandes la lèvent maintenant, pour elles
seules ; un essai le vérifie sur une base qui coupe, elle, au bout de vingt millièmes de seconde.

La **simulation** d'une règle, elle, garde tout en mémoire pour comparer : 2 Go et 16 minutes pour 1,2 million de fiches.
Elle se lance depuis votre ordinateur.

## 3. Les imports

Vrais programmes, faux fichiers aux colonnes et aux proportions des vrais.

| Source | Petite machine | Un lot : moitié, 95 % | Depuis un ordinateur éloigné (25 ms) | Place par ligne gardée |
|---|---:|---:|---:|---:|
| Sirene, sociétés | 8 130 lignes/s | 5 000 lignes : 0,9 s, 1,2 s | 11 283 lignes/s | 932 octets |
| Sirene, établissements | 6 045 lignes/s | 5 000 lignes : 0,7 s, 0,8 s | 6 154 lignes/s | 508 octets |
| Comptes publiés | 6 640 lignes/s | 2 000 lignes : 0,1 s, 0,5 s | 4 511 lignes/s | 556 octets |
| BODACC | 1 263 lignes/s | 500 lignes : 0,4 s, 0,5 s | 596 lignes/s | 1 700 octets |

Mémoire au plus haut dans la petite machine, fichiers lus compris : 383 Mo, et 360 Mo avec un fichier de deux millions de
lignes aux numéros répartis comme dans le vrai. Rejouer un fichier déjà passé prend deux fois moins de temps et n'écrit rien.

**Aux tailles réelles**, par le calcul :

| Fichier | Lignes (hypothèse) | Petite machine | Depuis votre ordinateur |
|---|---:|---:|---:|
| Sirene, sociétés | 29 millions, dont 13 gardées | 1 h | 42 min, 9 Go envoyés |
| Sirene, établissements | 36 millions | 1 h 40 | 1 h 37, 17 Go envoyés |
| BODACC, un an | 4,1 millions au plus | 55 min | 1 h 55 |
| BODACC, un jour | 16 400 | 15 s | 30 s |
| Comptes, un an | 820 000 | 2 min | 3 min |

Les 4,1 millions sont ceux de **toutes** les annonces légales de 2025
([DILA](https://www.dila.gouv.fr/IMG/pdf/fichepresse_boamp-bodacc-balo-joafe-infofinanciere_v3.pdf)) ; le BODACC seul en
comptait 3,4 millions en 2021. Pour Sirene, on suppose 1,2 ligne sautée pour une gardée.

Depuis votre ordinateur, il faut une connexion qui **envoie** au moins 30 Mbit/s : en dessous, c'est elle qui décide. Sur la
machine de Render, la mémoire et le temps suffisent, mais le fichier des établissements pèse 2,7 Go une fois compressé, et
Render n'indique pas combien de place il laisse à une tâche. **Lancez donc les deux gros fichiers depuis votre ordinateur.**
Les nouveautés de chaque jour passent sans peine dans la nuit.

**Erreurs par source.** Sur ces fichiers fabriqués : aucune ligne rejetée. Le vrai taux est inconnu, faute d'avoir pu
joindre les sources. Il s'affichera dans `npm run collecte:etat` et dans l'administration, page « Données ». Au-delà de 2 %
de lignes illisibles, un fichier est refusé en entier.

## 4. Le robot : compter en sites, pas en fiches

Un site se lit **une fois**, quel que soit le nombre de sociétés ou de magasins qui s'y rattachent. Ses conditions de vente
sont gardées une seule fois.

Par site, sur de faux sites au poids d'une page d'accueil française médiane (22 Ko de HTML une fois compressé) :

| | Première visite | Relecture |
|---|---:|---:|
| Pages demandées, dont utiles | 7,6, dont 6,4 | 7,6, dont 6,4 |
| Reçu | 251 Ko | 125 Ko |
| Temps d'attente, par politesse (3 s entre deux pages) | 19 s | 19 s |
| Travail de la petite machine | 0,95 s | 0,47 s |
| Place prise en base | 17 à 21 Ko | 3 à 7 Ko |

### Combien de sites par nuit

Avec les vraies attentes, dans la petite machine, pendant 90 minutes :

| Sites lus en même temps | Sites par nuit | Mémoire au plus haut | Sites gardés à jour |
|---|---:|---:|---:|
| 6, limité à 600 par nuit : réglage de départ | 600, et 1 500 au plus | 177 Mo | 48 000 |
| **12, `ROBOT_PAR_NUIT=2500` : conseillé** | 2 500, et 3 000 au plus | 178 Mo | 200 000 |
| 24, `ROBOT_PAR_NUIT=4500` | 4 500, et 5 000 au plus | 169 Mo | 360 000 |

504 faux sites lus deux fois, aucune visite perdue. Au-delà de 24, c'est le demi-processeur qui limite.

### Selon le nombre de sites

| Sites différents | Pages demandées | Reçu | Place en base | Nuits pour tout lire, réglage de départ | Nuits, réglage conseillé |
|---:|---:|---:|---:|---:|---:|
| 10 000 | 76 000 | 2,5 Go | 0,2 Go | 17 | 4 |
| 100 000 | 760 000 | 25 Go | 1,9 Go | 167 | 40 |
| 185 058 (connus aujourd'hui) | 1,4 million | 46 Go | 3,5 Go | 308 | 74 |
| 1 000 000 | 7,6 millions | 251 Go | 19 Go | 1 667 | 400 |

**Ce que cela veut dire.** Un contact s'efface de la fiche après 120 jours sans relecture. Le robot relit donc chaque site
utile tous les 26 à 35 jours, et passe d'abord par ceux dont un contact va s'effacer. Pour N sites à garder à jour, il faut
N ÷ 80 visites par nuit. Avec le réglage de départ, 48 000 sites au plus restent à jour. La page « Données » de
l'administration prévient quand le robot ne suit plus.

Pour un million de sites, une seule petite machine ne suffit pas : prenez-en une plus grosse pour cette tâche, ou plusieurs
passages par jour.

### Pages géantes ou piégées

Des pages dix fois plus lourdes que la normale, vingt-quatre sites à la fois : 362 Mo, aucune visite perdue. Une page
construite pour étouffer le robot est abandonnée en une à trois secondes, douze au plus ; il quitte le site à la deuxième.
La plus lourde des pages normales qu'il accepte, quatre mégaoctets de texte, lui en demande six.

## 5. Dix mille, cent mille, un million de fiches

Fiches **enrichies**, avec leurs hypothèses : 2,4 établissements, 2 exercices comptables et 1 annonce par société, deux
versions gardées. Le coût fixe des fichiers officiels (chapitre 3) est à part : il est le même pour une fiche ou un million.

| | 10 000 | 100 000 | 1 000 000 |
|---|---:|---:|---:|
| Première publication, petite machine | 30 s | 5 min | 50 min |
| Relire toutes les fiches, sans changement | 40 s | 7 min | 1 h 05 |
| Place en base | 0,1 à 0,2 Go | 1,1 à 1,7 Go | 11 à 17 Go |
| Plan de site | 1 fichier, 1 Mo | 3 fichiers, 11 Mo | 24 fichiers, 106 Mo |
| Google lit tout une fois : envoyé | 0,2 Go | 2 Go | 20 Go |
| Google lit tout une fois : travail, petite machine | 17 min | 2 h 50 | 28 h |
| Même travail, machine de 2 Go | 6 min | 1 h | 10 h |

## 6. Ce que cela coûte chez Render

Prix relevés le 26 décembre 2026 : [machines](https://render.com/pricing), [tâches planifiées](https://render.com/docs/cronjobs),
[trafic](https://render.com/docs/outbound-bandwidth).

| | Aujourd'hui | 100 000 fiches | 1 000 000 de fiches |
|---|---:|---:|---:|
| Le site | 7 $ | 25 $ pendant la montée | 25 $ |
| La nuit et le robot (au temps passé, 1 $ au moins par tâche) | 1 $ | 1 $ | 1 $ |
| Stockage des fiches (0,30 $ le Go) | — | 0,3 à 0,5 $ | 3,3 à 5,1 $ |
| Stockage des établissements Sirene, tous importés | — | jusqu'à 5,4 $ | jusqu'à 5,4 $ |
| Trafic, si Google lit tout une fois par mois (0,15 $ le Go au-delà du forfait) | — | 0,3 $ | 3 $ |
| Sources officielles | gratuites | gratuites | gratuites |

Par mois, en plus de la base elle-même, dont la formule ne change pas pour ces volumes. Ce que le robot télécharge n'est pas
facturé. Tous les sites connus une fois : moins d'un dollar.

## 7. Quand quelque chose tombe

Vingt visiteurs en permanence sur le site ([relevé](releves/panne-base.json)).

| Panne | Ce que voit le visiteur |
|---|---|
| Base coupée 12 secondes | Les fiches déjà lues s'ouvrent. Ailleurs : « indisponible, revenez dans deux minutes » (503), en 0,1 s |
| Base muette 30 secondes, sans raccrocher | Les fiches déjà lues s'ouvrent. Ailleurs, le même message après 5 à 20 s |
| Base lente | Tout s'ouvre, plus lentement |
| Retour de la base | Première page juste en 0,2 s après une coupure, 1,6 s après un silence, sans rien redémarrer |
| Pendant tout ce temps, le contrôle de l'hébergeur | Il reçoit « tout va bien » : redémarrer ferait perdre les fiches encore lisibles |
| Une source officielle absente | La nuit le note, passe à la suivante, et vous prévient |
| La nuit tuée net | La suivante part au plus tard un quart d'heure après, et place en dernier l'étape fautive |

L'ancien site, dans les mêmes pannes ([relevé](releves/avant-panne-base.json)) : erreur 500 partout ailleurs que sur les
fiches déjà lues, contrôle de l'hébergeur en échec, et encore 35 secondes d'erreurs après le retour d'une base muette.

Une page en erreur 500 passe pour cassée ; un 503 dit que la panne est passagère et donne l'heure du retour. Dans les deux cas
Google ralentit, et une panne qui dure finit par lui faire retirer la page.

## 8. Au téléphone

Mesures **de laboratoire** : téléphone moyen et réseau 4G lent, simulés par Lighthouse, trois passages par page.

| Page | Note, avant → après | Texte affiché (s) | Blocage par les scripts (ms) | Accessibilité |
|---|---:|---:|---:|---:|
| Accueil | 100 → 99 | 0,7 → 0,8 | 89 → 100 | 100 → 100 |
| Société avec des comptes | 100 → 100 | 1,2 → 1,2 | 68 → 70 | 96 → 100 |
| Société sans chiffres | 100 → 100 | 1,2 → 1,2 | 66 → 73 | 96 → 100 |
| Boutique | 100 → 100 | 0,9 → 1,1 | 69 → 73 | 96 → 100 |
| Rayon d'un département | 100 → 100 | 1,1 → 0,9 | 66 → 75 | 100 → 100 |
| Boutiques, recherche, dépôt, guides | non mesuré → 100 | 0,6 à 1,1 | 61 à 72 | 100 |

Aucun saut de page, sur aucune. En touchant les volets et les boutons sur un téléphone ralenti quatre fois : réponse en 32 à
56 millièmes de seconde pour la moitié, 72 au pire (Google demande moins de 200).

L'image principale est le texte lui-même : il s'affiche sans attendre un script. Accessibilité contrôlée à part, avec axe,
sur 34 pages publiques et 14 écrans d'administration, au téléphone et à l'ordinateur : aucun défaut.

**Données de vrais visiteurs :** non disponibles ici. Elles se lisent dans la Search Console, « Signaux Web essentiels »,
quand assez de monde passe sur le site.

## 9. Ce que ces chiffres ne disent pas

- Le vrai poids et la vraie lenteur des sites marchands : aucun n'a pu être visité.
- Le taux d'erreur des vraies sources, ni le nombre exact d'établissements gardés : la première simulation le dira.
- Le temps entre la machine et la base chez Render, compté ici à zéro.
- La vitesse à laquelle Google voudra lire. Il la décide seul.

## Refaire ces mesures

```bash
npm run mesure:charge -- --base=http://localhost:3000 --foule=100,600
```
```bash
npm run mesure:imports -- --societes=100000 --delai=25
```
```bash
npm run mesure:robot -- --sites=240 --parallele=12
```
```bash
npm run mesure:panne
```

Avec `--neuves`, une page sur deux n'a encore été ouverte par personne. Avec `--inconnus`, chaque visiteur arrive par sa
propre connexion.

La base de dix millions de sociétés, grandes villes comprises : `npm run essai:grand-stock`, 7,5 Go et 4 min 32 s. La petite machine a été obtenue en
bridant le programme par le système (cgroup Linux : 512 Mo, 50 % d'un processeur).
