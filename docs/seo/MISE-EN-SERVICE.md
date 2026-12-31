# Mettre en service, pas à pas

Au 26 décembre 2026, quatre petits correctifs sont partis vers la production, avec votre accord : la fuite des liens privés, la
fermeture des anciens liens, les messages du formulaire et les erreurs des grandes villes (étape 1). Tout le reste attend votre décision, et chaque étape se défait.

Les commandes ont été répétées en local sur une copie de l'ancienne base, 120 053 sociétés fictives, **l'ancien site
allumé pendant toute la préparation**. Les durées indiquées viennent de cette répétition.

## Le chemin en une page

| Quand | Étape | Ce qui change pour le public |
|---|---|---|
| Tout de suite | 1. Les réparations urgentes : la fuite des liens privés, les erreurs des grandes villes, les courriels et les anciens liens, toutes faites | Des pages de Paris, Marseille et Nice s'ouvrent enfin ; une faille en moins |
| Avant le 5 janvier 2027 | 2. Garder le dernier fichier Sirene à deux codes d'activité | Rien |
| Fait le 26 décembre 2026 | 3. Préparer la base, l'ancien site en ligne | Rien |
| Ensuite | 4. Relire la simulation | Rien |
| Facultatif | 5. Préparer l'essai A/B/C/D ([PROTOCOLE.md](PROTOCOLE.md)) | Rien |
| Fait le 26 décembre 2026 | 6. Remplacer l'ancien site | Les nouvelles pages |
| Fait le même jour | 7. Dater les pages, brancher la nuit | Le plan de site est à jour |
| Une par semaine | 8. Ouvrir les sources, une par une | Des fiches se remplissent |
| Après lecture des chiffres | 9. Changer la règle, par paliers | De nouvelles fiches vont vers Google |

## Lancer une commande sur la vraie base

Depuis votre ordinateur, dans le dossier du projet. L'adresse de la base est demandée sans s'afficher. Sans « oui » de votre
part, la connexion est en lecture seule : la base refuse d'elle-même toute écriture.

```bash
bash scripts/sur-production.sh npm run publication -- etat
```

Votre base coupe toute requête au bout de douze secondes. Ces commandes lèvent cette limite, pour elles seules : certaines
durent des minutes. Le site garde la sienne.

Une seule fois, pour avoir les nouvelles commandes sur votre ordinateur :

```bash
git fetch origin && git checkout claude/amazing-bohr-voiras && npm ci
```

Tapez bien `npm ci`, pas `npm install` : le second modifie un fichier du projet, et git refuse ensuite de changer de branche.

Il faut Node 22 et `psql`, déjà nécessaires aux anciens scripts du projet. Les deux gros fichiers Sirene se lancent de votre
ordinateur, pas de Render : le plus lourd pèse 2,7 Go, et Render ne dit pas s'il y a la place. Comptez 2 h 30, avec une
connexion qui envoie au moins 30 Mbit/s. Coupé, l'import reprend où il en était.

> **N'utilisez plus `scripts/transferer-vers-production.sh`.** Il vidait `Entreprise` « en cascade », donc aussi les
> signalements, les avis et les justificatifs, alors qu'il affirmait le contraire. Il refuse maintenant une base déjà
> utilisée. Les registres se mettent à jour avec `npm run collecte:importer`, qui ne vide jamais rien.

## 1. Tout de suite : les réparations urgentes

### La fuite des liens privés

La page publique d'un dossier affichait le lien privé de son auteur. Avec ce lien, on lit tout le récit, on voit le nom des
pièces et on peut supprimer le dossier. Le correctif tient dans un fichier, `a9d08a3`. **Il est sur `main` depuis le
26 décembre 2026**, et Render met en ligne dès que `main` change.

**Les courriels repartent depuis le 26 décembre, 13 h 39 UTC.** L'envoi était éteint dans Render : le site répondait « envoyé » et
rangeait les messages sur son disque. `MAIL_ENABLED`, `SMTP_HOST` et `SMTP_PORT` ont été reposés avec votre accord. Un message d'essai est
arrivé en une seconde, dans la boîte de réception.

Trois messages du formulaire de contact se sont perdus avant cela, le 17 et le 23 décembre. L'adresse de ces personnes se lit encore
dans le journal de Render (cherchez `mail-outbox`), pendant trente jours.

**La boîte `contact@recours-france.fr` n'existe sans doute pas** : vous ne la voyez pas dans Hostinger. Or le site lui écrit les messages
du formulaire, et les visiteurs lui répondent.

- **Fait :** depuis le 26 décembre (`dfdb6ee`), les messages du formulaire arrivent à l'adresse posée dans `CONTACT_EMAIL`, sur Render. Le
  site ne la montre pas au visiteur. Si l'envoi échoue, la personne l'apprend et garde son texte.
- **À faire :** créer la boîte chez Hostinger. Sans elle, les réponses aux courriels du site se perdent. Mettez ensuite cette adresse dans
  `CONTACT_EMAIL`.

**Les neuf liens créés avant le correctif** ouvraient encore un dossier pour qui les aurait vus. Le correctif `5de91d4`, sur `main` depuis
le 26 décembre, les refuse sans rien écrire en base : la personne lit que son lien a été remplacé, et en demande un nouveau par courriel.
Essayé de bout en bout sur une copie de la version en ligne : ancien lien refusé partout, lien neuf reçu et ouvert.

### Les erreurs des grandes villes

**En ligne depuis le 26 décembre 2026, 13 h 18 UTC** (`0a3ea98`, trois fichiers). Vous n'avez rien à faire.

Le matin, 5 fiches de sociétés sur 60 et les plus grandes pages de l'annuaire (Paris, Marseille, Nice) répondaient par une erreur
au bout de douze secondes, à chaque visite. Google les prend pour des pages cassées. La cause est dans
[DIAGNOSTIC.md](DIAGNOSTIC.md), 3.2. Les neuf pages en erreur ont été relues juste après la mise en ligne : toutes s'ouvrent, les
fiches en moins d'une seconde, l'annuaire en 2 à 3,5 secondes à la première visite, puis aussitôt.

**Une limite :** sur les pages de département les plus peuplées, entre 20 et 46 sur 1 616, la liste des villes ne s'affiche pas.
La compter prend plus de trois secondes, et la page s'en passe plutôt que d'échouer. Les sociétés, elles, sont bien là. La nouvelle
version prépare ces listes la nuit : elle n'a pas ce défaut.

### Les tâches automatiques n'existent pas

`render.yaml` décrit trois tâches, mais Render ne suit pas ce fichier pour ce site : relevé le 26 décembre, **aucune n'a été créée**.
Aucun rappel ne part, et une contestation d'entreprise ne serait jamais traitée. Rien n'est perdu à ce jour : la base ne compte aucune
contestation, et 22 dossiers en tout.

Créez-les avec la nouvelle version, à l'étape 6. Avant leur premier vrai passage, regardez ce
qu'elles feraient, dans l'onglet « Shell » du site. Sans `--appliquer`, ces deux commandes n'envoient et n'écrivent rien :

```bash
npm run contestations
```
```bash
npm run relances
```

## 2. Avant le 5 janvier 2027 : le dernier fichier Sirene à deux codes

Le 1er janvier 2027, tous les codes d'activité changent (NAF 2025). Le dernier fichier qui porte l'ancien **et** le nouveau
code paraît ce jour-là ; il est remplacé entre le 5 et le 6. Ensuite, le passage de l'un à l'autre ne pourra plus être
appris. Téléchargez `StockUniteLegale` et `StockEtablissement` sur
[data.gouv.fr](https://www.data.gouv.fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret) et
gardez-les de côté (environ 3,6 Go). Les importer peut attendre l'étape 3.

## 3. Préparer la base, l'ancien site en ligne

L'ancien site continue de tourner : il ne voit pas les nouvelles tables. Vérifiez d'abord dans Render qu'une sauvegarde
récente existe (la base « Recours france », onglet « Recovery »).

**Le plus simple : la tâche de nuit s'en charge, dans Render.** `render-nuit.yaml` la décrit, sans toucher au site. Elle reprend les accès
du site : personne ne recopie de mot de passe. Elle coûte environ 1 $ par mois. À son premier passage, elle pose les index et les tables
(`scripts/preparer-base.sh`), puis prépare les fiches, l'annuaire et le plan de site. Ensuite, elle passe chaque nuit à 3 h 15 (heure
universelle). Répétée le 26 décembre dans un dossier neuf, sur 120 000 sociétés à l'ancien format : 4,6 secondes, et un second passage sans
rien à refaire. Sur la vraie base, comptez un quart d'heure.

**Fait le 26 décembre 2026**, avec votre accord. Dans Render, la tâche s'appelle `recours-compteurs-jn2p` (Render ajoute lui-même la fin du
nom), et le Blueprint `recours-france-nuit`. Il ne se met pas à jour tout seul : après un changement de `render-nuit.yaml`, relancez-le à la
main (« Manual Sync »). Index et tables posés en 12 secondes, sans effet sur le site.

| Premier passage sur la vraie base, 26 décembre 2026 | Relevé |
|---|--:|
| Fiches : 267 474 relues, 80 776 à proposer | 9 min 46 s |
| Annuaire : 7 367 listes, 1 632 à proposer | 12 min 24 s |
| Plan de site : 82 432 adresses, 5 fichiers | 4 s |
| Mémoire au plus haut | 208 Mo |
| Place prise en base | 0,35 Go |

**Comparé au plan de site en ligne** (82 433 adresses), adresse par adresse : boutiques, annuaire et pages fixes identiques ; une seule
société en moins. Sa page dit déjà « ne pas indexer », car son seul dossier n'est pas public : l'ancien plan la proposait par erreur.
Les dossiers, boutiques, décisions et comptes d'origine sont au même nombre avant et après.

L'annuaire a été lent ce jour-là parce que la table des sociétés n'avait jamais été nettoyée. La nuit le fait maintenant d'elle-même, avant de
compter. Le 27 décembre, l'annuaire a pris 3 min 25 s, dont environ trois minutes de ce premier nettoyage.

**Entre cette étape et l'étape 6, on ne redéploie pas l'ancien site**, et on ne change pas ses réglages dans Render. Sa commande de préparation
ne connaît pas les nouvelles tables : elle s'arrête sans rien effacer, l'ancien site reste en ligne, mais le déploiement échoue.

<details><summary>Les mêmes gestes à la main, depuis un ordinateur</summary>

1. Les deux index de `Boutique`, sans rien bloquer :

   ```bash
   bash scripts/sur-production.sh prisma/evolutions/2026-12-faits/monter-index.sql
   ```
2. Les nouvelles tables et colonnes. Rien d'existant n'est modifié, et la commande abandonne au bout de cinq secondes si
   une table est occupée (relancez-la) :

   ```bash
   bash scripts/sur-production.sh prisma/evolutions/2026-12-faits/monter.sql
   ```
3. Les fiches, l'annuaire et le plan de site, calculés sans être montrés :

   ```bash
   bash scripts/sur-production.sh npm run nuit -- --seulement=fiches,compteurs,plan
   ```
4. Le bilan :

   ```bash
   bash scripts/sur-production.sh npm run publication -- etat
   ```

</details>

**Ce que la répétition a donné** (26 décembre 2026, 120 053 sociétés et 5 045 boutiques) :

| Étape | Durée relevée |
|---|--:|
| Deux index de `Boutique` | 0,1 s |
| Tables et colonnes | 0,1 s |
| Fiches, annuaire et plan de site : 7 394 fiches relues, 2 745 adresses au plan | 5,3 s |
| Simulation de la nouvelle règle | 3,2 s |
| Construction du nouveau site (`npm ci`, puis `npm run build`) | 37 s |
| Mise à jour de la base par Render : « déjà à jour » | 1,4 s |
| Dater les pages | 0,6 s |
| Contrôle du plan de site : 100 pages ouvertes, aucun défaut | 2 s |

L'ancien site est resté allumé tout du long. 80 de ses pages ont été photographiées avant, pendant et après : 78 sont
restées identiques au caractère près. Les deux autres changent d'elles-mêmes (la liste « Boutiques signalées récemment »,
et la sonde de vie, qui compte les tables). Les durées à la taille de la vraie base sont dans [CHARGE.md](CHARGE.md).

## 4. Relire la simulation

Elle dit combien d'adresses entreraient dans Google, combien en sortiraient, lesquelles et pourquoi. Elle n'écrit rien.

```bash
bash scripts/sur-production.sh npm run publication -- simuler --regle=services --sortie=simulation.md
```

À regarder : les sorties immédiates et leurs motifs, les dix exemples de chaque motif, et la part de fiches au texte
presque identique.

## 5. Facultatif : l'essai

Pour savoir ce qui fait vraiment la différence, préparez l'essai **avant** de remplacer l'ancien site. Tout est dans
[PROTOCOLE.md](PROTOCOLE.md). Sans essai, passez directement à l'étape 6.

## 6. Remplacer l'ancien site

**Fait le 26 décembre 2026 à 20 h 05 (heure universelle)**, avec votre accord : fusion `8368a4d`. La base était déjà conforme, Render n'a rien eu à y
changer, et le site répondait à chaque contrôle fait pendant la construction.

| Contrôlé en ligne, juste après | Relevé |
|---|---|
| 61 adresses relues avant et après | mêmes réponses, mêmes consignes d'indexation ; le numéro inventé dit « introuvable » (404) au lieu d'« erreur » (500) |
| Page la plus lente du même relevé | 0,6 s, contre 12,4 s |
| Mémoire du site | 264 Mo au départ ; stable autour de 435 Mo le lendemain, 459 au plus haut, pour 512 permis |
| Plan de site, adresse par adresse | 82 432 : les mêmes, moins la société dont la page dit déjà « ne pas indexer » |
| Vrai navigateur, grand et petit écran | six pages, aucune erreur |
| Recherche, message de contact | bons ; le message est arrivé en une seconde |
| 34 pages de sociétés ayant un dossier public | aucun lien privé, aucune adresse personnelle |

### La première nuit, relevée le 27 décembre au matin

| Contrôlé, en lecture seule | Relevé |
|---|---|
| Tâche de nuit, 3 h 15 (heure universelle) | réussie en 4 min 14 s, contre 22 min 16 s la première fois |
| Plan de site | 82 432 adresses, 5 fichiers, comme la veille |
| Dossiers, dossiers publics, boutiques | même nombre avant et après |
| Arrêts du site | aucun. L'ancien avait été arrêté deux fois faute de mémoire dans ses deux dernières heures (18 h 29 et 19 h 25) |
| Erreurs du site | une demande mal formée d'un robot ; une seule réponse 502 |
| **Temps de réponse** | **0,03 s jusqu'à 21 h, puis 0,9 à 1,9 s pour la moitié des pages, toute la nuit** |

**Pourquoi c'est lent : les robots.** Depuis 22 h ils demandent 60 000 à 65 000 pages par heure, contre 15 000 à 20 000 avant. La petite machine en
prépare 17 à 18 par seconde : elle est au maximum sans arrêt, et tout le monde attend derrière eux. La base, elle, ne fait presque rien.

- Relevé de dix minutes, sur les noms que les robots se donnent : ClaudeBot (Anthropic) 4,4 pages par seconde, PerplexityBot 2,7, AhrefsBot 0,5, les
  deux de Meta 0,5, Amazon 0,3, GPTBot 0,2. Ensemble, la moitié du trafic. L'autre moitié ne porte aucun nom de robot connu.
- Près de la moitié des pages lues sont des **formulaires**, un par société et par motif, tous déjà « ne pas indexer ».
- Google, vérifié, lit une trentaine de pages par heure. Son rythme n'a pas baissé de façon visible, mais il attend 1 à 3 secondes par page, et il
  ralentit de lui-même quand un site traîne.

### Les robots passent après

**En ligne le 27 décembre à 9 h 44 (heure universelle)**, avec votre accord : fusion `db1faaa`. Deux changements :

1. **Une file à part pour les robots** (`src/lib/affluence.ts`, `src/lib/lecteurs.ts`). Deux pages à la fois pour eux ; les personnes et les moteurs de
   recherche passent devant. Une adresse qui demande plus de 60 pages dans une minute est traitée comme un robot, même sans nom : elle est comptée en
   mémoire, deux minutes au plus, jamais écrite. Personne n'est bloqué. Mesure dans [CHARGE.md](CHARGE.md), chapitre 1.
2. **`robots.txt` demande aux autres robots de laisser les formulaires**, et d'attendre deux secondes entre deux pages. Anthropic dit que
   ClaudeBot suit cette attente ([Anthropic](https://support.claude.com/en/articles/8896518)) ; pour les autres, rien n'est sûr.

| Relevé dans les minutes qui ont suivi | Avant | Après |
|---|---:|---:|
| Fiche lue comme un visiteur, moitié des essais | 2,3 s | 0,46 s |
| Pages servies par minute, tous lecteurs | 900 à 1 000 | 900 à 1 000 |
| Pages demandées par des robots, reconnues par la file | — | 87 % (79 % à leur nom, 8 % à leur allure) |
| Erreurs, robots renvoyés à plus tard | aucune | aucune, aucun |

Environ 0,25 s de ces temps est le trajet jusqu'à notre poste d'essai. Avant : sept lectures d'une même fiche ; après : 22 fiches jamais relues, en deux fois. **Les
formulaires sont encore demandés au même rythme** : un robot peut garder l'ancien `robots.txt` une journée ou plus.

**Adresses touchées par `robots.txt`**, calculées avant tout changement sur les 82 432 du plan de site : aucune fermée à Google, aucune fermée aux autres
robots. Sept moteurs (Google, Bing, Apple, DuckDuckGo, Qwant, Yandex, Seznam) gardent exactement les consignes d'aujourd'hui. Seuls les formulaires sont
fermés, et seulement aux autres robots : `/signaler/…`, et pour chaque fiche « signaler », « signaler une erreur », « suivre », « contester »,
« revendiquer ». Ils portent déjà « ne pas indexer » ; Google doit pouvoir les ouvrir pour le lire, c'est pourquoi rien ne change pour lui.

**À regarder les jours suivants** : le temps de réponse dans Render, et qui lit le site, dans les compteurs (`nom = 'lecteur'` : visiteur, moteur, robot,
presse). « Visiteur » veut dire « rien ne prouve que c'est un robot ». Si ce groupe reste à des milliers par heure, venus d'adresses toutes différentes, la file ne
les voit pas : il restera la machine au-dessus (25 $ par mois) ou un filtre devant le site. **Pour revenir en arrière** : `PAGES_ROBOTS=0`.

### Un jour après, relevé le 28 décembre au matin

| | Le 27, avant la correction | Le 28 au matin |
|---|---:|---:|
| Temps de réponse : la moitié des pages ; 95 % | 1,4 s ; 2,4 s | **0,03 s ; 0,26 s** |
| Pages demandées par heure | 57 000 | 28 000 |
| dont formulaires | 20 000 | 4 700 à 6 000 |
| Processeur, sur 0,5 permis | 0,50 | 0,22 |
| Mémoire | 438 Mo | 405 à 445 Mo |

La baisse a commencé vers midi, quand des robots ont relu `robots.txt`. Aucun robot renvoyé à plus tard, aucune erreur du programme, une seule réponse 502.
Tâche de nuit : réussie, 23,5 secondes de travail contre 4 minutes la veille, 82 432 adresses. **La machine au-dessus n'est pas nécessaire pour l'instant.**

**Google lit moins.** Environ 30 pages par heure jusqu'au 27 à 15 h, comme sur l'ancien site, et 6 à 12 depuis. Il n'a reçu aucune erreur depuis la mise en
ligne, et ses pages partent en 0,02 à 0,25 s. La cause n'est pas prouvée : il ralentit souvent après une période lente, avec retard.

**Et il lit surtout des pages que nous ne lui proposons pas.** Depuis la mise en ligne :

| Pages lues par Google | Nombre | dont proposées à Google |
|---|---:|---:|
| Annuaire, presque toujours une commune | 496 | 2 |
| Sociétés | 256 | 14 |
| Formulaires | 30 | 0 |
| Boutiques | 2 | 2 |

Ce sont des adresses qu'il connaît d'avant, et qui disent « ne pas indexer ». Le plan de site, lui, liste les 82 432 bonnes adresses, mais en quatorze jours de
journaux Google n'en a ouvert le sommaire qu'une fois, le 24 décembre, et aucun des cinq fichiers. Bing l'ouvre plusieurs fois par jour. **À faire par le
propriétaire** : le déclarer dans la Search Console (« Ce qui reste à votre main », plus bas). Cela fait connaître les adresses ; Google décide ensuite.

### Quatre jours après, relevé le 31 décembre à 7 h 25 UTC

| | Le 28 au matin | Le 31 au matin |
|---|---:|---:|
| Temps de réponse des fiches société, la moitié | 0,04 s | 0,03 s |
| Temps de réponse, 95 % des pages | 0,26 s | 0,18 s |
| Pages demandées par heure | 28 000 | 21 000 |
| Processeur, sur 0,5 permis | 0,22 | 0,17 |
| Mémoire, sur 537 Mo permis | 425 Mo | **468 Mo** |

**Google revient, et lit un peu mieux.** Il a ouvert `sitemap-index.xml` le 28 décembre à 9 h 48 UTC, une fois, mais toujours aucun des cinq fichiers qu'il annonce.

| Adresses lues par Google pour la première fois | Avant le 28 à 9 h 48 (38 h) | Depuis (69 h) |
|---|---:|---:|
| Toutes | 795 | 798 |
| Proposées à Google | 18, soit 2 % | **85, soit 11 %** |

Rythme : 11 pages par heure les 29 et 30, 22 dans la nuit du 31. Aucune erreur reçue. Rien ne prouve que l'ouverture du sommaire en soit la cause, et une page lue
n'est pas une page gardée : seule la Search Console le dira.

**Tâches.** Nuit : réussie les 29, 30 et 31 (24,9 s le 31, 82 433 adresses). Contestations : réussie les 28, 29 et 30.

**À surveiller : la mémoire.** Elle est montée de 43 Mo en trois jours, avec un palier les 29 et 30. Il reste 69 Mo. Si elle déborde, Render relance le site : une coupure
courte, sans perte de dossier. Deux remèdes, chacun sur accord : relancer le site, ou baisser `MEMOIRE_PAGES_MO` de 48 à 32.

**Vu aussi, sans gravité.**
- Le 28, de 12 h à 21 h, 5 % des fiches ont mis plus de 1,2 à 2,6 s, la moitié restant à 0,05 s. Cause non établie : ce compte mêle les personnes et les robots, que
  nous faisons attendre exprès. Rétabli seul dans la soirée.
- `/api/vue`, le compteur de visites, a refusé (400) jusqu'à 12 500 demandes en six heures le 28, 1 800 le 31. Nos pages envoient une demande correcte et aucun
  nom de boutique n'est refusé ; au moins une partie vient de robots déclarés. Rien n'est compté à tort.

### Ce qui n'a pas été essayé, et la suite

**Pas essayé en ligne** : un dépôt complet, qui aurait publié un faux dossier sur une vraie société. Le formulaire s'ouvre, sans plus.

**Réglages posés** : `REGLE_INDEXATION`, `OUVERTURE_FICHES`, `MEMOIRE_PAGES_MO`, `PAGES_A_LA_FOIS` et `SECRET_INTERNE`, directement sur le site ; la
tâche de nuit les reprend. **Après un changement sur le site, changez aussi la tâche** (`recours-compteurs-jn2p`).

**La tâche des contestations existe aussi**, créée le même jour avec votre accord : `recours-contestations-zs50`, chaque jour à 7 h 45 (heure
universelle), décrite par `render-contestations.yaml` (Blueprint `recours-france-contestations`, à relancer à la main après un changement ; il
lit la branche de travail, à passer sur `main` quand le fichier y sera). Répétée sur une base d'essai, avec deux contestations inventées :
celle au délai dépassé retire le dossier et prépare deux courriels, l'autre ne bouge pas, et un second passage ne refait rien.

**Reste à faire dans Render** : « Health Check Path » = `/api/vivant`, et la tâche `recours-relances`. Elle écrit aux consommateurs : à simuler
d'abord (`npm run relances`, sans « --appliquer »).

Le reste de cette étape décrit la marche suivie, pour mémoire.

Le site et la tâche de nuit doivent lire les mêmes réglages. `render.yaml` décrit pour cela un groupe commun,
`recours-reglages`, relié à toutes les tâches. **Render ne suit pas ce fichier pour ce site** (relevé le 26 décembre) : créez ce groupe
à la main (Environment Groups), puis les tâches `recours-relances` et `recours-contestations` telles que `render.yaml` les décrit (New,
Cron Job), et reliez-le au site et aux trois tâches ; `recours-compteurs` existe depuis l'étape 3. Les secrets se saisissent dans Render, jamais dans le dépôt. Sur le site, posez aussi « Health Check Path » =
`/api/vivant` : la case est vide, et Render ne vérifie donc pas qu'une nouvelle version répond avant de lui donner les visiteurs.

| Variable | Valeur au départ | À quoi elle sert |
|---|---|---|
| `APP_URL` | `https://recours-france.fr` | L'adresse mise dans les pages, le plan de site et les courriels |
| `SECRET_INTERNE` | tiré au hasard par Render, ou `openssl rand -hex 32` | La nuit efface les pages changées. Sans elle, elles se renouvellent seules sous six heures |
| `REGLE_INDEXATION` | `origine` | La règle du 30 septembre, inchangée |
| `OUVERTURE_FICHES` | `100` | Part des nouvelles fiches ouvertes, quand la règle changera |
| `COLLECTE_AUTO` | vide | Sources lues chaque nuit |
| `ROBOT_ACTIF` | vide | Visite des sites des professionnels |
| `ROBOT_CONTACT` | votre adresse de contact | Le robot dit qui il est |
| `ALERTE_EMAIL` et `SMTP_*` | les vôtres ; plusieurs adresses se séparent par une virgule | Sans elles, une nuit en échec ne prévient personne |
| `MEMOIRE_PAGES_MO` | `48`, ou `300` sur une machine de 2 Go | Fiches gardées prêtes à servir |
| `PAGES_A_LA_FOIS` | `12` | Pages préparées en même temps. Un jour de foule, les autres visiteurs patientent au lieu de faire tomber le site |
| `PAGES_ROBOTS` | `2`, déjà la valeur par défaut | En plus de celles-là, pages préparées en même temps pour les robots |

Puis fusionnez la branche dans `main` :

```bash
git checkout main && git pull && git merge --no-ff --no-edit claude/amazing-bohr-voiras
```
```bash
git push origin main
```

Render relance `prisma db push`, qui ne trouve plus rien à faire, puis bascule. Regardez ensuite : l'accueil, une société
connue, une boutique, un rayon de l'annuaire, un numéro inventé (il doit répondre « introuvable », plus « erreur »), et
déposez un dossier d'essai avec votre propre adresse : son lien privé doit vous arriver par courriel.

**Si vous fusionnez sans avoir fait l'étape 3**, le site démarre quand même (essayé) : toutes les pages répondent, et le plan
de site reste l'ancien. Mais les listes de l'annuaire et de l'accueil sont vides jusqu'à la première nuit. Lancez-la aussitôt,
avec la troisième commande de l'étape 3.

**Si vous faites surveiller le site par un service extérieur**, donnez-lui l'adresse `/api/sante`, pas `/api/vivant`. La
seconde ne sert qu'à Render, pour savoir s'il doit redémarrer le site : elle reste au vert une demi-heure pendant une panne de
la base, car redémarrer ferait perdre les pages encore lisibles.

## 7. Le même jour

Les pages ont toutes changé ce jour-là : elles le disent une fois, et une seule. **Inutile si le site est remplacé le 26 ou le 27 décembre** :
les fiches préparées portent déjà la date du 26.

```bash
bash scripts/sur-production.sh npm run publication -- mettre-en-service
```

**Fait :** la tâche de nuit suit maintenant `main`, et se reconstruit à chaque nouvelle version du site. Elle a tourné dans la nuit du 27, en 4 min 14 s.

## 8. Ouvrir les sources, une par une

Une source à la fois, une semaine entre deux. Toujours simuler d'abord : la commande lit tout, dit ce qui changerait, puis
annule. Répondez « oui » pour elle aussi, car elle écrit avant d'annuler.

```bash
bash scripts/sur-production.sh npm run collecte:importer -- bodacc --simulation
```

Sirene passe d'abord : tout le reste s'y rattache, et le fichier à deux codes disparaît le 5 janvier. Les suivantes sont dans
l'ordre du gain attendu pour les visiteurs ([MATRICE-CHAMPS.md](MATRICE-CHAMPS.md)) :

| Ordre | Source | Commande (après `npm run`) | Ce qu'il faut | Ce que gagne la fiche |
|--:|---|---|---|---|
| 1 | Fichiers Sirene complets | `collecte:importer -- sirene-unites`, puis `sirene-etablissements`, puis `sirene-successions` | rien | Noms, état, établissements, reprises, nouveaux codes |
| 2 | BODACC | `collecte:importer -- bodacc` | rien | Procédures collectives, cessions, dépôts de comptes |
| 3 | Sites des professionnels | `robot -- <domaine> --simulation`, puis la nuit | `ROBOT_ACTIF=oui`, `ROBOT_CONTACT` | Service client, conditions de vente, vendeur réel |
| 4 | Comptes publiés | `collecte:importer -- comptes-inpi` | rien | Chiffre d'affaires, résultat, tendance, comparaison |
| 5 | Anciens noms | `collecte:importer -- sirene-historique` | rien | La société dont la facture porte l'ancien nom |
| 6 | RGE | `collecte:importer -- rge` | rien | Qualifications des artisans, avec leurs dates |
| 7 | Médiateurs référencés | `collecte:importer -- mediateurs-cecmc` | rien | Le bon médiateur, confirmé |
| 8 | RappelConso | `collecte:importer -- rappelconso` | rien | Produits rappelés |
| 9 | Registre national (INPI) | `collecte:importer -- rne` | compte gratuit : `INPI_USERNAME`, `INPI_PASSWORD` | Capital, sites déclarés, comptes simplifiés |
| 10 | SignalConso, DGCCRF | `collecte:importer -- signalconso` | rien | Tendances d'un secteur, sanctions publiques |

Ensuite, Sirene au jour le jour (clé gratuite de l'Insee, `SIRENE_API_KEY`) évite d'attendre le fichier du mois.

Une fois une source vérifiée à la main, ajoutez son nom à `COLLECTE_AUTO` : la nuit s'en charge.

**Le robot doit suivre.** Un contact s'efface de la fiche après 120 jours sans relecture. Le réglage de départ, 600 sites
par nuit, en garde 48 000 à jour. Pour les 185 000 sites connus, posez sur la tâche de nuit `ROBOT_PAR_NUIT=2500` et
`ROBOT_PARALLELE=12` : 1 h 16 de travail par nuit, que la machine de 512 Mo tient sans peine ([CHARGE.md](CHARGE.md)).
Montez en deux ou trois semaines. La page « Données » de l'administration prévient quand il ne suit plus.

Les sites officiels n'étaient pas joignables depuis la machine d'essai. Au premier passage, une colonne au nom différent
fait **refuser** le fichier, sans rien toucher : le message dit laquelle.

## 9. Changer la règle, par paliers

La règle « services » propose à Google une fiche qui rend un service concret : contact vérifié, démarche, comptes
expliqués, procédure en cours. Elle s'ouvre par parts :

1. relire la simulation (étape 4) sur les données du moment ;
2. poser `OUVERTURE_FICHES=1`, puis `REGLE_INDEXATION=services`, sur le site **et** sur la nuit ;
3. laisser passer une nuit, puis lire `npm run publication -- etat` et la page **Mesure** de l'administration ;
4. monter à 5, 20, 50, puis 100, au rythme de [PROTOCOLE.md](PROTOCOLE.md).

Baisser `OUVERTURE_FICHES` arrête les entrées. Aucune fiche déjà proposée n'est retirée pour autant.

## Quand s'arrêter

| Ce qu'on voit | Ce qu'on fait |
|---|---|
| Une donnée privée visible, une société accusée à tort, une fiche retirée qui revient | **Tout arrêter.** `COLLECTE_AUTO` et `ROBOT_ACTIF` vides, puis retrait de la fiche dans l'administration |
| Une publication « bloquée » | La lire : `npm run publication -- voir <numéro>`. Rien n'a changé en ligne |
| Beaucoup de sorties d'un coup, un import refusé | Ne pas forcer. L'ancien état reste en ligne |
| Erreurs du site doublées, pages 1,5 fois plus lentes | Geler les ouvertures (`OUVERTURE_FICHES`), chercher la cause |
| Plus de 5 % des fiches déjà dans Google en sortent | Geler, puis lire les motifs dans l'administration |

La nuit bloque d'elle-même une publication qui ferait sortir trop de fiches (plus de 50, et plus de 5 %). Elle attend
votre accord.

## Revenir en arrière, fonction par fonction

Un réglage suffit presque toujours. Il s'applique au redémarrage du site, et à la nuit suivante pour les fiches.

| Pour couper | Réglage | Ce qui se passe |
|---|---|---|
| La nouvelle règle | `REGLE_INDEXATION=origine` | Retour à la règle du 30 septembre : les fiches entrées par la nouvelle en ressortent. Si elles sont nombreuses, la nuit attend votre accord |
| Les ouvertures | `OUVERTURE_FICHES=0` | Plus aucune entrée |
| La collecte | `COLLECTE_AUTO` vide | Plus aucune source lue. Les données restent |
| Le robot | `ROBOT_ACTIF` vide | Plus aucune visite. Un contact non revu s'efface au bout de 120 jours |
| Les pages 2, 3… de l'annuaire | `PAGES_SUIVANTES=non` | Seulement les premières pages |
| Les liens entre fiches | `LIENS_ENTRE_FICHES=non` | Bloc retiré |
| Les sélections de l'accueil | `SELECTIONS=non` | Bloc retiré |
| L'essai | `ESSAIS=non` | Toutes les fiches redeviennent complètes |
| Les comptages | `COMPTAGES=non` | Plus rien n'est compté |
| La mémoire des pages | `MEMOIRE_PAGES=non` | Retour à celle de Next, sur le disque |
| La file d'attente des jours de foule | `PAGES_A_LA_FOIS=0` | Toutes les pages commencent aussitôt, comme sur l'ancien site |
| La file à part des robots | `PAGES_ROBOTS=0` | Robots, visiteurs et moteurs attendent dans la même file |

**Une publication** se défait seule :

```bash
bash scripts/sur-production.sh npm run publication -- lister
```
```bash
bash scripts/sur-production.sh npm run publication -- annuler <numéro>
```

Les fiches reprennent leur version d'avant ; celles qui venaient d'entrer sortent de Google. Les données lues restent en
base, et une fiche retirée ne revient pas.

La nuit suivante ne refait pas ce que vous venez d'annuler. La cause corrigée, demandez-le :

```bash
bash scripts/sur-production.sh npm run publication -- initialiser
```

**Un plan de site** aussi, avec `npm run plan -- restaurer`.

## Remettre l'ancien site

À garder pour une panne qu'aucun réglage ne répare. Essayé sur la copie : 78 pages sur 80 sont redevenues identiques à celles
d'avant, les deux autres étant celles qui changent d'elles-mêmes.

1. **Les retraits d'abord.** L'ancien site ne connaît pas la table des retraits : sans cette commande, une fiche retirée
   reparaîtrait. Elle la supprime, à la manière de l'ancien site. Les dossiers des consommateurs restent.

   ```bash
   bash scripts/sur-production.sh prisma/evolutions/2026-12-faits/retraits-ancien-site.sql
   ```
2. **L'ancien programme, sans toucher à la base.** La fusion est la dernière ligne « Merge » de `main` :

   ```bash
   git checkout main && git pull && git log --merges --oneline -3
   ```
   ```bash
   git revert -m 1 --no-commit <numéro> && git checkout <numéro> -- prisma/schema.prisma
   ```
   ```bash
   git commit -m "Retour à l'ancien site" && git push origin main
   ```

Garder `prisma/schema.prisma` est essentiel : les nouvelles tables restent en place, et Render ne trouve rien à y changer.
Pour reprendre plus tard le nouveau site, `git revert --no-edit <numéro du retour>` rend exactement la même version.

**Le bouton « Rollback » de Render** n'est pas le bon chemin. Il remet l'ancien programme, dont la commande de préparation
voudrait supprimer les nouvelles tables. Essayée sur la copie, elle s'arrête d'elle-même sans rien effacer, et le retour
échouerait donc. La documentation de Render ne dit pas s'il la relance.

**Rendre aussi la base comme avant** n'est presque jamais utile : les nouvelles tables ne gênent pas l'ancien site.
`prisma/evolutions/2026-12-faits/descendre.sql` le fait en 0,1 s. Il efface tout ce que les nouvelles sources ont apporté,
après avoir appliqué les retraits et gardé une copie de ceux-ci et des décisions humaines dans le schéma `archives`.

## Avant de restaurer une sauvegarde de la base

Une sauvegarde ne connaît pas les retraits demandés depuis. Sans précaution, une personne effacée reparaît.

1. Depuis la base que l'on quitte, gardez la liste des retraits, hors du dossier du projet :

   ```bash
   bash scripts/sur-production.sh npm run retraits -- emporter ~/retraits.json
   ```
2. Restaurez la sauvegarde, sans rouvrir le site.
3. Reposez les retraits, puis supprimez le fichier :

   ```bash
   bash scripts/sur-production.sh npm run retraits -- reprendre ~/retraits.json
   ```

## Ce qui reste à votre main

- **La purge des données anciennes.** La page « Données personnelles » la promet et le README la demande chaque jour, mais
  aucune tâche Render ne la lance. Elle supprime : à vous de la programmer, après une simulation (`npm run purge`).
- **Les alertes.** `ALERTE_EMAIL` et les réglages `SMTP_*` sont à saisir dans Render sur chaque tâche : sans eux, une panne ne
  prévient personne. Render n'ajoute pas de lui-même un secret à un service qui existe déjà.
- **Le plan de site dans la Search Console.** Ouvrez [search.google.com/search-console](https://search.google.com/search-console), choisissez recours-france.fr,
  puis « Sitemaps ». Si `sitemap-index.xml` n'y est pas, tapez-le et validez ; s'il y est, regardez la date de dernière lecture. Une seule fois suffit.
- **L'accès à la Search Console**, en lecture seule, pour que la mesure commence.
- **La machine.** Inutile au 28 décembre : la petite n'est occupée qu'à moitié. Pendant la montée, une machine Render « Standard » (2 Go, un processeur) sera conseillée pour le site, avec
  `MEMOIRE_PAGES_MO=300` : elle ouvre presque trois fois plus de fiches nouvelles par seconde ([CHARGE.md](CHARGE.md)). La nuit, elle,
  tient dans la petite.
