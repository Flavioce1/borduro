# AI design

This document explains how Borduro answers a question during a race or a training ride, which parts are
deterministic, which part uses a language model, and why. It also lists what the coach knows about the rider, the
known limitations and how the system is evaluated.

## Problem

During an online race the rider asks short questions under heavy effort: *"can I attack?"*, *"+80 W for 2 min?"*,
*"how am I doing?"*, *"should I bridge to the group ahead?"*. On a training ride there is no finish line and the
questions change: *"how hard can I keep going?"*, *"am I in the right zone?"*, *"how long can I hold this?"*.
A useful answer must be:

- **correct**: the watts and durations must follow from the rider's physiology and the state of the ride;
- **personal**: it uses what the app knows about this rider (best efforts, recent training, usual heart rate);
- **fast**: under 4 seconds from question to first words, the project's latency target;
- **short and spoken**: one or two sentences, no lists, no jargon;
- **private**: raw ride data stays on the rider's computer.

A language model alone fails the first and last points: it is not reliable at arithmetic, and it would need the
raw data. So the system is hybrid.

## Pipeline

| Step | Component | Deterministic? |
| --- | --- | --- |
| 1. Speech to text | `whisper.cpp`, on device ([`app/main/whisper.ts`](../app/main/whisper.ts)) | Model, local |
| 2. Intent and parameters | Rule-based parser ([`src/coach/questions.ts`](../src/coach/questions.ts)) | Yes |
| 3. Physiology state | CP / W′ model and W′ balance ([`src/engine`](../src/engine)) | Yes |
| 4. Context | Rider facts from the history ([`src/coach/rider.ts`](../src/coach/rider.ts)), live facts from the ride ([`src/coach/live.ts`](../src/coach/live.ts)) | Yes |
| 5. Decision | Verdict and numbers ([`decide.ts`](../src/coach/decide.ts), [`hold.ts`](../src/coach/hold.ts), zones and cautions in [`live.ts`](../src/coach/live.ts)) | Yes |
| 6. Instant answer | Template text from the facts ([`src/coach/answer.ts`](../src/coach/answer.ts)) | Yes |
| 7. Fact validation | Allow-list with bounds, in the app and on the server ([`src/coach/request.ts`](../src/coach/request.ts)) | Yes |
| 8. Phrasing | LLM, streamed: the Borduro server ([`server/anthropicLlm.ts`](../server/anthropicLlm.ts)) or the rider's own model ([`app/main/directLlm.ts`](../app/main/directLlm.ts)) | No |
| 9. Speech | Text rewritten for the ear ([`src/coach/spoken.ts`](../src/coach/spoken.ts)), then the most natural system voice ([`app/renderer/src/race/voices.ts`](../app/renderer/src/race/voices.ts)) | Yes, then system TTS |

### Physiology model

The two-parameter critical power model links power and time to exhaustion: `P = CP + W′ / t`.
CP (critical power) is the power that can be held for a long time; W′ is a finite energy reserve above CP.
Both are fitted from the best 5-minute and 20-minute efforts found in the rider's FIT files over a recent window
([`criticalPower.ts`](../src/engine/criticalPower.ts)). A configurable safety margin lowers the profile.

During the race, W′ balance is updated at every power sample with Skiba's differential model
([`wBalance.ts`](../src/engine/wBalance.ts)): the reserve drains above CP and recovers below it. A negative
balance is allowed and reported, because it means the profile underestimates the rider.

### Decision

Given a target power, the engine computes how long that power can be held before W′ is empty, compares it with
the estimated time to the finish (or the duration asked for), and returns:

- `go`: the effort can be held to the finish;
- `partial`: it can be held for a limited time, at least 30 seconds;
- `no`: not worth it.

It also returns the maximum power sustainable to the finish, so the answer can suggest an alternative.

The ride's questions are decided the same way ([`hold.ts`](../src/coach/hold.ts)):

- *How long can I hold this?* Time until W′ is empty at the current 30-second power (or a power named in the
  question): `go` from 20 minutes, `partial` from 30 seconds, `no` below. At or under CP the reserve sets no limit,
  and the facts say so rather than giving a time.
- *How hard can I keep going?* The highest power for a horizon, `CP + W′bal / t`: the time to the finish in a race,
  the duration asked for, or 20 minutes in a ride (marked as chosen by the coach). `go` when the current effort is
  at or under it, `partial` within 10 % over it.
- *Am I in the right zone?* The 3-minute power placed in Coggan's power zones, applied to CP instead of FTP
  (recovery under 55 %, endurance to 75 %, tempo to 90 %, threshold to 105 %, VO2 max to 120 %, anaerobic above).
  With a zone named in the question: `go` in it, `partial` one zone off, `no` further.

In a ride, "can I attack at 300 W?" becomes "how long can I hold 300 W?", since there is no finish to attack to.

**Warning signs override a decision to push.** If the heart rate is at least the rider's usual heart rate at CP
while the last 5 minutes and 30 seconds are well under CP (under 80 % and 85 %), the rider is working far harder
than the power says: heat, dehydration, illness or deep fatigue. The coach cannot tell which, so any "yes" to an
attack, a bridge or a hold becomes a "no" with the reason to ease off. A heart rate at 97 % of the highest ever seen
does the same in a ride, but only adds a note in a race, where a finale is expected to reach it. A heart-rate drift
of 10 % or more is a note.

## What the coach knows

Every question carries two blocks of facts besides the question's own, computed on the computer and sent as
rounded aggregates. The server accepts each field only within its bounds and drops anything else; a value out of
bounds rejects the request. Older clients that send neither block still work.

### The rider ([`src/coach/rider.ts`](../src/coach/rider.ts))

Computed by the main process with the profile, from the rider's game files, Strava rides with a power meter, and
the race journal.

| Fact | Meaning | Bounds |
| --- | --- | --- |
| `cpW`, `wPrimeKJ` | Profile: critical power and W′ | 1–1000 W, 0.1–100 kJ |
| `weightKg` | For W/kg (from Settings) | 25–250 kg |
| `best5sW`, `best1minW`, `best5minW`, `best20minW` | Best efforts in the profile window | 0–3000 W |
| `profileRides`, `newestRideDays` | How complete and how recent the profile is | 0–100000, 0–36500 days |
| `weekRides`, `weekHours`, `weekKm` | Last 7 days | 0–100, 0–168 h, 0–10000 km |
| `monthHours`, `monthKm` | Last 28 days | 0–672 h, 0–40000 km |
| `daysSinceHard` | Days since a hard ride (intensity ≥ 0.85 for 20 min or more, or a 5-minute best ≥ 1.1 × CP) | 0–36500 |
| `form` | Freshness band: fresh, normal, tired, very-tired | one of the four |
| `hrAtCp` | Usual heart rate at CP | 60–230 bpm |
| `maxHrSeen` | Highest heart rate seen in two years (best 10-second average) | 80–240 bpm |
| `races`, `raceMin`, `raceKm`, `racesEmptied`, `racesBlewUp` | The last races ridden with the coach: count, median duration and distance, how many emptied the reserve, how many ended in a blow-up | 0–1000, 1–1440 min, 0–1000 km, 0–1000 |

**Training load** ([`src/engine/load.ts`](../src/engine/load.ts)). The load of a ride is hours × (NP / CP)² × 100,
the TSS formula with critical power standing in for FTP (so it reads a little low). NP is the 30-second rolling
normalized power; older Strava summaries only have the average power, which under-counts variable rides. A ride
without measured power has no load. Fitness and fatigue are exponentially weighted daily averages over 42 and 7
days, both started from the average daily load of the first 42 days of history (starting from zero would read a
steady rider as tired for months). Freshness is fitness minus fatigue at the end of yesterday, read in bands:
+10 or more fresh, −10 to +10 normal, −25 to −10 tired, below very tired. It is only sent when the history covers
42 days, at least 80 % of the riding time of the last 42 days has a power-based load, and there was riding in at
least 4 of the last 6 weeks; otherwise the coach is told nothing about freshness. Heart rate plays no part in the
load.

**Heart rate at CP.** From the rides of the last 180 days, minutes whose power is steady (within 10 % of the
previous minute) are grouped in 10 W bands; the bands within 5 % of CP give a time-weighted mean heart rate, if
they add up to 10 minutes. Without enough steady riding near CP there is no value, never a guess.

### The ride right now ([`src/coach/live.ts`](../src/coach/live.ts))

| Fact | Meaning | Bounds |
| --- | --- | --- |
| `powerW`, `avg30sW`, `avg3minW`, `avg5minW` | Power now and averaged | 0–3000 W |
| `balancePercent`, `balanceTrend` | W′ balance, and its change over the last minute in points | −1000 to 100 %, −1000 to 200 |
| `hr`, `hrDriftPct` | Heart rate, and its drift: heart rate per watt over the last 5 minutes against minutes 5–10, only when both windows are at comparable power (within 20 %) and at least half of CP | 30–250 bpm, −100 to 200 % |
| `cadenceRpm`, `speedKmh` | | 0–250 rpm, 0–150 km/h |
| `elapsedS`, `doneKm` | Time and distance since the start | up to a day, 0–2000 km |
| `remainingKm`, `remainingS` | Race only: to the finish | 0–2000 km, up to a day |
| `gradePct` | Gradient of the last 200 m ridden, from the altitude in the game's activity file | −40 to 40 % |
| `lost` | Signals that were there and went stale or implausible: power, heart rate, cadence | at most the three |

A signal that is stale or implausible is listed in `lost` and its value left out, never carried forward or
interpolated; without fresh power the averages and the reserve trend are left out too. The gradient describes the
road behind, not ahead: the game writes no gradient ahead that the app can read, so the coach does not get one. It
is passed on for a minute after the file record it comes from.

### What the model sees

The context is written as a few lines after the question's facts, and lines that rarely change the advice for a
given question are left out to keep the message short: the full training line for status, zone, hold and free
questions, but only an unusual freshness or a recent hard ride for an attack; races only in race mode. Comparisons
are computed in code: "320 W is above your 20 min best (280 W), below your 5 min best (330 W)".

### Why rules for intent detection

The set of questions is small and the vocabulary is predictable. Regular expressions are instant, testable and
never hallucinate an intent. English and French are both understood.

### Free questions

A question the rules do not recognize (typed with *Other*, or by voice) goes to the model as a *free question*,
with the rider and live context and a few numbers computed for any answer: the highest power for 1, 5 and 20
minutes from the current reserve, to the finish in a race, and how long the current effort can last. The engine
still owns every number; the model is told to answer from the facts only, to say so when they do not cover the
question, and to say it only coaches the ride when the question is about something else.

The question is the only free text that leaves the computer, so it is cleaned first
([`src/coach/free.ts`](../src/coach/free.ts)): email and web addresses and runs of eight digits or more (a phone
or account number) are removed, then every character outside letters, digits and spoken punctuation, and the
result is capped at 160 characters. The names of the riders around are replaced by "the rider". The server
rejects a question that this cleaning would change.

### Grounding the language model

The model receives a short list of facts, for example (a made-up rider):

```text
Question: can I attack at 320 W?
Computed verdict: go (go = sustainable, partial = sustainable for a limited time, no = not sustainable)
Recommended attack duration: 3 min 0 s
Estimated time remaining: 3 min 0 s
Energy reserve: 70%
Maximum power sustainable to the finish: 330 W
Heart rate: 158 bpm

Context:
Session: a race.
Rider: critical power 260 W (3.6 W/kg), reserve 18 kJ; best efforts 5 s 950 W, 1 min 480 W, 5 min 330 W, 20 min 280 W.
Races ridden with the coach: 8, typically 50 min and 32 km; reserve emptied in 5, blew up in 2.
Now: 262 W now; 30 s 262 W; 3 min 255 W; zone 4 threshold, 98% of critical power; reserve 70%, falling 1 point a minute.
Heart rate: 158 bpm; 95% of the 166 bpm usual at critical power; highest ever seen 191 bpm; drift +2% since minutes 5 to 10.
Ride: cadence 92 rpm, speed 40 km/h, 40 min 0 s ridden, 28 km done, 2 km to go, about 3 min 0 s to go.
Comparison: 320 W is above your 20 min best (280 W), below your 5 min best (330 W).
```

and a system prompt that tells it to cite only those numbers, to compute nothing, and to use at most one item of
context, the one that changes the advice. A `CAUTION` line overrides everything. Before calling the model, the
request is rebuilt field by field from an allow-list with numeric bounds, in the app and again on the server.
Unknown fields and out-of-range values are rejected; the only text accepted is the cleaned free question. This
protects against prompt injection through data, and keeps personal data out of the prompt (nearby riders appear
as "rider ahead", never by name; there is no date, place or ride series).

### Bring your own model

The rider chooses who phrases the answers, in Settings and in the first-launch setup:

| Mode | Where the facts go | Key |
| --- | --- | --- |
| Borduro server | The coach server, which calls Claude | On the server only |
| Claude, own key | Anthropic's Messages API, streamed | Rider's, encrypted with the system keychain |
| OpenAI-compatible | Any `/chat/completions` API (OpenAI, Mistral, Groq, OpenRouter…), streamed | Rider's, encrypted |
| Local AI | Ollama, LM Studio or llama.cpp on `127.0.0.1` | None; nothing leaves the computer |

All four paths share the system prompt and the validated facts: the main process re-validates the request before
any call. API keys are never sent back to the interface (it sees a mask, and sending the mask back keeps the key).
Reasoning models served locally write their thinking between `<think>` tags: it is stripped from the stream, so
the rider only hears the answer. The test button asks a sample question, shows the latency and the answer, and
lists the models the provider offers.

### Written for the ear

The answer is heard, not read, so the prompt asks for a coach on the team radio rather than a report: the decision
first, then the one reason that matters, then what to do, in at most three short sentences and two numbers. Units
are written in full, durations are said the way people say them ("about seven minutes"), and the jargon of the
facts (verdict, CP, W′, zone numbers alone) stays out of the answer. There is no example answer in the prompt: in
the evaluation below, a small local model repeated it word for word, figures included.

Before speaking, the text goes through a deterministic rewrite: "230 W" becomes "230 watts" (voices otherwise
read a letter), "W′" becomes "reserve", brackets and separators become pauses. This also covers the instant
template answer, spoken when the model does not answer. The voice itself is ranked from the system list:
downloaded premium or neural voices first, then the natural voices of the main region, never the novelty or
synthetic ones macOS also lists. The rider can pick another one in Settings, with a test sentence and a pointer to
the system's higher-quality voices.

### Latency

The deterministic answer is shown as soon as the question is parsed. The model's answer is streamed (server-sent
events) and replaces it as it arrives. The response time is shown in the race window. In a field test with the
simulated model, the full round trip took 0.3 s. With a local 3B model through Ollama on an Apple Silicon Mac, a
warm answer streams in about half a second; a model that reasons first can take 20 s, so the setting recommends a
small model without a thinking mode.

The context roughly doubles the prompt: for an attack question, 381 tokens before it (system prompt and facts),
827 with it (qwen2.5-coder:3b tokenizer); about 160 of the extra tokens are the longer system prompt, the rest the
context. On the same Mac, with a warm model, the first words still arrive in a median of 0.15 s (qwen2.5-coder:3b)
and 0.33 s (qwen3:8b, thinking off), far under the 4-second target. A request with full context is about 0.8 kB,
well within the server's 4 kB limit.

## The coach speaks first

With **Settings → The coach speaks first** on (the default), the coach also speaks without being asked
([`src/coach/alerts.ts`](../src/coach/alerts.ts)). Alerts are fully deterministic: a fixed rule decides, a fixed
template in the rider's language says it, and **no language model is involved**, so an alert is instant, works
offline, sends nothing anywhere, and can only say numbers the engine computed. The rules read the same live facts as
a question ([`src/coach/live.ts`](../src/coach/live.ts)): a stale or implausible signal has no value, so no rule
can speak from it, and the reserve rules stay silent without fresh power.

The race window runs the rules every 500 ms. Each rule keeps its own hysteresis; the monitor then picks the most
urgent candidate and applies the limits:

| Rule (priority) | Says | When | Hysteresis, cooldown |
| --- | --- | --- | --- |
| Warning sign (100) | The same caution as a question would get (`stopCaution`: heart rate high for the power, or at its highest in a ride) | Sign present for 20 s | Said again only after it was gone 60 s; 5 min cooldown |
| Signal lost (90) | Power or heart rate lost: the numbers are paused | Lost for 5 s | Needs the signal back for 5 s to re-arm; 2 min cooldown |
| Reserve 10 % (80), 50 % and 25 % (70) | "Reserve under 25%. Stay under 260 W to the finish." In a ride: the most for the next 20 minutes. "Reserve empty." at 0 | Reserve falls under the level | One alert when falling through several levels; a level re-arms 10 points above it; 3 min cooldown |
| Milestone (60) | "5 km to go: you can hold 282 W to the line." (power left out without fresh power or speed, or with a warning sign) | 5, 2 and 1 km to go, race only | Once each; skipped when passed at the start, more than 25 % late, or on an estimated distance |
| Signal back (50) | Power or heart rate back | Within 30 s of a return, only after a "lost" that was said | May follow its "lost" inside the global cap |
| Reserve back (40) | "Reserve back to 60%: you can go again." | Back to 60 % after dipping under 35 % | Never while a warning sign is on; 3 min cooldown |
| Over CP (30) | "Above your critical power for 5 minutes: at this pace your reserve lasts about 4 min more." | Ride only: 30 s power above CP for 5 min | Re-arms after 60 s under CP; 10 min cooldown |

Global limits: at most one alert every 90 s unless a more urgent one comes up (or the one that closes the last,
like "power is back"), never two within 20 s, never while the coach is answering or speaking, while the rider
records a question, or in the 15 s after an answer. A candidate that falls in its cooldown is dropped, not queued:
an old alert is worse than none. An alert never encourages a harder effort when a warning sign is on.

Alerts are saved in the race journal (time, rule, text) and rated like answers in the race review, so the
thresholds can be tuned from real rides. Adding a rule (for example a climb ahead, once a course profile is known)
means writing one more `AlertRule` and adding it to `defaultAlertRules()`; a unit test shows how.

## Limitations

- **No output check in the app.** The offline evaluation checks the model's numbers against the facts, but the app
  does not yet check a live answer before speaking it. The prompt and the facts-only input reduce the risk; they
  do not remove it. Small models still break the rules at times (more than two numbers, a misread verdict).
- **Free questions** depend on the model. A 3B model sometimes answers an off-topic question as if it were about
  the ride; an 8B model follows the instruction.
- **Heart rate needs history.** Heart rate at CP and the highest heart rate need steady riding with a heart-rate
  sensor in the history; without it the cautions stay silent.
- **No gradient ahead.** Only the gradient of the last 200 m is known, up to a minute old.
- **Alert thresholds are first guesses.** The levels, delays and cooldowns above were chosen from the model, not
  from rides; the ratings in the journal are there to tune them. Alerts are not yet field-tested.
- **Distance remaining** depends on the game. Its dated activity file is exact and written every ~40 s while
  recording; between writes, the distance advances with the positions in the game log (every ~8 s), scaled by
  the bend correction learned from the file. Replayed against the game's 1 Hz distance on 6 December 2026: median
  error 2 m, 95th percentile 23 m. If the game stops logging positions, the distance keeps moving at the recent
  speed, marked "≈", for up to 15 minutes. Speed comes from positions 8 s apart, so it lags the game by a few
  seconds (median error 1.8 km/h).
- **Games without live data.** For a game that shares no live distance (or no game at all), the sensors-only
  layer estimates speed and distance from power with a road-cycling model, on the grade the trainer reports if it
  does (untested), else on a flat road ([`src/game/sensorsOnly.ts`](../src/game/sensorsOnly.ts)). It is labelled
  as an estimate everywhere and is not fed to the decision engine yet. On a synthetic Zwift-like ride the default
  model ends about 7 % off the game's distance, 0.2 % once fitted to the game's speed, about 24 % without grade on
  a hilly course.
- **Model assumptions.** CP / W′ is a simplification: it ignores drafting, fatigue beyond W′, heat, and changes
  of fitness since the profiled rides.

## Evaluation

1. **Decision accuracy.** Race and ride situations with expected verdicts, checked against the engine in unit tests.
2. **Synthetic scenarios** ([`scripts/coach-eval/scenarios.ts`](../scripts/coach-eval/scenarios.ts)): twelve
   made-up situations, race and ride, English and French, with a caution, a lost signal, a thin profile, free and
   off-topic questions. `npm test` checks, for each, what the code decides, the context lines the model receives,
   that the request survives the server's validation unchanged, and that the instant answer says no number the
   facts lack ([`tests/coachEval.test.ts`](../tests/coachEval.test.ts)).
3. **Faithfulness and latency of a model.** `npx tsx scripts/coach-eval/run.ts <model>` sends the same scenarios to
   a local Ollama model and reports time to first words, total time, prompt tokens, words, numbers, and numbers
   found nowhere in the facts (2 % rounding allowed, whole minutes for durations). Results on an Apple Silicon Mac:

   | Model | First words (median) | Total (median) | ≤ 35 words | ≤ 2 numbers | No invented number |
   | --- | --- | --- | --- | --- | --- |
   | qwen2.5-coder:3b | 0.14 s | 0.43 s | 11/12 | 9/12 | 12/12 |
   | qwen3:8b, thinking off | 0.31 s | 1.1 s | 12/12 | 7/12 | 12/12 |

   With the earlier tone example in the prompt, the 3B model copied its figure into 7 of 12 answers. A model that
   only reasons (thinking cannot be turned off) answers after 10 to 45 s, which is unusable in a race.
4. **Usefulness.** After each race, the rider rates every piece of advice as useful or not; the race journal keeps
   these ratings for analysis.
