# Diagnostic de la perte d'indexation

État au 26 décembre 2026, sur le code `886ba1c` (celui qui était en production le 25 ; le correctif de la fuite s'y est ajouté
le 26).

Chaque constat porte son niveau de certitude :

- **établi** : reproduit ici, avec un test contradictoire ;
- **probable** : cohérent avec le code et les dates, non reproductible sans accès à Google ;
- **réfuté** : hypothèse testée, et abandonnée ;
- **non vérifiable d'ici** : il manque un accès.

Les volumes de production cités viennent des commentaires et messages de commit du dépôt, ou des
relevés Search Console du propriétaire. Le 26 décembre, avec l'accord du propriétaire, le site en ligne a aussi été lu de
l'extérieur, comme un visiteur : son plan de site et 138 de ses pages. Ces relevés-là sont signalés « **lu en ligne** ».
Seule trace laissée : une visite de plus au compteur de 30 boutiques, que l'ancien site augmente à chaque lecture (voir 3.7).
Il n'y a toujours eu aucun accès à la base ni aux journaux de production.

## 1. En bref

Il n'y a pas une cause, mais une chute puis un blocage du retour.

1. **La chute commence avant tout changement de règle.** Le trafic passe d'environ 300 clics par jour à zéro
   entre le 12 et le 15 septembre. Le seul changement de règle d'indexation date du 30 septembre. *Établi pour
   les dates ; la raison de Google reste **probable** : beaucoup de fiches presque identiques.*
2. **Le 30 septembre, presque tout le catalogue passe en `noindex`.** Restent 280 fiches d'entreprise ce jour-là, 11 628 le
   26 décembre, sur 12 997 993. Toute page revisitée ensuite sort donc de l'index et ne peut plus y revenir. *Établi.*
3. **Des pages répondent par une erreur 500, à chaque visite :** les grandes villes, dont la lecture dépasse les douze
   secondes que la base s'accorde, et toute société absente de la base. *Établi, et lu en ligne le 26 décembre.*
4. **Les pages admises ne sont pas reliées.** Sur l'inventaire de test, 181 des 285 fiches éligibles et 154 des
   194 boutiques éligibles n'ont aucun lien qui y mène. *Établi.*
5. **Les fiches affirment des choses que nous n'avons jamais vérifiées** (« aucun compte annuel au registre »,
   « fiche vérifiée le… »). *Établi.*

## 2. Chronologie

| Date 2026 | Changement | Trace |
|---|---|---|
| 19 août | Import intégral (13 M de fiches), pages de regroupement, plan de site découpé | `0249548`, `a3356c7` |
| 21 août | Bascule sur recours-france.fr | `c9471cb` |
| 22 août | Fin de l'appel aux registres à chaque affichage, sauf pour une société inconnue | `25817b7` |
| 23 août | Boutiques ouvertes à l'indexation (114 617 domaines) | `4433077` |
| 24–25 août | Plan de site en erreur 500, puis 1 108 → 26 → 17 fichiers | `29ab9a6`, `f903915`, `b4e0c4b` |
| 28 août | Titres « Avis sur X » | `abbe580` |
| **3 sept. 09 h 33** | **Fiches réellement mises en cache** | `61815a9` |
| 12–15 sept. | Trafic à zéro (relevé du propriétaire) | aucun commit |
| **30 sept. 09 h 43** | **`noindex` sur presque tout le catalogue, plan de site 369 476 → 70 874 adresses** | `886ba1c` |
| 4 oct. | 299 341 indexées, 63 568 explorées non indexées (Search Console) | aucun commit |
| 5 oct. | 98 523 indexées, 264 371 explorées non indexées | aucun commit |
| 15–24 oct. | 4 374 indexées le 24 | aucun commit |
| 21 déc. | 2 496 indexées, 342 334 explorées non indexées, 57 873 noindex, 22 743 erreurs 5xx | aucun commit |

**Limites.** Aucun commit entre le 30 septembre et le 25 décembre. Un changement fait hors du dépôt (réglage
Render, base, tâche lancée à la main) ne laisse aucune trace ici : l'historique des déploiements Render et les
journaux du serveur sont nécessaires pour l'écarter.

## 3. Hypothèses, preuves et tests contradictoires

### 3.1 La règle du 30 septembre — établi, mais n'explique pas tout

`src/lib/indexation.ts:112` n'admet une fiche que si elle est active, hors société civile (6540, 6588) et droit
public (7xxx), **et** porte un signalement, une décision, un compte ou une annonce BODACC.

- *Preuve.* Relevé local : `atlas`, `capillum`, `ygonnin`, `design-appart` et `allopneus` répondent 200 avec
  `noindex, follow` (`src/app/entreprises/[slug]/page.tsx:225`).
- *Test contradictoire.* `darty-grand-est` et `cdiscount`, qui ont un compte en base, restent indexables avec le
  même code. C'est donc bien l'absence de contenu en base, et non un trait de l'entreprise, qui décide.
- *Ce que cela n'explique pas.* Le 5 octobre, environ 200 000 adresses passent d'un coup en « explorée,
  actuellement non indexée ». C'est un choix de Google, distinct du statut « exclue par noindex », qui ne compte
  que 57 873 adresses le 21 décembre. La chute de trafic est aussi antérieure à la règle.
- *Conséquence.* Même si Google voulait reprendre ces pages, il lirait `noindex` à sa prochaine visite.

`ygonnin` et `design-appart` : le cahier des charges les relève admissibles en direct. Avec les seules données
publiques importées, le code local les met en `noindex`. L'écart vient donc du contenu de la base de production
(un compte ou une annonce présents là-bas). *Non vérifiable d'ici.*

### 3.2 Les erreurs 5xx — établi

`src/lib/fiche.ts:19` interroge le registre public pendant l'affichage quand le SIREN est absent de la base. Depuis
le 3 septembre la page est mise en cache, et Next interdit cet appel :
`Page changed from static to dynamic at runtime`. Résultat : 500, toujours.

| Même adresse, même registre (simulé) | Avant le 3 sept. (`61815a9^`) | Depuis (`886ba1c`) |
|---|---:|---:|
| Société connue du registre, absente de la base | 200 | **500** |
| Identifiant inconnu partout | 404 | **500** |

D'où viennent ces adresses : la recherche publique (`src/app/entreprises/page.tsx`, étape 2 de `collecter`) ajoute
des sociétés trouvées dans le registre mais absentes de la base, et chacune devient un lien vers une page 500. Une
société cessée, non importée, tombe dans ce cas.

**La seconde cause : les grandes villes.** *Lu en ligne* le 26 décembre, et reproduit ici sur dix millions de sociétés.

| Pages du plan de site lues | Répondent | Erreur 500 |
|---|---:|---:|
| Sociétés, tirées au hasard | 55 | **5** : quatre à Paris, une à Marseille |
| Annuaire par département : 24 au hasard, plus 8 de Paris et des Bouches-du-Rhône | 28 | **4** : « autre » à Paris, à Marseille et à Nice, banque à Paris |
| Annuaire par secteur | 16 | 0 |
| Boutiques, tirées au hasard | 30 | 0 |

Chaque erreur arrive au bout de 12,2 à 12,6 secondes, et revient à chaque visite. Deux lectures en sont la cause :

- *Fiche d'une société* : pour montrer des « entreprises voisines », la page demande huit sociétés de la même ville. Prisma
  ajoute à cette demande un tri que personne n'a écrit (`ORDER BY id`). La base lit alors toutes les sociétés du secteur dans
  la ville, puis les trie. Le correctif du 3 septembre (`2957ea1`) avait retiré le tri alphabétique ; il ne pouvait pas voir
  l'autre, et le diagnostic d'alors rejouait une requête écrite à la main, sans tri.
- *Page de l'annuaire* : la liste des communes se regroupe par nom, qu'aucun index ne contient. À Paris, la base ouvre une à
  une les 358 646 sociétés du secteur « autre ».

Un correctif séparé (`0a3ea98`, trois fichiers) est en ligne depuis le 26 décembre, 13 h 18 UTC. Essai sur dix millions de
sociétés, base à froid :

| Page | Avant | Avec le correctif |
|---|---:|---:|
| Annuaire, « autre », Paris | **erreur 500**, 12,2 s | 0,3 s |
| Annuaire, « autre », ville de Paris | **erreur 500**, 12,2 s | 0,5 s |
| Annuaire, « autre », Bouches-du-Rhône | 5,8 s | 0,4 s |
| Trois fiches de sociétés, deux à Paris et une à Marseille, statistiques de la base absentes | **erreur 500**, 12,3 s | 1,4 à 1,9 s |

*Lu en ligne* juste après, première visite de chaque page ([relevé](releves/grandes-villes.json)) :

| Les neuf pages en erreur le matin | Avant | Après |
|---|---:|---:|
| Cinq fiches de sociétés | **erreur 500**, 12,2 à 12,6 s | 0,4 à 0,8 s |
| Annuaire, banque, Paris | **erreur 500**, 12,3 s | 2,2 s |
| Annuaire, « autre » : Paris, Marseille, Nice | **erreur 500**, 12,3 à 12,6 s | 3,3 à 3,4 s, sans la liste des villes |

La vraie base est donc plus lente que l'essai : pour compter les villes, elle met deux à trois secondes dès 35 000 sociétés. Au-delà
de 55 000 environ, la lecture est coupée à trois secondes et la page s'affiche sans cette liste. 20 pages de département sur 1 616
dépassent 57 000 sociétés, 46 en dépassent 38 000. Avant, une page de 34 837 sociétés prenait déjà 11,1 secondes : ces pages-là
étaient donc très probablement en erreur, et n'ont rien perdu. *Probable* : la base doit ouvrir chaque société au lieu de lire le seul
index ; cela se verrait avec un accès à la base.

Les 22 743 erreurs du 21 décembre étaient déjà 22 650 le 30 septembre (`886ba1c`) : l'essentiel vient d'avant, quand le plan
de site proposait encore 369 476 adresses, dont toutes les pages de villes. *Probable* : ce sont surtout ces deux lectures.

Autre source *probable* : plan de site en erreur du 24 au 25 août (`29ab9a6`).

Quatre autres sont *possibles*. Les trois premières se reproduisent en essai avec le code en ligne ; rien ne dit d'ici
qu'elles sont arrivées en production :

| Situation | Ce que fait le site en ligne |
|---|---|
| La base s'interrompt, même quelques secondes | 500 sur toute page qui n'est pas en cache. La sonde de l'hébergeur échoue aussi : il redémarre le site |
| Une foule ou un robot pressé, sur la machine de 512 Mo | La sonde attend jusqu'à 48 secondes, contre 5 permises. Une fois, la mémoire pleine a arrêté le site |
| Chaque fiche visitée laisse 229 Ko sur le disque | La place manque un jour. L'hébergeur remplace alors la machine ; il ne publie pas la limite |
| L'hébergeur réutilise une connexion que le site ferme au bout de cinq secondes | 502, d'après la documentation de Render et de Next. Non observé ici |

L'onglet « Events » du site, dans Render, montre les redémarrages et leur date : c'est le premier endroit où regarder.

### 3.3 Titres et `noindex` placés trop tard dans la page — réfuté

Next peut envoyer les balises après le début de la page. Test : 810 demandes, seules puis par 24, sous l'identité
de Googlebot, sur six modèles dynamiques. Titre, canonique et robots toujours dans le `<head>`. Aucune différence
avec l'outil d'inspection. L'écart « test en direct / index » ne vient pas de là.

### 3.4 Des pages éligibles sans aucun lien — établi

Parcours **complet** des liens depuis l'accueil, sans JavaScript, sur 7 053 fiches (3 584 pages ouvertes) :

| | Attendues | Atteintes par un lien | Orphelines |
|---|---:|---:|---:|
| Entreprises actives | 6 841 | 2 581 (37,7 %) | 4 260 |
| Entreprises éligibles à l'index | 285 | 104 (36,5 %) | 181 |
| Boutiques éligibles à l'index | 194 | 40 (20,6 %) | 154 |

L'annuaire s'arrête à 60 liens par secteur, 80 par département, 120 par commune, sans page suivante. La liste des
boutiques s'arrête à 40. L'accueil ne donne aucun lien vers une fiche.

### 3.5 « Zéro dépôt » et autres faux constats — établi

Seul `synchroniserEntreprise` remplit les annonces et les comptes, une société à la fois, et cette tâche n'est pas
planifiée (`render.yaml`). D'où 260 fiches avec BODACC et 191 avec un compte, sur 13 millions. Pour les autres, la
page écrit « Aucun compte annuel au registre » et « Non déposé » : elle prend une absence de recherche pour un fait.
*Lu en ligne* : 54 fiches sur 55 l'écrivent, et toutes portent « vérifiée le… ».

Suivi d'un SIREN, Allopneus (327125878) : le dépôt du 28 juin 2026 existe au BODACC (C 20260121 n° 801) → jamais
demandé, `syncBodacc` vide → aucune ligne en base → la page affiche « 0 » et « Non déposé » → la règle du
30 septembre la met en `noindex`. La jointure, le filtre d'année et le cache ne sont pas en cause : **la donnée n'a
jamais été collectée**.

*Fréquence.* Sur l'inventaire de référence, 100 % des fiches sans `syncBodacc` portent cette affirmation. En
production cela concerne toutes les fiches sauf environ 260.

### 3.6 Motifs de chantier chez un vendeur de pneus — établi

`src/lib/refonte.ts:310` et `src/lib/tunnel-refonte.ts:163` classent comme prestation tout code commençant par
45.2 **ou 45.3**. Or 45.32Z est le commerce de détail d'équipements automobiles.

### 3.7 « Boutiques signalées récemment » sans signalement — établi

`src/app/boutiques/page.tsx:34` trie par `majLe`. Cette date change à **chaque visite**, car la page boutique
incrémente un compteur (`src/app/boutiques/[slug]/page.tsx:136`). La liste montre donc les quarante dernières
boutiques visitées, souvent par un robot, y compris les sites de communes et de lycées venus d'OpenStreetMap et
Wikidata.

Même défaut sur les fiches : `src/app/api/vue/route.ts:33` change `majLe`, qui sert ensuite de « fiche vérifiée le »
(`page.tsx:469`) et de `lastmod` dans le plan de site. Une simple visite y devient une fausse mise à jour.

### 3.8 Faille connue sur le cache des pages — établi pour la version, non vérifiable pour l'exploitation

Next 16.3.1 est concerné par des failles publiées, dont GHSA-mcj8-r9mp-w47p et GHSA-4jqv-mc3x-m676 : une page en
cache peut être remplacée durablement. Rien n'indique que cela s'est produit. Corrigé par le passage en 16.4.6.

### 3.9 Une ancienne adresse donne deux fois sa destination, à la première visite — établi

Quand le nom d'une société change, son ancienne adresse doit renvoyer vers la nouvelle. À la toute première visite,
l'en-tête `Location` part en double (Next 16, avant comme après la mise à jour). Un navigateur s'en sort. Un programme qui
colle les deux valeurs demande une adresse qui n'existe pas et reçoit une 404 : `fetch` de Node le fait. Comment Google
réagit n'est pas documenté. La redirection était aussi « temporaire » (307) ; elle est maintenant permanente (308).

### 3.10 Autres défauts relevés

| Défaut | Où | Certitude |
|---|---|---|
| Ancien slug redirigé en 307 (temporaire) au lieu d'une redirection permanente | `entreprises/[slug]/page.tsx` | établi |
| `?page=2` et `?page=9999` renvoient la première page, en 200 | annuaire, dossiers | établi |
| Sous-page `/dossiers` indexable, sans canonique | `entreprises/[slug]/dossiers` | établi |
| Recherche : combinaisons infinies de paramètres, indexables, sans canonique | `/entreprises?…` | établi |
| Accueil et `/boutiques` sans canonique | | établi |
| Un médiateur déduit du seul secteur | `lib/mediation.ts` | établi |
| Comptes sociaux et consolidés écrasés l'un par l'autre (unicité par exercice) | `prisma/schema.prisma` | établi |
| Toute annonce « collective » marque la société en procédure, sans suite ni clôture | `lib/sources/bodacc.ts` | établi |
| Partitions du plan de site décalées à chaque ajout ; `/sitemap/13.xml` appartenait au plan en 17 fichiers | `app/sitemap.ts` | établi |
| Données structurées non échappées | `components/donnees-structurees.tsx` | établi |
| Recherche : 1,9 s en médiane sur 120 000 fiches locales | relevé des performances | établi |

## 4. Inventaire par famille de pages

| Famille | Volume en production (source : commits) | Règle d'exclusion | Où | Depuis |
|---|---:|---|---|---|
| Entreprises | 12 997 993, dont 280 admises le 30 septembre et 11 628 le 26 décembre | active, hors 6540/6588/7xxx, un contenu propre | `indexation.ts:112` | 30 sept. |
| Boutiques | 185 058, dont 69 149 admises | rattachée ou signalée, vue depuis moins de 3 ans | `indexation.ts:192` | 30 sept. |
| Annuaire, communes | 216 910 | toutes exclues | `[commune]/page.tsx:78` | 30 sept. |
| Annuaire, secteurs et départements | 1 632 | aucune | | |
| Établissements | pas de page propre | | | |
| Guides | une dizaine | aucune | | |
| Signalements | pas de page propre ; liste sous `/dossiers` | aucune | | |
| Espaces privés | | `noindex` + `robots.txt` | `robots.ts` | 17 août |

**De 280 à 11 628.** *Lu en ligne* : le plan de site du 26 décembre propose 82 433 adresses, dont 11 628 sociétés, 69 149
boutiques et 1 632 pages d'annuaire. Sur 55 sociétés lues, 54 doivent leur place à une décision de justice. Votre base a donc
reçu, depuis le 30 septembre, des milliers de décisions que ce dépôt ne montre pas. C'est une bonne nouvelle : la nouvelle
règle garde durablement une fiche qui explique une décision.

## 5. Cas réels rejoués

Base locale : identité publique seulement, sans les montants réels. Relevé : [avant-pages.json](releves/avant-pages.json).

| Cas | Constat reproduit | Cause |
|---|---|---|
| `atlas`, `capillum` | 200, `noindex` | 3.1 : aucun contenu en base. L'exclusion vient d'une absence de collecte, pas d'un défaut de l'entreprise |
| `ygonnin`, `design-appart` | 200, `noindex` ici | l'état en direct dépend du contenu de production |
| `ass-corps-prefect-…` | 200 si présente en base, **500** si absente | 3.2 |
| `/annuaire/autre/62-pas-de-calais/guines` | 200, `noindex` | 30 septembre ; l'ancien 5xx est antérieur (requête trop longue, probable) |
| `allopneus` | zéro dépôt, motifs de chantier, date fausse, `noindex` | 3.5, 3.6, 3.7, 3.1 |
| `fnac-darty` | zéro initial conservé | un seul compte possible par exercice : social et consolidé s'écrasent |
| `darty-grand-est`, `cdiscount` | dépôts conservés, indexables | à préserver |
| `/boutiques` | 40 liens, dont des communes et des lycées | 3.7 |
| Marseille, Aix, Aubagne | 120 liens au plus, pas de page suivante | 3.4 |

## 6. Mesures de départ

Même machine, même inventaire, avant toute correction :

- [avant-pages.json](releves/avant-pages.json) : 29 adresses, trois identités ;
- [avant-graphe.json](releves/avant-graphe.json) : parcours complet des liens ;
- [avant-performances.json](releves/avant-performances.json) : temps, requêtes SQL, poids (repris le 26 décembre, le premier
  compteur de requêtes comptait trop) ;
- [avant-charge.json](releves/avant-charge.json) : passage d'un robot, foule, adresses inventées.

Une fiche demandait une vingtaine de requêtes SQL à son premier affichage. Une société inconnue répondait par une erreur 500,
en deux secondes. Une recherche en prenait autant.

## 7. Ce qui manque pour aller plus loin

| Donnée | Ce qu'elle trancherait | Comment la fournir |
|---|---|---|
| Export Search Console, pages et couverture | parcours de chaque adresse entre le 4 et le 5 octobre | `npm run mesure:importer-gsc -- <fichier.csv>` |
| Journaux du serveur, août à décembre | passages réels de Googlebot, vraies erreurs 5xx | fichier de journaux Render |
| Historique des déploiements Render | changement hors dépôt en octobre | capture ou export |
| Redémarrages du site, onglet « Events » de Render | part des pannes dans les 22 743 erreurs 5xx | capture |
| Base de production en lecture seule | contenu réel de `ygonnin` et `design-appart` | requêtes bornées |
