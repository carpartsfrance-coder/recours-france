# Journal des travaux SEO et données

Pour reprendre le travail : lire ce fichier, puis [LIVRAISON.md](LIVRAISON.md) et [DIAGNOSTIC.md](DIAGNOSTIC.md). Le
cahier des charges est la référence ; les cases ci-dessous suivent son ordre.

## Règles à ne pas oublier

- Rien en production, aucun `push` sans l'accord du propriétaire. Branche de travail `claude/amazing-bohr-voiras`, envoyée sur
  GitHub le 26 décembre 2026 avec son accord.
- Aucune collecte massive en direct. Les connecteurs se testent sur des exemples locaux.
- Les outils d'essai refusent toute base qui n'est pas locale et nommée comme telle (`scripts/essais/base-locale.ts`).
- Sociétés fictives : SIREN commençant par `00`.

## Étapes

- [x] Environnement isolé, version de référence construite, inventaire figé, mesures de départ
- [x] Diagnostic ([DIAGNOSTIC.md](DIAGNOSTIC.md))
- [x] P0, partie commune : pannes en 503, SIREN inconnu en 404, retraits, connexions perdues
- [x] P0, partie visible : libellés, médiateur, boutiques (avec la recomposition des pages)
- [x] Modèle de faits, migration additive, retour arrière (`prisma/evolutions/2026-12-faits/`)
- [x] P1 : imports Sirene, BODACC, INPI (`npm run collecte:importer -- <source> <fichier>`)
- [x] P1 : analyses financières et parcours de réclamation (`src/lib/analyse`, `src/lib/parcours`)
- [x] P1 : robot des sites (`npm run robot -- <domaine> --simulation`)
- [x] P1 : décision de publication, versions, simulation, plan de site (`npm run publication`, `npm run plan`)
- [x] Pages entreprise et boutique recomposées à partir de la version publiée
- [x] Annuaire paginé, accueil, liens entre fiches, graphe des liens (`npm run mesure:graphe`)
- [x] Chaîne de la nuit : collecte, robot, fiches, cache, courriels de suivi, compteurs, plan de site (`npm run nuit`)
- [x] P2 : autres sources (médiateurs, RGE, RappelConso, registre national, SignalConso, DGCCRF, anciens noms, NAF 2025)
- [x] Matrice des champs : source, rythme, couverture, place à l'écran ([MATRICE-CHAMPS.md](MATRICE-CHAMPS.md), `npm run mesure:champs`)
- [x] P2 : administration : vérifications, atelier d'une fiche, données et publication (`/admin/verifications`, `/admin/fiches`, `/admin/donnees`)
- [x] P2 : mesure d'impact : groupes A/B/C/D, relevés Google, comptages, tableau de bord ([PROTOCOLE.md](PROTOCOLE.md), `/admin/mesure`)
- [x] Essais bloquants, démonstration de bout en bout, cache chaud, parcours et captures dans un vrai navigateur ([ESSAIS.md](ESSAIS.md))
- [x] Mesures de charge, coût par lot, extrapolation ([CHARGE.md](CHARGE.md))
- [x] Livraison ([LIVRAISON.md](LIVRAISON.md), [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md))
- [x] Deux promesses du site : « Suivre cette entreprise » envoie ses courriels, l'alerte à l'entreprise n'est plus annoncée

Le développement est terminé et la branche est sur GitHub. Avec l'accord du propriétaire, le correctif de la fuite
(`a9d08a3`), et lui seul, est sur `main` depuis le 26 décembre 2026 à 12 h 05 UTC. La suite lui appartient : finir l'étape 1
de [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md) (essai de courriel, liens déjà vus, `APP_URL`), puis les suivantes dans l'ordre.

**En attente de sa décision** : le second correctif, `0a3ea98`, pour les erreurs 500 des grandes villes sur le site en ligne. Il
part de `a9d08a3`, tient dans trois fichiers et se pose sur `main` par simple avance (`git push origin 0a3ea98:main`). La branche
de travail le contient déjà, sans effet sur elle. Son accord du 26 décembre ne portait que sur le premier : redemander avant tout
envoi vers `main`.

**À réunir aussi, avec son accord** : le travail sur les deux promesses est sur la branche `claude/elegant-turing-h06zpx`. Elle part de
la branche de travail et la contient. Sans cette réunion, l'étape 6 mettrait en ligne un site sans les courriels de suivi, et qui
annonce encore l'alerte à l'entreprise.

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
| 25 déc. | Un rappel de produit reste affiché dans tous les groupes de l'essai | c'est une question de sécurité |
| 25 déc. | Une décision DGCCRF ne paraît qu'après lecture par une personne ; SignalConso reste national et anonyme | une erreur de nom accuserait une société à tort |
| 25 déc. | Un ancien nom est gardé dix ans, et compte cinq ans pour proposer la fiche à Google | au-delà, plus aucune facture ne se conteste |
| 25 déc. | Une holding n'est ni une banque, ni un prestataire | son code d'activité la rangeait chez les banques |
| 25 déc. | L'ancien code NAF n'est jamais deviné après janvier 2027 | la table de passage s'apprend du dernier stock à double codification |
| 25 déc. | Une décision humaine n'est défaite ni par le robot ni par un import ; si la source change vraiment, la question revient | c'est la demande du cahier des charges |
| 25 déc. | Un masque vaut sur la société, ses sites, la recherche et les courriers | sinon la donnée retirée d'une page reparaît sur l'autre |
| 25 déc. | Une page gardée ne sert plus au-delà de vingt-quatre heures (`expireTime`) | une fiche peu lue montrait à Google l'état de la visite précédente |
| 25 déc. | Une ville absente n'exclut pas une fiche qui rend service | bien des vendeurs en ligne ont leur siège à l'étranger |
| 25 déc. | Un fichier complet plus ancien que celui en place est refusé (`--forcer` pour passer outre) | un rejeu ne doit pas ramener des fermetures annulées |
| 25 déc. | Un essai ne change aucune date de fiche, et tous ses groupes sont refaits le même jour | sinon Google reviendrait plus vite dans un groupe que dans l'autre |
| 25 déc. | `ESSAIS=non` suffit à rendre les pages complètes ; le retirer remet les groupes | un réglage oublié se répare seul à la nuit suivante |
| 25 déc. | Les pages reçoivent la date de mise en ligne une seule fois (`publication mettre-en-service`) | ce jour-là, elles ont vraiment toutes changé |
| 26 déc. | L'écart entre deux groupes est corrigé de leur point de départ (relevé J0) | le tirage ne peut pas équilibrer ce que Google n'a pas encore dit ; précision presque doublée |
| 26 déc. | Une page ne cite jamais le jour du calcul | elle semblerait modifiée chaque nuit (`tests/stabilite.test.ts`) |
| 26 déc. | Une page qui nomme une société se refait quand cette société change ou se retire | l'ancien nom, ou un nom retiré, restait sur les pages des autres |
| 26 déc. | Une fiche n'entre sur Google que par une publication | sinon une fiche composée à la volée se proposait sans passer par les contrôles |
| 26 déc. | Seules les conditions de vente en vigueur, lues depuis moins de 180 jours, sont citées ; un contact s'efface après 120 jours sans relecture | une règle périmée tromperait plus qu'elle n'aide |
| 26 déc. | Un site qui nomme une autre société n'a plus de vendeur affiché, tant que rien ne tranche | ni l'ancien (« Vérifié » à tort), ni le nouveau (sans preuve) |
| 26 déc. | Les contacts d'un site seulement supposé ne sont pas donnés à la société | un client écrirait à la mauvaise entreprise |
| 26 déc. | La référence d'un dossier est publique et n'ouvre rien ; le lien privé ne se montre qu'à son auteur et part par courriel | la page publique affichait ce lien (`a9d08a3`, à mettre en ligne en premier) |
| 26 déc. | Une seule règle pour l'adresse d'un visiteur, à l'écran, au serveur et à l'envoi (`src/lib/courriel.ts`) | « jean;dupont@… » écrivait à « dupont@… » : un inconnu recevait le lien privé |
| 26 déc. | `npm run liens-prives` compte aussi les adresses mal écrites, à regarder avant de rallumer les rappels | le site en ligne les accepte encore, et un rappel porte le lien privé |
| 26 déc. | `nodemailer` 7 → 11.4, qui apporte ses types (`@types/nodemailer` retiré) | vingt failles publiées ; commit séparé (`7a11a2d`), réversible seul |
| 26 déc. | « Suivre cette entreprise » tient sa promesse, par la tâche de nuit : un courriel par personne et par jour, 50 par nuit (`SUIVIS_PAR_NUIT`) | choix du propriétaire. L'offre gratuite du service d'envoi s'arrête à 100 courriels par jour, et les autres messages du site y puisent aussi |
| 26 déc. | La page « Suivre » juge sur ce qui est vraiment parti, pas sur les réglages, et dit quand rien ne part | un réglage peut être posé et la nuit ne pas tourner |
| 26 déc. | Le lien d'arrêt n'efface rien à lui seul : c'est la page, une fois affichée, qui presse son bouton | les messageries ouvrent les liens pour les contrôler, et « en un clic » doit rester vrai |
| 26 déc. | Pas de courriel de confirmation quand on demande un suivi | il partirait vers n'importe quelle adresse, à la commande de n'importe qui |
| 26 déc. | L'alerte à l'entreprise quitte tous les écrans ; rien n'est effacé en base | choix du propriétaire. La page d'aide disait déjà le contraire, et les règles publiées par le service d'envoi (MailerSend) excluent les adresses relevées sur des sites |
| 26 déc. | Le récit part vide, avec un exemple grisé | un exemple laissé tel quel devenait l'histoire du client, jusque dans le récapitulatif |
| 26 déc. | Les pages prêtes sont gardées en mémoire, comprimées et en nombre limité, plus sur le disque (`memoire-pages.js`) | 180 Ko par fiche sans ménage ; et une page effacée revenait au redémarrage |
| 26 déc. | Avant de restaurer une sauvegarde : `npm run retraits -- emporter`, puis `reprendre` | une sauvegarde ignore les retraits demandés depuis |
| 26 déc. | Un réglage laissé vide vaut sa valeur par défaut, jamais zéro ; une ouverture illisible ferme | un champ vide dans Render coupait une fonction sans le dire |
| 26 déc. | Toute requête du site est bornée des deux côtés, base et connexion | une base qui se tait sans raccrocher bloquait le site jusqu'à son redémarrage |
| 26 déc. | Une commande lancée sur la vraie base est en lecture seule, sauf « oui » (`scripts/sur-production.sh`) | une faute de frappe ne doit rien effacer |
| 26 déc. | Revenir à l'ancien site se fait par `git revert`, en gardant `schema.prisma`, après avoir appliqué les retraits aux anciennes tables | sinon Render refuserait de démarrer, et les fiches retirées reparaîtraient |
| 26 déc. | Une tâche arrêtée rend sa place ; la nuit redit chaque minute qu'elle est vivante | un arrêt brutal bloquait la nuit suivante |
| 26 déc. | Les listes de l'annuaire se recalculent par paquets ; la simulation ne garde que des empreintes | la mémoire manquait à dix millions de sociétés |
| 26 déc. | Recherche : le nom exact d'abord, trois recherches larges à la fois, six secondes au plus | vingt recherches à la fois arrêtaient tout le site |
| 26 déc. | Les fiches retirées s'effacent du cache avant toutes les autres | elles pouvaient attendre derrière un million de pages |
| 26 déc. | Une publication annulée ne se refait pas toute seule la nuit suivante | l'annulation n'aurait tenu qu'un jour |
| 26 déc. | Les essais ignorent les réglages du fichier `.env` | un réglage de l'ordinateur faisait échouer la démonstration |
| 26 déc. | Une visite de site attend son tour en base, elle n'est jamais jetée ; un seul PDF ouvert à la fois | à trente sites à la fois, une visite sur douze était perdue |
| 26 déc. | Un contact à moins de quarante jours de sa péremption passe devant les sites jamais lus | il disparaissait de la fiche avant d'avoir été relu |
| 26 déc. | Le robot oublie chaque page sitôt lue, et abandonne celles de plus de 150 000 éléments ou de douze secondes de calcul | une page piégée l'occupait cent secondes, ou prenait toute la mémoire |
| 26 déc. | Le robot a trois minutes pour enregistrer une visite ; réglage conseillé : 2 500 sites par nuit, 12 à la fois | sous des pages très lourdes, neuf visites sur soixante étaient perdues ; et 600 par nuit ne gardent à jour que 48 000 sites |
| 26 déc. | Une fiche ouverte seule demande d'abord quelles tables parlent d'elle | trente questions, dont vingt sans réponse, pour une société connue par sa seule identité |
| 26 déc. | Une étape qui a tué la nuit passe en dernier la fois suivante | sans cela, plus aucune fiche n'aurait été publiée |
| 26 déc. | Si la base n'a répondu à personne depuis onze secondes (une heure dans une tâche), on renonce et l'on prend des connexions neuves | la bibliothèque attendait sans fin une réponse qui ne viendrait plus |
| 26 déc. | La sonde de l'hébergeur reste au vert pendant une panne de la base, une demi-heure au plus ; une surveillance extérieure regarde `/api/sante` | un redémarrage ferait perdre les pages encore lisibles, sans réparer la base |
| 26 déc. | Douze pages préparées à la fois, les autres attendent, trente secondes au plus (`PAGES_A_LA_FOIS`) | six cents visiteurs remplissaient la mémoire, et l'hébergeur tuait le site |
| 26 déc. | Avant de commencer une page, le site laisse entrer tous ceux qui frappent | Node n'ouvre qu'une fois entre deux pages : la foule attendait cinquante secondes dehors, où notre limite ne la voyait pas |
| 26 déc. | `npm start` garde ses connexions deux minutes ; en s'éteignant, le site ferme chacune dès sa réponse partie | Render les réutilise, et une connexion fermée au mauvais moment donne une erreur 502 ; sans l'extinction, changer de version prenait deux minutes |
| 26 déc. | Une redirection n'écrit sa destination qu'une fois (`src/lib/redirection.ts`) | Next l'écrit deux fois à la première visite, et c'est souvent la seule que fait un moteur sur une ancienne adresse |
| 26 déc. | Toute commande lève la limite de temps de la base (`scripts/base.ts`), le site garde la sienne | la base de production coupe à douze secondes ; en local rien ne coupe, et rien ne le montrait |
| 26 déc. | La base d'essai de dix millions de sociétés a de vraies grandes villes | des villes toutes égales cachaient les erreurs de Paris et de Marseille |
| 26 déc. | Prisma trie par `id` dès qu'on limite une liste : une lecture sur `Entreprise` nomme ses colonnes d'index, ou s'écrit en SQL | ce tri invisible faisait lire toute une ville pour en montrer huit sociétés |
| 26 déc. | L'administration ouvre sur les sociétés des derniers dossiers, retirées comprises dans la recherche | trier treize millions de fiches par date arrêtait la page |
| 26 déc. | La nuit, le robot, les imports et le site se mesurent dans une vraie machine de 512 Mo et un demi-processeur | c'est celle de l'hébergeur ; les chiffres d'un ordinateur de bureau ne prouvent rien |

## Ce qui a été vérifié

| Étape | Essais | Commande |
|---|---|---|
| Migration aller-retour, index sans blocage, anciennes demandes de suivi gardées | 3 | `npm test` |
| Imports, BODACC, comptes | 40 | idem |
| Analyses, parcours, référentiels, graphique | 35 | idem |
| Pannes, routes, disponibilité, réglages laissés vides | 17 | idem |
| Base muette, sonde de l'hébergeur, foule à l'entrée, extinction, redirection | 14 | idem |
| Robot : réseau, lecture, enregistrement | 81 | idem |
| Contacts et médiateur affichés | 3 | idem |
| Courriels envoyés pour de bon à un faux serveur local : chiffrement, mot de passe, adresses piégées, réglages | 9 | idem |
| Composition, décision, versions, simulation, conditions de vente, plan de site | 65 | idem |
| Une fiche ouverte seule dit la même chose que recomposée la nuit (retirer une des 26 tables lues fait échouer l'essai) | 2 | idem |
| Une fiche ne change que le jour annoncé (toute la vitrine, sur quatre ans) | 2 | idem |
| Annuaire, pages, liens, graphe, pages qui nomment une société | 37 | idem |
| Pages gardées en mémoire : place tenue, effacement, course | 7 | idem |
| Alerte de procédure collective | 6 | idem |
| Suivi d'une entreprise : ce qui part, une seule fois, plafond, pannes, arrêt en un clic (15 fautes volontaires, toutes repérées) | 17 | idem |
| Aucune phrase du site n'annonce un message à l'entreprise | 2 | idem |
| Chaîne de la nuit, relecture d'une seule société | 9 | idem |
| Médiateurs, RGE, RappelConso | 24 | idem |
| Registre national (faux registre local) | 21 | idem |
| SignalConso, DGCCRF | 6 | idem |
| NAF 2025, anciens noms, numéros en double | 12 | idem |
| Matrice des champs | 7 | idem |
| Décisions humaines, administration, masques | 35 | idem |
| Essai A/B/C/D, relevés Google, comptages, statistiques | 59 | idem |
| Vague complète à blanc, Google inventé : 1 000, 4 000 et 10 000 fiches | 18 contrôles chacune | `npm run essai:vague` ([rapport](releves/repetition-vague.md)) |
| Boutons de l'administration dans un vrai navigateur | 22 gestes | à la main, sur la démonstration |
| Essais bloquants du cahier des charges | 7 parcours complets | `npm test` ([ESSAIS.md](ESSAIS.md)) |
| Démonstration de bout en bout | 27 contrôles, 14 s | `npm run demo` |
| Page déjà en mémoire, société retirée, redémarrage, vrai serveur | 24 contrôles | `npm run essai:cache` |
| Premier visiteur, suivi d'une entreprise et 15 situations, téléphone et ordinateur | 86 contrôles | `npm run essai:navigateur` |
| Recherche : nom exact, site, faute de frappe, affluence, administration | 5 | `npm test` |
| Commandes sur une base qui coupe les requêtes longues | 7, et la démonstration entière à trois millièmes de seconde | idem |
| Grandes villes : site en ligne, correctif et nouvelle version, base et site à froid | relevé | [grandes-villes.json](releves/grandes-villes.json) |
| Accessibilité (axe, WCAG A et AA), téléphone et ordinateur | 34 pages publiques, 14 écrans d'administration, aucun défaut | à la main |
| Vitesse au téléphone, stabilité, réponse aux gestes (Lighthouse) | 9 pages, avant et après | [CHARGE.md](CHARGE.md), chapitre 8 |
| Panne de la base sous 20 visiteurs : coupée, muette, lente | relevé | `npm run mesure:panne` |
| Nuit, simulation, recherche, retrait, plan de site et retour arrière sur dix millions de sociétés fictives | relevé | [CHARGE.md](CHARGE.md) |
| Site, nuit, première publication, imports et robot dans une machine de 512 Mo et un demi-processeur | relevé | idem |
| Mise en service, retour à l'ancien site, puis nouvelle mise en service, sur une copie de 120 053 sociétés | répétition complète | [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md) |
| Guide suivi à la lettre depuis une copie neuve : première réparation sur une base au format d'aujourd'hui, fusion, retour à l'ancien site, reprise | deux pièges corrigés (`npm install`, éditeur de texte ouvert par git) | [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md) |

Au 26 décembre : 56 fichiers d'essai, 533 essais, tous réussis en trois minutes au plus, dans l'ordre alphabétique d'une base
locale comme dans celui de l'hébergeur. Les 32 commandes livrées passent depuis une copie toute neuve du projet, et les deux du
suivi, ajoutées ensuite, aussi.

**Avant et après, sur le même stock** (7 054 sociétés et 393 boutiques, mêmes données, aucun nouvel import), en partant
de l'accueil et sans JavaScript ([avant](releves/avant-graphe.json), [après](releves/apres-graphe.json)). Le comparatif
complet est dans [AVANT-APRES.md](AVANT-APRES.md).

| | Avant | Après |
|---|---:|---:|
| Sociétés à proposer à Google, atteintes par un lien | 104 sur 285 (36,5 %) | 283 sur 283 (100 %) |
| Boutiques à proposer, atteintes | 40 sur 194 (20,6 %) | 146 sur 146 (100 %) |
| Adresses du plan de site atteintes aussi par un lien | 577 sur 911 | 866 sur 866 |
| Clics depuis l'accueil, société (moitié / 95 % / au plus) | 4 / 5 / 5 | 3 / 4 / 4 |
| Pages de liste en `noindex` | 518 sur 930 | 176 sur 594 |
| Numéros de page hors bornes servis en 200 | oui | aucun sur 1 548 essayés |

Les 48 boutiques en moins sont des sites de mairies, d'écoles ou de sociétés civiles : elles restent consultables. Sans
nouvelle donnée, 410 des 429 fiches proposées ne le restent que 180 jours, le temps d'être complétées : la collecte est
donc la condition de tout le reste.

Parcours complet du site d'essai par les seuls liens HTML, sans JavaScript (120 053 sociétés fictives, 18 minutes) :
38 751 pages ouvertes, aucun lien cassé ; 27 491 sociétés et 1 891 boutiques à proposer à Google, **toutes atteintes**,
la moitié en 3 clics, 95 % en 4, la plus lointaine en 5 ; 1 476 numéros de page hors bornes essayés, tous en 404 ;
30 405 adresses au plan de site, sans doublon, toutes atteintes aussi par un lien
([relevé](releves/apres-graphe-volume.json)).

Débits des imports, du robot et de la nuit, mémoire, place et coûts : [CHARGE.md](CHARGE.md).

## Le site en ligne, lu le 26 décembre

138 pages et le plan de site, comme un visiteur. Le détail est dans [DIAGNOSTIC.md](DIAGNOSTIC.md), 3.2 et 4.

- 82 433 adresses proposées à Google, dont **11 628 sociétés** (et non 280, chiffre du 30 septembre) : des milliers de décisions
  de justice sont arrivées depuis.
- 5 sociétés sur 60 et 4 pages d'annuaire sur 32 en erreur 500, à chaque visite : les grandes villes.
- 54 fiches sur 55 affirment « aucun compte annuel au registre », sans que personne ait cherché.

## Reste à signaler au propriétaire

- `npm audit --omit=dev` garde quatre alertes, toutes dans l'outil en ligne de commande de Prisma, corrigées seulement par sa
  version majeure 8 : à traiter à part.
- Avant le 5 janvier 2027 : archiver le dernier stock Sirene à double codification NAF.
- Les sites officiels (Insee, data.gouv.fr, INPI, BODACC…) ne sont pas joignables depuis la machine d'essai : les noms de
  colonnes viennent des descriptions publiques. Les points à confirmer sont dans `npm run collecte:importer -- liste`.
- L'effacement prévu par la page « Données personnelles » (`npm run purge -- --appliquer`) n'est programmé nulle part.
- Les tâches de nuit n'ont pas `ALERTE_EMAIL` : leurs alertes ne partent pas.
- **Fuite des liens privés** : la page publique d'un dossier affichait son lien privé. Le correctif `a9d08a3` est sur `main`.
  Restent deux gestes, une fois : vérifier que les courriels partent, puis fermer les liens déjà vus avec
  `npm run liens-prives -- --appliquer`.
- « Suivre cette entreprise » n'enverra rien tant que `bodacc` n'est pas dans `COLLECTE_AUTO`. D'ici là, la page le dit et garde
  les demandes. Aucune fiche ne mène encore à cette page : à décider par le propriétaire.
- L'accueil promet « une alerte si l'entreprise entre en procédure collective ». Le programme existe (`npm run relances`), mais il
  attend lui aussi la lecture du BODACC.
- Les formulaires de l'espace privé perdent encore le texte tapé quand une erreur survient.
- Le formulaire de réclamation arrive avec trois réponses déjà cochées, comme avant : à décider par le propriétaire.
