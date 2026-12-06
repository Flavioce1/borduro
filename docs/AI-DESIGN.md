# AI design

This document explains how Borduro answers a question during a race, which parts are deterministic, which part
uses a language model, and why. It also lists the known limitations and how the system will be evaluated.

## Problem

During an online race the rider asks short questions under heavy effort: *"can I attack?"*, *"+80 W for 2 min?"*,
*"how am I doing?"*, *"should I bridge to the group ahead?"*. A useful answer must be:

- **correct**: the watts and durations must follow from the rider's physiology and the race state;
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
| 4. Decision | Verdict and numbers ([`src/coach/decide.ts`](../src/coach/decide.ts)) | Yes |
| 5. Instant answer | Template text from the facts ([`src/coach/answer.ts`](../src/coach/answer.ts)) | Yes |
| 6. Fact validation | Allow-list with bounds, on the server ([`src/coach/request.ts`](../src/coach/request.ts)) | Yes |
| 7. Phrasing | LLM, streamed: the Borduro server ([`server/anthropicLlm.ts`](../server/anthropicLlm.ts)) or the rider's own model ([`app/main/directLlm.ts`](../app/main/directLlm.ts)) | No |
| 8. Speech | Text rewritten for the ear ([`src/coach/spoken.ts`](../src/coach/spoken.ts)), then the most natural system voice ([`app/renderer/src/race/voices.ts`](../app/renderer/src/race/voices.ts)) | Yes, then system TTS |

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

### Why rules for intent detection

The set of questions is small and the vocabulary is predictable. Regular expressions are instant, testable and
never hallucinate an intent; an unknown question is answered with a refusal instead of a guess. A small
classifier becomes worth it when the vocabulary grows (more languages, free-form questions).

### Grounding the language model

The model receives a short list of facts, for example:

```text
Question: can I attack at 280 W for 2 min?
Computed verdict: partial (go = sustainable, partial = sustainable for a limited time, no = no)
Recommended attack duration: 1 min 12 s
Estimated time left: 6 min 40 s
Energy reserve: 41 %
Maximum power sustainable to the finish: 231 W
```

and a system prompt that tells it to cite only those numbers and to compute nothing. Before calling the model,
the server rebuilds the request field by field from an allow-list with numeric bounds. Unknown fields, free text
and out-of-range values are rejected. This protects against prompt injection through data, and keeps personal
data out of the prompt (nearby riders appear as "rider ahead", never by name).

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
facts (verdict, CP, W′) stays out of the answer. A short tone example per language sets the register, with other
numbers so it cannot be copied.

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

## Limitations

- **No output check yet.** Nothing verifies automatically that the numbers in the model's answer match the
  facts. The prompt and the facts-only input reduce the risk; they do not remove it.
- **English only** for question parsing and answers.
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

## Evaluation plan

1. **Decision accuracy.** A set of race situations with expected verdicts, checked against the engine in unit tests.
2. **Faithfulness.** For each model, the share of answers whose numbers all appear in the facts (exact match after
   normalization), with the deterministic answer as fallback when the check fails.
3. **Latency.** Time to first token and total time, measured from the race window.
4. **Usefulness.** After each race, the rider rates every piece of advice as useful or not; the race journal keeps
   these ratings for analysis.
