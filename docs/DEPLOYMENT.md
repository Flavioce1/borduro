# Déploiement et distribution (Phase 6)

## 1. Serveur API (`server/`)

Le serveur est sans état de course : il vérifie les abonnements, applique les quotas horaires et appelle Anthropic en streaming SSE.

### Configuration (`server/.env`)

Copie `server/.env.example` en `server/.env` et renseigne :
- `ANTHROPIC_API_KEY` : clé API Anthropic (ne quitte jamais le serveur).
- `COACH_MODEL` : identifiant du modèle (ex. `claude-haiku-4-5-20251001`).
- `COACH_SUBSCRIBERS_FILE` : fichier JSON persistant des abonnés (ex. `/data/subscribers.json`).
- `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`, `PUBLIC_URL` : activent les endpoints `/v1/billing/checkout`, `/v1/billing/portal` et `/v1/webhooks/stripe`.

### Déploiement Docker (VPS / Fly.io / Railway)

```bash
docker build -f server/Dockerfile -t coach-course-server .
docker run -d --name coach-server \
  -p 8787:8787 \
  -v coach_data:/app/server/data \
  --env-file server/.env \
  coach-course-server
```

Placer un reverse proxy HTTPS devant le port `8787` (Caddy ou Nginx avec `proxy_buffering off` pour le streaming SSE).

### Endpoints disponibles

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/health` | Sonde de santé |
| `GET` | `/v1/me` | Vérifie le jeton d’abonné et renvoie le quota restant |
| `POST` | `/v1/phrase` | Reformule des faits validés (JSON ou `Accept: text/event-stream`) |
| `POST` | `/v1/billing/checkout` | Crée une session Stripe Checkout |
| `POST` | `/v1/billing/portal` | Ouvre le portail client Stripe (jeton actif requis) |
| `POST` | `/v1/webhooks/stripe` | Active / suspend automatiquement les jetons (HMAC-SHA256 vérifié) |

## 2. Empaquetage de l’application (macOS & Windows)

Configuration dans `electron-builder.yml` + entitlements macOS dans `build/entitlements.mac.plist`.

- **Vérifier le bundle localement :** `npm run pack` (génère `dist/` sans créer d’installeur).
- **Installeur macOS (`.dmg` + `.zip`) :** `npm run dist:mac`
  - Pour la notarisation Apple : définir `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` et le certificat `Developer ID Application`.
- **Installeur Windows 1-clic (`.exe` NSIS + portable) :** `npm run dist:win` (exécutable depuis Windows ou via GitHub Actions `windows-latest`).

## 3. Voix locale (`whisper.cpp`)

- Sur macOS : `brew install whisper-cpp` installe `whisper-cli`, détecté automatiquement.
- Dans l’application : **Réglages → En course → Télécharger le modèle vocal (75 Mo)** télécharge `ggml-tiny.bin` dans `userData/models/`.
- Pour livrer un binaire embarqué dans les installeurs, placer `whisper-cli` (et `whisper-cli.exe` sur Windows) dans `resources/whisper/` puis ajouter `extraResources` dans `electron-builder.yml`.
