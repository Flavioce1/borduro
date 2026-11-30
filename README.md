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

## Lancer l'application
1. Serveur du coach (garde la clé du modèle, jamais l'application) :
   - sans clé, réponses simulées : `npm run server:fake`
   - avec Haiku : copie `server/.env.example` en `server/.env`, remplis `ANTHROPIC_API_KEY`, puis `npm run server`
2. Dans un second terminal : `npm run dev`.
3. Au premier lancement, l'écran « Première installation » vérifie tes sorties, tes capteurs et le serveur.
   Tout se modifie ensuite dans « Réglages » (dossier, marge de sécurité, écart d'attaque, serveur).
4. Avant la course : choisis « Capteurs » ou « Rejeu d'une sortie », saisis la distance, « Départ ».
5. En course : tape ta question (« je peux attaquer ? », « +80 W ? », « comment je suis ? »,
   « il reste 5 km, je peux partir à 300 W ? ») puis Entrée.

Banc d'essai des capteurs (phase 0) : lien « Banc d'essai » en haut de l'écran.
Protocole et résultats : [docs/PHASE0.md](docs/PHASE0.md).

## Organisation du code
- `src/history` : lecture des fichiers FIT.
- `src/engine` : courbe de puissance, puissance critique, réserve W'.
- `src/coach` : décision go / partial / no et message envoyé au modèle.
- `src/sensors` : décodage des trames Bluetooth standard et contrôle des valeurs.
- `src/race` : distance restante (fichier de sortie en cours de Zwift).
- `src/live` : suivi de la course en direct (réserve W', moyennes 30 s et 5 min, coupures).
- `server/` : serveur minimal (abonné, vérification des faits, appel au modèle).
- `src/adapters` : sources de données (rejeu d'une sortie).
- `app/` : application Electron (main = Node, preload = pont sécurisé, renderer = interface).
- Design system : [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).

## Licence
Logiciel propriétaire, tous droits réservés. Voir [LICENSE](LICENSE).
