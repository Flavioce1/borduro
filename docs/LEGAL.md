# Legal framework and privacy — Borduro

This document sets out the data protection principles and the usage limits of Borduro, a non-commercial open-source project.

## 1. "Local data first" architecture (GDPR)

- **On the user's computer only:**
  - `.fit` activity files (read-only).
  - Raw power, heart rate and cadence series.
  - Voice recordings (transcribed locally with `whisper.cpp`, then deleted from the temporary folder immediately).
  - Race journal (`userData/courses/`) and settings (access token encrypted at rest with the system keychain through `safeStorage`).
- **On our minimal server (`server/`):**
  - Receives only **aggregated facts that are already computed** (e.g. verdict, target watts, reserve percentage, time left), filtered field by field by `validateCoachRequest`.
  - Stores no race history, no FIT profiles, no audio data and no names of other riders.
  - Keeps only the question count per access token, in memory, for the hourly quota.

## 2. Sensors, game and rivals (read-only)

- **Bluetooth sensors:** open standard profiles (Cycling Power 0x1818, Fitness Machine 0x1826, Heart Rate 0x180D), **read-only** (no resistance command is ever sent).
- **Rivals (phase 4, optional):**
  - Feature disabled by default.
  - Live reading only, kept **strictly in memory** during the race and cleared when it stops.
  - No rival's personal name is sent to the server or to the language model (`riderLabel: "Rider ahead"`).
  - Before using rival reading, check compliance with the current terms of use of the virtual cycling platform in use.

## 3. Sports and health disclaimer

Borduro provides mathematical estimates (critical power, Skiba's W′ model) for guidance only, to help manage effort. The application is neither a medical device nor a cardiac monitoring tool. Users remain solely responsible for the intensity of their effort and for their physical safety.

## 4. If you distribute a version of Borduro

- Never put an API key in the application: it stays in `server/.env`, on the server.
- If your server is reachable by other people, publish who hosts it and how to contact you, and log only aggregated facts.
- Do not use a third-party brand in the name of a derived version (see [BRANDING.md](./BRANDING.md)).
