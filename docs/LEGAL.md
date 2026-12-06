# Legal framework and privacy — Borduro

This document sets out the data protection principles and the usage limits of Borduro, a non-commercial open-source project.

## 1. "Local data first" architecture (GDPR)

- **On the user's computer only:**
  - `.fit` activity files (read-only).
  - Raw power, heart rate and cadence series.
  - Voice recordings (transcribed locally with `whisper.cpp`, then deleted from the temporary folder immediately).
  - Race journal (`userData/courses/`) and settings (access token and the rider's own API keys encrypted at rest with the system keychain through `safeStorage`; the keys are never sent back to the interface).
- **On our minimal server (`server/`):**
  - Receives only **aggregated facts that are already computed** (e.g. verdict, target watts, reserve percentage, time left), filtered field by field by `validateCoachRequest`.
  - Stores no race history, no FIT profiles, no audio data and no names of other riders.
  - Keeps only the question count per access token, in memory, for the hourly quota.
- **With the rider's own AI (optional, chosen in Settings):**
  - Own API key (Anthropic or an OpenAI-compatible provider): the same aggregated facts go straight from the computer to that provider, under the rider's own account and that provider's terms. The Borduro server is not involved.
  - Local model (Ollama, LM Studio): the facts stay on the computer.

## 2. Sensors, game and rivals (read-only)

- **Bluetooth sensors:** open standard profiles (Cycling Power 0x1818, Fitness Machine 0x1826, Heart Rate 0x180D), **read-only** (no resistance command is ever sent). Borduro subscribes to the trainer's Fitness Machine Status notifications to read the grade the game sends it; it never writes the control point, so it never takes control of the trainer.
- **Rivals (phase 4, optional):**
  - Feature disabled by default.
  - Live reading only, kept **strictly in memory** during the race and cleared when it stops.
  - No rival's personal name is sent to the server or to the language model (`riderLabel: "Rider ahead"`).
  - Before using rival reading, check compliance with the current terms of use of the virtual cycling platform in use.

- **Strava (optional):**
  - Uses the rider's **own** Strava API application (client ID and secret entered in the app); no Borduro credentials exist or ship with the code.
  - Scopes `read,activity:read_all,profile:read_all`: the rider's own activities and weight only. The Strava API gives no access to other riders' activities.
  - Kept on the computer in `userData/strava.json` (mode 600): the client secret and tokens are encrypted with the system keychain; for each ride, a summary (name, date, distance, time, average power and heart rate) and its power curve (best 5 s, 1, 5 and 20 min). Raw streams are read, reduced to the curve, and never stored.
  - Sent to the coach server: only the distance ridden in the last 7 days, as one of the aggregated facts, and only if Strava was updated in the last 2 days.
  - **Disconnect Strava** revokes access on Strava (`/oauth/deauthorize`) and deletes the Strava data kept on the computer.

## 3. Sports and health disclaimer

Borduro provides mathematical estimates (critical power, Skiba's W′ model) for guidance only, to help manage effort. The application is neither a medical device nor a cardiac monitoring tool. Users remain solely responsible for the intensity of their effort and for their physical safety.

## 4. If you distribute a version of Borduro

- Never put an API key in the application: it stays in `server/.env`, on the server. Riders who bring their own key enter it themselves in Settings.
- If your server is reachable by other people, publish who hosts it and how to contact you, and log only aggregated facts.
- Do not use a third-party brand in the name of a derived version.
