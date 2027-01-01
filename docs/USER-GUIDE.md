# User guide

Everything the app does, screen by screen. To see the coach at work first, with no sensor and no account, press
**Try a demo** on the first screen (see [the demo](#the-demo)).

| Before | During | After |
| --- | --- | --- |
| [First-time setup](#first-time-setup) | [The race window](#the-race-window) | [Race review](#race-review) |
| [Power profile](#power-profile) | [Asking a question](#asking-a-question) | [Image to share](#image-to-share) |
| [Race or ride, and the pace plan](#race-or-ride) | [The coach speaks first](#the-coach-speaks-first) | [Your data](#your-data) |

Options: [coach AI](#coach-ai) · [voices](#voices) · [handlebar remote](#handlebar-remote) ·
[Strava](#connect-strava) · [language](#language) ·
[sound, motion and 3D](#sound-motion-and-3d)

## The demo

A made-up rider rides a made-up race of about 8 minutes, in real time. Ask **Attack?** before the climb, then near its top,
about 4 min 15 s in: the answer goes from Partly to No. It needs no sensor, no game and no AI key: without one, you get the answers computed by
the code; with one, the model phrases them. Nothing of it is saved, neither in the history nor in your profile.

## First-time setup

<img src="images/setup.jpg" alt="First-time setup: the During the race step, with the switch that lets the coach speak first" width="560">

Nine short steps: language, Zwift rides folder (found automatically), weight and safety margin, Strava (optional),
sensors, coach AI (optional), voice, race options, then a summary. Everything can be changed later in
**Settings**, and **Settings → Run setup again** reopens it.

A race needs a power profile. It comes from your rides with power, at least one of them 20 minutes long: from Zwift, from
Strava, or `.fit` files you import in the step **Zwift rides**. No ride to give, or none long enough? Type your best
average power over 5 and over 20 minutes in the step **Your profile**. A race then needs a source of power to start: a
sensor, or a ride open in Zwift.

Sensors use the standard Bluetooth profiles: Cycling Power, Fitness Machine (read only: Borduro never controls the
trainer) and Heart Rate. A sensor that drops out is reconnected by itself.

**No sensor connected?** On Zwift, the power, heart rate and cadence the game records in its activity file are used as
a last resort, as long as the last record is under 90 s old. The game writes it about every 40 s: each answer says how
old the power is.

## Power profile

<img src="images/profile-dark.jpg" alt="Power profile, dark theme: critical power, W′ reserve, fitness, fatigue and the load of each week" width="560">

Critical power (CP) and the reserve above it (W′) come from your best 5 and 20-minute efforts of the last 90 days (you
choose how far back), with a safety margin. They are read in your rides: the Zwift folder, `.fit` files you import
(Garmin, Strava exports) and Strava if you connect it. The profile
also shows the load of the last 12 weeks, fitness, fatigue, freshness and recent records. The formulas, the studies
behind them and their limits are in [PHYSIOLOGY.md](PHYSIOLOGY.md).

You can also type these two powers, in the setup or in **Settings → Profile and effort**. They count like a ride of the
day you type them: the better of the two is kept, typed or ridden, and once out of the period your newer rides take over.
The profile says which powers you typed, and its curve only shows what you rode. If you do not know them, ride 5 minutes
flat out, then 20 minutes flat out on another day or after a real rest.

## Race or ride

<img src="images/prepare.jpg" alt="Start screen: the 3D home trainer with the power profile, the Zwift route, the sensors, race or ride, and the target distance" width="560">

A **race** has a finish line and a target distance. A **ride** has neither, and its own questions: *"how hard can I keep
going?"*, *"am I in the right zone?"*, *"how long can I hold this?"*. With a home trainer and no Zwift on this computer,
nothing counts the distance down: the start screen says so, and a ride suits better
([sensors only](GAMES.md#sensors-only)). The same goes next to another game, such as
[Rouvy or MyWhoosh](GAMES.md#rouvy-and-mywhoosh).

On a Zwift route you have ridden before, the start screen sums up the course and proposes a **pace plan**: watts for
each climb, descent and flat stretch, an estimated time, and the reserve expected along the way. It is computed without
a language model, for a rider alone, and has not been compared with a real race yet. When something is missing (course,
profile or weight), the screen says what.

<img src="images/pace-plan.jpg" alt="Pace plan: the relief of the course with the power to aim for on each stretch and the reserve left" width="560">

## The race window

<img src="images/race-relief.jpg" alt="Race window on a known route: the course relief with the rider's position, the next climb, and the coach's answer" width="280">

A small window that stays above the game: distance left, the coach's last answer, W′ reserve, power, heart rate, cadence
and speed. It has not been tried over a game in full screen yet: if you do not see it, put the game in a window. On a route ridden before, a strip shows the course, where you are on it, and the next climb. On a route
Borduro does not know, the strip is simply not there.

The distance left can be corrected by hand, and the screen stays awake. **Settings → Auto-start when you ride** (off by
default) opens the window as soon as a ride is detected in Zwift. If Borduro stops during a race, it offers to resume
it for 10 minutes, or up to 4 hours while Zwift still records the same ride. After that, the race goes to **History** as
interrupted. The window works with a screen reader and with the system's "more contrast" setting.

### Asking a question

| Question | Key |
| --- | --- |
| **Attack?** (in a ride: **Keep going?**) | `⌘⇧A` / `Ctrl Shift A` |
| **Status?** (in a ride: **Zone?**) | `⌘⇧E` / `Ctrl Shift E` |
| **Voice question**: press, speak, press again | `⌘⇧V` / `Ctrl Shift V` |
| **Other**: type a question | in the window |

Voice and text understand a duration (*"+80 W for 2 min?"*), rivals (*"should I stay or bridge?"*, *"is the rider ahead
strong?"*, *"who is around me?"*), the road (*"what's ahead?"*, on a route ridden before), or anything about the ride (*"should I eat now?"*).

Speech is transcribed on your computer by `whisper.cpp`. The installers contain it; from the source code, build it once
with `npm run whisper:build` (it needs git, CMake and a C++ compiler). Its speech model (60 MB) downloads once, when you accept it.
Settings then offers a larger one (672 MB) that hears questions better, above all in French.

Before your first race, press **Test the microphone** in the voice step of the setup (also in **Settings**): Borduro
listens for five seconds and says whether it hears you. macOS asks for its permission then, not on the bike.

The answer computed by the code shows at once. The model's sentence replaces it when it arrives, if it passes the
checks described in [AI-DESIGN.md](AI-DESIGN.md#limitations). Without a model, or with one that is too slow, you keep
the computed answer. So do you with [Grok](#grok-with-your-api-key), which is not used during a race. A rider who says they
feel unwell gets one fixed text: stop, and call for help if needed.

### The coach speaks first

On by default (**Settings → The coach speaks first**). After a short chime, the coach says without being asked: reserve
under 50, 25 and 10 %, reserve back, heart rate too high for the power, a lost sensor and its return, a climb about
800 m ahead, 5, 2 and 1 km to go, or too long above critical power in a ride. Fixed rules decide, with no AI model. It
speaks at most once every 90 s, unless what comes next matters more (a warning, a lost signal, the last 2 km), and never
over you.

### Riders around you

With [Sauce for Zwift](https://www.sauce.llc/) running, Borduro lists the riders near you, groups them, and answers
bridge-or-stay and rival questions. Borduro takes their names out of what it saves and sends; a misspelt
name is not recognized. Sauce needs a second, free Zwift account to watch your race: **Settings → Live rivals** gives the
steps, and turns all this off.

## Race review

<img src="images/review-dark.jpg" alt="Race review, dark theme: power, heart rate and reserve over the race, with each piece of advice at the moment it was given" width="560">

Power, heart rate and reserve on one time axis, with each piece of advice at the moment it was given and what you did in
the two minutes that followed. Rate each piece of advice, say whether you blew up, and find past races in **History**
(Markdown export).

### Coach debrief

After a race or a ride, the review shows **Coach debrief** if you chose a model of your own in [Coach AI](#coach-ai):
Claude, Grok, an OpenAI-compatible API or a local model. Press **Ask the coach for a debrief**, and the model comments on
how it went.

- **What is sent:** a short summary of computed facts, such as the duration, the average power, the lowest reserve, your
  questions, the coach's alerts and what you did in the two minutes after each. No curve, date, route or file name.
- **How long it takes:** the model has up to 45 s for its first words and 60 s in all. After 6 s, a message says that it
  is thinking.
- **What is checked:** an answer that gives a figure absent from your race is not shown. Try again or choose another model.

Nothing is sent until you press the button. The Borduro server does not offer the debrief, nor does the demo.

### Image to share

<img src="images/share-image.jpg" alt="Image of a race to share: route, relief, distance, time, average power and power curve" width="260">

Made on your computer: save it or copy it. Heart rate, W/kg and weight stay off it unless you turn them on.

## Coach AI

In **Settings → Coach AI**, choose who phrases the answers. The numbers never come from it. A model of your own also
gives the [debrief](#coach-debrief) after the ride.

| Choice | What you need | Where the facts go |
| --- | --- | --- |
| **No AI: computed answers** (the default) | Nothing | Nowhere: you see and hear the text the code computes |
| **Local AI** | [Ollama](https://ollama.com), LM Studio or llama.cpp | Nowhere, as long as the address is this computer's |
| **Claude, with your API key** | An Anthropic key | Anthropic |
| **Grok, with your API key** (for the debrief, not during a race) | A Grok key ([steps](#grok-with-your-api-key)) | xAI |
| **OpenAI-compatible API** | A key (OpenAI, Mistral, Groq, OpenRouter…) | The provider you choose |
| **Borduro server** | A server you host ([DEPLOYMENT.md](DEPLOYMENT.md)) | Your server, then Anthropic |

The facts are rounded figures, never a name, a date or a place. When no rule understands your question, its words are sent
too, without addresses, long numbers and the names of the riders nearby.

The computed answers are drier, and silent on anything but the ride. They also hold fewer mistakes than those of the small
local models [that were compared](COACH-MODELS.md).

The panel shows two recommendations, and you can still choose any model:

- **During a race, GPT-6 Luna, then Gemini 3.5 Flash-Lite, with 6 % wrong answers.** Without a model, the computed
  answers. To use one of the two, choose **OpenAI-compatible API**, with the base URL `https://openrouter.ai/api/v1`, an
  OpenRouter key and the model `openai/gpt-6-luna` or `google/gemini-3.5-flash-lite`. Measured through OpenRouter on 147
  answers each, which nobody has read yet, a script graded 80 % of the answers of GPT-6 Luna good and found none wrong,
  and 82 % of those of Gemini 3.5 Flash-Lite good and 6 % wrong, all with first words within 6 s, against 63 % good and
  0 % wrong for the computed answers ([details](COACH-MODELS.md)).
- **For the debrief, Grok 4.7.** A script graded 97 % of its answers good, on in-race questions: no debrief was measured.
  Its wait does not matter after the ride.

For a local model: install a recent Ollama, run `ollama pull gemma4:e4b` (6.6 GB, and about as much memory while it runs,
next to the game), choose it in Settings, then **Save and ask a test question**. If memory is short, `gemma4:e2b` is
smaller and faster, and weaker on free questions. Borduro asks a local model to answer at once, without thinking first.
One that thinks anyway is slower, and only its answer is read aloud. Keys are encrypted with the system keychain and
never shown again.

### Grok, with your API key

**Grok comments on your race after the ride**, in the [debrief](#coach-debrief). During a race it is not used: you see and
hear the computed answers, at once. Grok 4.7 thinks before it answers: measured through OpenRouter, its first words came
after a median of 13.5 s, and up to 39.3 s.

1. Create an API key in the xAI Console ([console.x.ai](https://console.x.ai)).
2. In **Settings → Coach AI**, under **Who phrases the answers**, choose **Grok, with your API key**, then paste the key.
3. Optionally, change the **Model**: it is `grok-4.7` by default.
4. Press **Save and ask a test question**. The test shows the answer or why it failed, and the models available if xAI
   lists them. It waits up to 45 s for the first words of Grok.

Your key stays on this computer, encrypted, and only goes to xAI.

Without a time limit, a script graded 97 % of the answers of Grok 4.7 to in-race questions good, with the same protocol as
the local models; the readers did not read them ([details](COACH-MODELS.md#grok-47-a-hosted-model)). The direct address
the app uses, `api.x.ai`, was not tested with an xAI key.

Apart from the coach, a plugin for Grok Build lets you ask Grok about your own `.fit` files. It computes the figures on
your computer and only reads the files; the figures and the file paths then become part of your conversation with Grok.
It does not use the app's settings. To install it: [plugin README](../plugins/grok/README.md).

## Voices

Answers are read sentence by sentence as they arrive. Every voice runs on your computer, and one click in the race window
mutes the coach.

| Voice | Download | Notes |
| --- | --- | --- |
| Supertonic 3 (default) | about 221 MB, English and French | Ten voices to choose from. Starts only when you accept it |
| Pocket TTS | about 120 MB for one language | Estelle in French, Alba in English, to choose in Settings |
| System voices | none | Take over when the natural voice is missing or fails |

## Handlebar remote

A Bluetooth media remote (the kind sold for phones, with play/pause and track buttons) lets you ask without touching the
keyboard. Pair it like a Bluetooth keyboard, then in **Settings → Handlebar remote** press its button in the **Ask by
voice** field, and optionally another one for **Status?**. Each key is checked at once. Any key works, such as F13 to F19
on a programmable remote, but not a letter or Space: it would stop reaching the game during a race.

- **Press, then press again.** The system reports key presses, not releases: the first press starts recording, the
  second sends. There is no hold-to-talk.
- **Only during a race.** The keys are held while the race window is open, even when the game has focus, and released
  after. Meanwhile other apps do not get them.
- **macOS:** media keys need the **Accessibility** permission (the settings panel opens the prompt). If a key still does
  not respond after allowing it, restart Borduro. Volume keys may stay with the system. With a non-US keyboard layout,
  Electron can mismatch a letter shortcut ([electron#19747](https://github.com/electron/electron/issues/19747)).
- **Windows:** media keys need no permission, but an app that already holds them can keep them; the check reports it.
- If a key cannot be held when the race starts, the race window says why, and the built-in shortcuts keep working.

Tested so far with a simulated key press only: a real remote has not been tried yet.

## Connect Strava

Optional. Strava completes the power profile with the rides that are not in the Zwift folder. Borduro uses your own
Strava API application, so no shared secret ships with the code:

1. Open [strava.com/settings/api](https://www.strava.com/settings/api) and create an application (any name and
   website), with **Authorization Callback Domain** set to `localhost`.
2. In **Settings → Strava**, paste the Client ID and Client Secret and click **Connect Strava**. Strava opens in your
   browser; once you accept, the first import starts on its own.
3. Later, **Update from Strava** (Settings or Profile) reads only the new rides, within the period of your
   profile (90 days by default).

Only rides measured by a power meter count, and a Zwift ride that is also on Strava counts once. Strava allows 100
reads per 15 minutes: a long history is read over several updates, newest rides first.

## Language

The app and the coach speak English or French (**Settings → Language**; the first launch follows the system). Questions
are understood in both languages whatever the setting. To add one, start
with a dictionary next to [`app/shared/i18n/fr.ts`](../app/shared/i18n/fr.ts) (`tests/i18n.test.ts` lists any missing
string). The coach's own sentences, the words it understands and its voices also need the new language in the code.

## Sound, motion and 3D

Short interface sounds mark buttons, a sensor connecting, the start of a race and each verdict. They never play over the
coach's voice, and **Settings → Interface sounds** turns them off. Animations follow the system's "reduce motion"
setting. The 3D trainer pedals at your cadence, pauses when its window is hidden, never runs in the race window, and
becomes a flat drawing on a computer without WebGL. The design is described in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md).

## Your data

**Settings → Your data** saves your races, imported rides and preferences to one file (never a key or a token), restores
it on this computer or another, or erases everything Borduro keeps about you. Erasing restarts the app and is refused
during a race; the downloaded models, the backups you saved and the games' own files stay.
What leaves the computer, and when, is in [LEGAL.md](LEGAL.md).
