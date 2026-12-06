# PRD : Coach de course Zwift en temps réel

Nov 30, 2026 · @Flavien

## Vision et problème

Un coach de course qui connaît ta course en direct et répond en moins de 4 secondes à la question « est-ce que je peux attaquer ? ».

Aujourd'hui, un assistant IA branché sur Strava te coache avant et après l'effort. Pendant la course, il ne voit ni ta puissance, ni ta distance restante, ni les rivaux autour de toi.

Le projet ajoute deux sources que le coach lit en continu : les données live de ta course et ton historique, calculé depuis tes fichiers d'activité Zwift. Les coureurs proches viennent dans une phase ultérieure. Réponses visées : « Oui, 100 W de plus pendant 5 minutes, pas davantage » ou « Non, reste à ton allure actuelle, tu vas te cramer ».

## Utilisateurs et scénarios

Le premier utilisateur est Flavien, qui court sur Zwift avec un Mac. Le produit vise ensuite les coureurs Zwift réguliers qui veulent un coach pendant les courses.

Scénarios de référence :

1. **Attaquer ou non.** Tu demandes « je peux attaquer ? » à 5 km de l'arrivée. Le coach compare ta puissance disponible, ta fatigue et la distance restante.
2. **Gérer son effort.** Tu demandes « comment je suis ? ». Le coach résume ta réserve d'énergie en une phrase.
3. **Choisir un groupe.** Tu demandes « je reste ici ou je saute ? ». Le coach regarde l'écart et la puissance du groupe devant (phase 4).
4. **Lire un rival.** Tu demandes « celui devant est-il fort ? ». Le coach utilise ses watts live et son niveau (phase ultérieure).

## Périmètre du MVP (Mac)

Le MVP couvre un seul coureur, toi, sur Mac, avec une question vocale et une réponse courte. Les rivaux et Windows viennent après.

| Fonction | MVP | Plus tard |
| --- | --- | --- |
| Lecture de tes capteurs en Bluetooth (watts, bpm, cadence) | Oui |  |
| Profil calculé depuis tes fichiers FIT (meilleurs efforts 5 s, 1 min, 5 min, 20 min, puissance critique) | Oui |  |
| Question par bouton, réponse en texte court | Oui |  |
| Réponse vocale dans les écouteurs | Oui, si le temps le permet |  |
| Indicateurs calculés en code (réserve, puissance tenable) | Oui |  |
| Données des rivaux proches en live (Sauce for Zwift) |  | Phase 4 |
| Historique des rivaux (ZwiftPower, profils publics) |  | Phase 4 |
| Version Windows |  | Phase 5 |
| Ouverture à d'autres utilisateurs |  | Phase 6 |

## Architecture

Un agent local tourne sur le Mac ou le PC de l'utilisateur. Seul l'appel au modèle passe par ton serveur. La chaîne va du capteur à l'oreille en sept étapes.

1. **Source live.** Tes capteurs (home-trainer, capteur de puissance, ceinture cardio) sont lus directement en Bluetooth : watts, bpm, cadence. Le lecteur est écrit par nous, sur les standards Bluetooth ouverts : aucun outil tiers n'est nécessaire pour ta propre course. Dans la phase 4, on songera a créer notre propre Sauce pour éviter la dépendance à un logiciel tier, pour lire les rivaux.
2. **Profil depuis tes fichiers.** Le code lit les fichiers FIT que Zwift enregistre sur ton Mac et calcule tes meilleurs efforts, ta puissance critique et ta réserve d'énergie. Calculs vérifiés : mêmes valeurs que Strava (922 W sur 5 s, 264 W sur 5 min, 212 W sur 20 min). Aucun appel à l'API Strava. Mais l'utilisateur peut exporter ses données strava et/ou zwift pour apporter plus de contexte.
3. **Calculs en code.** Un module transforme les données brutes en indicateurs simples : puissance moyenne sur 30 s et 5 min, réserve estimée au-dessus du seuil, distance restante.
4. **Bouton.** Un raccourci clavier, ou une touche de Stream Deck, ou éventuellemnt une combinaison de touches des commande Zwift Play déclenche l'enregistrement de ta question.
5. **Transcription.** whisper.cpp, livré avec l'application, transforme la voix en texte.
6. **Modèle.** Haiku 5.5 reçoit uniquement des faits déjà calculés par le code (verdict, durée tenable, puissance maximale jusqu'à l'arrivée), puis répond en une ou deux phrases.
7. **Voix.** Une synthèse vocale lit la réponse dans tes écouteurs.

Principe clé : le code calcule, le modèle formule. Un modèle de langage estime mal combien de temps tu tiens une puissance donnée, donc cette estimation vient d'une formule connue (puissance critique), pas du modèle.

Précision sur Sauce for Zwift (utile à partir de la phase 4, pour les rivaux) : [il se connecte avec un second compte Zwift et se comporte comme un client du jeu](https://zwiftinsider.com/?p=97731). Il ne « capture » donc pas ton écran. Il faut ce second compte (un compte gratuit ou d'essai suffit, selon [Zwift Insider](https://zwiftinsider.com/sauce-for-zwift/)).

## Technologie, installation et abonnement

Règle de conception : aucun logiciel tiers entre toi et tes données, et chaque dépendance reste remplaçable derrière une interface à nous.

- **Agent local.** Une application de bureau (Mac et Windows) lit les capteurs et les fichiers FIT, calcule tout et transcrit la voix. Les données de l'utilisateur restent chez lui.
- **Serveur minimal.** Il vérifie l'abonnement et transmet au modèle les seuls faits calculés (verdict, durées, puissances), jamais les fichiers.
- **Emballage.** Application TypeScript (Electron ou Tauri) pour une installation en un clic. Lecture Bluetooth à valider en phase 0.
- **Modèle.** Haiku 5.5 via ton serveur pour le MVP. L'interface du modèle est remplaçable : un petit modèle local pourra être testé ensuite.
- **Limite assumée.** Si Zwift change son fonctionnement, l'accès aux données du jeu peut casser. Les capteurs Bluetooth, basés sur des standards, sont le moins exposés.

* **Technologie.** TypeScript seul. La voix utilise whisper.cpp, livré avec l'application, donc rien à installer côté utilisateur.
* **Code ouvert.** Dépôt GitHub public sous licence AGPL-3.0 : une version modifiée exploitée en ligne doit publier son code.
* **Installation.** Niveau simple : capteurs en Bluetooth, aucun compte supplémentaire. Niveau avancé (phase 4) : Sauce for Zwift et un second compte Zwift pour lire les rivaux.
* **Abonnement.** Il couvre les appels au modèle. La clé d'API reste sur ton serveur, jamais dans l'application : le serveur vérifie l'abonnement (connexion, Stripe, limites d'usage) avant chaque appel.
* **Nom.** Pas de « Zwift » dans le nom du produit. Et surtout un nom qui fait parler et surtout NON utilisé ou pris donc disponible.

## Données

Le coach s'appuie sur trois familles de données, toutes lues avant la réponse, jamais devinées.

| Donnée | Source | Quand | Usage |
| --- | --- | --- | --- |
| Watts, bpm, cadence | Capteurs en Bluetooth | Live, chaque seconde | État actuel |
| Profil de course : distance restante, pente à venir | Saisie au départ, à confirmer en phase 0 | Au départ | Décider du moment d'attaquer |
| Meilleurs efforts 5 s, 1 min, 5 min, 20 min, puissance critique | Fichiers FIT de Zwift (dossier local) | Avant la course | Ce que tu peux tenir |
| Puissance et cardio sur les sorties passées | Fichiers FIT de Zwift (dossier local) | Avant la course | Ta fatigue typique sur effort long |
| Coureurs proches, leurs watts | Sauce for Zwift | Live, phase 4 | Lire les rivaux |
| Niveau et résultats passés des rivaux | ZwiftPower, profils publics | Avant ou pendant, phase 4 | Anticiper leur force |

**Indicateurs calculés en code :**

- Puissance moyenne sur 30 s et sur 5 min.
- Puissance critique et réserve d'énergie au-dessus de ce seuil, estimées à partir de tes meilleurs efforts, lus dans tes fichiers FIT.
- Durée tenable à une puissance cible : « 100 W de plus, tenable 5 minutes ».
- Temps restant estimé à ton allure actuelle.

Chaque indicateur est vérifié pour cohérence avant d'être transmis au modèle : une valeur aberrante (un pic de capteur, une donnée manquante) est signalée, pas utilisée.

## Voix et latence

L'objectif est une réponse en 4 secondes maximum après la fin de ta question. Les valeurs ci-dessous sont des cibles estimées, à mesurer sur ton Mac pendant le prototype.

| Étape | Cible (s) |
| --- | --- |
| Transcription Whisper en local | 0,5 à 1 |
| Préparation du contexte en code | moins de 0,1 |
| Réponse de Haiku 5.5, premier mot | 0,5 à 1 |
| Synthèse vocale, premier son | 0,3 à 1 |
| Total après la question | 1,5 à 3 |

**Choix de conception :**

- **Push-to-talk ou Push on parle puis on rePush pour couper l'enregistrement de la voix** : tu maintiens un bouton pendant que tu parles. Pas d'écoute permanente, donc pas de déclenchements par erreur pendant l'effort. ou **Push on parle puis on rePush pour couper l'enregistrement de la voix**
- **Réponses courtes** : deux phrases maximum, la décision d'abord (« Oui, 100 W pendant 5 minutes »), la raison ensuite.
- **Whisper plutôt que Wispr Flow** : Wispr Flow sert à dicter dans des champs de texte. Pour une chaîne automatique, Whisper en local est plus adapté et réutilise ton projet de dictée locale. À confirmer en testant.
- **Plan B texte** : si la voix est trop lente, la réponse s'affiche sur un écran secondaire ou sur le téléphone.

## Exigences et critères de réussite

Le MVP est réussi si tu l'utilises vraiment pendant une course et que ses conseils sont exploitables.

**Exigences fonctionnelles**

- [ ] Lire en continu watts, bpm et cadence depuis tes capteurs en Bluetooth.
- [ ] Calculer ton profil (meilleurs efforts, puissance critique) depuis tes fichiers FIT avant le départ.
- [ ] Déclencher une question par raccourci clavier.
- [ ] Transcrire la question en local.
- [ ] Donner une réponse de deux phrases maximum, décision en premier.
- [ ] Refuser de répondre, et le dire, si une donnée live manque ou paraît aberrante.

**Critères de réussite**

| Critère | Seuil |
| --- | --- |
| Délai entre la fin de la question et la réponse | 4 s maximum |
| Conseils jugés utiles sur 5 courses test | 4 sur 5 minimum |
| Cas où le coach te fait cramer (avis a posteriori) | 0 sur 5 |
| Plantages en pleine course | 0 |

## Risques et plan B

Pour le MVP, le risque principal est technique : lire tes capteurs en Bluetooth pendant que Zwift tourne, sans la distance restante du jeu. Sauce for Zwift, outil tiers que Zwift ne soutient pas officiellement, ne concerne que la phase 4.

| Risque | Gravité | Réponse |
| --- | --- | --- |
| Zwift ferme l'accès utilisé par Sauce. Des utilisateurs [anticipent ce scénario sur le forum Zwift](https://forums.zwift.com/t/are-data-overlays-like-sauce-for-zwift-cheating/590022?page=5). | Élevée | Le MVP n'en dépend pas : il lit tes capteurs directement en Bluetooth. |
| Conditions d'utilisation de Zwift. [Des joueurs jugent ces outils contraires aux conditions](https://zwiftinsider.com/s4z-apple-tv), d'autres non. Je n'ai pas trouvé de position officielle de Zwift. | Moyenne | Usage personnel uniquement, lecture seule, aucun stockage des données des autres coureurs. À relire avant tout lancement public. |
| Données des rivaux : [Zwift envoie jusqu'à 100 coureurs proches](https://forums.zwift.com/t/sauce-for-zwift/598301?page=7) au client, mais leur stockage soulève des questions de vie privée. | Moyenne | Pas d'historique conservé, lecture en direct seulement, données publiques pour le reste. |
| Latence trop haute pendant une attaque | Moyenne | Réponses courtes, modèle rapide, option texte. Le coach sert à décider, pas à réagir en une seconde. |
| Conseil erroné qui te fait cramer | Élevée | Calculs en code, vérification des données, message d'incertitude quand une valeur manque. |
| Distraction en course | Faible | Pas de lecture d'écran requise, réponses vocales courtes. |
| Les capteurs ne se lisent pas en parallèle de Zwift, ou ne donnent pas la distance restante du jeu | Élevée | À tester en phase 0 sur ton matériel. Solutions : distance saisie au départ, ou Sauce en option pour ta propre course. |

**Plan B technique :** lire les paquets réseau de Zwift avec une bibliothèque de capture. Le projet [zwifty-packets](https://github.com/ruffk/zwifty-packets/blob/main/README.md) le fait en Python, et l'API de capture existe nativement sur macOS. C'est plus lourd à mettre en place, donc réservé au cas où Sauce ne fonctionne plus.

## Feuille de route

Chaque phase a une condition de passage : on n'avance que si la précédente fonctionne en course réelle. Les durées sont à fixer avec toi.

| Phase | Contenu | Condition de passage |
| --- | --- | --- |
| 0. Préparation | Vérifier que tes capteurs se lisent en Bluetooth pendant que Zwift tourne, comment obtenir la distance restante, et si le Bluetooth se lit bien depuis une application de bureau (Electron ou Tauri) | Tes watts et ton bpm s'affichent en direct dans un terminal |
| 1. MVP texte | Application TypeScript qui lit les capteurs, calcule ton profil depuis tes fichiers FIT, les indicateurs et la décision, puis répond à une question tapée | Une réponse correcte en moins de 3 s sur une sortie d'entraînement |
| 2. Voix | Bouton, Whisper en local, synthèse vocale dans les écouteurs | Total sous 4 s sur 5 questions de suite |
| 3. Course réelle | Test sur 5 courses, journal des conseils jugés utiles ou non | Critères de réussite atteints |
| 4. Rivaux | Coureurs proches : lecture des paquets réseau de Zwift par notre propre code (faisabilité à valider, Sauce en dépannage), puis niveau via ZwiftPower | Le coach cite un rival pertinent dans une vraie course |
| 5. Windows | Port du script et de l'installation | Même test que la phase 2 sur PC |
| 6. Produit | Interface simple, installation en un clic, abonnement et serveur, cadre légal clarifié | Utilisateurs test hors de ton cercle |

**Mise en œuvre :** la phase 1 est en cours, en TypeScript seul (pas de Python dans le produit). Déjà fait : lecture des fichiers FIT, meilleurs efforts vérifiés contre Strava, puissance critique, réserve d'énergie, décision du coach (39 tests). Reste : lien avec les capteurs, voix, appel réel à Haiku. Ton niveau de code étant débutant, chaque phase reste petite et testable seule.

## Questions ouvertes

- [ ] Quel matériel te donne watts, bpm et cadence : home-trainer connecté, capteur de puissance, ceinture cardio ? Cela décide du plan B Bluetooth.
- [ ] Tu as des écouteurs ou une enceinte pendant les courses, et un micro qui capte ta voix malgré l'effort ?
- [ ] Pour la phase 4 (rivaux) : es-tu d'accord pour créer un second compte Zwift pour Sauce ?
- [ ] Quel prix d'abonnement : forfait fixe ou selon l'usage ? Pour la phase 4, un abonnement Sauce de [2 $ par mois](https://zwiftinsider.com/sauce-for-zwift/) était indiqué par Zwift Insider, à vérifier aujourd'hui.
- [ ] Tu veux garder Haiku 5.5, ou comparer avec un autre modèle rapide pendant la phase 1 ?
- [ ] Pour la phase 6 : le produit sera vendu par abonnement. Quelle cible : racers ou groupes de club ?
- [ ] Les capteurs ne donnent pas la distance restante du jeu : la saisir au départ te convient-il, ou veux-tu Sauce en option pour ta propre course ?
