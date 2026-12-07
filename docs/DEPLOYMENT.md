# Deployment and distribution

## 1. API server (`server/`)

The server is self-hosted and keeps no race state: it checks the access token, applies an hourly quota and calls the model with SSE streaming.

### Configuration (`server/.env`)

Copy `server/.env.example` to `server/.env` and fill in:
- `ANTHROPIC_API_KEY`: Anthropic API key (never leaves the server).
- `COACH_MODEL`: model identifier (e.g. `claude-haiku-4-5-20251001`).
- `COACH_TOKENS`: accepted access tokens, comma-separated. Choose long random values (`openssl rand -hex 24`) and paste yours into **Settings → Coach server**.
- `COACH_PER_HOUR`: maximum number of questions per hour and per token.

`server/.env` is ignored by Git and by Docker (`.dockerignore`): the key ends up neither in the repository nor in the image.

### Docker deployment (VPS / Fly.io / Railway)

```bash
docker build -f server/Dockerfile -t borduro-server .
docker run -d --name coach-server \
  -p 8787:8787 \
  --env-file server/.env \
  borduro-server
```

Put an HTTPS reverse proxy in front of port `8787` (Caddy, or Nginx with `proxy_buffering off` for SSE streaming).

### Endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Health check |
| `GET` | `/v1/me` | Checks the access token and returns the remaining quota |
| `POST` | `/v1/phrase` | Rephrases validated facts (JSON or `Accept: text/event-stream`) |

## 2. Packaging the application (macOS & Windows)

Configuration in `electron-builder.yml`, macOS entitlements in `build/entitlements.mac.plist`.

- **Check the bundle locally:** `npm run pack` (builds `dist/` without creating an installer).
- **macOS installer (`.dmg` + `.zip`):** `npm run dist:mac`
  - For Apple notarization: set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` and the `Developer ID Application` certificate.
- **One-click Windows installer (NSIS `.exe` + portable):** `npm run dist:win` (run on Windows or through GitHub Actions `windows-latest`).
- **Natural voice runtime:** `pack` and `dist:*` first run `scripts/fetch-tts-runtime.mjs`, which puts the sherpa-onnx
  addon and its ONNX Runtime library for each target architecture in `build/tts-runtime/<platform>-<arch>/` (ignored by
  git, checked against the integrity in `package-lock.json`); `extraResources` copies it to `resources/tts-runtime/`,
  outside the asar archive. The voice model itself (~145 MB) is never packaged: the app downloads it into
  `userData/voices/` on first use. Without the runtime, the app falls back to the system voices.

## 3. Local speech recognition (`whisper.cpp`)

- On macOS: `brew install whisper-cpp` installs `whisper-cli`, which is detected automatically.
- In the application: **Settings → Appearance and race → Download voice model (75 MB)** downloads `ggml-tiny.bin` into `userData/models/`.
- To ship a bundled binary in the installers, place `whisper-cli` (and `whisper-cli.exe` on Windows) in `resources/whisper/`, then add `extraResources` to `electron-builder.yml`.
