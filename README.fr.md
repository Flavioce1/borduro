# Borduro

*English version: [README.md](README.md)*

Coach de course cycliste en temps réel, pour les courses en ligne sur home-trainer (macOS et Windows).
L’application lit tes capteurs en Bluetooth (puissance, cardio, cadence), calcule ton profil depuis tes fichiers FIT locaux, écoute tes questions à la voix ou au clavier et répond en une ou deux phrases dans tes écouteurs.

Principe : **le code calcule** (puissance critique, réserve W′, pont vers un groupe, niveau d’un rival), **le modèle reformule** uniquement des faits déjà vérifiés. Tes fichiers FIT, tes séries de watts et tes enregistrements vocaux restent sur ton ordinateur.

Spécification : [docs/PRD.md](docs/PRD.md) · Conception IA (en anglais) : [docs/AI-DESIGN.md](docs/AI-DESIGN.md) · Design system : [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md) · Déploiement : [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · Cadre légal : [docs/LEGAL.md](docs/LEGAL.md).

## Démarrer

1. Node 22 ou plus (`node -v`).
2. `npm install`
3. Vérification complète : `npm run typecheck && npm test && npm run test:e2e`

## Lancer l’application

1. Serveur du coach (détient la clé API et vérifie les abonnements) :
   - sans clé (mode simulé avec streaming) : `npm run server:fake`
   - avec Haiku : copie `server/.env.example` en `server/.env`, remplis `ANTHROPIC_API_KEY`, puis `npm run server`
2. Application de bureau : `npm run dev`
3. Au premier lancement, **Première installation** détecte tes sorties Zwift, tes capteurs et ton serveur.
4. Dans **Départ**, choisis **Direct Zwift** ou **Rejeu FIT**, indique la distance cible et démarre.
5. En course (fenêtre flottante, thème clair ou sombre) :
   - **Attaquer ?** (`⌘⇧A` / `Ctrl Maj A`) ou **Mon état ?** (`⌘⇧E` / `Ctrl Maj E`)
   - **Micro** (`⌘⇧V` / `Ctrl Maj V`) : dictée locale via `whisper.cpp` (à activer dans Réglages)
   - **Autre** : question libre avec durée (« +80 W pendant 2 min ? ») ou rivaux (« je reste ici ou je saute ? », « celui devant est-il fort ? »)
   - Réponse lue à voix haute (désactivable en un clic).
6. Après la course, note l’utilité des conseils et si tu t’es cramé dans **Bilan** ou **Journal** (suivi des 5 courses + export Markdown).

## Empaquetage (Mac & Windows)

- Vérifier le bundle localement : `npm run pack`
- Générer l’installeur macOS (`.dmg` / `.zip`) : `npm run dist:mac`
- Générer l’installeur Windows 1-clic (`.exe` NSIS) : `npm run dist:win`

## Organisation du code

- `src/history` : lecture des fichiers FIT.
- `src/engine` : courbe de puissance, puissance critique, réserve W′.
- `src/rivals` : regroupement de peloton, calcul de pont et évaluation de rival (Phase 4).
- `src/coach` : compréhension des questions, décision chiffrée, validation stricte et prompts.
- `src/sensors`, `src/race`, `src/live` : Bluetooth standard, suivi `inProgressActivity.fit`, session en direct.
- `server/` : serveur API minimal (streaming SSE, quotas, abonnements & webhooks Stripe, `Dockerfile`).
- `app/` : application Electron multiplateforme (main, preload sandboxé, renderer React + shadcn/ui + AffectUI).

## Licence

Copyright (c) 2026 Flavien Hue.

Logiciel libre sous licence [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).
Tu peux l'utiliser, le modifier et le redistribuer. Si tu fais tourner une version modifiée
(application ou serveur) pour d'autres personnes, y compris via le réseau, tu dois publier son code source
sous la même licence.

Contribuer : [CONTRIBUTING.md](CONTRIBUTING.md) · Code de conduite : [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · Sécurité : [SECURITY.md](SECURITY.md).

Borduro est un projet indépendant, sans lien avec Zwift, Wahoo ou les autres marques citées. Les chiffres de puissance et de fatigue sont des estimations de modèle, pas un avis médical.
