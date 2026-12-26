# Protocole : savoir ce qui marche avant de changer d'échelle

Une courbe qui monte après un changement ne prouve pas que ce changement en est la cause : Google bouge aussi de son
côté. La seule façon de le savoir est de comparer, au même moment, des fiches qui se ressemblent et qui n'ont pas reçu la
même chose. C'est l'objet de ce document.

Il a été écrit **avant** le premier essai. Les seuils ci-dessous sont des choix de pilotage, pas des exigences de Google.
Ils ne se changent pas au vu des résultats.

Suivi en direct : page **Mesure** de l'administration (`/admin/mesure`).

## 1. Les groupes

Les corrections de fond profitent à tout le monde, tout de suite : pannes, confidentialité, identité, erreurs, obstacles
techniques. Aucune fiche n'est gardée fausse « pour comparer ».

| Groupe | Ce que reçoit la fiche | À quoi il sert |
|---|---|---|
| **A** | Le service corrigé | Témoin |
| **B** | A + les nouvelles données : contacts vérifiés, médiateur, qualifications | Effet des données seules |
| **C** | A + les liens vers des fiches voisines | Effet des liens seuls |
| **D** | Tout | Effet de l'ensemble |
| **P** | Tout. Fiches déjà dans Google au départ | Surveiller les pertes |
| **N** | Tout. Fiches que Google n'a jamais montrées | Suivre les nouvelles, à part |

Hors essai, chaque fiche reçoit tout. Le groupe est rangé en base, jamais sur la page : ni adresse de test, ni doublon,
ni mention, et la même page pour un visiteur ou un robot. Les quatre groupes ont le même chemin dans l'annuaire et la même
place dans le plan de site. Un rappel de produit dangereux s'affiche partout.

**La comparaison qui compte, décidée d'avance : D contre A.** B et C servent à comprendre d'où vient l'écart.

## 2. Qui participe

- Jusqu'à **10 000 fiches**, déjà proposées à Google et déjà connues de lui.
- Une fiche qui n'aurait plus rien à dire sans les ajouts ne participe pas : on comparerait une bonne page à une page vide.
- Le tirage prend des **tronçons de fiches voisines** (même secteur, même département, à la suite sur l'anneau des liens),
  jamais des fiches isolées : les liens restent dans le groupe.
- Il équilibre secteur, région, passé dans Google, ancienneté, comptes publiés et nombre de clics depuis l'accueil.
- **400 fiches par groupe** au plus sont suivies une à une. Ce panel est tiré au sort, et ne change plus.
- La liste et la graine sont figées avant le départ. Un tirage ne se refait pas sous le même nom, une fiche ne s'ajoute pas
  après coup.

Sur la base d'essai (120 053 sociétés fictives) : 9 996 fiches en 360 tronçons, écart le plus grand entre groupes de 0,04
écart type, et 3 liens sur 100 qui passent d'un groupe à l'autre. La commande affiche ces nombres à chaque tirage.

## 3. Avant de partir

L'ordre compte. Le départ se fait **avant** de remplacer les anciennes pages : Google ne voit ainsi jamais une fiche
perdre ce qu'elle vient de gagner.

1. Base prête et fiches calculées, l'ancien site toujours en ligne ([MISE-EN-SERVICE.md](MISE-EN-SERVICE.md)).
2. Donner l'accès en lecture à la Search Console (`SEARCH_CONSOLE_COMPTE`, `SEARCH_CONSOLE_SITE`), puis relever le passé :

   ```bash
   npm run mesure:google -- verifier
   ```
   ```bash
   npm run mesure:google -- historique
   ```

   Sans accès, importer les exports faits à la main : `npm run mesure:importer-gsc -- Pages.csv --du=… --au=…`.
3. Tirer l'essai, et relire l'équilibre affiché :

   ```bash
   npm run mesure:essai -- preparer janvier-2027
   ```
4. Relever l'état de départ (J0). À 1 800 pages par jour, un panel complet prend deux jours :

   ```bash
   npm run mesure:google -- inspecter janvier-2027
   ```
5. Partir, refaire les fiches, l'annuaire et le plan de site :

   ```bash
   npm run mesure:essai -- demarrer janvier-2027
   ```
   ```bash
   npm run nuit -- --seulement=fiches,compteurs,plan
   ```
6. Remplacer l'ancien site par le nouveau.
7. **Le même jour, une seule fois**, dater les pages du jour où elles ont vraiment changé :

   ```bash
   npm run publication -- mettre-en-service
   ```

Le départ est refusé tant qu'aucun relevé J0 n'existe. Il ne change aucune date de fiche : Google n'a donc pas de raison
de revenir plus tôt dans un groupe que dans un autre.

## 4. Les relevés

La chaîne de nuit les fait seule quand l'accès existe. Un relevé garde sa vraie date et ne compte que s'il tombe dans sa
fenêtre.

| Jalon | Fenêtre | Ce qu'on regarde |
|---|---|---|
| J0 | les 45 jours avant le départ | État de départ |
| J+7 | J+5 à J+11 | Erreurs seulement |
| J+14 | J+12 à J+21 | Google repasse-t-il ? |
| J+30 | J+27 à J+44 | Première moitié du critère |
| J+60 | J+55 à J+74 | Critère complet, décision |
| J+90 | J+84 à J+120 | Confirmation |

- Google accepte 2 000 inspections par jour pour tout le site. Nous en utilisons 1 800 au plus
  (`SEARCH_CONSOLE_PAR_JOUR`), le reste sert aux contrôles à la main.
- Chaque relevé garde : verdict, adresse retenue par Google, adresse que nous déclarons, dernier passage, réponse obtenue,
  état du robots.txt, état d'indexation, et la date de notre dernier changement.
- Une page qui répond 200, un test en direct ou un « autorisé » ne prouvent pas l'indexation. Seul compte l'état
  enregistré par Google.
- Une page non relevée est **inconnue**. Elle n'est ni un succès, ni un échec.
- Les passages de Googlebot ne sont comptés que si l'adresse d'où ils viennent est bien à Google.

Rapport daté, à tout moment :

```bash
npm run mesure:essai -- rapport janvier-2027 --sortie=docs/seo/releves/janvier-2027-j30.md
```

## 5. Le critère

**Part du panel présente dans l'index, sous la bonne adresse, à J+30 et encore à J+60**, puis recontrôlée à J+90.

- La part se calcule sur les fiches relevées deux fois. À côté : la taille du panel, les inconnues, et les deux bornes
  (« toutes absentes », « toutes présentes »).
- L'écart entre deux groupes compare secteur par secteur, **à point de départ égal**. Si un groupe avait par hasard plus de
  fiches dans Google à J0, cet avantage est retiré. C'est pourquoi le relevé J0 est obligatoire.
- Son intervalle à 95 % vient de 2 000 tirages de tronçons entiers : trente fiches voisines ne valent pas trente preuves.
- La conclusion est suspendue si plus d'une fiche sur dix est inconnue, si les inconnues suffiraient à inverser le
  résultat, ou s'il reste moins de dix tronçons d'un côté.

En second : fiches proposées, relues, sorties, délai du premier passage, affichages et clics, contacts ouverts, courriers
préparés, dossiers réglés. Le rapport distingue ce qui est compté en entier, estimé par Google, ou relevé sur le panel.
Aucun nom, aucun texte saisi, aucune adresse IP.

### Ce que la taille permet de voir

Trois répétitions sur la base d'essai, avec un effet inventé de +15 points :

| Fiches | Tronçons | Écart retrouvé (intervalle) | Plus petit écart visible | Le même, sans l'aide de J0 |
|--:|--:|---|--:|--:|
| 1 000 | 88 | +11,5 (de +3,5 à +17,9) | 11 points | 15 points |
| 4 000 | 168 | +15,7 (de +11,3 à +21) | 7 points | 10 points |
| 10 000 | 384 | +15 (de +10,4 à +19,8) | 7 points | 10 points |

Au-delà de 4 000 fiches, c'est le panel de 400 par groupe qui limite la précision. Une vague de 1 000 vérifie que rien ne
casse, elle ne suffit pas pour décider. La dernière colonne donne le cas défavorable, où l'état de départ d'une fiche ne
dirait rien de son état à l'arrivée.

Vérifié sur 6 900 essais simulés : l'intervalle contient le vrai écart 92 à 97 fois sur 100, et l'outil annonce un gain
là où il n'y en a pas 1 à 4 fois sur 100.

## 6. Que faire ?

| Observation | Seuil retenu | Action |
|---|---|---|
| Fuite, mauvaise attribution, sortie massive, import destructeur | Le premier cas | **Arrêter.** Isoler la source, purger les faits fautifs, revenir à la dernière version sûre |
| Erreurs, lenteur, pertes | Erreurs doublées et au-dessus de 0,5 % ; pages 1,5 fois plus lentes et au moins 200 ms de plus ; plus de 5 % du groupe P sorti de l'index | **Geler** l'extension jusqu'à explication |
| Google repasse peu | Moins de 60 % du panel relu à J+30 | **Vérifier** accès, profondeur, erreurs, dates. Prolonger avant de conclure |
| Google repasse, mais garde peu | Moins d'une page relue sur deux dans l'index | **Vérifier** adresse choisie, doublons, pages vides. Corriger avant d'élargir |
| Gain à J+60 | D dépasse A d'au moins 10 points, intervalle au-dessus de zéro, technique saine, groupe P préservé | **Proposer** le palier suivant, à confirmer à J+90 |
| Écart faible ou incertain | L'intervalle contient zéro | Pas de gagnant. Prolonger ou agrandir |

L'outil propose, le propriétaire décide. Rien ne s'ouvre tout seul.

## 7. Les paliers

| Palier | Ce qu'on ouvre | Condition pour passer au suivant |
|---|---|---|
| 0 | Répétition sur données inventées, 1 000 fiches ([rapport](releves/repetition-vague.md)) | **Fait** |
| 1 | Essai réel, jusqu'à 10 000 fiches connues de Google | Ligne « Gain » à J+60, confirmée à J+90 |
| 2 | 100 000 fiches | Quatre semaines sans gel, pages relues et gardées au même niveau qu'au palier 1 |
| 3 et suivants | Par vagues, jusqu'au catalogue admissible | Idem à chaque vague |

La part ouverte se règle avec `OUVERTURE_FICHES` (0 à 100). La baisser arrête les entrées sans retirer une seule fiche déjà
proposée. Simuler avant chaque changement :

```bash
npm run publication -- simuler --regle=services
```

## 8. Suspendre, arrêter

- **Suspendre** : `ESSAIS=non`. À la nuit suivante, toutes les fiches redeviennent complètes. Retirer le réglage remet les
  groupes en place.
- **Arrêter** : bouton de la page **Mesure**, ou

  ```bash
  npm run mesure:essai -- arreter janvier-2027 --motif="résultats à J+90"
  ```

  Un essai arrêté ne repart pas : ses groupes ont été mélangés. Ses résultats restent lisibles.

## 9. Ce que l'essai ne dira pas

- L'effet des corrections communes à tous les groupes : il se lit dans les courbes générales, sans preuve.
- Une présence continue : deux observations à trente jours d'écart ne montrent que deux jours.
- L'effet exact des liens : quelques-uns passent d'un groupe à l'autre, il est donc un peu sous-estimé.
- Ce que donnera un million de pages : dix mille fiches connues de Google ne représentent pas tout le catalogue.
- Quoi que ce soit avant la mise en ligne : la répétition vérifie l'outil, avec des résultats de Google inventés.

## 10. À remplir pendant l'essai

Tout changement du site pendant l'essai se note ici, même petit : c'est la première explication à chercher si une courbe
bouge.

| Date | Changement | Groupes touchés |
|---|---|---|
| | | |

### Suivi par vague

Chiffres du rapport de chaque jalon. « — » : pas encore mesuré.

| Vague | Fiches proposées | Relues à J+30 | Dans l'index à J+30 | … et à J+60 | … et à J+90 | Écart D − A (intervalle) | Sorties du groupe P | Erreurs serveur | Décision |
|---|--:|--:|--:|--:|--:|---|--:|--:|---|
| 1. Essai, 10 000 | — | — | — | — | — | — | — | — | — |
| 2. 100 000 | — | — | — | — | — | sans objet | — | — | — |
| 3. | — | — | — | — | — | sans objet | — | — | — |
