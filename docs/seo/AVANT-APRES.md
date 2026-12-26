# Avant et après

Les deux sites, lancés côte à côte sur la même machine, lisent **les mêmes sociétés** : 7 054 sociétés et 393 boutiques,
dont les cas réels du cahier des charges. Aucune source nouvelle n'a été ouverte entre les deux. On voit donc ce que change
le programme, pas ce qu'apporteront les données.

L'ancien site est celui qui était en ligne le 25 décembre (`886ba1c`) ; le correctif de la fuite, ajouté le 26, ne change rien
à ces chiffres. Le nouveau suit la règle « services ».

## Ce que les pages affirment

| Phrase inexacte | Avant | Après |
|---|---:|---:|
| « Aucun compte annuel au registre », alors que personne n'a cherché | 6 861 sociétés | 0 |
| « Fiche vérifiée le… », suivie du jour de la dernière visite | toutes, 7 447 | 0 |
| « Avis », dans le titre ou la page, sans un seul avis | toutes, 7 447 | 0 |
| « Analyse manuelle des mentions légales », qui n'a pas eu lieu | 393 boutiques | 0 |
| Titres identiques sur deux fiches | 10 | 0 |

## Ce qui est proposé à Google

| | Avant | Après |
|---|---:|---:|
| Sociétés proposées | 283 | 283 |
| Boutiques proposées | 194 | 146 |
| **Entrées** | | **0** |
| **Sorties** : mairies, écoles, administrations | | 44 |
| **Sorties** : sociétés civiles sans clientèle | | 4 |
| Adresse de référence (canonique) changée | | 0 |
| Réponse du serveur changée | | 0 |
| Sociétés au plan de site, mais refusées à Google par leur propre page | 2 | 0 |
| Plan de site : adresses | 911 | 866 |
| Plan de site : poids | 168 Ko | 95 Ko |

**Zéro entrée, et c'est normal.** La nouvelle règle propose une fiche quand elle rend un service : un contact vérifié, une
procédure expliquée, des comptes lisibles. Sans nouvelle source, aucune fiche n'en rend un de plus.

**Des 429 fiches gardées, 410 ne le sont que pour 180 jours.** 19 sociétés seulement rendent déjà un service, grâce à
leurs décisions de justice. Les autres ont ce délai pour être complétées. La collecte est donc la condition de tout le
reste.

**Votre vraie base est mieux lotie que l'inventaire d'essai.** Le 26 décembre, votre plan de site propose 11 628 sociétés, et 54
sur 55 lues au hasard le doivent à une décision de justice. Si elles ressemblent à celles de l'essai, la plupart resteront
proposées durablement, sans attendre une nouvelle source. La simulation le dira.

Avec des sources ouvertes, sur des bases **fictives** :

| Base d'essai | Proposées sans source | Proposées avec les sources | Dont celles qui rendent un service |
|---|---:|---:|---:|
| 120 053 sociétés, 5 045 boutiques | 2 257 | 29 382 | 28 378 |
| 10 000 000 de sociétés, 185 000 boutiques | non mesuré | 1 125 014 | 1 125 014 |

Ces deux lignes prouvent que la chaîne tient. Elles ne disent pas combien de vraies fiches entreront : seule la simulation
sur la vraie base le dira ([MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), étape 4).

## Les liens

Parcours complet depuis l'accueil, sans JavaScript.

| | Avant | Après |
|---|---:|---:|
| Sociétés à proposer, atteintes par un lien | 104 sur 285 | 283 sur 283 |
| Boutiques à proposer, atteintes par un lien | 40 sur 194 | 146 sur 146 |
| Orphelines parmi elles | 335 | 0 |
| Adresses du plan de site atteintes aussi par un lien | 577 sur 911 | 866 sur 866 |
| Clics depuis l'accueil, société : moitié, 95 %, au plus | 4, 5, 5 | 3, 4, 4 |
| Clics depuis l'accueil, boutique : moitié, 95 %, au plus | 2, 2, 2 | 3, 4, 4 |
| Numéro de page inventé, servi quand même en 200 | oui | jamais, 1 548 essayés |
| Ancienne adresse d'une société, toute première visite | renvoi temporaire, destination écrite deux fois | renvoi définitif, une seule destination |
| Même page pour un visiteur, Googlebot et l'outil d'inspection | 28 adresses sur 29 | 29 sur 29, et rien ne change après les scripts |
| Toutes les sociétés actives, atteintes par un lien | 2 581 sur 6 841 | 2 000 sur 6 841 |

La dernière ligne baisse, exprès : une fiche sans rien d'autre que son identité se trouve par la recherche, plus par
l'annuaire. Les liens vont aux fiches qui servent.

L'ancienne règle du plan de site retient 285 sociétés : les 283 proposées, et deux dont les seuls dossiers avaient été
rejetés ou retirés. Leur page disait « noindex », le plan disait le contraire.

## Le texte propre à chaque fiche

Mots qui n'appartiennent qu'à la fiche, une fois retirés l'habillage, les noms et les questions répétées.

| | Avant | Après |
|---|---:|---:|
| Société, moitié des fiches | 97 mots | 158 mots |
| Boutique, moitié des fiches | 50 mots | 24 mots |
| Sociétés proposées au texte presque identique à une autre | 21 | 0 |
| Boutiques proposées au texte presque identique à une autre | 0 | 12 |
| Les mêmes, en ignorant aussi les chiffres et les dates | 280 et 192 | 256 et 146 |

À lire sans détour : **sans nouvelle source, une boutique n'a presque rien à elle.** L'ancienne page remplissait ce vide de
phrases inexactes ; la nouvelle ne le remplit pas.

## La vitesse et la solidité

Ordinateur à quatre cœurs, sauf mention contraire. Les deux sites ont été mesurés l'un après l'autre.

| | Avant | Après |
|---|---:|---:|
| Première ouverture d'une société avec des comptes | 44 ms, 21 requêtes | 31 ms, 4 requêtes |
| Première ouverture d'une société connue par sa seule identité | 41 ms, 18 requêtes | 33 ms, 12 requêtes |
| Boutique déjà ouverte | 18 ms, 8 requêtes | 7 ms, aucune |
| Recherche parmi 120 000 sociétés | 1 846 ms | 24 ms |
| Poids médian d'une fiche société | 109 Ko | 75 Ko |
| Poids médian d'une fiche boutique | 112 Ko | 58 Ko |
| Société inconnue | **erreur 500**, 1,8 s | introuvable (404), 84 ms |
| Grandes villes, sur dix millions de sociétés : annuaire de Paris | **erreur 500**, 12,2 s | 0,3 s |
| Un robot qui ouvre 2 000 fiches jamais lues | 47 par seconde | 51 par seconde |
| 100 visiteurs à la fois | 148 pages par seconde | 218 pages par seconde |
| Les mêmes : attente des 5 % les moins bien servis | 1,3 s | 0,7 s |
| Place prise sur le disque par fiche visitée | 229 Ko, jamais effacés | aucune |
| **Petite machine de 512 Mo**, 600 visiteurs à la fois : contrôles de l'hébergeur manqués | 27 sur 34, il redémarre le site | aucun sur 32 |
| Les mêmes : attente au pire | 33 s | 13 s |
| Base coupée : une page jamais ouverte répond | **erreur 500** | « indisponible, revenez dans deux minutes » (503) |
| Base muette trente secondes : après son retour | encore 35 s d'erreurs 500 | aucune erreur, première page juste en 1,6 s |
| Pendant ces pannes, le contrôle de l'hébergeur | échoue : il redémarre le site | réussit |
| Au téléphone (Lighthouse) : vitesse ; accessibilité | 100 ; 96 à 100 | 99 à 100 ; 100 |
| Première ouverture d'une boutique | 20 ms | 28 ms |
| Page de commune relue, 20 à la fois | 60 ms | 249 ms |
| Accueil relu | 21 ms | 25 ms |

Les trois dernières lignes reculent. La page d'une boutique contient davantage : preuves des contacts, conditions de vente.
Celle d'une commune se lit maintenant dans la base à chaque visite : c'est ce qui fait disparaître aussitôt une société qui
se retire. L'accueil lit en plus ses sélections de fiches. Toutes les mesures, et celles sur dix millions de sociétés, sont
dans [CHARGE.md](CHARGE.md).

## La couverture des sources

Même inventaire : elle ne bouge pas tant qu'aucune source n'est ouverte. Le nouveau site sait quoi faire de chacune.

| Source | Sociétés de l'inventaire | En production, avant | Après ouverture |
|---|---:|---:|---|
| Annonces BODACC | 260 | 260 | connecteur prêt |
| Comptes | 193 | 191 | connecteur prêt |
| Décisions de justice | 20 | 20 le 30 septembre ; plus de 10 000 le 26 décembre, d'après le site | inchangé |
| Dossiers de consommateurs publiés | 6 | 6 | inchangé |
| Contacts vérifiés sur le site du vendeur | 0 | 0 | robot prêt |
| Qualifications RGE, rappels, médiateurs référencés, anciens noms | 0 | 0 | connecteurs prêts |

Ligne par ligne, avec le nombre de fiches améliorables : [MATRICE-CHAMPS.md](MATRICE-CHAMPS.md).

## Exemple 1 : Allopneus

> Le vrai site n'est pas joignable depuis la machine d'essai. J'ai servi une **réplique locale**, écrite d'après les faits du
> cahier des charges. La phrase sur le montage est la mienne, pas une citation des vraies conditions. À refaire sur le vrai
> site : `npm run robot -- allopneus.com --simulation`.

| | Avant | Après |
|---|---|---|
| Dépôt annoncé le 28 juin 2026 | « Comptes déposés : 0 », « Non déposé » | « 28 juin 2026, dépôt des comptes annuels, exercice non précisé par l'annonce » |
| Problèmes proposés | « Chantier abandonné » | « Je n'ai pas reçu mes pneus », « Le montage pose problème »… |
| Service client | « Non confirmé » | le formulaire du site, avec la date du relevé |
| Vendeur de la boutique | « à confirmer » | ALLOPNEUS, SIREN 327 125 878 : le site l'indique lui-même |
| Google | société et boutique : la première exclue, la seconde proposée sans contenu | la fiche de la boutique est proposée ; celle de la société y renvoie |

La chaîne complète :

| Source | Preuve | Valeur | Bloc | Décision |
|---|---|---|---|---|
| BODACC C n° 20260121 | annonce 801 | dépôt du 28 juin 2026 | Historique | fait affiché ; l'exercice, que l'annonce tait, n'est pas deviné |
| Conditions du 17 octobre 2026 (PDF) | page 1, article 1 : le SIREN du vendeur | ALLOPNEUS vend sur ce site | Vendeur | rendu : « Vendeur identifié » |
| Les mêmes conditions | la clause sur le montage | facturé par le centre partenaire | Comment agir | « Le montage pose problème » mène à celui qui a facturé |
| Page de contact | le formulaire et ses champs | l'adresse du formulaire | Comment agir | rendu : « Contact de réclamation vérifié » |
| Les deux services rendus | | | | **proposée à Google** |

## Exemple 2 : une petite entreprise sans chiffres publics

« Droguerie Exemple » est fictive. Aucun compte, aucune annonce, aucun avis.

| Source | Preuve | Valeur | Bloc | Décision |
|---|---|---|---|---|
| Fichier Sirene | « Unité légale » | société active, à Lyon | Identité | consultable, pas encore proposée : identité seule |
| Mentions légales du site | « immatriculée au RCS de Lyon sous le numéro 000 001 255 » | c'est bien le vendeur | Vendeur | rendu : « Vendeur identifié » |
| Page de contact | « Courriel : service.client@… », « Téléphone : … de 9h à 17h » | deux contacts et leurs horaires | Comment agir | rendu : « Contact de réclamation vérifié » |
| Conditions de vente | « Vous disposez d'un délai de 14 jours », « à la charge du client » | 14 jours, retour payant | Ses conditions | affiché avec la date de lecture |
| Les deux services rendus | | | | **proposée à Google, sans un seul chiffre** |

Une vraie petite entreprise du cahier des charges, Design Appart, n'a rien d'autre que son identité dans la base d'essai.
Sa page donne trois démarches, dit « Aucun dossier public… Cela ne dit rien de sa fiabilité », et n'invente rien. Elle
n'est pas proposée à Google tant que rien ne la complète.

Pour lire n'importe quelle fiche de cette façon : `npm run publication -- expliquer <SIREN ou site>`.

## D'où viennent ces chiffres

Relevés dans `docs/seo/releves/` : `comparaison.json` (toutes les fiches, phrase par phrase), `avant-graphe.json` et
`apres-graphe.json` (liens), `avant-pages.json` et `apres-pages.json` (29 pages de référence), `avant-performances.json`,
`apres-performances.json`, `avant-charge.json`, `apres-charge.json`, `petite-machine.json`, `avant-panne-base.json`,
`panne-base.json` et `grandes-villes.json`. L'outil de comparaison se relance : `npm run mesure:comparer`.

Ce qui n'est pas mesuré ici : les pages réellement indexées et les clics. Google ne lit pas la machine d'essai. Le suivi
après la mise en ligne est dans [PROTOCOLE.md](PROTOCOLE.md).
