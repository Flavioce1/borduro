# Borduro

[![CI](https://github.com/Flavioce1/borduro/actions/workflows/ci.yml/badge.svg)](https://github.com/Flavioce1/borduro/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-lightgrey)

**A real-time AI race coach for indoor cycling.** Ask *"can I attack?"* in the middle of an online race
and get a spoken answer in one or two sentences, grounded in your live power, your fatigue and the distance left.

<p align="center">
  <img src="docs/images/prepare.jpg" alt="Start screen: the 3D home trainer with the power profile, the Zwift route and its course from earlier rides, sensors, race or ride, and the target distance" width="62%">
  &nbsp;
  <img src="docs/images/race.jpg" alt="Floating race window: the coach's verdict, W' reserve, 30 s power and the question shortcuts" width="29%">
</p>
<p align="center">
  <img src="docs/images/setup.jpg" alt="First-time setup, light theme: the During the race step, with the switch that lets the coach speak first" width="32%">
  &nbsp;
  <img src="docs/images/profile-dark.jpg" alt="Power profile, dark theme: critical power, W' reserve, and the weekly training load with fitness and fatigue" width="32%">
  &nbsp;
  <img src="docs/images/review-dark.jpg" alt="Race review, dark theme: power, heart rate and reserve over the race, with the coach's advice at the moment it was given" width="32%">
</p>
<p align="center"><sub>Screenshots use a made-up rider and synthetic rides.</sub></p>

## Why this project

Large language models are good at talking and bad at arithmetic under time pressure. A race coach needs both:
exact numbers (how many watts, for how long, with how much energy left) and a short, natural answer you can
hear while riding at threshold.

Borduro splits the job accordingly:

> **The code computes. The model only rephrases facts that were already computed and validated.**

Every number in an answer comes from deterministic, unit-tested physiology models. The language model never
sees raw data and is never asked to do math.

## How the AI works

```mermaid
flowchart LR
  subgraph Local["Rider's computer (all raw data stays here)"]
    BLE["Bluetooth sensors<br/>power · heart rate · cadence"] --> LIVE["Live session<br/>W′ balance and trend, power averages,<br/>heart-rate drift"]
    FIT["Local FIT history"] --> PROFILE["Power profile and history<br/>CP, W′, best efforts, training load,<br/>heart rate at CP"]
    GAME["Game files<br/>activity file · route in the log"] --> COURSE["Course profile<br/>from earlier rides on the route"]
    MIC["Voice question"] --> STT["whisper.cpp<br/>on-device speech-to-text"]
    STT --> PARSE["Question parser<br/>(attack, status, hold, zone, bridge, rival,<br/>or a free question)"]
    PROFILE --> DECIDE
    COURSE --> DECIDE
    LIVE --> DECIDE["Decision engine<br/>go / partial / no + numbers"]
    LIVE --> ALERTS["Alert rules<br/>reserve · heart rate · sensors · climbs · last km"]
    COURSE --> ALERTS
    PARSE --> DECIDE
    DECIDE --> QUICK["Deterministic answer<br/>(shown instantly)"]
  end
  DECIDE -- "facts only (allow-listed fields)" --> SERVER["Minimal server<br/>re-validates facts, quotas"]
  DECIDE -. "or: your own key / a local model" .-> LLM
  SERVER --> LLM["LLM<br/>rephrases in 1–2 sentences"]
  LLM -- "streamed text" --> TTS["Spoken answer"]
  ALERTS -- "fixed template, no model" --> TTS
```

1. **Physiology model.** A two-parameter critical power model (CP, W′) is fitted from the rider's best
   5-minute and 20-minute efforts in local FIT files. During the race, W′ balance is tracked with Skiba's
   differential model ([`src/engine`](src/engine)).
2. **Decision engine.** For a question such as *"+80 W for 2 min?"*, the engine estimates the time remaining on
   the road ahead (from the course profile when the route is known, else from distance and speed), then returns a verdict (`go`, `partial`, `no`), a target power, a safe duration and the
   maximum power sustainable to the finish ([`src/coach/decide.ts`](src/coach/decide.ts)).
3. **Deterministic answer first.** A template answer is displayed immediately, so the rider is never blocked
   on network latency.
4. **The rider and the ride in every answer.** Each question also carries what the app knows about the rider
   (best efforts, recent training and freshness, usual heart rate at CP, highest heart rate, past races) and the
   ride right now (power averages, reserve trend, heart rate and drift, cadence, speed, time, distance, recent
   gradient), as rounded aggregates within bounds ([`src/coach/rider.ts`](src/coach/rider.ts),
   [`src/coach/live.ts`](src/coach/live.ts)). A heart rate too high for the power turns a "yes" into "ease off".
5. **Grounded generation.** Only a small, typed set of facts leaves the computer. The server rebuilds the
   request field by field from an allow-list with numeric bounds ([`src/coach/request.ts`](src/coach/request.ts)),
   which blocks prompt injection through data and accidental leaks of personal data (rival names are replaced by
   neutral labels). The only text is a free question, cleaned of addresses, long numbers and riders' names. The
   system prompt forbids computing or inventing numbers ([`src/coach/prompt.ts`](src/coach/prompt.ts)).
6. **Alerts without a model.** The coach also speaks first: reserve thresholds, a heart rate too high for the power, a
   lost sensor, a climb ahead, the last kilometres. Each alert is decided by a fixed rule and said from a template, so
   it is instant and can only say numbers the engine computed ([`src/coach/alerts.ts`](src/coach/alerts.ts)).
   Cooldowns and a cap of one every 90 s keep it quiet, and it never talks over the rider.
7. **Refusal over guessing.** Stale, missing or out-of-range sensor values are flagged instead of being
   interpolated; when the facts are insufficient, the coach says so.
8. **Swappable model.** The rider chooses who phrases the answers: the Borduro server, Claude or any
   OpenAI-compatible API with their own key, or a model running on their computer (Ollama, LM Studio). Every
   path uses the same prompt and the same validated facts ([`app/main/directLlm.ts`](app/main/directLlm.ts)).
   Reasoning models work too: their thinking is never shown or read aloud, only the answer.

More detail: [docs/AI-DESIGN.md](docs/AI-DESIGN.md). The models against published studies, and their limits:
[docs/PHYSIOLOGY.md](docs/PHYSIOLOGY.md).

## Features

- Bluetooth reading of standard profiles: Cycling Power (0x1818), Fitness Machine (0x1826, read-only, including the
  trainer's status notifications) and Heart Rate (0x180D).
- Power profile (CP, W′) computed from local FIT files and, optionally, your Strava rides, with a configurable safety margin.
- Live W′ balance and its trend, 30 s, 3 min and 5 min power, heart-rate drift, sensor drop-out detection.
- No sensor connected? On Zwift, the power, heart rate and cadence the game records in its activity file are used
  as a last resort, as long as the file's last record is under 90 s old. The game writes it about every 40 s: each
  answer says how old the power is.
- Race or ride: a race has a finish line and a target distance; a ride has neither, and its own questions (*"how
  hard can I keep going?"*, *"am I in the right zone?"*, *"how long can I hold this?"*).
- A coach that knows the rider: best efforts, training load and freshness over the last weeks, usual heart rate at
  critical power, highest heart rate, and how past races went, in every answer.
- Free questions (typed or spoken) answered from the same facts, with the numbers computed by the engine.
- A coach that knows the road: on a route ridden before, the course profile comes from your own earlier rides on
  it (matched through the game's log), the time to the finish is ridden on that profile instead of distance ÷ speed,
  *"what's ahead?"* lists the next climbs and descents, and the start screen sums the course up in one line.
- A pace plan before the race, on a route ridden before: watts for each climb, descent and flat stretch, an estimated
  time and the reserve expected along the way, for a rider alone (**untested** in a live race).
- The coach speaks first (on by default): short spoken alerts without a question, decided by fixed rules with no AI
  model (reserve under 50, 25 and 10 % with the power to hold, reserve back, heart-rate warning, power or heart rate
  lost and back, a climb ahead, 5, 2 and 1 km to go, too long above critical power in a ride), at most one every 90 s.
  On a route ridden before, a climb is announced about 800 m out: its length, its grade and the power you can hold to
  the top. In a race on a known route, the power to hold to the finish is worked out on the course profile, as in the
  answers.
- Handlebar remote: any key, including a cheap Bluetooth media remote's play/pause or track keys, can ask by voice
  and ask "Status?" while the race window is open.
- Questions by keyboard shortcut, free text, or voice (on-device `whisper.cpp`); answers read aloud like a coach on the
  radio, sentence by sentence as they arrive, by a natural neural voice that runs on your computer (Supertonic 3,
  a one-time ~221 MB download that starts only when you accept it, nothing sent anywhere). The system voices remain available in Settings and take over
  silently if the natural voice is not downloaded or fails. A second natural voice, Pocket TTS (~121 MB for one language), can be chosen instead.
- Peloton mode (optional): group clustering, bridge-or-stay and rival assessment.
- Post-race review: rate each piece of advice and each alert; a history of the races ridden with Borduro, with Markdown export.
- An [image of the race to share](docs/images/share-image.jpg) (route, relief, distance, time, power), made on your computer: save it or copy it. Heart rate,
  W/kg and weight stay off it unless you turn them on.
- Desktop app for macOS and Windows (Electron, React), and a minimal self-hosted API server (access tokens, hourly quota, Dockerfile).
- A designed interface in light and dark themes ([design system](docs/DESIGN-SYSTEM.md)): an original 3D home trainer
  on the start screen (an aero road bike on a direct-drive trainer, built in code, turning at your live cadence),
  motion that answers what you do and stands still when the system asks for reduced motion, and quiet interface
  sounds synthesized in the app, which stop when the coach speaks and can be turned off in Settings.
- Bring your own AI: in Settings, use your own Anthropic or OpenAI-compatible API key (stored encrypted, never shown
  again), or a local model through Ollama or LM Studio, with no server and nothing leaving the computer.

## Quick start

Requirements: Node.js 22 or later.

```bash
npm install
npm run typecheck && npm test        # type checking and unit tests
npm run server:fake                  # coach server with a simulated model (no API key needed)
npm run dev                          # desktop app, in a second terminal
```

To use a real model, copy `server/.env.example` to `server/.env`, set `ANTHROPIC_API_KEY`, then run `npm run server`.
The API key lives on the server only and never ships with the desktop app.

No server? In **Settings → Coach AI**, pick **Claude, with your API key**, **OpenAI-compatible API** (OpenAI,
Mistral, Groq, OpenRouter…) or **Local AI**. For a local model, install [Ollama](https://ollama.com), run
`ollama pull llama3.2`, then choose that model in Settings: **Save and ask a test question** checks it and lists
the installed models. Borduro asks a local model to answer at once, without thinking first. One that thinks anyway
(DeepSeek R1) is slower, and only its answer is read aloud, never its thinking.

Installers: `npm run dist:mac` (`.dmg`) and `npm run dist:win` (NSIS `.exe`). Server deployment and packaging
details are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), with
[what a rider sees on Windows](docs/DEPLOYMENT.md#installing-updating-and-removing-borduro-on-windows): the warning at
the first start, updates, and what stays after an uninstall.

## Using the app

**No home trainer?** Press **Try a demo** on the first screen. A made-up rider rides a made-up race of about 8 minutes, in
real time: ask **Attack?** before and after the climb, and see the coach change its mind. It needs no sensor, no game
and no AI key (without one, you get the answers computed by the code; with one, the model phrases them). Nothing of it
is saved, neither in the history nor in your profile.

<img src="docs/images/demo.jpg" alt="The demo in the race window: a made-up race on its climb, and the coach warning that the reserve is under 50 %" width="260">

1. On first launch, **First-time setup** walks through nine short steps: language, Zwift rides folder (found
   automatically), weight and safety margin, Strava (optional), sensors, coach AI (server, own key or local model) with a test question, voice (spoken answers,
   on-device speech model) and race options, then a summary. **Settings → Run setup again** reopens it.
2. On the start screen, connect a power sensor or start a Zwift ride, choose **Race** (enter the target distance)
   or **Ride** (no finish line), and start. The 3D
   trainer pedals at your cadence once a sensor is connected, and the lamp on its flywheel guard shows the sensor state.
3. During the race (floating window, light or dark theme):
   - **Attack?** (`⌘⇧A` / `Ctrl Shift A`) or **Status?** (`⌘⇧E` / `Ctrl Shift E`); in a ride, the same keys ask
     **Keep going?** and **Zone?**;
   - **Mic** (`⌘⇧V` / `Ctrl Shift V`): on-device dictation with `whisper.cpp`, which ships with the app; its speech
     model (60 MB) downloads once, when you accept it in the setup or in Settings, which then offers a more accurate
     one (Parakeet Ultra, 672 MB);
   - **Other**: a question with a duration (*"+80 W for 2 min?"*), about rivals (*"should I stay or bridge?"*,
     *"is the rider ahead strong?"*), about the road (*"what's ahead?"*: the next climbs and descents, on a route
     ridden before), or anything about the ride (*"should I eat now?"*);
   - answers are read aloud (one click turns the voice off);
   - the coach also speaks first, after a short chime: reserve thresholds, heart rate, a lost sensor, the last
     kilometres (**Settings → The coach speaks first** turns it off);
   - a handlebar remote can ask by voice and ask *Status?* (see below);
   - on a route you have ridden before, a strip shows the course from start to finish, where you are on it, and the
     next climb: how far, how long, how steep. On a route Borduro does not know, it is simply not there.

   <img src="docs/images/race-relief.jpg" alt="Race window on a known route: the course relief with the rider's position, and the next climb with its distance, length and grade" width="260">

4. After the race, see power, heart rate and reserve on one time axis with each piece of advice at the moment it was
   given, and what you did in the two minutes that followed. Rate how useful each piece of advice was, and whether you blew up, in the race review or the
   journal (tracking over 5 races, Markdown export).

**Sound, motion and 3D.** Short interface sounds mark buttons, a sensor connecting, the start of a race and each
verdict. They are quiet, never play over the coach's voice, and **Settings → Interface sounds** turns them off or
sets their volume (the first-time setup offers the same switch). Animations follow the system's "reduce motion"
setting: with it on, screens change at once and the 3D trainer is a still image. The 3D scene pauses when its
window is hidden, never runs in the race window, and is replaced by a flat drawing on a computer without WebGL.

### Handlebar remote

A Bluetooth media remote for the handlebars (a few euros: the kind sold for phones, with play/pause and track
buttons) lets you ask without touching the keyboard. Pair it with the computer like any Bluetooth keyboard, then in
**Settings → Handlebar remote** press its button in the **Ask by voice** field (or pick the key from the list), and
optionally another button for **Status?**. Each key is checked at once: Borduro tries to hold it and says what to
do if it cannot. Any key works too, such as F13–F19 on a programmable remote or a spare keyboard.

What to expect, honestly:

- **Press, then press again.** The system reports key presses, not releases, so "ask by voice" starts recording on
  the first press and sends on the second, like `⌘⇧V`. There is no hold-to-talk.
- **Only during a race.** The keys are held while the race window is open, even when Zwift has focus, and are
  released after. While held, other apps do not get them: music apps stop reacting to play/pause during a race, and
  a key that types text (a letter, Space) stops reaching Zwift.
- **macOS:** media keys (play/pause, next, previous) need the **Accessibility** permission: the settings panel opens
  the system prompt (System Settings → Privacy & Security → Accessibility). If a key still does not respond after
  allowing it, restart Borduro. Volume keys may stay with the system even when Borduro holds them; use a media key
  instead. With a non-US keyboard layout, Electron can mismatch a letter shortcut
  ([electron#19747](https://github.com/electron/electron/issues/19747)); media keys and F13–F19 are not affected.
- **Windows:** media keys need no permission, but an app that already holds them globally can keep them; the
  settings check reports it. Simulated play/pause and volume keys reach Borduro with another app in full screen; a real
  remote has not been tried.
- If a key cannot be held when the race starts, the race window says why, and the built-in shortcuts keep working.

Tested so far: registration of the keys on macOS with Electron 45, and the whole flow with a simulated key press in
the end-to-end test. A real remote on the handlebars has not been tried yet.

### Connect Strava (optional)

Strava completes the power profile with the rides that are not in the Zwift folder (outdoor rides, other
platforms). Borduro uses your own Strava API application, so no shared secret ships with the code:

1. Open [strava.com/settings/api](https://www.strava.com/settings/api) and create an application (any name and
   website), with **Authorization Callback Domain** set to `localhost`.
2. In Borduro, **Settings → Strava**, paste the Client ID and Client Secret and click **Connect Strava**. Strava opens
   in your browser; once you accept, the first import starts on its own.
3. Later, **Update from Strava** (Settings or Profile) reads only the new rides.

Only rides measured by a power meter count towards the profile (Strava's estimated power is ignored), and a Zwift
ride that is also on Strava counts once. Strava allows 100 reads per 15 minutes: a long history is read over
several updates, newest rides first.

### Language

The app and the coach speak English or French (Settings → Language; the first launch follows the system language).
The language applies everywhere: screens, questions understood, the coach's answers, speech recognition and
speech synthesis. Questions are understood in both languages whatever the setting. To add a language, add a
dictionary next to [`app/shared/i18n/fr.ts`](app/shared/i18n/fr.ts); `tests/i18n.test.ts` lists any missing string.

## Supported games

Borduro reads a game through a small adapter ([`src/game/adapter.ts`](src/game/adapter.ts)): each game declares
what it offers (progress, grade, course profile, event, riders nearby, ride history), each with a quality,
**exact** (from the game), **estimated** (computed by Borduro) or **none**, and its typical lag.

| | Zwift | Rouvy and MyWhoosh (screen reading, off by default, **untested** in a live ride) | Sensors only (any game, or none) |
| --- | --- | --- | --- |
| Distance and speed | Exact: activity file every ~40 s + positions in the log every ~8 s | The game's own numbers, read about once a second | Estimated from power with a road-cycling model, always shown with "≈" |
| Power, heart rate, cadence | From your sensors; else from the activity file (written every ~40 s), ignored past 90 s | The game's numbers on display; your sensors, when connected, for the reserve | From your sensors |
| Grade | None from the game | None | The grade the game sends the trainer, if the trainer shares it (**untested**) |
| Course profile | Estimated: your earlier rides on the same route, named in the game's log (**untested** in a live ride) | None | None |
| Event distance | Sauce for Zwift (optional), or the route length in the log | None: the rider types the distance | None: the rider types the distance |
| Riders nearby | Sauce for Zwift (optional), names never saved | None | None |
| Ride history | FIT files in the Zwift folder | None (import FIT files or connect Strava) | None (import FIT files or connect Strava) |

**Zwift** is read from the files it writes on the rider's computer ([`src/game/zwift.ts`](src/game/zwift.ts)).

**Which game is running** is detected by itself, from the names of the running programs
([`src/game/running.ts`](src/game/running.ts)).

**Rouvy and MyWhoosh** write no live ride file. When the rider turns it on (**Settings → Rouvy and MyWhoosh**),
Borduro reads the numbers in the game's window, so that both show the same distance, speed, power, heart rate and
cadence. One part of that one window is captured once a second and read on the computer by a small text recognition
model (13 MB, downloaded once); no picture is sent. A number read with doubt, or that jumps without being confirmed,
is left out rather than guessed. Expect a delay of one to two seconds, sometimes a few more when a number has to be
confirmed. Limits, stated plainly:

- Tried on public screenshots, on a simulated game window and on MyWhoosh standing still, not yet on a real ride
  ([field-test protocol](docs/FIELD-TESTS.md#rouvy-and-mywhoosh-on-screen)).
- **The game must run on the same computer as Borduro.** With Rouvy or MyWhoosh on a tablet, a phone or an Apple TV,
  Borduro neither detects the game nor sees its numbers. The coach still works from the rider's own sensors, when they
  accept a second Bluetooth connection, but without the game's distance or speed.
- A game update that moves its numbers can stop the reading until Borduro is updated. The game's window must stay
  open, with its numbers visible.
- On macOS, Borduro needs the **Screen Recording** permission, to be given again after each update as long as the app has
  no Apple certificate ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).
- The terms of both games forbid robots and data extraction, and do not mention reading one's own numbers on
  screen. It is a grey area, so it is off by default and the app says so before it is turned on
  ([docs/LEGAL.md](docs/LEGAL.md)). Zwift is never read on screen.

**Sensors only** ([`src/game/sensorsOnly.ts`](src/game/sensorsOnly.ts)) works with the rider's own trainer and
sensors and nothing else, for any game that shares nothing live. Speed and distance come
from the standard power-to-speed model ([`src/game/virtualSpeed.ts`](src/game/virtualSpeed.ts)): gravity, rolling
resistance and air drag, with the rider's weight from Settings (no weight, no estimate) and an 8 kg bike. The
grade comes from the trainer's Fitness Machine Status notifications when they arrive, else the road is taken as
flat and the estimate says so. Whether a trainer sends these notifications to a second app while the game controls
it has not been tested yet ([field-test protocol](docs/FIELD-TESTS.md#trainer-grade-alongside-the-game-not-yet-run)).

How good is the estimate? On a synthetic Zwift-like ride with hidden game physics and stretches of draft
(`npx tsx scripts/virtual-speed-benchmark.ts --synthetic`), the default model ends about 7 % short of the game's
distance; fitted to the game's speed (the calibration hook, possible on Zwift where the exact speed is known), the
error falls to about 0.2 %. Without any grade, on a hilly course, it is off by about 24 %: the trainer grade
matters. The estimate is shown in **Settings → Sensor diagnostics** and is not used by the coach yet.

## Field testing

The project is tested on real rides, not only in unit tests. Phase 0 checks the technical risks
(Bluetooth alongside the game, game file timing, overlay window) on a Wahoo KICKR CORE with a heart-rate strap;
protocol and results are in [docs/FIELD-TESTS.md](docs/FIELD-TESTS.md).

A live session on 6 December 2026 found and fixed two bugs that unit tests had missed: two different clocks
silently discarded every Bluetooth power sample (so W′ stayed frozen at 100 %), and the manual distance
calibration relied on a stale game file. It also measured that the game writes its in-progress activity file
only about every 10 minutes, and the race clock now matches the game to the second.

A second live session the same day replaced that file as the live source. The game also records the ride in its
dated activity file every ~40 seconds, with a header that only becomes valid once the ride is saved; Borduro now
reads it while it grows. Between two writes, the distance advances with the rider positions the game logs every
~8 seconds, corrected for the corners the straight segments cut. A replay benchmark against the game's own
1 Hz distance (`scripts/live-distance-benchmark.ts`) measured the median error going from 108 m to 2 m
(95th percentile: 854 m to 23 m), with no more blank readings.

Still to be tried on a real ride, each with its protocol in [docs/FIELD-TESTS.md](docs/FIELD-TESTS.md): the
trainer's grade alongside the game, the alert thresholds, the course profile on a route ridden twice, and a real
handlebar remote.

## Project structure

| Path | Role |
| --- | --- |
| [`src/engine`](src/engine) | Power curve, critical power, W′ balance, attack assessment |
| [`src/coach`](src/coach) | Question parsing, decisions, fact validation, prompts, alert rules, the road ahead |
| [`src/rivals`](src/rivals) | Peloton clustering, bridge and rival assessment |
| [`src/sensors`](src/sensors), [`src/live`](src/live) | Bluetooth decoding, live session |
| [`src/race`](src/race) | Race progress, live distance, course profile, time to the finish on the road |
| [`src/game`](src/game) | Game adapters (Zwift, sensors only) and the power-to-speed model |
| [`src/screen`](src/screen) | Reading Rouvy's and MyWhoosh's numbers on screen |
| [`src/history`](src/history), [`src/strava`](src/strava) | FIT file parsing, rides imported from Strava |
| [`src/adapters`](src/adapters) | Replay of a recorded ride, second by second |
| [`server/`](server) | Minimal API server: access tokens, fact validation, quotas, streaming (SSE) |
| [`app/`](app) | Electron app: main process, sandboxed preload, React renderer |
| [`tests/`](tests) | Unit tests (Vitest) and a simulated Zwift race; `npm run test:coverage` for the coverage |
| [`scripts/`](scripts) | End-to-end test, coach evaluation, benchmarks (live distance, virtual speed, course profile), README screenshots |

## Privacy

FIT files, raw power series, Strava data, voice recordings, pictures of the game's window and the sensor log never leave the rider's computer. Speech is transcribed
locally and the audio file is deleted right away; the coach's voice is synthesized locally too. The server receives aggregated facts only and stores no
race history. With your own key, the same facts go straight to the provider you chose; with a local model, nothing
leaves the computer. API keys and the access token are encrypted with the system keychain, never sent back to the interface, and
forgotten when you change the address they were saved for.
**Settings → Your data** saves your races, imported rides and preferences to a file (never a key or a token), restores
it, or erases everything Borduro keeps about you.
See [docs/LEGAL.md](docs/LEGAL.md).

## Roadmap

- Evaluation set: live ratings from the race journal next to the offline scores
  (49 synthetic scenarios and a script for local and cloud models are in [`scripts/coach-eval`](scripts/coach-eval)).
- Live distance source that does not depend on the game's activity file.
- Rouvy and MyWhoosh: checks on real rides, then their routes (GPX) and ride history.

## Contributing

Borduro is a non-commercial portfolio project, and contributions are welcome: bug fixes, field tests on other
hardware, new question types, evaluation work. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Citing

If you use this project in academic work, see [CITATION.cff](CITATION.cff) or use GitHub's "Cite this repository" button.

## Disclaimer

Borduro is an independent project. It is not affiliated with, endorsed by or sponsored by Zwift, Wahoo or any
other brand mentioned here (including Strava); their names are used only to describe compatibility. Power and fatigue figures are
model estimates for pacing, not medical advice.

## License

Copyright (c) 2026 Flavien Hue.

Released under the [MIT License](LICENSE): you are free to use, modify and redistribute it, including in your own
projects, as long as the copyright notice is kept. Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
