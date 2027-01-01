# Borduro

[![CI](https://github.com/Flavioce1/borduro/actions/workflows/ci.yml/badge.svg)](https://github.com/Flavioce1/borduro/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-lightgrey)

**A real-time AI race coach for indoor cycling.** Ask *"can I attack?"* out loud in the middle of an online race, and hear
a short answer based on your live power, your fatigue and the distance left.

**Status:** works in the demo and in tests. On a real ride, only the sensors, the distance and the clock have been checked.

<p align="center">
  <img src="docs/images/demo.gif" alt="The race window during the demo: the coach answers Partly before the climb, announces the climb, warns that the reserve is under 50 %, then answers No at the top" width="30%">
  &nbsp;
  <img src="docs/images/prepare.jpg" alt="Start screen: the 3D home trainer with the power profile, the Zwift route, the sensors, race or ride, and the target distance" width="62%">
</p>
<p align="center"><sub>Left: the built-in demo, sped up. No AI is connected: these answers are computed by the code. Every image here
shows a made-up rider and made-up rides.</sub></p>

## The idea

Language models talk well and count badly. A race coach needs both: exact numbers, and a sentence you can take in while
riding flat out. So Borduro splits the job:

> **The code computes. The model only phrases.**

| | In a race, 2 km from the finish |
| --- | --- |
| **The rider asks** | *"Can I go at 320 W to the line?"* |
| **The code computes** | Yes. About 3 minutes left, reserve at 70 %, 330 W at most to the finish |
| **The rider sees at once** | *"Yes: you can hold 320 W to the finish."* |
| **The model may say** | *"Yes, go now. 320 watts will hold to the line, about three minutes."* |
| **The app refuses, and keeps its own answer** | *"Yes, go now. 350 watts will hold to the line."* No fact says 350 |

The model never sees the raw data and never does the math. Without any model, the coach still answers. (*Reserve*: the
energy left for efforts too hard to hold for long.)

This made-up situation went through the app's code. The check has blind spots: a real figure given to the wrong thing,
such as the power of the group for the power to hold, [still gets through](docs/AI-DESIGN.md#limitations).

## What is hard, and what was done

| Difficulty | Answer |
| --- | --- |
| A wrong number costs the race | Physiology models compute every figure, and each sentence of the model is [checked against the facts](docs/AI-DESIGN.md#limitations) before it is shown or spoken |
| Small local models repeat what they are given | The facts are [worded the way a coach talks](docs/AI-DESIGN.md#written-for-the-ear), and the prompt holds no example. Taking out its example words cut one stock phrase [from 52 answers in 72 to none](docs/EVALUATION.md#what-the-measures-changed) |
| A rider out of breath does not make clean sentences | Speech recognition on the computer, repair of its usual mistakes, [rules, then the closest known questions](docs/AI-DESIGN.md#why-rules-for-intent-detection) |
| Health and ride data are private | Raw data stays on the computer. The model gets [a short list of rounded facts](docs/AI-DESIGN.md#grounding-the-language-model), rebuilt from an allow-list. Your own words go with them, cleaned, only when no rule understands the question |
| Sensors drop out | A stale value is left out and said to be lost, never guessed |

```mermaid
flowchart LR
  P["Your question,<br/>understood by rules"] --> D["Code decides<br/>yes, partly, no<br/>+ figures"]
  E["Your power, reserve<br/>and the road ahead"] --> D
  D --> A["Computed answer<br/>shown at once"]
  D -- "facts only" --> M["Language model<br/>phrases"]
  M --> G{"Same figures,<br/>same decision?"}
  G -- "no" --> A
  G -- "yes" --> V["Spoken answer"]
  A -- "no model, or refused" --> V
```

The model is your choice: one running on your computer (Ollama, LM Studio), Claude or an OpenAI-compatible API with
your own key, or [your own server](docs/DEPLOYMENT.md). [Grok](#grok) can be chosen too: it comments on the race
afterwards, and is not used during it. The full design is in [AI-DESIGN.md](docs/AI-DESIGN.md).

After a race or a ride, a model of your own (Claude, Grok, an OpenAI-compatible API or a local model) can also comment on
it: press **Ask the coach for a debrief** in the review. It receives a summary of computed facts, without curve, date,
route or file name, and an answer with a figure absent from the race is not shown. The Borduro server does not offer it
([how it works](docs/AI-DESIGN.md#debrief-after-the-ride)).

## How well does it work?

| Part | Result | Measured on | What it does not prove |
| --- | --- | --- | --- |
| Understanding a question | Typed: **74 % read right**, 11 % taken for another. Spoken, with breathing and trainer noise: **52 % and 16 %** | 300 questions set aside, made up for the project; 800 recordings of them by synthetic voices | How real riders ask, and how they are heard |
| Decisions | All as expected, checked at each change | 49 made-up situations, 29 with a verdict to find | That the rules suit a given rider |
| Phrasing by a small local model | **None of [14 free models](docs/COACH-MODELS.md) beats the computed answers**: with the best ones, 25 % of what the rider hears holds something false, against 4 % without a model | 49 made-up situations, graded by a script, then partly by two blind readings of a large language model | How a cloud model does: only nine were measured, by the script alone: [Grok 4.7](docs/COACH-MODELS.md#grok-47-a-hosted-model) (97 % good), [Grok 4.3 and Grok 4.20](docs/COACH-MODELS.md#grok-420-and-grok-43-hosted-models-fast-but-not-good-enough) (fast, but 58 % and 50 % good, under the bar of 80 %), and [six other fast models](docs/COACH-MODELS.md#six-other-fast-hosted-models-two-that-meet-the-rule), of which Gemini 3.5 Flash-Lite (82 %) and GPT-6 Luna (80 %) reach the bar. No person graded the answers |
| Energy reserve | **Reads −13 % on average when riders give up**, where it should read 0; typical error of 25 points | 13 cyclists of a published study | Your own profile. The formula was chosen on these riders |
| Live distance | Median error of 1.3 m, 15 m at the 95th percentile | 8 saved Zwift rides, replayed | Other routes, a ride under way. The code has changed since |

**Not measured yet:** any cloud model other than [these nine](docs/COACH-MODELS.md) (the server's default is not one of them), real voices recorded on a trainer, and whether the
advice helps on the bike. Methods, failures found on the way and limits: [EVALUATION.md](docs/EVALUATION.md). The formulas
against ten published studies: [PHYSIOLOGY.md](docs/PHYSIOLOGY.md).

## Try it

You need [Node.js](https://nodejs.org) 22.15 or later. No trainer, no game, no account, no AI key.

```bash
git clone https://github.com/Flavioce1/borduro.git
cd borduro
npm install
npm run dev
```

Press **Try a demo** on the first screen: a made-up rider rides a race of about 8 minutes. Press **Attack?** before the climb,
then near its top, about 4 min 15 s in: the answer goes from Partly to No.

To ride with it, follow the [user guide](docs/USER-GUIDE.md); voice questions need
[one more step](docs/USER-GUIDE.md#asking-a-question). There is no version to download yet. When there is one,
[INSTALL.md](docs/INSTALL.md) says how to install it on macOS and Windows.

## What it does

<p align="center">
  <img src="docs/images/pace-plan.jpg" alt="Pace plan: the relief of the course with the power to aim for on each stretch and the reserve left" width="48%">
  &nbsp;
  <img src="docs/images/review-dark.jpg" alt="Race review, dark theme: power, heart rate and reserve over the race, with each piece of advice at the moment it was given" width="45%">
</p>

- **Before:** a power profile from your past rides, your progress over 12 weeks, and a pace plan on a route you have
  already ridden.
- **During:** a small window above the game. Ask by voice, key or handlebar remote. The coach also speaks first: a climb
  ahead, a reserve running low, a lost sensor, the last kilometres.
- **After:** the curves of the race with each piece of advice on them, and an image to share.
- In English and French, with natural voices that run on your computer.

| | Zwift | Another game, or none |
| --- | --- | --- |
| How | The files the game writes | Your sensors only, without the game's distance or speed |
| Tried on a real ride | Sensors, distance and clock: yes. Climbs, pace plan, alerts: only simulated or replayed | Not yet |

Rouvy and MyWhoosh offer no public live data API, and their terms of use forbid automated data extraction: next to them,
Borduro works with your sensors only. A `.FIT` file import after the ride is planned.

These tries were on a Mac. On Windows, only automatic tests have run, without a game or a sensor.

What each game gives, and how exact it is: [GAMES.md](docs/GAMES.md). What was tried on the bike, and what is still to try:
[FIELD-TESTS.md](docs/FIELD-TESTS.md).

## Grok

Borduro works with Grok in two separate ways. Neither is needed to use the app.

**As the coach's model.** In **Settings → Coach AI**, choose **Grok, with your API key**. After a race or a ride, press
**Ask the coach for a debrief**: Grok comments on it from a summary of computed facts, and has up to 45 s for its first
words. During a race Grok is not used, and you hear the answers the code computes: measured through OpenRouter, Grok 4.7
gave its first words after a median of 13.5 s, and up to 39.3 s. The Settings recommend Grok 4.7 for the debrief, where
that wait does not matter; you can still choose any model. The key is stored on your computer, encrypted, and only sent
to xAI. The steps are in the [user guide](docs/USER-GUIDE.md#grok-with-your-api-key), the design in
[AI-DESIGN.md](docs/AI-DESIGN.md#bring-your-own-model). Without a time limit, a script graded 97 % of the answers of Grok
4.7 good, on in-race questions and with the same protocol as the local models; the readers did not read them, and no
debrief was measured
([details](docs/COACH-MODELS.md#grok-47-a-hosted-model)). Grok 4.3 and Grok 4.20 are fast, with first words after 0.7 s and
0.6 s (medians), but the script graded only 58 % and 50 % of their answers good, under the bar of 80 %
([details](docs/COACH-MODELS.md#grok-420-and-grok-43-hosted-models-fast-but-not-good-enough)). The direct xAI address,
`api.x.ai`, was not tested with an xAI key.

**As a Grok Build plugin.** Ask Grok about your own `.fit` rides: the app's engine computes the ride figures, power curve,
critical power and W′. The plugin's server runs on your computer, only reads the files it is given and uses no network.
The figures and file paths it returns become part of your conversation with Grok. With Grok Build and Node.js installed:

```bash
git clone https://github.com/Flavioce1/borduro.git
grok plugin install ./borduro/plugins/grok --trust
```

`--trust` lets the plugin start its server. Its tools, limits and privacy: [plugins/grok/README.md](plugins/grok/README.md).

## Find your way

| To | Read |
| --- | --- |
| Install and use the app | [INSTALL.md](docs/INSTALL.md), [USER-GUIDE.md](docs/USER-GUIDE.md), [GAMES.md](docs/GAMES.md) |
| Set up Grok as the coach's model, and test it | [USER-GUIDE.md](docs/USER-GUIDE.md#grok-with-your-api-key) |
| Analyze your rides from Grok Build | [Plugin README](plugins/grok/README.md) |
| See how the AI works and how it is measured | [AI-DESIGN.md](docs/AI-DESIGN.md), [EVALUATION.md](docs/EVALUATION.md), [COACH-MODELS.md](docs/COACH-MODELS.md), [PHYSIOLOGY.md](docs/PHYSIOLOGY.md) |
| Know what it is for, and what it refuses to be | [PRODUCT.md](docs/PRODUCT.md) |
| Know what leaves your computer | [LEGAL.md](docs/LEGAL.md), [security principles](docs/SECURITY.md) |
| Host the server, build the installers | [DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Change the code | [CONTRIBUTING.md](CONTRIBUTING.md), [DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md) |

In the code, [`src/engine`](src/engine) computes, [`src/coach`](src/coach) understands, decides and checks,
[`src/race`](src/race) follows the race, [`app/`](app) is the desktop app and [`server/`](server) the optional server.

## Contributing, citing, license

Bug fixes, field tests on other hardware and evaluation work are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md) and
the [Code of Conduct](CODE_OF_CONDUCT.md). To cite the project, see [CITATION.cff](CITATION.cff).

Borduro is an independent, non-commercial project, not affiliated with, endorsed by or sponsored by Zwift, Wahoo, Rouvy,
MyWhoosh, Strava or any other brand named here; the names only describe compatibility. Its figures are estimates for
pacing, not medical advice.

Copyright (c) 2026 Flavien Hue. [MIT License](LICENSE); the components it uses are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
