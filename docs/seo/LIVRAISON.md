# Ce qui est livré

Une page pour s'y retrouver. Rien de tout cela n'est en ligne, sauf le correctif de la fuite des liens privés, publié le
26 décembre 2026 avec votre accord. Pour le reste, c'est vous qui décidez, étape par étape.

**Un second correctif attend votre accord** : `0a3ea98` rend leurs pages à Paris, Marseille et Nice, qui répondent aujourd'hui par
une erreur. Trois fichiers, pour le site actuel, sans rien d'autre ([MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), étape 1).

## Quel document pour quelle question

| Ma question | Document |
|---|---|
| Pourquoi avons-nous perdu nos pages dans Google ? | [DIAGNOSTIC.md](DIAGNOSTIC.md) |
| Qu'est-ce qui a changé, chiffres à l'appui ? | [AVANT-APRES.md](AVANT-APRES.md) |
| Que dois-je faire, dans quel ordre, et comment revenir en arrière ? | [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md) |
| Quelle commande taper ? | [COMMANDES.md](COMMANDES.md) |
| Combien de temps, combien d'argent ? | [CHARGE.md](CHARGE.md) |
| D'où vient chaque information, et laquelle manque ? | [MATRICE-CHAMPS.md](MATRICE-CHAMPS.md) |
| Comment savoir si cela marche ? | [PROTOCOLE.md](PROTOCOLE.md) |
| Est-ce vraiment testé ? | [ESSAIS.md](ESSAIS.md) |
| Où en étions-nous ? | [JOURNAL.md](JOURNAL.md) |

## Les pages

| Page | Ce qui change |
|---|---|
| Une société, une boutique | Recomposées : à qui écrire, quoi faire, qui vend vraiment, comptes expliqués, histoire datée, sources |
| Annuaire | Pages 2, 3… avec leur propre adresse, vrais décomptes, sites de vente par secteur, tendances anonymes |
| Accueil, recherche | Sélections de fiches utiles ; recherche du nom exact, d'un ancien nom, d'un site |
| `/entreprises/…/signaler-une-erreur`, `/boutiques/…/signaler-une-erreur` | Corriger une fiche, sans passer par un litige |
| `/entreprises/…/suivre`, `/ne-plus-suivre/…` | Recevoir un courriel quand une annonce légale paraît, et l'arrêter en un clic |
| Fin d'un dépôt | N'annonce plus d'alerte à l'entreprise : c'est le client qui lui écrit, et le site le dit |
| `/admin/verifications` | Les désaccords entre sources, côte à côte, à trancher |
| `/admin/fiches` | L'atelier d'une fiche : ses faits, leurs preuves, corriger, masquer, retirer |
| `/admin/donnees` | Les imports, les erreurs, le robot, les publications en attente |
| `/admin/mesure` | L'essai A/B/C/D, les relevés Google, les décisions proposées |

Les adresses existantes n'ont pas bougé. Les anciennes redirigent vers la bonne, une fois pour toutes.

## La base de données

Tout est **ajouté**, rien d'existant n'est modifié ni supprimé. Dans `prisma/evolutions/2026-12-faits/` :

| Fichier | Rôle |
|---|---|
| `monter-index.sql` | 2 index de recherche sur `Boutique`, créés sans bloquer le site |
| `monter.sql` | 40 tables, 69 index sur ces tables, 9 colonnes sur `Entreprise`, 5 sur `Etablissement`, 4 sur `Mediateur`, 3 sur `SuiviEntreprise` avec 2 index |
| `descendre.sql` | Revenir à la base d'avant |
| `retraits-ancien-site.sql` | À passer avant de remettre l'ancien site : une fiche retirée ne doit pas reparaître |

Les 40 tables, par sujet :

- **collecte** : `Lot`, `VerrouTache`, `ErreurCollecte`, `FicheTouchee`, `PassageRobot` ;
- **faits et preuves** : `Fait`, `RelationActeur`, `Verification`, `RetraitDiffusion`, `CorrectionBoutique` ;
- **sociétés** : `AnnonceLegale`, `PartieAnnonce`, `ProcedureCollective`, `ExerciceComptable`, `ComparaisonSecteur`,
  `SuccessionEtablissement`, `CorrespondanceNaf`, `Qualification`, `RappelProduit`, `RappelLien`, `DecisionAdministrative`,
  `IndicateurAgrege` ;
- **sites** : `DomaineWeb`, `DocumentPublic`, `CanalContact`, `VersionCgv`, `DesignationMediateur` ;
- **fiches publiées** : `FichePublique`, `VersionFiche`, `Publication`, `PurgeAttente`, `SelectionFiches`, `JeuPlan`,
  `FichierPlan` ;
- **mesure** : `Essai`, `AffectationEssai`, `MesureIndexation`, `MesureRecherche`, `EvenementAgrege`, `ConsultationJour`.

## Les sources

Quinze connecteurs, tous écrits et testés sur des fichiers fabriqués. **Aucun n'a encore lu une vraie source** : elles ne sont
pas joignables depuis la machine d'essai.

| Source | Nom dans les commandes | Ce qu'il lui manque |
|---|---|---|
| Sirene, fichiers complets | `sirene-unites`, `sirene-etablissements`, `sirene-successions`, `sirene-historique`, `sirene-doublons` | un premier import |
| Sirene, au jour le jour | `sirene-unites-jour`, `sirene-etablissements-jour` | clé gratuite `SIRENE_API_KEY` |
| BODACC | `bodacc` | un premier import |
| Comptes publiés | `comptes-inpi` | un premier import |
| Registre national | `rne` | compte gratuit `INPI_USERNAME`, `INPI_PASSWORD` |
| Artisans RGE | `rge` | un premier import |
| Médiateurs référencés | `mediateurs-cecmc` | un premier import |
| Rappels de produits | `rappelconso` | un premier import |
| Tendances SignalConso | `signalconso` | un premier import |
| Sanctions DGCCRF | `dgccrf` | un fichier préparé à la main : aucune liste ouverte trouvée |

Le **robot** lit en plus les sites des professionnels : il dit qui il est, respecte `robots.txt`, attend trois secondes entre
deux pages, ne remplit aucun formulaire et ne peut pas atteindre un réseau interne.

## Le programme

| Dossier | Contenu |
|---|---|
| `src/lib/connecteurs`, `src/lib/collecte` | Une source, un connecteur ; lots, reprises, contrôles, annulation |
| `src/lib/robot` | Visite des sites : réseau protégé, lecture, preuves |
| `src/lib/faits` | Faits datés et sourcés, retraits, décisions humaines |
| `src/lib/analyse`, `src/lib/parcours` | Comptes expliqués, comparaisons, démarches par secteur |
| `src/lib/publication` | La règle d'indexation (`decider.ts`), les versions des fiches, les liens, le plan de site, le cache |
| `src/lib/mesure` | L'essai, les relevés Google, les comptages anonymes |
| `src/lib/suivis.ts` | « Suivre une entreprise » : les demandes, les courriels de la nuit, l'arrêt |
| `src/lib/affluence.ts`, `src/lib/indisponibilite.ts`, `src/lib/extinction.ts`, `src/lib/redirection.ts`, `src/lib/db.ts` | Tenir la foule, tenir une panne de la base, changer de version sans coupure, renvoyer les anciennes adresses |
| `src/components/fiche`, `src/components/annuaire` | Les blocs des pages |
| `scripts/` | Les commandes ; `scripts/essais` et `scripts/mesure` ne visent qu'une base locale |
| `tests/` | Les essais automatiques |

## Les réglages

Quarante nouveaux, tous expliqués dans `.env.example`. **Laissés vides, ils sont prudents** : règle d'indexation inchangée,
aucune source lue, robot à l'arrêt. Ceux à poser au départ sont dans [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md), étape 6.

## Les tâches planifiées

Décrites dans `render.yaml`.

| Tâche | Heure (UTC) | Ce qui change |
|---|---|---|
| `recours-compteurs` | 3 h 15 | Devient la tâche de nuit : sources, robot, fiches, cache, courriels de suivi, annuaire, plan de site, mesure |
| `recours-relances` | 7 h 30 | Reçoit `APP_URL` : sans elle, elle s'arrêtait au démarrage |
| `recours-contestations` | 7 h 45 | Idem, avec les réglages d'envoi des courriels |
| `recours-purge` | — | Toujours en commentaire : elle supprime des données, à vous de l'activer |

## Ce qui a été remplacé

Ces fichiers n'étaient plus appelés par rien. Ils restent dans l'historique git.

| Ancien fichier | Remplacé par |
|---|---|
| `src/app/sitemap.ts` | `src/app/api/plan` et `src/lib/publication/plan.ts` |
| `src/lib/boutique-fiche.ts`, `src/components/boutique/{accordeon,litiges}.tsx` | `src/lib/publication/composer-boutique.ts` et `src/components/fiche` |
| `src/components/fiche-entreprise/{panneau,question}.tsx` | `src/components/fiche` |
| `src/lib/sources/{robots,site-officiel}.ts` | `src/lib/robot` : les anciens acceptaient n'importe quelle adresse, même interne |
| `src/lib/sources/{inpi,mediateurs}.ts` | `src/lib/connecteurs/{rne,mediateurs}.ts` |

## Ce qui n'est pas fait

- **La vérification sur les vraies sources et les vrais sites.** Le premier passage de chacune se fait en simulation.
- **Le rendu des sites qui n'affichent rien sans JavaScript.** Le robot les note, et ne devine pas.
- **L'accès à Google.** Les outils attendent un accès en lecture à la Search Console, ou ses exports.
- **Les courriels de « Suivre cette entreprise » attendent la lecture du BODACC** ([MISE-EN-SERVICE.md](MISE-EN-SERVICE.md),
  étape 8). D'ici là, la page le dit et garde les demandes. Aucune fiche n'a encore de lien vers elle : à vous de choisir.
- **Le formulaire de réclamation arrive avec trois réponses déjà cochées** (type de problème, période, solution), comme
  avant. Une personne pressée peut publier un choix qu'elle n'a pas fait. Les décocher demande un geste de plus au client :
  c'est à vous de choisir.
- **Une mise à jour majeure**, Prisma, à traiter à part.
