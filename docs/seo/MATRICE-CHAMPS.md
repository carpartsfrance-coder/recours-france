# Matrice des champs

Ce document dit, pour chaque information demandée : d’où elle vient, combien de fiches l’ont, si elle est en place et où
le visiteur la voit. Il est écrit par une commande, à partir de `src/lib/matrice.ts`. Ne pas le corriger à la main.

```bash
npm run mesure:champs -- --sortie=docs/seo/MATRICE-CHAMPS.md
```

La commande ne fait que lire : une transaction en lecture seule, sur un tirage, avec une durée maximale par requête.

## Ce que veulent dire les états

- **affiché** : une phrase, une ligne ou un bouton le montre ;
- **utilisé** : il décide d’une règle, sans être montré tel quel ;
- **stocké** : gardé, mais pas montré ; la raison est écrite ;
- **écarté** : volontairement ni gardé ni montré.

Une case vide ne veut jamais dire « rien à signaler » : la fiche se tait, ou dit que l’information n’est pas publique.

## Ce qu’il reste à aller chercher, du plus utile au moins utile

Rangé par service rendu au consommateur, puis par nombre de fiches. Tous les connecteurs sont écrits et testés ; il
reste à les ouvrir, dans cet ordre.

|  | Source | Ce que le consommateur y gagne | Fiches améliorables | D’où vient ce nombre | Coût |
|---|---|---|---|---|---|
| 1 | BODACC, procédures collectives<br>`npm run collecte:importer -- bodacc` | Dire à qui écrire quand le vendeur est en liquidation, et jusqu’à quel jour. L’argent du client en dépend. | ≈ 71 000 sociétés par an | [plus de 71 000 défaillances sur douze mois à fin septembre 2026](https://www.optionfinance.fr/actualites/nouvelle-hausse-des-defaillances-dentreprise-a-fin-septembre.html) (Banque de France) | gratuit ; une année d’annonces, [3,4 millions en 2021](https://www.echodumardi.com/juridique/bodacc-et-boamp-vers-un-acces-simplifie-aux-donnees-economiques/?print=pdf), se charge en 40 min à 1 h 35 aux débits mesurés, selon la distance de la base |
| 2 | Sites des professionnels<br>`npm run robot` | Donner le service client, l’adresse de retour, les conditions et le médiateur, avec le lien de la page qui le dit. | jusqu’à 185 058 boutiques, et ≈ 90 000 sociétés dont une adresse de site est connue | nombres relevés en production ; une partie des sites est éteinte ou refuse les robots, et ne donnera rien | gratuit ; ≈ 8 pages par site, à 3 s d’intervalle ; avec 12 sites à la fois, 2 500 sites par nuit de 90 min, donc ≈ 74 nuits pour un premier tour des boutiques. Ce rythme garde ensuite leurs contacts à jour |
| 3 | Sirene, stock complet<br>`npm run collecte:importer -- sirene-unites, puis sirene-etablissements et sirene-successions` | Adresse du siège, établissements, état daté, reprises : vérifier que c’est bien le vendeur. | ≈ 8,9 millions de sociétés actives | 12 997 993 fiches moins 4 080 672 sociétés fermées | gratuit ; depuis un ordinateur, ≈ 45 min pour les sociétés et ≈ 1 h 40 pour ≈ 36 millions d’établissements, aux débits mesurés |
| 4 | Comptes publics (dépôts BODACC, montants INPI et Banque de France)<br>`npm run collecte:importer -- comptes-inpi` | Dire si les comptes sont publics et ce qu’ils montrent. C’est ce qui rend une fiche différente de toutes les autres. | au plus ≈ 820 000 sociétés par an | [820 000 comptes déposés en 2024](https://www.assemblee-nationale.fr/dyn/17/questions/QANR5L17QE4448.pdf) ; la part tenue confidentielle n’est chiffrée par aucune source trouvée | gratuit ; un seul fichier, quelques minutes |
| 5 | Anciens noms Sirene<br>`npm run collecte:importer -- sirene-historique` | Retrouver une société dont la facture porte l’ancien nom. | non chiffré : à lire dans cette mesure après le premier import | aucune source publique trouvée ne donne le nombre de changements de nom par an | gratuit ; un gros fichier par trimestre |
| 6 | Qualifications RGE<br>`npm run collecte:importer -- rge` | Savoir si l’artisan était qualifié, pour ces travaux, à la date du devis. Une aide peut en dépendre. | ≈ 53 000 sociétés | [53 101 entreprises fin mai 2026](https://www.capeb.fr/www/capeb/media//herault/document/RGE.pdf) | gratuit ; quelques minutes par semaine |
| 7 | Liste officielle des médiateurs<br>`npm run collecte:importer -- mediateurs-cecmc` | Confirmer le médiateur cité par un site, et donner son lien de saisine. | suit le robot : une fiche par médiateur désigné | [77 médiateurs référencés](https://www.economie.gouv.fr/node/3239550) | gratuit ; quelques secondes |
| 8 | RappelConso<br>`npm run collecte:importer -- rappelconso` | Prévenir d’un produit dangereux et dire quoi en faire. | les sites et enseignes cités par une fiche officielle ; à lire dans cette mesure après l’import | aucun total public trouvé | gratuit ; ≈ 47 Mo par jour (estimation) |
| 9 | Registre national des entreprises (INPI)<br>`npm run collecte:importer -- rne` | Capital, activité dans les mots de l’entreprise, actes, comptes absents du fichier. | ≈ 1,1 million de sociétés par an, au réglage de départ | 3 000 sociétés par nuit, deux appels chacune, pour 10 000 appels permis par jour | compte INPI gratuit à ouvrir ; ≈ 50 min par nuit |
| 10 | SignalConso et décisions de la DGCCRF<br>`npm run collecte:importer -- signalconso, ou dgccrf <fichier>` | Situer les problèmes d’un secteur ; prévenir d’une sanction publique. | 16 pages de secteur ; une fiche par décision validée | les 16 secteurs de l’annuaire | gratuit ; la liste de la DGCCRF se tient à la main, et chaque décision se valide |

Les durées sont calculées à partir des débits mesurés sur des bases fictives de 100 000 sociétés. Elles sont à revoir
après le premier vrai fichier.

## Les sources

Aucune de ces sources n’a pu être lue pendant ces travaux : le réseau de la machine d’essai les refuse. Les connecteurs
suivent leur description publique et refusent un fichier dont les colonnes ne correspondent pas : rien n’est alors
importé, et l’ancienne version reste en place.

| Nom | Éditeur | Licence annoncée | Rythme | À confirmer sur le premier vrai fichier |
|---|---|---|---|---|
| [`sirene-unites`](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) | Insee | Licence ouverte 2.0 | mensuelle | le débit et le volume |
| [`sirene-etablissements`](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) | Insee | Licence ouverte 2.0 | mensuelle | le débit et le volume |
| [`sirene-successions`](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) | Insee | Licence ouverte 2.0 | mensuelle | le débit et le volume |
| [`sirene-historique`](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) | Insee | Licence ouverte 2.0 | trimestrielle | noms des colonnes, repris de la description officielle |
| [`sirene-doublons`](https://www.data.gouv.fr/fr/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/) | Insee | Licence ouverte 2.0 | mensuelle | noms des colonnes, repris de la description officielle |
| [`sirene-unites-jour`](https://portail-api.insee.fr/) | Insee | Licence ouverte 2.0 | quotidienne | clé SIRENE_API_KEY à créer (gratuite) |
| [`sirene-etablissements-jour`](https://portail-api.insee.fr/) | Insee | Licence ouverte 2.0 | quotidienne | clé SIRENE_API_KEY à créer (gratuite) |
| [`bodacc`](https://bodacc-datadila.opendatasoft.com/explore/dataset/annonces-commerciales/) | DILA | Licence ouverte 2.0 | quotidienne | le débit et le volume |
| [`comptes-inpi`](https://data.economie.gouv.fr/explore/dataset/ratios_inpi_bce/) | INPI et Banque de France | Licence ouverte 2.0 | mensuelle | noms des colonnes et codes de confidentialité |
| [`rge`](https://data.ademe.fr/datasets/historique-rge) | ADEME | Licence ouverte 2.0 | hebdomadaire | adresse du jeu et noms des colonnes, lus dans le programme qui le produit |
| [`mediateurs-cecmc`](https://data.economie.gouv.fr/explore/dataset/mediation-consommation-annuaire-des-mediateurs/) | CECMC, ministère de l’Économie | Licence ouverte 2.0 | mensuelle | noms des colonnes |
| [`rne`](https://data.inpi.fr/) | INPI | Licence de réutilisation des données du RNE | quotidienne | compte gratuit à créer (INPI_USERNAME, INPI_PASSWORD) ; rubrique des noms de domaine et comptes simplifiés, non vus sur un vrai dépôt |
| [`rappelconso`](https://www.data.gouv.fr/datasets/rappelconso-v2-rappels-de-produits/) | DGCCRF | Licence ouverte 2.0 | quotidienne | noms des colonnes distributeurs, gtin et date de fin de procédure, et du jeu « gtin-espaces » |
| [`signalconso`](https://www.data.gouv.fr/datasets/signalconso) | DGCCRF | Licence ouverte 2.0 | mensuelle | noms des colonnes et forme des sous-catégories |
| [`dgccrf`](https://www.economie.gouv.fr/dgccrf/laction-de-la-dgccrf/injonctions-et-sanctions) | DGCCRF | Informations publiques, chaque publication citée et liée | mensuelle | aucun fichier public connu : liste tenue à la main, chaque décision validée par une personne |

## Champ par champ

Aucune mesure de couverture dans cette version : elle n’a de sens que sur la vraie base. La commande ci-dessus réécrit ce document avec les pourcentages.

### Sirene

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| SIREN | 12 997 993 sociétés | affiché | en-tête de la fiche, partie « Identité » |
| Raison sociale | à mesurer | affiché | titre de la page, partie « Identité » |
| Sigle | à mesurer | affiché | partie « Identité », ligne « Autres noms » |
| Enseignes | à mesurer | affiché | partie « Identité », ligne « Autres noms » et tableau des établissements |
| Anciens noms | à mesurer | affiché | première phrase, titre, partie « Identité », recherche. Gardés dix ans ; ils ouvrent une fiche pendant cinq ans |
| SIRET du siège | à mesurer | affiché | partie « Identité » |
| Adresse du siège, si diffusable | 0 dans le fichier des unités ; chargée ensuite à part | affiché | encadré de contact, partie « Identité ». Jamais reconstituée quand l’Insee la masque |
| Commune et département | à mesurer | affiché | en-tête de la fiche, annuaire |
| Forme juridique | à mesurer | affiché | partie « Identité » |
| Date de création | à mesurer | affiché | partie « Identité » |
| Date de cessation | ≈ 4 080 672 sociétés fermées | affiché | en-tête de la fiche, partie « Identité ». Ne concerne que les sociétés fermées |
| État administratif daté | à mesurer | affiché | en-tête de la fiche |
| Activité et code APE 2008 | à mesurer | affiché | en-tête de la fiche, partie « Identité ». Décide du rayon, de la démarche et du groupe de comparaison |
| Code APE 2025 | à mesurer | affiché | partie « Identité », à côté de l’ancien code |
| Tranche et année d’effectif | à mesurer | affiché | partie « Identité » |
| Établissements ouverts et fermés | à mesurer | affiché | partie « Identité », tableau |
| Successions entre sociétés | à mesurer | affiché | partie « Est-ce bien votre vendeur ? », questions. Un déménagement dans la même société n’est pas une reprise |
| Numéros en double | à mesurer | affiché | partie « Identité », ligne « Autre SIREN » |
| Statut de diffusion | à mesurer | utilisé | masque l’adresse, ou retire la fiche. Traité avant tout le reste |
| Nom d’un entrepreneur individuel | — | écarté | jamais affiché sans enseigne. Une personne n’est pas une marque |

### Registre national

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Immatriculation, registre et date | à mesurer | affiché | partie « Identité » |
| Capital et devise | à mesurer | affiché | partie « Identité » |
| Capital variable | à mesurer | affiché | partie « Identité », note du capital |
| Nom commercial déclaré | à mesurer | affiché | partie « Identité », ligne « Autres noms » |
| Activité déclarée | à mesurer | affiché | partie « Identité » |
| Actes et changements de statuts | à mesurer | affiché | partie « Annonces et décisions ». L’intitulé et la date ; le document reste au registre |
| Domaines internet déclarés | — | utilisé | piste donnée au robot, qui la vérifie. Une adresse déclarée ne prouve pas que le site est tenu par la société |
| Numéro de TVA | à mesurer | affiché | partie « Identité ». Seulement quand l’annuaire officiel le donne ; jamais calculé, car toutes les sociétés n’en ont pas |
| Dirigeants | — | écarté | effacés dès la lecture. Aucun dossier sur des personnes |

### BODACC

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Dépôts de comptes | ≈ 260 sociétés, toutes annonces confondues | affiché | partie « Comptes », partie « Annonces et décisions » |
| Immatriculations | à mesurer | affiché | partie « Annonces et décisions » |
| Modifications | à mesurer | affiché | partie « Annonces et décisions ». Le changement est résumé, sans nom de dirigeant |
| Radiations | à mesurer | affiché | partie « Annonces et décisions », état de la société |
| Ventes et cessions | à mesurer | affiché | partie « Est-ce bien votre vendeur ? », partie « Annonces et décisions ». Le rôle de chaque société est dit : qui vend, qui achète |
| Procédures collectives, dans l’ordre | à mesurer | affiché | événement en tête, partie « Annonces et décisions ». Sauvegarde, redressement, liquidation, plan, conversion, clôture |
| Tribunal | à mesurer | affiché | partie « Annonces et décisions » |
| Professionnel désigné et son adresse | à mesurer | affiché | encadré « Écrire au liquidateur » |
| Date limite pour déclarer une somme due | à mesurer | affiché | événement en tête |
| Référence et lien de l’annonce | à mesurer | affiché | à côté de chaque annonce |
| Rectificatifs et annulations | à mesurer | utilisé | l’annonce visée est corrigée ou retirée |

### Comptes

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Date de clôture | à mesurer | affiché | partie « Comptes » |
| Date de dépôt au registre | à mesurer | affiché | partie « Comptes ». Distincte de la parution au BODACC |
| Date de parution au BODACC | à mesurer | affiché | partie « Comptes » |
| Durée de l’exercice | à mesurer | affiché | partie « Comptes ». Sans elle, un exercice douteux n’est pas comparé |
| Devise | à mesurer | utilisé | deux devises ne se comparent pas |
| Confidentialité | à mesurer | affiché | partie « Comptes », « comptes confidentiels ». Dit seulement avec une preuve du registre |
| Type de bilan et périmètre | à mesurer | affiché | partie « Comptes », comptes du groupe à part |
| Chiffre d’affaires | 191 sociétés | affiché | partie « Comptes », phrase, graphique, tableau |
| Résultat net | à mesurer | affiché | partie « Comptes », phrase, graphique, tableau |
| Trésorerie | à mesurer | affiché | partie « Comptes », tableau |
| Dettes financières | à mesurer | affiché | partie « Comptes », tableau |
| Capitaux propres | à mesurer | affiché | partie « Comptes », tableau |
| Marge brute | à mesurer | affiché | partie « Comptes », tableau replié |
| Excédent brut d’exploitation | à mesurer | affiché | partie « Comptes », tableau replié |
| Résultat d’exploitation | à mesurer | affiché | partie « Comptes », tableau replié |
| Total du bilan | à mesurer | affiché | partie « Comptes », tableau replié |
| Stocks | à mesurer | affiché | partie « Comptes », tableau replié |
| Créances clients | à mesurer | affiché | partie « Comptes », tableau replié |
| Dettes fournisseurs | à mesurer | affiché | partie « Comptes », tableau replié |
| Besoin en fonds de roulement | à mesurer | affiché | partie « Comptes », tableau replié |
| Capacité d’autofinancement | à mesurer | affiché | partie « Comptes », tableau replié |
| Délais de paiement | à mesurer | affiché | partie « Comptes », tableau replié |
| Ratio d’endettement | à mesurer | stocké | nulle part. Sa définition reste à confirmer chez l’éditeur, et il se lit trop vite comme une note de confiance |
| Part des fonds propres | à mesurer | affiché | partie « Comptes », comparaison |

### Site du professionnel

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Site relié à la société, avec preuve | ≈ 90 000 adresses connues, la plupart sans preuve | affiché | partie « Est-ce bien votre vendeur ? », lien vers la boutique |
| Domaine final après redirection | à mesurer | utilisé | les visites suivantes, l’annuaire des boutiques |
| Réponse HTTP | à mesurer | utilisé | un site éteint cesse d’être proposé à Google |
| Dernière activité connue du site | 117 954 boutiques sur 185 058 | affiché | boutique, en-tête. Montrée seulement quand le site semble abandonné |
| HTTPS | à mesurer | stocké | nulle part. Un cadenas ne prouve pas qu’un vendeur est sérieux |
| Exploitant et SIREN déclarés | 69 149 boutiques sur 185 058, la plupart sans preuve | affiché | boutique, partie « Qui vend sur… » |
| Formulaire de contact | à mesurer | affiché | encadré de contact, partie « Que faire en cas de problème » |
| Courriel du service client | à mesurer | affiché | encadré de contact, partie « Que faire en cas de problème ». Jamais l’adresse d’une personne |
| Téléphone du service client | à mesurer | affiché | encadré de contact, partie « Que faire en cas de problème » |
| Adresse pour réclamer | à mesurer | affiché | partie « Que faire en cas de problème » |
| Adresse de retour | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Suivi de commande | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Résiliation | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Conditions de vente et leur version | à mesurer | affiché | boutique, partie « Retours, délais et conditions ». Celles des particuliers d’abord, dans leur dernière version |
| Délai de rétractation | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Frais de retour | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Délai de livraison | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Délai de remboursement | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Garantie commerciale | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Préavis de résiliation | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Délai de réponse à une réclamation | à mesurer | affiché | boutique, partie « Retours, délais et conditions » |
| Service facturé par un partenaire | à mesurer | affiché | partie « Que faire en cas de problème », qui a facturé |
| Place de marché | à mesurer | affiché | boutique, « demandez le vendeur écrit sur la facture » |
| Moyens de paiement | — | écarté | ni lus ni montrés. Ils ne disent pas à qui réclamer ; le motif « prélèvement » suit la loi, pas le site |

### Médiation

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Médiateur désigné par le professionnel | à mesurer | affiché | partie « Que faire en cas de problème », bloc « Médiateur ». Jamais déduit du secteur |
| Présence sur la liste officielle | à mesurer | affiché | même bloc, date du contrôle |
| Lien de saisine | à mesurer | affiché | même bloc. Celui de la liste officielle, pas celui du site |
| Document et version qui le désignent | à mesurer | affiché | même bloc, source |

### Sources sectorielles

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Qualification RGE en cours | à mesurer | affiché | première réponse, tableau des qualifications. Par établissement, travaux et dates |
| Qualifications RGE passées | à mesurer | affiché | tableau replié. C’est la date du devis qui compte |
| Rappel de produit, société citée | à mesurer | affiché | « Produits rappelés ». Seulement si la fiche officielle la cite |
| Rappel de produit, site cité | à mesurer | affiché | boutique, « Produits rappelés » |
| Décisions de la DGCCRF | à mesurer | affiché | partie « Annonces et décisions ». Bloquées tant qu’une personne n’a pas validé le rôle, l’objet et la durée |
| Décisions de justice | 20 sociétés le 30 septembre, plus de 10 000 le 26 décembre | affiché | partie « Annonces et décisions ». Résumées et liées, jamais recopiées |
| Tendances SignalConso | — | affiché | annuaire, page du secteur. Par secteur et département, jamais rattachées à une société |

### Recours France

| Champ | Connu en production avant ces travaux | État | Où, et sous quelle condition |
|---|---|---|---|
| Dossiers publics | 6 sociétés | affiché | partie « Dossiers publics » |
| Dossiers publics d’une boutique | à mesurer | affiché | boutique, partie « Dossiers publics » |
| Transmission au professionnel | à mesurer | utilisé | dénominateur du taux de réponse |
| Réponse, solution, délais | à mesurer | affiché | partie « Dossiers publics ». Un taux paraît à partir de vingt dossiers |
| Récit, pièces, factures, identité du client | — | écarté | jamais dans une fiche, un lien ou un plan de site |
