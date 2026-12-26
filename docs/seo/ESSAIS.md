# Essais

Ce qui est vérifié, comment le relancer, et ce qui reste à confirmer sur les vraies sources.

## Tout relancer

| Commande | Ce qu'elle fait | Durée relevée |
|---|---|---|
| `npm test` | 56 fichiers, 533 essais ; chacun crée puis supprime sa base locale | 2 à 3 min selon la machine |
| `TRI_ESSAI=en-US npm test` | Les mêmes, avec un ordre alphabétique « naturel », comme celui de l'hébergeur | idem |
| `npm run demo` | Démonstration de bout en bout : 72 sociétés et 13 boutiques fictives passées par les vrais connecteurs et le robot ; 27 contrôles | 14 s |
| `npm run essai:cache` | Le vrai site, ses pages en mémoire : une société puis un site retirés, puis un redémarrage ; 24 contrôles | 12 s |
| `npm run essai:navigateur` | Premier visiteur, suivi d'une entreprise et 15 situations, au téléphone et à l'ordinateur ; 86 contrôles et les captures | 40 s |
| `npm run essai:vague` | Répétition de l'essai A/B/C/D avec des données Google inventées | 1 min 48 s |
| `npm run mesure:relever -- --navigateur` | 29 adresses, dont les cas réels, demandées comme un visiteur, Googlebot et l'outil d'inspection, puis relues dans un navigateur une fois les scripts passés : chacun reçoit-il la même page ? | 48 s |
| `npm run mesure:explorer` | Parcours de tout le site par les seuls liens HTML | 18 min pour 120 000 sociétés |
| `npm run mesure:panne` | La base coupée, puis muette, puis lente, avec 20 visiteurs sur le site | 2 min |
| `npm run mesure:charge` | Un robot pressé, une foule de 100 visiteurs ou plus (`--foule=100,600`), mille adresses inventées | 2 min |
| `npm run mesure:imports` | Les quatre gros imports, à froid puis rejoués, sur 100 000 sociétés fictives | 1 min 30 s |
| `npm run mesure:robot` | Le robot sur 400 faux sites, lus deux fois : pages, poids, travail, visites perdues | 2 min 50 s |
| `npm run mesure:comparer` | Deux versions du site sur les mêmes sociétés, phrase par phrase ([AVANT-APRES.md](AVANT-APRES.md)) | 7 min pour 7 447 fiches |
| `npm run essai:grand-stock` | Une base fictive de dix millions de sociétés, pour lancer dessus la nuit et le site ([CHARGE.md](CHARGE.md)) | 4 min 32 s |

Les essais ne prennent dans votre fichier `.env` que l'adresse de la base. `essai:cache`, `essai:navigateur` et
`mesure:panne` demandent un site construit (`npm run build`) ; ils le lancent et l'arrêtent eux-mêmes. `essai:vague`,
`mesure:relever` et `mesure:explorer` visent un site déjà lancé (`npm start`). Tous refusent une base qui n'est pas locale et nommée comme une
base d'essai.

## Les douze exigences bloquantes

| # | Exigence | Essais |
|---|---|---|
| 1 | Import interrompu, repris, rejoué deux fois | `bloquants` 1 ; `collecte` : reprise au bon endroit, coupure à l'octet près ; `demonstration` |
| 2 | Fichier coupé, colonne renommée, 429, source en panne, fichier vide, PDF illisible, changement de domaine | `bloquants` 2 et 3 ; `collecte` : refus avant toute écriture, délai demandé par la source, page manquante ; `rge`, `mediateurs` : liste trop courte ; `nuit` : une panne n'arrête pas les autres ; `robot-enregistrement` : site en panne, occupé |
| 3 | Homonymes, SIREN à zéro de tête, plusieurs établissements, franchise, place de marché, cession datée | `collecte` : zéros, établissements, successions ; `robot-extraction` : franchisés, nouvel exploitant ; `robot-enregistrement` : place de marché, cession, vendeur en doute ; `publication` : deux périodes, homonymes |
| 4 | Dépôt sans montant, vrai zéro, confidentialité partielle, exercice de 18 mois, social et consolidé, perte puis bénéfice, groupe insuffisant | `analyse-finances`, `bodacc-comptes`, `rne`, `publication` |
| 5 | Annonce rectifiée ou close, événement reçu dans le désordre, médiateur contradictoire, sanction incertaine | `bodacc-comptes` : rectificatif avant l'annonce, annulation, tous les ordres d'arrivée ; `decisions-humaines` : deux médiateurs, décision administrative ; `tendances-decisions` |
| 6 | Ancien APE puis NAF 2025, code qui change de sens, catégorie ambiguë | `naf-2025`, `referentiels`, `parcours` |
| 7 | Opposition ou retrait avec cache chaud, vieux flux rejoué, sauvegarde restaurée : rien ne reparaît | `bloquants` 4 ; `essai:cache`, redémarrage compris ; `memoire-pages` : effacer supprime, une page en préparation n'est pas gardée ; `reconstruction` : retrait, retour en arrière ; `collecte` : aucun vieux fichier ne la ramène ; `administration`, `pages-liees` |
| 8 | Robot face à une adresse interdite, une redirection, une consigne malveillante, un fichier énorme : refus propre, journal expurgé | `bloquants` 5 ; `robot-reseau` : adresses internes, adresses déguisées, document piégé ; `robot-extraction` : consigne cachée, page démesurée ou sans fin |
| 9 | Fiche sans avis ni bilan : le premier visiteur accède au service ; signalement et courrier préservés | `bloquants` 6 et 7 ; `essai:navigateur` |
| 10 | Parcours sans JavaScript d'un grand annuaire paginé | `annuaire-pages` : chaque fiche atteinte une fois et une seule ; `mesure:explorer` : 38 751 pages ouvertes, 29 382 fiches sur 29 382 |
| 11 | Plan de site : adresses uniques, canoniques, publiques et admissibles ; dépassement des limites | `plan` : contenu exact, coupure en nombre et en poids ; `demonstration` ; `npm run plan -- controler` |
| 12 | Captures téléphone et ordinateur : riche, confidentielle, sans litige, cessée, incertaine ; liens extérieurs contrôlés sans rien envoyer | `essai:navigateur` (dossier `captures/`, non versionné) |

**En plus, une treizième**, apprise sur le vrai site : la base de production coupe toute requête à douze secondes, et aucune base
locale ne le fait. `taches-sans-limite` tourne sur une base qui coupe à vingt millièmes de seconde : les commandes passent, le site
reste borné, la lecture seule tient. La démonstration complète a aussi été jouée sur une base qui coupe à trois millièmes.

Les surfaces publiques relues après chaque retrait : pages société et boutique, dossiers, PDF, API, recherche, annuaire,
plan de site, formulaires, page d'un dossier publié, textes « À ne pas confondre avec », citations par les autres fiches.

## Vrai, calculé, simulé

**Simulé.** Toutes les sociétés des essais sont fictives (SIREN commençant par `00`, noms « … EXEMPLE », sites en
`-exemple.fr`, courriels en `.invalid`). Les fichiers imitent le format décrit par chaque source. Les sites visités par le
robot sont servis sur la machine d'essai. Les relevés Google de `essai:vague` sont inventés et l'annoncent.

**Contrôlé sur une source publique réelle.** Le contrat de la Search Console (document officiel de Google, révision
du 16 décembre 2026) ; les noms de champs de l'ADEME et du registre national, dans des programmes publics qui les lisent.

**Mesuré sur nos propres données.** L'avant et l'après sur le même stock de 7 054 sociétés et 393 boutiques
([AVANT-APRES.md](AVANT-APRES.md)).

**Pas encore confirmé.** Les sites officiels français et les sites marchands ne sont pas joignables depuis la machine
d'essai. Avant d'ouvrir une source, faire son premier import avec `--simulation` et relire le rapport :

| Source | À confirmer |
|---|---|
| RappelConso | `distributeurs`, `gtin`, `numero_version`, date de fin de la procédure |
| Registre national (INPI) | colonnes des comptes simplifiés, textes de confidentialité, noms de domaine |
| Ratios financiers | `date_cloture_exercice`, `confidentiality` |
| SignalConso | noms des colonnes |
| Médiateurs | adresse du fichier (`MEDIATEURS_DATASET_URL`) |
| Sirene | commune et pays des sièges à l'étranger |
| Search Console | en-têtes français des fichiers exportés |
| Sites marchands | aucun vrai site visité : commencer par `npm run robot -- <domaine> --simulation` |

## Défauts trouvés par ces essais

Ils ont servi. Les plus sérieux, tous corrigés.

**Déjà présents dans la version en ligne :**

- la page publique d'un dossier affichait son lien privé (`fff4c76`) ;
- le script de transfert vers la production aurait effacé les dossiers des consommateurs (`0d327b3`) ;
- les relances et les contestations plantent au démarrage, faute de l'adresse du site (`6b351c8`) ;
- après une coupure de la base, le site restait en panne jusqu'à son redémarrage (`a55ae6a`) ; et quand elle se taisait
  sans raccrocher, une page pouvait ne jamais répondre (`5033820`) ;
- la base tombée, la sonde demandait à l'hébergeur de redémarrer le site : il y perdait les pages encore lisibles
  (`5033820`) ;
- six cents visiteurs à la fois remplissaient la mémoire de la petite machine, qui arrêtait le site (`42421c7`), ou le
  laissaient muet quarante-huit secondes devant le contrôle de l'hébergeur (`9efdd58`) ;
- le site fermait au bout de cinq secondes les connexions que Render garde et réutilise : d'après Render, une demande qui
  tombe à cet instant revient en erreur 502 (`9efdd58`) ;
- chaque fiche visitée s'écrivait sur le disque sans jamais en partir, et une page retirée en revenait (`6243ddc`) ;
- un réglage numérique laissé vide valait zéro (`6b351c8`) ;
- un récit d'exemple, laissé tel quel, devenait l'histoire du client (`6233525`) ;
- le lien de suivi promis par courriel ne partait jamais (`3de33dd`) ;
- « Suivre cette entreprise » n'envoyait jamais rien, et la fin d'un dépôt annonçait à tort que l'entreprise allait être
  prévenue (`tests/suivis.test.ts`, `tests/promesses.test.ts`) ;
- une adresse tapée « jean;dupont@… » était acceptée, et ses courriels, lien privé compris, partaient chez « dupont@… », un
  inconnu (`c457d5f`) ;
- chercher un nom parmi dix millions de sociétés prenait plus de quatre secondes, et vingt recherches à la fois
  arrêtaient le site (`2fefaf8`).

**Introduits par ce chantier, puis corrigés :**

- un site qui changeait de société gardait l'ancienne comme vendeur « vérifié » (`976c94d`) ;
- une sauvegarde restaurée, ou l'ancien site remis en place, ramenait les sociétés retirées depuis (`ef898dd`, `5097040`) ;
- au téléphone, le SIREN d'un vendeur au nom long sortait de l'écran (`efa8399`) ;
- une page de contact faite d'un seul formulaire passait pour vide ; un dépôt de comptes dont l'annonce tait l'exercice ne
  se voyait pas (`7a3a998`) ;
- une tâche arrêtée en route bloquait la suivante, parfois six heures (`238075f`, `2fefaf8`) ;
- sur dix millions de sociétés, la deuxième nuit manquait de mémoire (`2fefaf8`) ;
- une fiche retirée pouvait attendre son effacement derrière un million d'autres (`6f4cef1`) ;
- une page piégée occupait le robot cent secondes ou prenait toute sa mémoire (`d9f3047`) ;
- une base occupée un instant arrêtait la tournée du robot, ou lui faisait perdre des visites (`bbd1e04`, `4f5f918`,
  `91bcb5e`) ;
- une fiche jamais lue s'ouvrait moins vite que sur l'ancien site (`91bcb5e`) ;
- des gris trop pâles et des écrans d'administration sans zone principale (`a4b810d`).
