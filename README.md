# Recours France

Plateforme privée indépendante de signalement des litiges de consommation.
Un consommateur signale gratuitement un litige, sans créer de compte, et reçoit
en retour les démarches à effectuer **dans le bon ordre**, la liste des preuves
à conserver et le médiateur compétent lorsqu'il est identifié.

Les fiches d'entreprise sont constituées à partir des registres publics
(Sirene, INPI, BODACC, comptes publiés, médiateurs référencés, RGE, RappelConso)
et de ce que chaque professionnel écrit sur son propre site : service client,
conditions de vente, vendeur réel. Elles sont croisées avec les signalements
déposés.

**Pour aller plus loin** : [ce qui est livré](docs/seo/LIVRAISON.md) ·
[mise en service](docs/seo/MISE-EN-SERVICE.md) ·
[commandes et durées](docs/seo/COMMANDES.md) ·
[charge et coûts](docs/seo/CHARGE.md) ·
[essais](docs/seo/ESSAIS.md) ·
[champs et sources](docs/seo/MATRICE-CHAMPS.md) ·
[mesure de l'effet](docs/seo/PROTOCOLE.md) ·
[diagnostic de départ](docs/seo/DIAGNOSTIC.md) ·
[journal](docs/seo/JOURNAL.md).

---

## Périmètre — ce que la plateforme ne fait pas

Contrainte produit forte, appliquée dans le code, les libellés et les statistiques :

- ne transmet **pas** les réclamations aux professionnels ;
- n'envoie **aucun** courrier à la place du consommateur ;
- ne négocie **pas** le litige ;
- ne recueille **pas** les réponses des professionnels — tout est **déclaré par le consommateur** ;
- ne permet **pas** encore aux professionnels de répondre aux signalements ;
- ne délivre **pas** de conseil juridique personnalisé.

Un signalement est **déclaré** ou **vérifié** (après contrôle manuel d'un
justificatif). Une résolution n'existe qu'après **confirmation explicite du
consommateur**.

## Démarrage

Prérequis : Node 22+, PostgreSQL 14+.

```bash
npm ci                        # pas « npm install », qui modifie package-lock.json
cp .env.example .env          # renseigner DATABASE_URL et APP_SECRET
createdb recours_france
npm run db:push
npm run seed                  # compte admin + fiches réelles + données de démonstration
npm run dev                   # http://localhost:3200
```

Le seed crée le compte d'administration `admin@recours-france.fr` /
`recours-france-2026` (à changer immédiatement), importe six fiches réelles
depuis les registres publics et génère des signalements de démonstration
rattachés à des adresses `@example.com`.

Retirer les données de démonstration : `npx tsx prisma/seed.ts --purge-demo`.

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm run dev` | serveur de développement (port 3200) |
| `npm run build` / `npm start` | build et exécution en production |
| `npm run typecheck` | vérification TypeScript |
| `npm run db:push` / `db:migrate` | schéma Prisma |
| `npm run seed` | amorçage |
| `npm test` | tous les essais, chacun sur sa propre base locale |
| `npm run demo` | démonstration de bout en bout, sur des sociétés fictives |
| `npm run nuit` | la tâche de nuit : sources choisies, robot, fiches, courriels de suivi, annuaire, plan de site, mesure (`-- liste` les énumère) |
| `npm run collecte:importer -- liste` | les sources, et comment en importer une (`--simulation` lit tout sans rien garder) |
| `npm run publication -- etat` | fiches proposées à Google, publications en attente ; `simuler`, `expliquer`, `annuler`… |
| `npm run plan -- etat` | plan de site : `preparer`, `controler`, `restaurer` |
| `npm run robot -- <domaine> --simulation` | visite le site d'un professionnel et montre ce qui serait retenu |
| `npm run purge` | purge des données arrivées au terme de leur conservation (simulation ; `-- --appliquer` pour agir) |
| `npm run relances` | rappels d'échéance aux consommateurs (simulation ; `-- --appliquer` pour envoyer) |
| `npm run contestations` | applique la règle du silence sur les contestations échues (simulation ; `-- --appliquer` pour agir) |
| `bash scripts/sur-production.sh <commande>` | lance une commande sur la vraie base, en lecture seule sauf accord écrit « oui » |

Toutes les commandes, avec leur durée mesurée : [COMMANDES.md](docs/seo/COMMANDES.md).
`npm run sync -- --siren=424059822` relit une seule entreprise auprès des
interfaces publiques.

## Tâches planifiées

Quatre tâches doivent tourner une fois par jour. Elles ne sont pas optionnelles :
la plateforme affiche pour chaque donnée sa date de dernière vérification, et
cette date ne veut plus rien dire si la collecte s'arrête.

```cron
15 3 * * *  cd /chemin/vers/recours-france && npm run nuit
30 7 * * *  cd /chemin/vers/recours-france && npm run relances -- --appliquer
45 7 * * *  cd /chemin/vers/recours-france && npm run contestations -- --appliquer
45 4 * * *  cd /chemin/vers/recours-france && npm run purge -- --appliquer
```

`render.yaml` décrit les trois premières. La dernière supprime des données : elle
y est écrite en commentaire, à activer après une simulation (`npm run purge`).
Chacune a besoin de `APP_URL` et de `DATABASE_URL` ; une base distante demande en
plus `COLLECTE_ECRITURE=oui` pour la tâche de nuit.

Sans réglage, la nuit ne va rien chercher dehors : `COLLECTE_AUTO` choisit les
sources, `ROBOT_ACTIF=oui` ouvre les visites de sites.

Les rappels partent en milieu de matinée : ils appellent une action du
consommateur le jour même.

### Savoir qu'elles se sont arrêtées

Un ordonnanceur mort ne fait pas de bruit — c'est le mode de défaillance qui
compte ici. Trois filets, du plus proche au plus lointain :

1. **Surveillance croisée.** Chaque tâche qui s'exécute vérifie l'état des
   autres et envoie une alerte à `ALERTE_EMAIL` si l'une n'a pas abouti depuis
   plus de 36 heures. Une alerte par tâche et par jour au maximum. Tant qu'une
   seule tâche survit, les autres ne peuvent pas mourir en silence.
2. **Bandeau d'administration.** Le tableau de bord affiche les tâches en retard.
3. **`GET /api/sante`.** Renvoie `503` dès qu'une tâche est en retard, `200`
   sinon. C'est le seul filet qui couvre l'arrêt de l'ordonnanceur *entier* :
   n'importe quel service de supervision gratuit peut l'interroger. Sans lui,
   plus rien ne tournerait pour donner l'alerte.

## Architecture

```
src/
├── app/
│   ├── page.tsx                          accueil
│   ├── entreprises/                      annuaire, fiche, avis, erreur, revendication, suivi, PDF
│   ├── signaler/                          formulaire une page + confirmation
│   ├── mon-espace/                        accès par email, suivi, récapitulatif PDF, modèle de relance
│   ├── admin/(interne)/                   administration (authentifiée)
│   ├── api/                               recherche, données brutes d'une fiche, lecture des pièces
│   ├── methodologie, aide, pages légales
│   └── globals.css                        système de design complet
├── components/                            chrome, accordéon, formulaires, blocs de fiche
└── lib/
    ├── connecteurs/, collecte/            une source = un connecteur ; lots, reprises, contrôles, annulation
    ├── robot/                             visite des sites : réseau protégé, lecture, preuves
    ├── faits/                             faits datés et sourcés, retraits, corrections humaines
    ├── analyse/, parcours/                comptes expliqués, procédures, démarches par secteur
    ├── publication/                       règle d'indexation, versions des fiches, annuaire, plan de site, cache
    ├── mesure/                            essai A/B/C/D, relevés Google, comptages anonymes
    ├── sources/                           lecture d'une seule société par les interfaces publiques
    ├── referentiels/                      NAF, catégories juridiques, départements
    ├── scoring.ts, stats.ts               indices et agrégats
    ├── demarches.ts                       guide des démarches et modèle de relance
    ├── suivis.ts                          « Suivre une entreprise » : demandes, courriels de la nuit, arrêt
    ├── pdf.ts                             générateur PDF sans dépendance
    ├── auth.ts, upload.ts, mailer.ts, emails.ts, contenus.ts, format.ts
```

Stack : Next.js 16 (App Router, Server Actions), TypeScript, Prisma,
PostgreSQL. Aucune dépendance UI : le système de design du handoff est
reproduit en CSS natif (`globals.css`), sans arrondi, sans ombre, sans dégradé.

## Sources de données

| Source | Ce qu'elle apporte | Accès | Rythme |
| --- | --- | --- | --- |
| Fichiers Sirene complets (Insee) | identité, état, établissements, anciens noms, nouveaux codes d'activité | libre | mensuel |
| Sirene au jour le jour (Insee) | les changements de la veille | clé gratuite `SIRENE_API_KEY` | quotidien |
| BODACC (DILA) | procédures collectives, cessions, dépôts de comptes | libre | quotidien |
| Comptes publiés (INPI, Banque de France) | chiffre d'affaires, résultat, comparaison au secteur | libre | mensuel |
| Registre national (INPI) | capital, sites déclarés, comptes simplifiés | compte gratuit `INPI_USERNAME`, `INPI_PASSWORD` | quotidien |
| Médiateurs référencés (CECMC) | le médiateur compétent | libre | mensuel |
| RGE (ADEME) | qualifications des artisans | libre | hebdomadaire |
| RappelConso | produits rappelés | libre | quotidien |
| Sites des professionnels | service client, conditions de vente, vendeur réel, médiateur annoncé | robot qui dit son nom et respecte `robots.txt` | avant 120 jours |

Chaque champ, sa source et sa place à l'écran : [MATRICE-CHAMPS.md](docs/seo/MATRICE-CHAMPS.md).

Sans clé ni identifiant, la plateforme fonctionne avec les sources libres.
Chaque fait est gardé avec **sa source, sa preuve et sa date de lecture**,
affichées sur la fiche. Un import refusé laisse l'état précédent en ligne.

Une fiche n'entre sur Google que par une publication, que l'on peut annuler. Avec
`REGLE_INDEXATION=services`, il faut aussi qu'elle rende un service concret. Voir
`src/lib/publication/decider.ts`.

## Règles métier codées

1. Un signalement sans justificatif contrôlé est **non vérifié** : il n'entre dans
   aucune statistique de comportement, seulement dans le volume agrégé.
2. Une résolution n'est comptabilisée qu'après **confirmation explicite du
   consommateur**. Abandon ou absence de retour ≠ résolu.
3. Le score d'expérience n'est publié qu'à partir de **30 signalements vérifiés
   sur 12 mois**. En dessous : « Données insuffisantes pour établir un score fiable ».
4. L'indice de transparence ne dépend **que** des données publiques.
5. Les délais publiés sont des **médianes**, jamais des moyennes, sur une base
   glissante de 12 mois.
6. Chaque donnée affichée porte sa **source** et sa date de synchronisation.
7. Aucun texte libre du consommateur n'est publié : les résumés visibles sont
   produits par la plateforme à partir des seules données structurées.
8. Recalcul quotidien des indices, historique conservé 5 ans.
9. Rectification d'une donnée inexacte sous 15 jours ; un signalement vérifié
   n'est pas retiré sur simple demande ni contre paiement.

Barèmes : `src/lib/scoring.ts`. Agrégats : `src/lib/stats.ts`. Ces règles sont
publiées à l'utilisateur sur `/methodologie` — elles sont opposables.

## Données personnelles et sécurité

- Les justificatifs sont gardés dans la base, jamais servis publiquement, lisibles
  uniquement via `/api/justificatifs/[id]` par un administrateur authentifié, et
  chaque consultation est tracée.
- L'adresse IP n'est jamais stockée en clair : seule une empreinte salée l'est.
- Le consommateur supprime son signalement et ses pièces depuis son espace, sans
  justification.
- Les sessions d'administration sont des cookies `httpOnly` signés, expirant à 8 h ;
  les mots de passe sont hachés en `scrypt`.
- Toute action de modération est enregistrée dans `JournalAction`.

### Envoi d'emails

`MAIL_ENABLED=false` (défaut) : **aucun envoi réel**. Les messages sont écrits
dans `.mail-outbox/` et consultables dans un navigateur. Passer à `true`
nécessite en plus `SMTP_HOST` et `SMTP_USER`. Ne jamais activer l'envoi réel en
développement avec des adresses réelles.

## Avant la mise en production

- [ ] `DEMO_BANNER=false` — retire « Démonstration — données fictives ».
- [ ] Choisir `SEUIL_PUBLICATION_LITIGES` (5 par défaut) : en dessous, aucune donnée de litige n'est publiée sur une fiche.
- [ ] Les avis sont fermés (`AVIS_ACTIFS=false`) tant qu'aucune modération n'existe.
- [ ] `npx tsx prisma/seed.ts --purge-demo` — retire les signalements de démonstration.
- [ ] Changer le mot de passe du compte d'administration.
- [ ] Compléter les mentions légales (éditeur, SIREN, directeur de publication, hébergeur).
- [ ] Générer un `APP_SECRET` propre (`openssl rand -hex 32`).
- [ ] Configurer SMTP et passer `MAIL_ENABLED=true`.
- [ ] Planifier les quatre tâches quotidiennes (voir « Tâches planifiées »).
- [ ] Suivre [MISE-EN-SERVICE.md](docs/seo/MISE-EN-SERVICE.md) : préparation, réglages, contrôles, retours en arrière.
- [ ] Renseigner `ALERTE_EMAIL` et brancher une supervision externe sur `/api/sante`.
- [ ] Faire réaliser l'audit d'accessibilité RGAA et mettre à jour `/accessibilite`.

## Contraintes de marque

Aucun élément du Système de design de l'État, aucune police Marianne, aucun
bloc-marque « République Française ». La charte est originale : cobalt
`#1E4BD2`, Public Sans, aucun arrondi. Le bandeau d'indépendance et la mention
de pied de page sont affichés sur **toutes** les pages.
