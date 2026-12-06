# Phase 0 : banc d'essai capteurs

But : vérifier les risques techniques du PRD avant de construire le coach.
Lancer : `npm run dev` **depuis l'app Terminal de macOS** (voir « Permission Bluetooth »).

## Ce que le banc d'essai fait
- Lit puissance, cadence et cardio par Web Bluetooth, sur les profils standards
  Cycling Power (0x1818), Fitness Machine (0x1826, home-trainer, lecture seule) et Heart Rate (0x180D).
- Affiche pour chaque valeur le nombre de mesures par seconde, et « perdu depuis X s » ou
  « valeur rejetée » au lieu d'inventer un chiffre.
- Reconnexion automatique (5 essais) et journal horodaté des coupures.
- Saisie de la distance de course, bouton « Départ donné », distance restante.
- Suit le fichier `Documents/Zwift/Activities/inProgressActivity.fit` que Zwift écrit pendant
  la sortie : distance et vitesse **du jeu**, sans logiciel tiers ni réseau.
- Bouton « Toujours visible » pour garder la fenêtre au-dessus de Zwift.

## Protocole de test (20 minutes)
1. Zwift fermé. `npm run dev`, « Connecter » le home-trainer, puis la ceinture. Noter les mesures/s.
2. Lancer Zwift, appairer les mêmes capteurs dans Zwift (en Bluetooth).
   Regarder si le banc d'essai garde ses valeurs ou affiche « perdu ».
3. Si un capteur est perdu : le noter, puis essayer l'ordre inverse (Zwift d'abord, banc ensuite).
4. Rouler 10 minutes. Comparer les watts du banc et ceux affichés par Zwift.
5. Saisir une distance (ex. 20 km), cliquer « Départ donné » au début, puis noter l'intervalle
   d'écriture affiché (« écrit toutes les X s ») et l'écart avec la distance de Zwift.
6. Zwift en plein écran puis en fenêtre : la fenêtre « Toujours visible » reste-t-elle devant ?

## Permission Bluetooth (macOS)
Au premier « Connecter », macOS demande l'accès au Bluetooth. Si la fenêtre se fige :
Réglages Système > Confidentialité et sécurité > Bluetooth, autoriser « Electron »
(ou le Terminal qui a lancé `npm run dev`), puis relancer.

## Matériel
Zwift Ride avec home-trainer Wahoo KICKR CORE 2, ceinture cardio Bluetooth.

## Résultats
| Vérification | Résultat |
| --- | --- |
| Interface Electron + Vite + React, polices locales | OK (capture vérifiée) |
| Bluetooth disponible dans Electron (`getAvailability`) | OK : `true` sur ce Mac |
| Recherche de capteurs (`requestDevice`) | OK après autorisation Bluetooth de macOS (le blocage venait de la demande de permission) |
| Ceinture cardio lue en même temps par Zwift et par l'application | OK (test de Flavien, 30/11) |
| Home-trainer KICKR CORE 2 (Zwift Ride) lu en même temps que Zwift | OK (sortie du 06/12) : 1 mesure/s, watts identiques à ceux de Zwift (129 W / 129 W) |
| Lecture du fichier `inProgressActivity.fit` depuis Electron | OK : lu et décodé (sortie du 26/11 : 32,2 km) |
| Fréquence d'écriture de ce fichier pendant une sortie | Mesurée le 06/12 : environ toutes les 10 min (écritures à 10:08:48 puis 10:18:49, soit 601 s). Retard de la dernière mesure au moment de l'écriture : 0,3 s. Trop rare pour suivre la distance en direct : complété par les positions de `Logs/Log.txt` (toutes les ~8 s, en cm), qui suivent la distance du fichier à 1–3 % près. Écart avec Zwift en course : 0,1 à 0,2 km, chrono identique |
| Lecture des capteurs en même temps que Zwift | OK avec KICKR CORE + ceinture TRACKR HR (06/12), Zwift appairé en Bluetooth sur les mêmes capteurs |
| Fenêtre au-dessus de Zwift en plein écran | À tester |

## Plan B si Web Bluetooth échoue sous Electron
1. **Bluetooth côté Node** (`@stoprocent/noble`, CoreBluetooth sur Mac, WinRT sur Windows) :
   même standards, mêmes décodeurs (`src/sensors`), seul le transport change.
2. **ANT+ avec une clé USB** (environ 25 €) : ANT+ diffuse à tous les récepteurs, donc
   aucun conflit possible avec Zwift. Bibliothèque TypeScript `incyclist-ant-plus`.
3. **Fichier de Zwift seul** : `inProgressActivity.fit` contient aussi puissance, cardio et cadence,
   avec le retard de son intervalle d'écriture. Suffisant pour la réserve W', pas pour du direct.
