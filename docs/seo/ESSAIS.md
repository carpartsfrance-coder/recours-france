# Essais

Ce qui est vérifié, comment le relancer, et ce qui reste à confirmer sur les vraies sources.

## Tout relancer

| Commande | Ce qu'elle fait | Durée relevée |
|---|---|---|
| `npm test` | 44 fichiers, 452 essais ; chacun crée puis supprime sa base locale | 1 min 46 s (5 processus) |
| `npm run demo` | Démonstration de bout en bout : 72 sociétés et 13 boutiques fictives passées par les vrais connecteurs et le robot ; 27 contrôles | 14 s |
| `npm run essai:cache` | Le vrai site, ses pages en mémoire : une société puis un site retirés, puis un redémarrage ; 22 contrôles | 12 s |
| `npm run essai:navigateur` | Premier visiteur et 12 situations, au téléphone et à l'ordinateur ; 58 contrôles et les captures | 22 s |
| `npm run essai:vague` | Répétition de l'essai A/B/C/D avec des données Google inventées | 1 min 48 s |
| `npm run mesure:explorer` | Parcours de tout le site par les seuls liens HTML | 18 min pour 120 000 sociétés |

`essai:cache` et `essai:navigateur` demandent un site construit (`npm run build`) ; ils le lancent, le redémarrent et
l'arrêtent eux-mêmes. `essai:vague` et `mesure:explorer` visent un site déjà lancé (`npm start`). Tous refusent une base qui
n'est pas locale et nommée comme une base d'essai.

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
| 8 | Robot face à une adresse interdite, une redirection, une consigne malveillante, un fichier énorme : refus propre, journal expurgé | `bloquants` 5 ; `robot-reseau` : adresses internes, adresses déguisées, document piégé ; `robot-extraction` : consigne cachée |
| 9 | Fiche sans avis ni bilan : le premier visiteur accède au service ; signalement et courrier préservés | `bloquants` 6 et 7 ; `essai:navigateur` |
| 10 | Parcours sans JavaScript d'un grand annuaire paginé | `annuaire-pages` : chaque fiche atteinte une fois et une seule ; `mesure:explorer` : 38 751 pages ouvertes, 29 382 fiches sur 29 382 |
| 11 | Plan de site : adresses uniques, canoniques, publiques et admissibles ; dépassement des limites | `plan` : contenu exact, coupure en nombre et en poids ; `demonstration` ; `npm run plan -- controler` |
| 12 | Captures téléphone et ordinateur : riche, confidentielle, sans litige, cessée, incertaine ; liens extérieurs contrôlés sans rien envoyer | `essai:navigateur` (dossier `captures/`, non versionné) |

Les surfaces publiques relues après chaque retrait : pages société et boutique, dossiers, PDF, API, recherche, annuaire,
plan de site, formulaires, page d'un dossier publié, textes « À ne pas confondre avec », citations par les autres fiches.

## Vrai, calculé, simulé

**Simulé.** Toutes les sociétés des essais sont fictives (SIREN commençant par `00`, noms « … EXEMPLE », sites en
`-exemple.fr`, courriels en `.invalid`). Les fichiers imitent le format décrit par chaque source. Les sites visités par le
robot sont servis sur la machine d'essai. Les relevés Google de `essai:vague` sont inventés et l'annoncent.

**Contrôlé sur une source publique réelle.** Le contrat de la Search Console (document officiel de Google, révision
du 16 décembre 2026) ; les noms de champs de l'ADEME et du registre national, dans des programmes publics qui les lisent.

**Mesuré sur nos propres données.** L'avant et l'après sur le même stock de 7 053 sociétés et 393 boutiques.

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

Ils ont servi. Les plus sérieux, tous corrigés :

- la page publique d'un dossier affichait son lien privé (`fff4c76`) ;
- un site qui changeait de société gardait l'ancienne comme vendeur « vérifié » (`976c94d`) ;
- une sauvegarde restaurée ramenait les sociétés retirées depuis (`ef898dd`) ;
- au téléphone, le SIREN d'un vendeur au nom long sortait de l'écran (`efa8399`) ;
- un récit d'exemple, laissé tel quel, devenait l'histoire du client (`6233525`) ;
- le lien de suivi promis par courriel ne partait jamais (`3de33dd`) ;
- après un redémarrage, une page retirée revenait depuis le disque, et le disque se remplissait sans fin.
