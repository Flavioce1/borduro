# Deployment and distribution

## 1. API server (`server/`)

The server is self-hosted and keeps no race state: it checks the access token, applies an hourly quota and calls the model with SSE streaming.

### Configuration (`server/.env`)

Copy `server/.env.example` to `server/.env` and fill in:
- `ANTHROPIC_API_KEY`: Anthropic API key (never leaves the server).
- `COACH_MODEL`: model identifier (e.g. `claude-haiku-4-5-20251001`).
- `COACH_TOKENS`: accepted access tokens, comma-separated. Choose long random values (`openssl rand -hex 24`), then choose **Borduro server** in **Settings → Coach AI** and paste yours.
- `COACH_PER_HOUR`: maximum number of questions per hour and per token, a whole number (120 by default).

The server refuses to start rather than run open: without a key or a token, with a quota or a port it cannot read, or
with the public `dev-token` or a token under 16 characters on an address other than this computer
(`server/config.ts`). The Docker image is always in that last case. Wrong tokens are answered 401 and not counted:
the length of the token is what protects the server.

`server/.env` is ignored by Git and by Docker (`.dockerignore`): the key ends up neither in the repository nor in the image.

### Docker deployment (VPS / Fly.io / Railway)

```bash
docker build -f server/Dockerfile -t borduro-server .
docker run -d --name coach-server \
  -p 127.0.0.1:8787:8787 \
  --env-file server/.env \
  borduro-server
```

Put an HTTPS reverse proxy in front of port `8787` (Caddy, or Nginx with `proxy_buffering off` for SSE streaming); the
app refuses a remote server in `http://`. The port is published on `127.0.0.1` only, so that nobody can go around the
proxy: use `-p 8787:8787` if the proxy runs on another machine. The image sets `HOST=0.0.0.0` itself, so leave `HOST`
out of the `--env-file`. The server does not run as root. `docker stop` lets the answers under way finish, for 8 seconds at most.

To try the image without a key: `docker run --rm -p 127.0.0.1:8787:8787 borduro-server --fake` (simulated answers,
token `dev-token`). CI builds the image and asks it a question this way on every pull request.

### Endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Health check |
| `GET` | `/v1/me` | Checks the access token and returns the remaining quota |
| `POST` | `/v1/phrase` | Rephrases validated facts (JSON or `Accept: text/event-stream`) |

## 2. Packaging the application (macOS & Windows)

Configuration in `electron-builder.yml`, macOS entitlements in `build/entitlements.mac.plist`. The reasons that macOS
shows with each permission request are in `extendInfo` (English) and `build/fr.lproj/InfoPlist.strings` (French).

- **Check the bundle locally:** `npm run pack` (builds `dist/` without creating an installer).
- **macOS installers (`.dmg`, one per architecture):** `npm run dist:mac`
  - For Apple notarization: set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` and the `Developer ID Application` certificate.
- **One-click Windows installer (NSIS `.exe` + portable):** `npm run dist:win` (run on Windows or through GitHub Actions `windows-latest`).
- **What goes into the app:** the built files in `out/`. `node_modules` stays out, so a package the main process imports
  must be built into `out/` (`externalizeDeps` in `electron.vite.config.ts`); CI starts each packaged app and would catch
  one left out.
- **Licenses:** `scripts/licenses.mjs` writes the license of everything in the app in `resources/licenses/`, which
  **Settings → Open-source licenses** opens; packaging stops if a text is missing. `npm run build` compares the packages
  built into the app with [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md): a new package needs a row there. After an
  update of sherpa-onnx, `licenses/sherpa-onnx.txt` is updated by hand from its `cmake/` folder.
- **Natural voice runtime:** `pack` and `dist:*` first run `scripts/fetch-tts-runtime.mjs`, which puts the sherpa-onnx
  addon and its ONNX Runtime library for each target architecture in `build/tts-runtime/<platform>-<arch>/` (ignored by
  git, checked against the integrity in `package-lock.json`); `extraResources` copies it to `resources/tts-runtime/`,
  outside the asar archive. The voice model itself (~221 MB) is never packaged: the app downloads it into
  `userData/voices/` when the rider accepts. Without the runtime, the app falls back to the system voices.
- **C++ runtime on Windows:** ONNX Runtime for Pocket and the screen reader needs four DLLs of Microsoft's C++ runtime,
  which a new PC does not have. `scripts/fetch-tts-runtime.mjs` copies them from the Visual Studio of the computer that
  builds, next to `onnxruntime_binding.node`: Windows looks there before any other copy, so an older one installed by
  another program is never used. sherpa-onnx and `whisper-cli` contain their C++ runtime. Packaging stops without them.

All three first build `whisper-cli` (section 3); packaging stops if the binary for an architecture is missing
(`scripts/whisper/check-bundled.cjs`). CI builds installers without a certificate for every pull request and push to `main` (`package` job in
`.github/workflows/ci.yml`, with `CSC_IDENTITY_AUTO_DISCOVERY=false`) and keeps them as artifacts for 7 days.

### Installing, updating and removing Borduro on Windows

[INSTALL.md](INSTALL.md) tells riders what they will see. Behind it:

- The installer writes to `%LOCALAPPDATA%\Programs\borduro` (about 380 MB) for the current Windows user, without
  administrator rights. To update, it closes Borduro as its close button does, so a race under way can be resumed.
- The portable version unpacks itself in `%TEMP%` at each start, and shares its data with the installed app.
- API keys and the Strava connection are encrypted for this Windows account. On another computer or account, a copied
  `%APPDATA%\borduro` keeps the settings and the races, but Borduro asks for the keys again.

In CI, `scripts/check-windows-install.mjs` installs, updates and uninstalls with the real installer while Borduro runs,
and starts the portable version. SmartScreen's message can only be seen on a PC, with a file downloaded by a browser.

### Releasing a version

`.github/workflows/release.yml` builds a release from a commit of `main`. It runs all of CI on it first, so the files
published are the ones that were checked, and writes their SHA-256 sums.

1. On `main`: the version in `package.json` (and `package-lock.json`) and in `CITATION.cff`, a section for it in
   `CHANGELOG.md` with the date of the day (`## [0.1.0] - 2026-12-31`), and its text in `docs/releases/<version>.md`.
2. GitHub → **Actions → Release → Run workflow**, with **Put the files in a draft release** ticked. After 10 to 30
   minutes the draft holds the two `.dmg`, the two `.exe` and `SHA256SUMS.txt`. Only the owner of the repository sees it.
   Without the box, the same files stay in the workflow run for 30 days, and no draft is made.
3. Download them **from the draft with a browser**, on a Mac and on a PC that never had Borduro, and follow
   [INSTALL.md](INSTALL.md) to the letter. macOS and SmartScreen only warn about a file that a browser downloaded: CI
   cannot see it.
4. On the draft, **Publish release**: this creates the tag `v<version>` and makes the files public. If something is
   wrong, delete the draft instead: nothing was public. After the first release, say in the README that there is one.

## 3. Local speech recognition (`whisper.cpp`)

Voice questions need nothing installed by the rider: the engine ships inside the app and the speech model
downloads when the rider accepts it.

### The engine: `whisper-cli`, built from a pinned release

- `npm run whisper:build` clones whisper.cpp at the tag pinned in `scripts/whisper/version.mjs` (checked against
  its commit), builds `whisper-cli` and writes it to `resources/whisper/<platform>-<arch>/`, with whisper.cpp's
  licence and a `build-info.json` (version, flags, SHA-256). The folder is git-ignored. On macOS,
  `npm run whisper:build -- --arch x64` cross-builds the Intel binary on Apple Silicon (and `--arch arm64` the
  reverse). It needs git, CMake and a C++ compiler (Xcode command line tools, or Visual Studio 2022 with the C++
  workload); set `CMAKE` if CMake is not on the `PATH`.
- `electron-builder.yml` copies `resources/whisper/darwin-${arch}` (or `win32-${arch}`) to `<resources>/whisper`
  through `extraResources`, so each installer carries the binary for its own architecture.
- The binary is a single file: whisper.cpp and ggml are linked statically, OpenMP is off, and on Windows the C
  runtime is linked statically (`/MT`), so no DLL or Visual C++ redistributable is needed. Its manifest makes UTF-8 its
  code page (Windows 10 1903 or later): without it, it cannot open a model in `C:\Users\Éloïse`. On macOS it links only
  system frameworks (Accelerate, Metal, Foundation); the build script checks this with `otool -L`.
  - **macOS arm64:** Metal on, shaders embedded in the binary (8 MB).
  - **macOS x64 and Windows x64:** CPU only, with AVX2/FMA/F16C (nearly every Intel Mac and PC since 2013).
    An older processor is told so instead of failing at each question: a build without AVX2 would be six times slower.
    Metal stays off on Intel Macs: it is untested on their GPUs, and the CPU path cannot fail on a missing GPU feature.
- Lookup order in the app (`whisperBinaryCandidates` in `app/main/whisper.ts`): the path set in the settings
  (`whisperBinaryPath`, no screen for it), then the bundled binary, then Homebrew (`/opt/homebrew/bin`,
  `/usr/local/bin`), then the `PATH`. Each candidate is started once with `-h`; one that cannot start is skipped,
  so a broken bundled binary falls back to an installed whisper.cpp. In development the bundled binary is read
  from `resources/whisper/<platform>-<arch>/`.
- In CI, the `package` job caches `resources/whisper` under a key made from `scripts/whisper/build.mjs` and
  `version.mjs`: the binaries are rebuilt only when the version or the flags change.
- To update whisper.cpp: change the tag and commit in `scripts/whisper/version.mjs`, run `npm run whisper:build`,
  ask a voice question in French and in English, and update `THIRD_PARTY_NOTICES.md`.

### macOS signing and the hardened runtime

There is no Apple Developer certificate yet, so the macOS app is signed ad hoc (`identity: "-"` in
`electron-builder.yml`); `npm run pack` skips signing (`-c.mac.identity=null`).

- An ad hoc signature names no developer: macOS still stops a copy downloaded with a browser the first time. The rider
  opens it from System Settings → Privacy & Security → **Open Anyway**. Without a signature on the whole app, macOS
  says instead that the app is "damaged" and offers no way to open it.
- `scripts/check-mac-app.sh` runs in CI: it checks the signature of the app inside each `.dmg` and its permission
  requests in French, then starts it. It does not replace a try with a browser download on a second Mac.
- macOS ties a permission to the signature, and an ad hoc signature changes with each build. After **every update** the
  rider must allow Screen Recording again (needed only to read Rouvy or MyWhoosh), often by removing Borduro from the
  list and adding it back. A Developer ID certificate, the same from one version to the next, would end this.
  For the same reason, macOS may ask for the Mac password after an update, before the window shows, to give the new
  version the key that protects the API keys (`borduro Safe Storage` in the keychain). Not yet seen on a Mac.
- Two copies of the app with the same identifier share one permission, tied to the signature of only one of them. A test
  build installed beside the usual app needs its own identifier: set `CFBundleIdentifier` in its `Info.plist` with
  `PlistBuddy`, then sign it again with
  `codesign --force --sign - --identifier <id> --preserve-metadata=entitlements <app>`.
- The hardened runtime is off: with an ad hoc signature it refuses to load the app's own frameworks.
- **With a certificate:** remove `identity`, set `hardenedRuntime: true`, and set the notarization variables of
  section 2.

- Apple Silicon refuses to run code without a signature. The arm64 linker signs `whisper-cli` ad hoc, and the
  build script signs both macOS binaries ad hoc again (`codesign --sign -`) after copying them. Packaging signs them
  once more with the rest of the app.
- With a Developer ID, electron-builder (`@electron/osx-sign`) signs every Mach-O file in the bundle, including
  `Contents/Resources/whisper/whisper-cli`, with the hardened runtime and `entitlementsInherit`. Notarization
  requires exactly that (Developer ID, hardened runtime, secure timestamp on every executable). Check it with
  `codesign --verify --deep --strict --verbose=2 Borduro.app` and
  `codesign -dv --entitlements - Borduro.app/Contents/Resources/whisper/whisper-cli`.
- `whisper-cli` needs no entitlement of its own: it reads a WAV file (no microphone access, the app records), does
  not generate code (Metal compiles its shaders in a system service), and links no third-party library, so library
  validation passes. The inherited entitlements (JIT, microphone, Bluetooth) are harmless to it.
- Gatekeeper: the binary is started by the app, never opened by the rider, so it is covered by the check of the
  app itself. A copy downloaded with a browser is not tested yet: check that a voice question works after
  installing from the `.dmg` on a second Mac (**Open Anyway** the first time).

### The speech model

- Downloaded once into `userData/models/` from a pinned revision of
  [ggerganov/whisper.cpp on Hugging Face](https://huggingface.co/ggerganov/whisper.cpp), then checked against its
  size and SHA-256 (`WHISPER_MODELS` in `app/main/whisper.ts`) before it is moved into place. Three attempts, with
  a pause between them; a stalled transfer is cut after 30 s.
- Never started by itself: only by a button that gives its size, in the **Voice** step of the first-time setup or in
  **Settings → Voice input**. A voice question asked without the model says what is missing and where to get it.
- Default: `ggml-base-q5_1.bin` (60 MB). An existing `ggml-tiny.bin` keeps working; Settings then offers the more
  accurate model.
- When the model is ready, and again 5 s after launch, the app runs whisper once on a second of silence. On a Mac
  the first run of a new binary compiles the Metal shaders (4.4 s measured on an M5 Pro, about 6 s from inside
  the app bundle); doing it ahead keeps the first real question at 0.2 s.

### Measured speed

Time from the end of the recording to the text: one `whisper-cli` run (start, model load, transcription), on
2 to 3 s questions spoken by the macOS voices in French and English, median of 3 runs, on an Apple M5 Pro
(18 cores), December 2026. Beam search (whisper.cpp's default of 5), language fixed, no timestamps.

| Model | Size | Metal (bundled arm64) | CPU, 8 threads (`-ng`) | "Il reste combien de kilomètres avant l'arrivée ?" / "How many watts should I push to the finish?" |
| --- | --- | --- | --- | --- |
| `ggml-tiny.bin` | 78 MB | 0.17 s | 0.26 s | "combien de *qu'il en mettre*" / "How many *while still* I push" |
| `ggml-base-q5_1.bin` (default) | 60 MB | 0.21 s | 0.40 s | right / "How many *words did* I push to finish" |
| `ggml-base.bin` | 148 MB | 0.22 s | 0.38 s | right / "How many *words did* I push" |
| `ggml-small-q5_1.bin` | 190 MB | 0.35 s | 0.78 s | right / right |

On the other test sentences, `base` and `tiny` both dropped the leading "Est-ce" of "Est-ce que je peux attaquer
maintenant ?", and neither got "Combien de temps je tiens à ce rythme ?"; `small` got the first one. `base-q5_1`
is the best trade: the size of `tiny` or less, nearly its speed, and the place names, distances and numbers right
more often. Real voices in a pain cave will do worse than the macOS voices: field reports are welcome.

With Homebrew's `whisper-cli` 1.9.6 (Metal, 4 threads): tiny 0.22 s, base 0.27 s, base-q5_1 0.25 s; on the CPU
only with 4 threads: tiny 0.65 s, base-q5_1 1.0 s. Through the app's main process (status check, temporary WAV,
`whisper-cli`), a question takes 0.17 to 0.20 s on the same Mac.

On Windows (GitHub's runner, 4 logical cores of a server processor, so 2 threads), a 3 to 5 s question takes 1.4 to
2.6 s. A game that keeps every core busy made it much slower: 6.7 s beside 4 busy threads, 13 s beside 6 and up to 38 s,
past the limit of 30 s, beside 8. The app now gives `whisper-cli` a priority just above normal there, and the same
questions take 2 to 3 s. More threads than free cores are the worst case (4 threads beside 4 busy ones: over a minute).

Flags kept and dropped:

- `-l <app language>`: no language detection pass, and no French question read as English.
- `-nt -np`: no timestamps, no progress output.
- `-t`: half the logical cores, between 2 and 8. On the CPU, 8 threads were 1.5 to 1.6× faster than 4 and 12
  about 10 % faster than 8, but 16 were nearly 3× slower (efficiency cores); the cap leaves room for the game.
- Beam search kept: greedy decoding (`-bs 1 -bo 1`) saved 5 to 10 % but misheard more French.
- Rejected: a reduced audio context (`-ac 512`, 2× faster on the CPU, but garbled French) and an initial prompt
  with cycling words (fixed "watts", but made `base` invent a sentence on silence).
- Not done yet: keeping the model loaded between questions (`whisper-server`) would save the 0.1 s of start-up
  and model load per question.

### The larger speech model (optional)

Once whisper's model is there, Settings offers a second one: Parakeet Ultra (672 MB, `app/main/parakeet.ts`). It runs
in sherpa-onnx, the runtime already shipped for the natural voice, in a utility process (`app/main/parakeetWorker.ts`).
It loads when the race window opens and leaves with it, because it holds about 900 MB of memory. Whisper stays the
default and answers when this model is missing or fails, and alone after two failures in a row. Whisper also answers
while the model loads, and when Parakeet, which guesses the language, writes in another alphabet.

Measured in December 2026 with `scripts/hearing-eval/` on 300 questions kept aside (half French, half English), read by
synthetic voices, mixed with recorded fans, engines and breathing, and captured by the app's own recorder in Chromium.
"Right" means that the question parser found the expected intent and numbers; for the same questions typed it is 74 %.
Seconds per question on a 4-core Linux virtual machine without a GPU, on clips recorded in race noise:

| Model | Download | Words wrong | Right | Right, French | Right, English | 2 threads, median (95th percentile) | 4 threads |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ggml-base-q5_1.bin` | 60 MB | 34 % | 52 % | 50 % | 55 % | 2.4 s (2.6 s) | 1.3 s (1.5 s) |
| Parakeet Ultra, int8 | 672 MB | 19 % | 61 % | 63 % | 59 % | 0.24 s (0.42 s) | 0.24 s (0.33 s) |

- The times leave out loading the model for Parakeet (about 2 s, 10 s the first time from a slow disk, once per race)
  and include it for `whisper-cli`, as in the app. With Metal, whisper is much faster than here (see above).
- On 240 short commands spoken by real people (not about cycling, 47 French speakers), in the same race noise, words
  wrong fell from 72 % to 18 % in French and from 58 % to 31 % in English.
- On 60 clips without speech (fans, breathing, coughs), whisper wrote a noise such as `*bruit de la pause*` on 17 and
  Parakeet "Oh" on 1. `cleanWhisperOutput` turns both into "No speech detected".
- Tried on other questions and left out: a low-pass filter before the 16 kHz conversion and a longer recording after
  the key (no gain), the same level for every recording (worse), a spoken sentence before the question (a small gain,
  for one more file and some lost questions). An initial prompt still makes whisper invent sentences on noise.
- The gain is clear in French and in race noise (44 % right with whisper, 56 % with Parakeet), and could be chance in
  English. Questions taken for another one went from 16 % to 15 %, which could be chance too.
- A 4-bit export understands about as much (60 %) for 410 MB. It was left out because only a personal account publishes it.
- Not measured: real riders. Nothing was run on macOS or Windows: the runtime there holds the same functions.
