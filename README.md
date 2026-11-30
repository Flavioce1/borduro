# coach-course

Coach de course cycliste en temps réel, pour les courses en ligne sur home-trainer.
L'application lit tes capteurs en Bluetooth (puissance, cardio, cadence), calcule ton
profil depuis tes fichiers FIT locaux, puis répond à « je peux attaquer ? » en une ou deux phrases.

Principe : le code calcule (puissance critique, réserve W', décision), le modèle de langage
ne fait que reformuler des faits déjà calculés. Tes données restent sur ton ordinateur.

Spécification complète : [docs/PRD.md](docs/PRD.md). Règles d'interface : [docs/UI-GUIDE.md](docs/UI-GUIDE.md).

## Démarrer
1. Installe Node 22 ou plus.
2. `npm install`
3. `npm test` puis `npm run typecheck`
4. Profil depuis tes fichiers FIT :
   `npx tsx scripts/best-efforts.ts "$HOME/Documents/Zwift/Activities"`

## Banc d'essai capteurs (phase 0)
`npm run dev` ouvre l'application. Protocole et résultats : [docs/PHASE0.md](docs/PHASE0.md).

## Organisation du code
- `src/history` : lecture des fichiers FIT.
- `src/engine` : courbe de puissance, puissance critique, réserve W'.
- `src/coach` : décision go / partial / no et message envoyé au modèle.
- `src/sensors` : décodage des trames Bluetooth standard et contrôle des valeurs.
- `src/race` : distance restante (fichier de sortie en cours de Zwift).
- `src/adapters` : sources de données (rejeu d'une sortie).
- `app/` : application Electron (main = Node, preload = pont sécurisé, renderer = interface).
- Design system : [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).

## Licence
Logiciel propriétaire, tous droits réservés. Voir [LICENSE](LICENSE).
