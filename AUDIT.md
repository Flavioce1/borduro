# Audit de Borduro

Audit réalisé le 21 décembre 2026 sur le commit `8e6e5b0` (branche `main`), en lecture seule. Tous les tests ont tourné dans des copies jetables, avec des données fabriquées : aucun appel réel à Strava, à Anthropic ou à OpenAI.

Contexte : application de bureau Electron (macOS et Windows) qui conseille un cycliste en direct pendant une course sur home trainer, plus un petit serveur Node facultatif. Il n'y a ni base de données, ni site web, ni paiement.

> **Mise à jour du 31/12/2026.** Les sections 1 à 6 décrivent l'état **avant** correction. Depuis, 46 problèmes sur 48 sont corrigés, dont les 8 élevés, et 1 est accepté. Le détail est en [section 7](#7-suivi-des-correctifs).

## 1. Synthèse

1. Borduro est un projet bien construit : code propre, 793 tests qui passent, aucune fuite de mot de passe, aucune dépendance vulnérable dans l'application livrée.
2. Aucun problème critique. **8 problèmes élevés**, qui touchent surtout la justesse des conseils donnés au cycliste.
3. Le coach peut dire « Oui » à tort : il comprend « plus 80 watts » comme « 80 watts », et « la bosse fait 3 km » comme « il reste 3 km ».
4. Une vieille sortie importée est datée du jour : le niveau du cycliste peut être surestimé de moitié (190 W devenus 285 W dans mon test).
5. La phrase de l'intelligence artificielle est lue à voix haute sans vérifier qu'elle respecte le calcul.
6. Une adresse d'IA saisie sans `https://` envoie la clé secrète à OpenAI au lieu du fournisseur choisi.
7. Avec le mode sombre de course seul, le conseil du coach devient illisible à l'écran.
8. Le serveur ne peut plus être installé avec Docker depuis le 6 décembre, et rien ne l'a signalé.
9. Il n'existe encore aucune version publiée, donc aucun retour arrière possible pour un utilisateur.
10. Presque tout se corrige en petites interventions ; seules la publication et la signature demandent des décisions de votre part.

## 2. Notes par domaine

| Domaine | Note | Justification |
|---|:---:|---|
| Sécurité | 7/10 | Bases solides (bac à sable, clés chiffrées, faits filtrés, 0 fuite), mais une clé API peut partir chez le mauvais fournisseur et le quota du serveur peut se désactiver en silence. |
| Bugs et fiabilité | 5/10 | Reprise après plantage et écritures sûres, mais cinq défauts élevés faussent le conseil, qui est la raison d'être du produit. |
| Performance | 9/10 | Une sortie de 3 h est lue en 11 à 27 ms et 200 sorties en 1,3 s sans cache, 5 ms avec cache. |
| Qualité du code | 8/10 | Typage strict, 2 contournements de type seulement, commentaires utiles ; quelques fonctions très longues et 558 lignes d'interface mortes. |
| Tests et déploiement | 5/10 | Moteur couvert de 87 à 97 %, mais ni test de bout en bout ni serveur en intégration continue, et aucune version publiée. |
| UX et accessibilité | 6/10 | 0 violation automatique sur 4 écrans, mais un état illisible, un focus perdu entre les écrans et des actions sans confirmation fiable. |
| SEO | Sans objet | Aucune page publique : c'est une application de bureau. |
| RGPD | 7/10 | Tout reste sur l'ordinateur et peu de données sortent, mais la révocation Strava promise peut échouer sans le dire. |
| Coûts | 8/10 | Modèle économique et réponses plafonnées à 120 jetons ; il reste des appels payés pour des clients déjà partis. |

```mermaid
pie showData
    title Problèmes par gravité (48 au total)
    "Critique" : 0
    "Élevée" : 8
    "Moyenne" : 24
    "Faible" : 16
```

## 3. Tableau des problèmes

Effort : S = moins d'une demi-journée, M = un à deux jours, L = davantage. C'est une estimation, pas une mesure.

### Gravité élevée

| ID | Gravité | Domaine | Problème | Preuve | Impact concret | Correction | Effort |
|---|---|---|---|---|---|---|:---:|
| B1 | Élevée | Fiabilité | Une sortie importée prend la date du fichier, pas celle de la sortie | `app/main/history.ts:105-120, 170`. Une sortie de 2021 à 300 W nommée `7654321_ACTIVITY.fit`, importée aujourd'hui : puissance critique de 190 à 285 W, réserve de 6 840 à 10 260 J | Conseils beaucoup trop optimistes, doublons Strava comptés deux fois | Utiliser l'heure de départ écrite dans le fichier FIT | S |
| B2 | Élevée | Fiabilité | Toute distance citée est prise pour la distance jusqu'à l'arrivée | `src/coach/questions.ts:122-125`, `answer.ts:100`. À 15 km de l'arrivée, « je peux faire 320 W ? » donne « Partiel », mais « 320 W pendant 1 km ? » donne « Oui, jusqu'à l'arrivée » | Réserve vidée 12 à 14 km trop tôt | Ne retenir la distance que si la phrase parle de l'arrivée | S |
| B3 | Élevée | Fiabilité | « plus 80 watts » est compris comme « 80 watts » | `src/coach/questions.ts:130-136`. « can I go plus 80 watts? » répond « Yes: you can hold 80 W to the finish », alors que « +80 W » répond « Partly: 320 W for 3 min 48 s » | « Oui » à un effort que le calcul refuse, surtout à la voix | Reconnaître plus, add, monter de, less, de moins | S |
| B4 | Élevée | Fiabilité | La phrase du modèle remplace le calcul sans contrôle, puis est lue à voix haute | `app/renderer/src/race/engine.ts:725`. Avec un modèle simulé qui se trompe, « Partly: 450 W for 1 min 40 s » devient « Yes, go! Hold 450 watts for 20 minutes ». Limite admise dans `docs/AI-DESIGN.md:464` et `README.md:316` | Mauvais chiffre ou verdict inversé, annoncé comme un conseil | Vérifier nombres et verdict avant l'affichage et la voix, sinon garder le texte calculé | M |
| B5 | Élevée | Fiabilité | La distance corrigée par le cycliste est ignorée ou reste figée | `engine.ts:263-282, 430-458`. Avec Sauce actif, corriger à 8 km laisse 15 km. Sans fichier de jeu, 8 km reste 8 km dix minutes plus tard | Temps et watts faux jusqu'à l'arrivée, juste après avoir reçu la confirmation | Mémoriser la correction avec son heure, la faire décroître et la rendre prioritaire | M |
| S1 | Élevée | Sécurité | Une adresse d'IA sans `https://` est remplacée en silence par celle d'OpenAI | `app/shared/settings.ts:174-177`. `api.mistral.ai/v1` devient `https://api.openai.com/v1`, puis deux requêtes y partent avec la clé saisie | Clé secrète révélée à un autre fournisseur, message d'erreur trompeur | Compléter l'adresse ou refuser l'enregistrement, ne jamais changer d'hôte | S |
| U1 | Élevée | UX | Conseil illisible si seule la course est en mode sombre | `app/renderer/src/styles/tokens.css:34-48, 112`, `Race.tsx:306`. Contraste mesuré : 1,03 sur « Non » et 1,10 sur « Partiel » (4,5 exigé). Aussi atteint avec le bouton lune en course puis le thème clair dans l'en-tête | Le cycliste ne peut pas lire la réponse pendant l'effort | Redéclarer les couleurs dérivées dans le thème sombre | S |
| D1 | Élevée | Déploiement | L'image Docker du serveur ne se construit plus | `server/Dockerfile:5` : `npm ci --omit=dev` finit par `install-electron: not found`, code 127. Depuis le commit `6aaf47b` du 6 décembre | Impossible de déployer le serveur par la méthode documentée | N'installer que ce dont le serveur a besoin, tester l'image en intégration continue | S |

### Gravité moyenne

| ID | Gravité | Domaine | Problème | Preuve | Impact concret | Correction | Effort |
|---|---|---|---|---|---|---|:---:|
| B6 | Moyenne | Fiabilité | Deux fichiers importés du même nom s'écrasent | `history.ts:227-242`. Deux `activity.fit` différents : « 2 importés », 1 seul sur le disque | Une sortie perdue sans avertissement | Donner un nom unique | S |
| B7 | Moyenne | Fiabilité | Une seule sortie en erreur bloque toute la synchronisation Strava | `app/main/stravaSync.ts:113-126`. Une erreur 404 : 3 synchronisations d'affilée échouent, les sorties plus anciennes ne sont jamais lues | Profil incomplet pour toujours | Passer à la sortie suivante et le signaler | S |
| B8 | Moyenne | Fiabilité | Sans capteur de puissance, la plupart des questions sont refusées | `engine.ts:398`, `liveReadings.ts:26`. Fichier de jeu écrit toutes les 40 s : 108 refus sur 121 questions, « power lost » alors que rien n'est perdu | La promesse de `README.md:100` (données de moins de 90 s) n'est pas tenue | Répondre avec les moyennes et dire leur âge | M |
| B9 | Moyenne | Fiabilité | La formule de puissance est appliquée hors de son domaine | `src/engine/assessAttack.ts:29`. « 1500 W pendant 10 s » : « Oui » pour un record de 800 W. À 40 m de l'arrivée : « 4264 W max », et le serveur refuse la demande | Chiffres absurdes au sprint | Plafonner par les records du cycliste et borner les faits envoyés | M |
| B10 | Moyenne | Fiabilité | Un profil invraisemblable est accepté sans avertissement | `src/engine/criticalPower.ts:18-31`. Records 205 W et 200 W : réserve de 1,9 kJ, réponse toujours « Non ». Records 600 W et 200 W : 152 kJ | Conseils faux pour un cycliste sans vrai effort de 20 min | Signaler un profil peu fiable | M |
| B11 | Moyenne | Fiabilité | Un prénom court est reconnu à l'intérieur d'un autre mot | `src/coach/answer.ts:250`. Avec un coureur « Al » derrière, « rival ahead » décrit Al : « à ta portée » au lieu de « plus fort » | Mauvais adversaire évalué | Comparer des mots entiers | S |
| B12 | Moyenne | Fiabilité | Une seule sortie facile suffit pour déclencher « cardio à ton maximum » | `src/coach/rider.ts:152-154`. Une sortie à 135 bpm max : tout effort refusé dès 132 bpm en mode sortie | Un nouvel utilisateur est freiné à tort | Exiger plusieurs sorties | S |
| B13 | Moyenne | Fiabilité | Une seconde perte de puissance, définitive, n'est jamais annoncée | `src/coach/alerts.ts:194-196`. Perte à 60 s annoncée, retour annoncé, perte définitive à 110 s : silence jusqu'à 600 s | Le dernier message entendu est faux | Reproposer l'alerte après le délai | S |
| B14 | Moyenne | Fiabilité | Deux fenêtres de l'application peuvent s'ouvrir sur les mêmes données | `app/main/index.ts` sans `requestSingleInstanceLock`. Poids réglé à 71 dans l'une, effacé par un réglage dans l'autre | Réglages perdus | Verrou d'instance unique | S |
| S2 | Moyenne | Sécurité | Un quota mal écrit désactive toute limite | `server/index.ts:25`. `COACH_PER_HOUR="120/h"` : 400 questions acceptées sur 400 | Facture du modèle sans plafond | Refuser de démarrer si la valeur est invalide | S |
| S3 | Moyenne | Sécurité | Le jeton public `dev-token` est accepté sur un serveur ouvert | `server/.env.example:5`, `server/index.ts:18`. Aucun avertissement avec `HOST=0.0.0.0` | N'importe qui peut utiliser la clé du modèle | Refuser ce jeton hors de l'ordinateur local | S |
| S4 | Moyenne | Sécurité | Aucune garde de navigation dans la fenêtre | `app/main/index.ts`, `createWindow`. Une page étrangère chargée dans la fenêtre lit le jeton du serveur et peut faire exécuter un programme par `whisperBinaryPath`. Aucune porte d'entrée connue, donc pas critique | Une faille future aurait un effet maximal | Bloquer la navigation et les permissions, refuser les chemins de programme venant de l'écran | S |
| S5 | Moyenne | Sécurité | Une adresse distante en `http://` est acceptée sans avertissement | `app/shared/settings.ts:174-177` | Jeton ou clé lisible sur le réseau | Exiger `https://` hors du réseau local | S |
| R1 | Moyenne | RGPD | La déconnexion Strava peut échouer en silence | `app/main/stravaAuth.ts`, `deauthorize` ignore la réponse. Jeton expiré après 6 h : erreur 401 avalée, alors que `docs/LEGAL.md` promet la révocation | L'accès reste ouvert chez Strava | Renouveler le jeton avant, prévenir en cas d'échec | S |
| U2 | Moyenne | UX | Avec le départ automatique, terminer une course en relance une autre | `screens/Before.tsx:40, 115-122`. Appels observés après « Terminer » : enregistrement, retour, puis nouvelle course | Bilan jamais vu, course parasite. L'option est désactivée par défaut | Un seul départ automatique par sortie | S |
| U3 | Moyenne | UX | Un double clic contourne la confirmation de Terminer et Supprimer | `screens/Race.tsx:519-523`, `screens/Journal.tsx:140-144` | Course arrêtée ou rapport effacé par accident | Ignorer le second clic pendant un court délai | S |
| U4 | Moyenne | UX | « Déconnecter Strava » agit sans confirmation | `components/StravaPanel.tsx:114-116` | Toutes les sorties importées sont effacées d'un clic | Demander confirmation | S |
| U5 | Moyenne | UX | Un échec de connexion Bluetooth n'est pas expliqué | `race/liveSensors.ts:111-116` : l'écran indique seulement « Non connecté » | Le bouton semble ne rien faire | Afficher la raison | S |
| U6 | Moyenne | UX | Les réglages non enregistrés disparaissent sans prévenir | `screens/SettingsScreen.tsx:45, 79`. Quitter l'écran perd les choix, enregistrer annule un changement de thème | L'utilisateur croit un réglage actif | Prévenir avant de quitter, ne plus renvoyer le thème | M |
| U7 | Moyenne | UX | Le focus clavier est perdu à chaque changement d'écran (WCAG 2.4.3) | `App.tsx` : `document.activeElement` vaut `<body>` après 7 transitions testées | Clavier et lecteurs d'écran désorientés | Placer le focus sur le titre du nouvel écran | M |
| U8 | Moyenne | UX | Une option choisie se distingue à peine (WCAG 1.4.11) | `styles/interface.css:319`, `components/ui/toggle.tsx` : contraste de 1,11 à 1,33 (3 exigé) | Course ou sortie, difficile à voir | Bordure de la couleur principale | S |
| U9 | Moyenne | UX | Une erreur d'affichage vide toute la fenêtre | `app/renderer/src/main.tsx:12`, aucune barrière d'erreur. Forcé avec un profil invalide : écran blanc | Écran vide en pleine course | Barrière d'erreur avec bouton Recharger | S |
| D2 | Moyenne | Déploiement | Les tests de bout en bout et le serveur ne sont pas en intégration continue | `.github/workflows/ci.yml`. Le test lit le vrai dossier Zwift du développeur (`scripts/e2e-check.cjs:95`) alors qu'il passe en 7 s avec des données fabriquées | C'est ainsi que D1 est passé inaperçu | Tâche Linux : bout en bout, démarrage du serveur, image Docker | M |
| D3 | Moyenne | Déploiement | Aucune version, aucun retour arrière | GitHub : 0 version, 0 étiquette, `main` non protégée, installateurs non signés conservés 7 jours | Un utilisateur ne peut ni installer simplement, ni revenir en arrière | Publier une version étiquetée, protéger `main`, signer | L |

### Gravité faible

| ID | Gravité | Domaine | Problème | Preuve | Impact concret | Correction | Effort |
|---|---|---|---|---|---|---|:---:|
| B15 | Faible | Fiabilité | Une sortie au premier horodatage aberrant est ignorée en entier | `src/engine/powerCurve.ts:16`. Premier point en 1989 : sortie déclarée illisible | Une sortie valide manque au profil | Écarter le point aberrant | S |
| B16 | Faible | Fiabilité | La charge d'entraînement est sous-estimée en cas de pause | `src/history/rideStats.ts:53-68`. 1 h à 250 W : charge 100, puis 70,6 avec une pause de 60 min | Fraîcheur surestimée | Calculer sur le temps roulé | S |
| B17 | Faible | Fiabilité | Une puissance légèrement négative bloque la récupération | `src/live/session.ts:109`. 2 min à -2 W : réserve figée | Réserve sous-estimée avec certains capteurs (non observé) | Ramener à 0 | S |
| R2 | Faible | RGPD | Un nom écrit sans accent n'est pas retiré d'une question libre | `src/coach/free.ts:48-54`. « José Müller » est masqué, « Jose Muller » est envoyé | Nom d'un coureur transmis au modèle | Comparer sans accents | S |
| R3 | Faible | RGPD | Documentation contredite par le code | `docs/LEGAL.md:34` : lecture des rivaux « désactivée par défaut », `app/shared/settings.ts:117` : activée | Information inexacte | Corriger le document ou le réglage | S |
| R4 | Faible | RGPD | Pas de suppression globale ni de sauvegarde | Historique conservé sans limite, export en Markdown seulement | Effacer ou transférer ses données demande de fouiller les dossiers | Bouton « Tout effacer » et export complet | M |
| R5 | Faible | RGPD | Un ancien document de travail reste dans l'historique public | Retiré du dépôt le 6 décembre, toujours lisible dans les anciens commits | Document interne, encore public | L'accepter ou réécrire l'historique | M |
| S6 | Faible | Sécurité | Essais de jetons illimités | `server/app.ts` : 1 000 mauvais jetons, 1 000 réponses 401 | Sans effet avec un jeton long | Limiter les essais | S |
| S7 | Faible | Sécurité | Durcissement de l'intégration continue | `ci.yml` sans bloc `permissions`, actions fixées par étiquette, conteneur lancé en administrateur | Surface d'attaque inutile | Droits en lecture seule, utilisateur simple | S |
| C1 | Faible | Coûts | Le modèle continue de répondre à un client parti | `server/app.ts` : après 1 morceau reçu, le modèle va au bout des 20 | Jetons payés pour rien | Annuler l'appel à la déconnexion | S |
| C2 | Faible | Coûts | Environ 280 Mo téléchargés sans demander | Voix 221 Mo et reconnaissance vocale 60 Mo au premier lancement | Gênant sur une connexion limitée | Annoncer la taille avant | S |
| Q1 | Faible | Qualité | Code mort | `components/ui/{button-group,card,empty,item,tabs}.tsx` : 558 lignes et la dépendance `@radix-ui/react-tabs` | Lecture et mises à jour alourdies | Supprimer | S |
| Q2 | Faible | Qualité | Fonctions très longues et formule recopiée 5 fois | `RaceEngine` 644 lignes, `prepareAnswer` 222, `validateFacts` 206 ; réserve divisée par le temps dans 5 fichiers | Corrections oubliées à un endroit | Une fonction partagée, puis découpage | M |
| Q3 | Faible | Qualité | Pas d'analyse automatique du style ni de seuil de couverture | Aucun script `lint` ; couverture globale mesurée à 58,96 % | Régressions plus faciles | Ajouter un linter | S |
| U10 | Faible | UX | Messages manquants ou en anglais | `Race.tsx:138` : « Requested device not found » en français ; échecs silencieux dans `Bench.tsx` et `SetupWizard.tsx` ; aucun bouton Réessayer au démarrage | Utilisateur sans explication | Traduire et afficher | S |
| U11 | Faible | UX | Deux boutons au nom différent du texte affiché (WCAG 2.5.3) et jauge à 2,61 de contraste | `Race.tsx:321, 475`, `tokens.css:53` | Commande vocale inopérante sur ces boutons | Commencer par le texte visible, assombrir l'or clair | S |

## 4. Les 5 actions à faire en premier

| Ordre | Action | Pourquoi d'abord |
|:---:|---|---|
| 1 | Corriger la compréhension des questions (B2, B3) | Le coach dit « Oui » à un effort que son propre calcul refuse, avec des phrases très naturelles. Petite correction, effet immédiat. |
| 2 | Dater les sorties importées avec l'heure du fichier (B1, B6) | Un seul vieux fichier gonfle tout le profil, donc tous les conseils qui suivent. |
| 3 | Contrôler la phrase du modèle avant de la dire, et respecter la distance corrigée (B4, B5) | C'est la promesse du projet : le code calcule, le modèle ne fait que formuler. |
| 4 | Ne plus jamais changer l'adresse de l'IA en silence (S1) | C'est le seul défaut qui envoie un secret au mauvais destinataire. |
| 5 | Rendre le conseil lisible et réparer Docker avec un test automatique (U1, D1, D2) | Deux fonctions annoncées sont cassées, et rien ne préviendra si elles recassent. |

## 5. Plan

```mermaid
flowchart LR
    A["Cette semaine<br/>B1 à B7, S1 à S5<br/>U1 à U5, U9, R1, D1, D2"] --> B["Ce mois-ci<br/>B8 à B17, U6 à U8<br/>S6, S7, C1, C2, R2, R3"]
    B --> C["Plus tard<br/>D3 signature et versions<br/>R4, R5, Q1 à Q3, U10, U11"]
```

| Quand | Quoi | Résultat attendu |
|---|---|---|
| Cette semaine | Les 8 problèmes élevés, puis les corrections courtes de sécurité, de Strava et de confirmation | Plus de « Oui » à tort, plus de clé mal envoyée, serveur de nouveau installable |
| Ce mois-ci | Limites du modèle de puissance, réponses sans capteur, focus clavier, réglages non enregistrés | Conseils fiables au sprint et sans capteur, application utilisable au clavier |
| Plus tard | Première version étiquetée et signée, sauvegarde et effacement des données, découpage des longues fonctions | Un utilisateur peut installer, revenir en arrière et partir avec ses données |

## 6. Ce que je n'ai pas pu vérifier

| Sujet | Pourquoi | Ce qu'il me faudrait |
|---|---|---|
| Nouvelles tâches d'intégration continue | Elles ne se lancent que sur `main` ou sur une demande de fusion : j'ai rejoué leurs étapes ici, pas sur GitHub | Ouvrir une demande de fusion |
| macOS et Windows | Tests faits sous Linux | Un essai manuel sur chaque système |
| Capteurs Bluetooth réels | Aucun matériel | Une séance avec votre home trainer, journal de capteurs activé |
| Strava, Anthropic et OpenAI réels | Aucun appel réel pendant l'audit | Des comptes de test et un petit budget |
| Lecteurs d'écran | Non disponibles ici | Un essai avec VoiceOver et NVDA, surtout sur la réponse lue mot à mot |
| Core Web Vitals | Mesure peu utile pour une application locale ; non mesurés | Rien, sauf si une version web est prévue |
| Fin de vie du modèle `claude-haiku-4-5-20251001` | Encore actif, mais la date garantie du 15 octobre 2026 est passée et aucun retrait n'est annoncé | Surveiller la page officielle, prévoir le remplacement par `COACH_MODEL` |
| Démarrage si les réglages sont illisibles | `loadStores()` sans gestion d'erreur, lu mais non provoqué | Un essai sur un profil corrompu |
| Détournement du modèle par une question piégée | Mes deux essais n'ont pas atteint le modèle | Un essai avec un vrai modèle, après B4 |

## 7. Suivi des correctifs

Les corrections listées ici sont fusionnées dans `main`.

```mermaid
pie showData
    title Où en sont les 48 problèmes
    "Corrigé" : 46
    "Accepté" : 1
    "Non traité" : 1
```

| Gravité | Corrigé | En partie | Accepté | Non traité |
|---|:---:|:---:|:---:|:---:|
| Élevée | 8 | 0 | 0 | 0 |
| Moyenne | 23 | 0 | 0 | 1 |
| Faible | 15 | 0 | 1 | 0 |

### Ce qui est corrigé

| ID | Ce qui change | Commit |
|---|---|---|
| B2, B3 | « plus 80 watts » est un ajout, et seule une distance liée à l'arrivée compte comme distance restante | `562e8b0` |
| B9, B11, B12, B13, R2 | Efforts courts plafonnés par les records du cycliste, noms comparés en mots entiers et sans accents, alertes de cardio et de perte de puissance revues | `20bd510` |
| B1, B6, B15 | Sorties datées par leur contenu, noms uniques, premier point aberrant écarté | `5a0aea1` |
| B4, B5 | Chaque phrase du modèle est comparée au calcul avant l'écran et la voix ; la distance corrigée est prioritaire et avance avec la course | `0a69f06` |
| S1, S5 | Une adresse est complétée ou refusée, jamais remplacée ; `http://` est réservé au réseau local | `ea2f279`, `f77b4a8` |
| S4, B14, B7, R1 | Fenêtre limitée à sa propre page, instance unique, synchronisation Strava qui passe la sortie en erreur, révocation Strava vérifiée | `91f7193` |
| U1 à U11 | Contrastes, focus clavier, confirmations, messages d'erreur, réglages non enregistrés, écran de secours | `d694864` |
| D2 | Test de bout en bout sur des données fabriquées, tâches `e2e` et `server` ajoutées à l'intégration continue | `2de4cdf`, `f6d4e02` |
| S2, S3, C1 | Le serveur refuse de démarrer si le quota ou le jeton est dangereux, et arrête le modèle quand le client part | `486d8f1` |
| D1 | Image Docker réparée, lancée sans droits d'administrateur | `f6d4e02` |
| R3 | `docs/LEGAL.md` conforme au code | `17fd5dc` |
| B8 | Sans capteur, réponse d'après le fichier du jeu, avec l'âge des données | `3aee5ef` |
| B16 | Pauses exclues de la charge d'entraînement | `ffe005e` |
| Q1 | Code mort et dépendance inutile supprimés | `df2de7a` |
| B10 | Avertissement quand il manque un vrai effort de 5 ou 20 minutes | `37a66c8`, `2a9c17b` |
| C2 | Taille des téléchargements affichée, rien ne part sans un clic | `8d6f297` |
| S6 | Jeton de moins de 16 caractères refusé quand le serveur est ouvert au réseau ; les essais ne sont pas comptés, car ils n'aboutissent pas contre un jeton long et aléatoire | `dc2b8d8` |
| S7 | Actions GitHub fixées par empreinte, en plus des droits en lecture seule et de l'utilisateur simple | `69d28e4` |
| Q2 | La formule est partagée ; `prepareAnswer`, `validateFacts` et `RaceEngine` sont découpées, à comportement égal | `c46f7cb`, `14a2a3c`, `92bff94` |
| R4 | Réglages, « Tes données » : sauvegarde sans clés ni jetons, restauration qui ajoute sans rien supprimer, effacement complet au redémarrage | `app/main/backup.ts`, `app/main/erase.ts` |
| Q3 | `npm run lint` et `npm run test:coverage`, lancés aussi par la CI ; seuil de 95 % des lignes de `src/` et `server/` | `67966fa` |
| B17 | Une puissance négative d'au plus 50 W compte comme 0 W et la réserve remonte ; en dessous de -50 W, elle reste ignorée. Corrigé, à confirmer sur un capteur réel | — |

### Ce qui reste

| ID | État | Pourquoi |
|---|---|---|
| D3 | Non traité | Publier, signer et protéger `main` demandent vos comptes et vos décisions |
| R5 | Accepté | Risque jugé faible : les anciens documents de travail, retirés du dépôt le 06/12, ne contiennent aucun secret. La réécriture de l'historique du 31/12 n'a changé que les identités des commits : ils restent donc lisibles dans les anciens commits, et il n'y aura pas de seconde réécriture |

### Contrôles après correction

| Contrôle | Avant | Après |
|---|---|---|
| `tsc --noEmit` | 0 erreur | 0 erreur |
| `vitest run` | 793 tests réussis | 844 tests réussis |
| Bout en bout (vraie application) | Réussi | Réussi, sur des données fabriquées |
| Image Docker | Construction en échec | Construite et lancée ici : elle répond, et refuse les trois configurations dangereuses testées |
| Fusion avec `main` et avec la demande de fusion 51 | Sans objet | Aucun conflit au moment du contrôle |

### Limites à connaître

| Sujet | Effet |
|---|---|
| Contrôle de la phrase du modèle (B4) | Il repère un verdict inversé ou un nombre inventé, pas un nombre exact employé au mauvais endroit |
| Sorties Strava déjà lues (B16) | Elles gardent leur ancienne charge tant qu'elles ne sont pas relues |
| Adresses en `http://` sur internet (S5) | Elles doivent être saisies de nouveau en `https://` |

## Annexe A. Cartographie

```mermaid
flowchart TB
    subgraph PC["Ordinateur du cycliste"]
        CAP["Capteurs Bluetooth"] --> UI["Interface React"]
        ZW["Fichiers et journal Zwift"] --> MAIN["Processus principal Electron"]
        SAUCE["Sauce for Zwift<br/>127.0.0.1:1080"] --> MAIN
        UI <-->|"window.coach"| MAIN
        UI --> MOT["Moteur de calcul<br/>puissance critique, réserve, verdict"]
        MAIN --> VOIX["Voix et reconnaissance locales"]
        MAIN --> DISK["Réglages, historique, course en cours"]
    end
    MAIN -->|"faits calculés seulement"| SRV["Serveur Borduro<br/>jeton et quota"]
    SRV --> ANT["Anthropic"]
    MAIN -->|"ou clé personnelle"| IA["Anthropic, OpenAI ou modèle local"]
    MAIN <-->|"OAuth"| STR["Strava"]
    HF["Hugging Face<br/>modèles vérifiés par SHA-256"] --> VOIX
```

| Élément | Rôle | Fichiers |
|---|---|---|
| Moteur | Calcule tous les nombres et le verdict | `src/engine`, `src/coach`, `src/race` |
| Application | Fenêtre, fichiers, Strava, voix | `app/main`, `app/renderer`, `app/preload` |
| Serveur | Vérifie le jeton, le quota et les faits, puis demande la phrase | `server/` |
| Données locales | Sorties FIT, réglages, historique, journal des capteurs | Dossier de données de l'application |

## Annexe B. Contre-vérification

J'ai cherché à prouver que chaque problème élevé était faux. Trois ont changé de gravité.

| Problème | Résultat |
|---|---|
| Fichier FIT daté de 1989 qui ferait planter l'application | **Rétrogradé en faible (B15)** : vrai dans Node, faux dans la vraie application, qui ignore simplement la sortie |
| Départ automatique qui relance une course (U2) | **Rétrogradé en moyenne** : option désactivée par défaut, et la première course est bien enregistrée |
| Prise de contrôle de la fenêtre (S4) | **Rétrogradé en moyenne** : effet réel, mais aucune porte d'entrée trouvée |
| B1, B2, B3, S1, U1, D1 | Reproduits une seconde fois, indépendamment |
| B4, B5 | Reproduits une fois, puis confirmés par lecture du code |

## Annexe C. Commandes lancées

| Contrôle | Résultat |
|---|---|
| `tsc --noEmit` | 0 erreur |
| `vitest run` | 68 fichiers, 793 tests réussis |
| `npm run build` | Réussi, avec un avertissement : deux blocs de 597 et 594 ko |
| Test de bout en bout | 6 phases réussies, puis reprise après plantage réussie |
| `npm audit` | 5 vulnérabilités modérées, toutes dans les outils de développement ; 0 dans l'application livrée |
| gitleaks sur 127 commits | Aucun secret |
| `lint` | N'existe pas dans le projet |
| Couverture | 58,96 % au total ; 87 à 97 % pour `src`, 74,7 % pour `server`, 66,6 % pour `app/main` |
