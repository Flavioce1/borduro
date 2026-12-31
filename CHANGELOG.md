# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - not published yet

The first version to be published. "Changed", "Fixed" and "Removed" are about the development since the first working
version, on 2026-11-30, which was never released: Bluetooth sensors, power profile from FIT files, critical power and W′
balance, attack decisions, coach server with fact validation, replay mode, sensor test bench.

### Added

- **Settings → Voice input** offers a second speech model on this computer, Parakeet Ultra (672 MB, about 900 MB of memory
  during a race). On 800 synthetic recordings with breathing and trainer noise, 61 % of the questions are read right
  instead of 52 %, in a quarter of a second. Whisper stays the default and takes over when it is missing or fails. Not
  yet tried on macOS or Windows, nor with a real rider.
- A demo for anyone without a home trainer, a game or an AI key: **Try a demo**, on the first step of the setup and on
  the start screen. A made-up rider rides a made-up race of about 8 minutes in real time; the coach is the one of a real
  race. It says it is a demo and saves nothing. Playing back one's own rides is still not offered.
- The first-time setup imports `.fit` files itself, so a rider without Zwift or Strava can build a profile. It also says
  when the system keeps Borduro out of the rides folder, instead of finding no ride.
- A rider without any ride can start: the best 5 and 20-minute powers can be typed, in the setup and in Settings. They
  count like a ride of the day they were typed, with the same safety margin. The profile says which powers were typed,
  and its curve only shows what was ridden. While no ride gives the best 5 seconds or the best minute, the coach announces
  no maximum above the 2-minute power, instead of thousands of watts over a few seconds.
- An image of the race to share, in the review and the history: route, relief, distance, time, average power and power
  curve, to save as a PNG or copy. It is made on the computer and never sent. Average heart rate, W/kg and weight are off
  until the rider turns them on; other riders and the game's name are never on it. The journal now keeps the
  distance, the route's name and the relief ridden; races saved before show the distance aimed for, without relief.
- **Settings → Your data** saves the race history, the imported rides and the preferences to one file, and brings them
  back on this computer or another. Keys, tokens, addresses and Strava are never in that file. Restoring only adds what
  is missing, and a damaged file changes nothing. The same place erases everything Borduro keeps about the rider, after
  a confirmation; the games' own files are never touched.
- A pace plan on the start screen, for a race on a Zwift route ridden before: the power to aim for on each climb,
  descent and flat stretch, an estimated time and the reserve left all along. It is computed from the course and the
  power profile, without a language model, for a rider alone. When the course, the profile or the weight is missing,
  the screen says which. Not yet compared with a real race.
- On a route ridden before, the race window shows the course from start to finish, the rider's position on it and the
  next climb with its distance, length and grade. The window is 80 px taller to keep the coach's answer readable.
- Race review: the whole race as curves (power, heart rate, W′ reserve), with the coach's answers and alerts at the
  moment they were given, and what the rider did in the two minutes after each one. The curves are recorded in steps
  of 5 s or more, saved with the race on the computer and never sent. Races saved before this have no curves and
  read as before.
- Progress in the profile: the load of each of the last 12 weeks, fitness, fatigue and freshness, and the recent power
  records. It uses the same calculation as the freshness told to the coach, and shows no curve when there is too
  little history or measured power. A Zwift ride whose file is also imported now counts once in the training load.
- When the window's process dies during a race, the window comes back by itself and offers to resume the race. The same
  offer now shows after a reload or a closed window, not only after a restart of the app.
- The race window says when the race can no longer be saved (disk full), and a race report that could not be saved can
  be tried again. Time the computer spends asleep in a race is a gap, not riding. After two slow failures in a row,
  the model is left alone for a minute and the computed answers come at once.
- Zwift, Rouvy and MyWhoosh are detected by themselves. For Rouvy and MyWhoosh, an option (off by default) reads the
  game's own numbers on its window, on the computer, so that Borduro shows the same distance, speed, power, heart
  rate and cadence. A test recording keeps pictures next to the numbers read, to compare them after a ride. Tried on a
  Mac with MyWhoosh standing still, not yet on a real ride. The icon of the game shown is the one of the app installed
  on the computer.
- Safer following of the games. With two games open, Borduro follows the one the rider moves in, then the one just
  opened. A window that is no longer drawn (minimized, hidden, crashed) no longer passes for the present, and the game
  is found again when it changes windows. A misread digit that lasts, a lost digit, a number split in two or a zero in
  passing are no longer believed; Rouvy is also read with the units of other languages and on very wide windows. A
  Zwift ride left without being saved stops the distance, and a race goes on from its distance to go when the rider
  changes games. Tested on simulated games only.
- A ride open in Zwift can be started before the first pedal stroke, and the start screen names its route. Its length
  is rounded to the kilometre until an earlier ride gave the exact finish: the figure Zwift shows is not in its files.
- An installation guide for riders ([docs/INSTALL.md](docs/INSTALL.md)): which file to take, the warnings of macOS and
  Windows about an app without a paid certificate, permissions, updates, removal and common problems.
- Open-source release under the MIT License: contributing guide, code of conduct, security policy,
  citation metadata, third-party notices, issue and pull request templates.
- **Settings → Open-source licenses** opens the license texts of everything Borduro contains, as files anyone can
  read. The voice settings credit the authors of the natural voice.
- English README and AI design document ([docs/AI-DESIGN.md](docs/AI-DESIGN.md)).
- Borduro interface: profile and race journal screens, floating race window, light and dark themes.
- Accessibility: the race window tells a screen reader the verdict, then the whole sentence once, and takes the keyboard
  when it opens. Fatigue is drawn with dashes, so it no longer differs from fitness by color alone, and the progress
  chart keeps its labels at a readable size in a narrow window. The interface follows the system's "more contrast"
  setting and Windows contrast themes. Checked with an automatic audit and emulated settings, not yet with a real
  screen reader or on Windows.
- The race window is easier to read from the saddle: a larger answer, larger reserve, power, heart rate, cadence and
  speed. It is 24 px taller to keep a long answer in view next to the relief, and 100 px wider with the tables open, so
  that riders' names are no longer cut. "Finish" and "Delete" wait 8 s for the confirmation instead of 4.
- Each screen opens from its top, also after a long page was scrolled, and a control reached with the keyboard is no
  longer hidden behind the top bar.
- Peloton mode: group clustering, bridge-or-stay and rival assessment.
- Voice questions transcribed on device with whisper.cpp; spoken answers.
- Server: access tokens, hourly quotas, streamed answers (SSE), Dockerfile.
- Packaging for macOS and Windows with electron-builder; CI on both systems.
- The coach speaks first: short spoken alerts during a race or a ride, decided by fixed rules without any model
  (reserve thresholds with the power to hold, reserve back, heart-rate warning, power or heart rate lost and back,
  5, 2 and 1 km to go, too long above critical power in a ride), with hysteresis, cooldowns and a cap of one every
  90 s. On by default, switch in Settings and in the setup wizard. Alerts are saved in the race journal and rated
  in the review; older journals stay readable.
- In a race on a known route, the reserve and milestone alerts give the power to hold to the finish ridden on the
  course profile, like the answers, instead of distance ÷ speed.
- On a route ridden before, the coach announces a climb about 800 m before its foot: its length, its grade and the
  power to hold to the top with a quarter of the reserve left, or to the line when the climb is the finish.
- Handlebar remote: in Settings, any key (including a Bluetooth media remote's play/pause or track keys) can ask
  by voice and ask "Status?" while the race window is open, with a check of each key and the macOS Accessibility
  prompt that media keys need.
- Voice questions work out of the box: `whisper-cli` (whisper.cpp v1.9.6, Metal on Apple Silicon) ships inside the
  macOS and Windows installers, built in CI and cached (`npm run whisper:build` locally). The speech model (now
  `base` quantized, 60 MB, more accurate in French than `tiny`) downloads once the rider accepts it, with
  progress, three attempts and a SHA-256 check. The status says
  what is happening with one button to fix it, and a warm-up run keeps the first question at 0.2 s on a Mac.
- **Test the microphone**, in the voice step of the setup and in Settings: Borduro listens for five seconds, then says
  that the microphone works and what it heard, that it hears nothing, or where to allow it. macOS asks for its
  permission then, not in the middle of the first race. Not yet tried on a Mac or a Windows PC.
- Pocket TTS adds Estelle in French and Alba in English. Choosing a voice downloads just its language
  (about 121 MB). Speech streams locally as it is generated. Supertonic 3 remains the default.
- Natural voice: the coach speaks with a neural voice that runs on the computer, offline and free (Supertonic 3
  through sherpa-onnx, one ~221 MB model for English and French), downloaded in the setup or from Settings with
  progress, resume, retries and SHA-256 checks. Answers are read sentence by sentence while they stream in, with
  figures spelled out for the voice. System voices stay as the fallback, used silently whenever the natural voice is
  missing or fails, with the reason shown in Settings.
- `npm run screenshots` retakes the README images from the built app with a made-up rider
  ([scripts/screenshots](scripts/screenshots)), and its `film` set films the demo.
- A shorter README. The details moved to a [user guide](docs/USER-GUIDE.md), a page on [each game](docs/GAMES.md) and an
  [evaluation page](docs/EVALUATION.md) that says how each part is measured, and what the result does not prove.
- Live distance between two writes of the game's activity file, from the rider positions the game logs
  about every 8 seconds; the activity file stays the exact reference.
- Race clock aligned on the start of the game ride when joining a ride in progress.
- Heart rate, cadence and speed always visible in the race window.
- First-launch setup in nine steps (language, Zwift folder, profile, Strava, sensors, coach AI, voice, race
  options, summary), saved as it goes and available again from Settings.
- Strava connection with the rider's own API application: sign-in in the browser, first import right after, then
  "Update from Strava" on demand. Rides with a power meter complete the power profile (a Zwift ride also on Strava
  counts once); the Strava weight can be used for W/kg. Reads stop short of Strava's rate limit and resume later.
- Bring your own AI: in Settings and in the first-launch setup, the coach's answers can be phrased by Claude with
  the rider's own Anthropic key, by any OpenAI-compatible API (OpenAI, Mistral, Groq, OpenRouter…) with their key,
  or by a local model (Ollama, LM Studio), instead of the Borduro server. Keys are encrypted and never shown again;
  a test question checks the model, shows its latency and lists the available models.
- English and French interface, chosen in Settings (the system language by default). The coach answers,
  speaks and transcribes in the chosen language, and understands questions in both.
- Rider context in every answer, computed on the computer from the game files, Strava rides with power and the
  race journal, and sent as bounded aggregates: best efforts, profile completeness, rides, hours and distance of
  the last 7 and 28 days, days since a hard ride, freshness (training load with CP as threshold, 42- and 7-day
  averages, only when the history allows it), usual heart rate at CP, highest heart rate, and how past races went.
- Live context in every answer: power now and over 30 s, 3 and 5 min, reserve trend, heart rate and drift,
  cadence, speed, time, distance done and to go, gradient of the last 200 m from the game file, and lost signals
  (left out, never filled in).
- Ride mode, chosen on the start screen: no finish line or target distance, the distance ridden in the race
  window, and its own questions: "how hard can I keep going?", "am I in the right zone?" (Coggan's zones on CP),
  "how long can I hold this?" (also understood in a race).
- Free questions: a question the rules do not recognize goes to the model with every fact, cleaned of addresses,
  long numbers and nearby riders' names, instead of being refused.
- Heart-rate cautions: a heart rate as high as at CP while riding easy (or at the highest seen, in a ride) turns
  a "yes" into "ease off"; a large drift is noted.
- Coach evaluation, wider: forty-nine situations instead of seventeen, half in French, with four riders, bridges,
  rivals, zones, the road ahead and questions that are not about the ride. Each answer gets one grade (good, clumsy,
  beside the point, wrong, blocked), and `scripts/coach-eval/compare.ts` compares several models with intervals and
  charts, and with the computed answer read when there is no model. The numbers said in words count as much as those in
  digits.
- A comparison of fourteen free models small enough to run beside a game ([COACH-MODELS.md](docs/COACH-MODELS.md)), with
  the 2,058 answers they gave. None beats the answers the app computes without a model: read one by one, 25 to 44 % of
  what the rider hears with a model holds something false, against 4 % without.
  The settings now suggest Gemma 4 E4B to those who want one, instead of Llama 3.2 3B, the worst of the six that were read.
- Offline evaluation: synthetic scenarios checked by `npm test`, and `scripts/coach-eval/run.ts` to measure a
  local model's latency and faithfulness.
- Game adapters: one interface for what a game offers (progress, grade, course profile, event, riders nearby, ride
  history), each with a quality (exact, estimated, none) and a typical lag. Zwift now sits behind it, with the same
  behaviour.
- Sensors-only layer for games that share nothing live, or no game: speed and distance estimated from power with a
  road-cycling model, always labelled as an estimate, plus a calibration hook that fits drag and rolling resistance
  to a game's real speed, and a benchmark (`scripts/virtual-speed-benchmark.ts`). Not used by the coach yet.
- The trainer's Fitness Machine Status (FTMS 0x2ADA) is read when offered: the grade the game sends the trainer,
  shown in the sensor diagnostics with its age. Not yet field-tested (protocol in docs/FIELD-TESTS.md).
- Altitude is read from FIT files.
- A coach that knows the road: the course profile of the route ridden, built from the rider's own earlier rides on
  it (the game's log names the route of each ride; laps, lead-ins and a race distance other than one lap are
  handled; disagreeing passes turn it off). The time to the finish is ridden on that profile with the road-cycling
  model, calibrated on the ride's own speed, instead of distance ÷ speed; the facts say which basis was used.
  A new question, "what's ahead?" / "qu'est-ce qui arrive ?", and a pure `featuresAhead` function for alert rules.
  The start screen sums the course up in one line. Benchmark: `scripts/course-benchmark.ts`.
- Sensor log file: connections, drops, reconnection attempts, changes of each reading's status, the strap's skin
  contact and one line per sensor per minute (notification count, longest gap, min/median/max) are written to
  `userData/logs/sensors-YYYY-MM-DD.jsonl` (local only, 30 days, 5 MB per file), with a "Show log file" button in
  the sensor diagnostics. `npx tsx scripts/sensor-log-report.ts` lists each drop-out with its likely cause (link
  lost, silent with the link up, poor skin contact, out-of-range values) and a verdict per sensor.
- A race survives the app closing: the journal so far and everything needed to carry on (distances, the manual
  and learned finish corrections, W′ balance, mode, questions and alerts with their ratings, alert cooldowns) are
  saved to `race-in-progress.json` in the app's data folder, atomically, every 12 s and at once on each question,
  answer or alert. On the next launch the start screen offers "Resume the race in progress, 14.2 km to go", "Save
  as finished" or "Discard" when the save is under 10 minutes old or the game is still recording the ride; resuming
  replays the power the game recorded meanwhile into the reserve, and says so when it cannot. An older race is saved
  to the journal as interrupted, ready to rate in the review, and stays out of the coach's race history.
- Coach evaluation (`scripts/coach-eval`): Claude and OpenAI-compatible models besides Ollama, repeated runs, answers
  saved to a file, three more situations, and checks for false alarms, jargon and symbols.
- [docs/PHYSIOLOGY.md](docs/PHYSIOLOGY.md): each physiology model against published studies, with the sources read, what
  was not read, and the limits. The comments and documents that said critical power is held "for a very long time",
  or that the training load reads a little low, are corrected.

### Changed

- The coach's natural voice starts sooner and no longer falls silent between two sentences. The silence the model puts
  around each piece of speech is cut, and the pause follows the punctuation. On a cloud machine, in French, the first
  word comes after 0.5 s instead of 0.9, and the silence between two pieces is 0.3 s instead of 1.2.
- The installed app is about 95 MB smaller: it no longer carries a second copy of the packages already built into it,
  nor Chromium's texts in languages Borduro does not speak.
- Less work beside the game: during a ride, only the new lines of Zwift's log are read, instead of the whole file every
  few seconds. On the first launch, ride files that no log can match to a route are no longer read for the course
  profile.
- Voice questions: more of the recognizer's mistakes are repaired ("320 mois" for "320 watts", a short question cut in
  two), and a noise it describes ("*bruit de la pause*") counts as no speech instead of a question. On 800 synthetic
  recordings with breathing and trainer noise, 52 % of the questions are read right instead of 28 %; not yet tried with
  a real rider. `scripts/hearing-eval` makes the recordings and the measure.
- Questions are understood in many more wordings, in French and English: numbers in words ("three twenty", "trois cent
  vingt watts"), casual and breathless phrases, repeated words and the usual mistakes of speech recognition. On 300
  made-up questions kept aside, 74 % are read right instead of 34 %. "Can I hold this?" is now about the effort of the
  moment, no longer about 100 W more, and "I'm at 250 W, can I attack?" no longer asks about 250 W.
- The French interface was read again text by text. It uses the words of cyclists ("faire la jonction", "aspiration",
  "défaillance") and one word for one thing, and no longer reads like a translation.
- The answers and alerts the coach computes in French were reworded too: "Limite" instead of "Partiel", "tu peux tenir
  320 W" instead of "320 W tenables". Aloud, an hour is said as an hour and a figure under two is singular.
- The installers have names that say which computer they are for (`Borduro-0.1.0-mac-arm64.dmg`,
  `Borduro-0.1.0-windows-setup.exe`…). A **Release** workflow, started by hand, builds and checks them, writes their
  SHA-256 sums and can put them in a draft release.
- CI installs, updates, uninstalls and drives the app on Windows as a rider would, with the real installer and portable
  version. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) says what a rider sees and where the data is.
- Contributors: `npm run lint` finds forgotten promises, unhandled cases and dead code, and `npm run test:coverage` fails when
  the tests cover less of the deterministic code. CI runs both.
- The model reads its facts worded the way the coach must say them: units in full, rounded durations, zones by name,
  the decision in words with the one reason worth giving, chosen by the code. A small local model follows the two
  numbers and wording rules more often, and no longer mixes up the limits it was given.
- Only one Borduro runs at a time: opening it again brings its window forward.
- The setup and the race window speak to a rider without Zwift too: the sensors work with or without a game, the automatic
  start waits for a ride in a game, and the riders around come from Zwift only, with Sauce for Zwift. The coach says so
  too when it is asked about them.
- CI drives the real app from setup to review on made-up rides, builds the server's Docker image and asks it a
  question. `npm run test:e2e` no longer needs, nor reads, a Zwift folder.
- The start and setup screens now show a road bike mounted directly on a folding smart trainer,
  with the front wheel resting in a riser. The chain, cassette, pulleys and flywheel follow pedal
  cadence. A matching still drawing appears when WebGL is unavailable.
- Natural voice: the full-precision (fp32) Supertonic 3 vocoder from the official repository replaces the int8
  export, which sounded more metallic side by side, at the same synthesis speed. The download grows by ~75 MB, to
  ~221 MB; the old folder is dropped once the new set is verified.
- Without an AI, nothing looks missing or broken any more. **No AI: computed answers** is a choice of its own in **Coach
  AI**, and the one a new installation starts with: no address, no key, nothing to test, nothing sent. Before, the setup
  was set to a Borduro server that nobody has at first, ended on "Not tested", and each question of a race was sent to
  an address where nobody answers. A choice already saved is kept.
- Nothing large downloads without asking any more. The setup gives the size of the natural voice (221 MB) and of the
  speech model (60 MB), and downloads them only on a click, together or one by one. Launching the app, turning the
  voice on or asking by voice no longer starts a download; Settings keeps the same buttons, with the size.
- A full redesign of the interface, on every screen and in both themes: new design tokens (color, type, shape,
  elevation, motion), the Archivo variable typeface in place of Barlow, and a dark stage with an original 3D home
  trainer (an aero road bike on a direct-drive trainer, built in code with three.js, turning at the live cadence)
  on the start screen and in the first-launch setup. Motion follows the system's reduced-motion setting, and the 3D
  scene loads on demand, pauses when hidden, never runs in the race window and falls back to a flat drawing without
  WebGL. Quiet interface sounds, synthesized in the app, mark buttons, sensor connections, the start of a race and
  each verdict; they stop when the coach speaks and can be turned off or adjusted in Settings. Behavior is
  unchanged. See [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).
- The Strava access token pasted by hand is replaced by the Strava sign-in; the old token is ignored.
- The coach no longer receives the Strava distance of the last 7 days on its own: the week's totals from every
  source are part of the rider context. The system prompt has no example answer any more (small local models
  copied it).
- The app UI, the coach and the documentation are now in English: question parsing, spoken answers, the model
  prompt, speech recognition (whisper.cpp with `-l en`) and the text-to-speech voice.
- A more natural coach voice: the model speaks like a coach on the team radio (decision first, short sentences,
  units in full, at most two numbers); every answer is rewritten for the ear before speech ("230 watts", not
  "230 W"); the most natural system voice is picked automatically, never a novelty one, and can be changed and
  tested in Settings and in the first-launch setup.
- The W′ reserve recovers with the time constant of Skiba's differential model. The former one mixed two forms of the
  model: the reserve fell far under zero in repeated efforts, and came back while riding at critical power. Checked
  against published intervals to exhaustion, not on a real race yet.
- More than an hour from the finish, the coach no longer promises critical power to the line: its answers follow the
  same limit as the pace plan, about 7 % lower for two hours and 14 % for four on a typical profile.

### Fixed

- On Windows in French, the start screen no longer scrolls by 39 px when a Zwift route is detected: two sentences took a
  second line. The end-to-end test now checks this screen at the size of Windows, in both languages.
- Texts that did not fit in a small window. In the race window, the distance ridden, the distance left and the time no
  longer overlap in a long MyWhoosh race, and the source of the data ("MyWhoosh live · screen") goes to a second line
  instead of ending in an ellipsis. In the pace plan, the estimated time no longer covers the average power, and the
  open table no longer makes the page scroll sideways. A rider's name cut in the table is whole in its tooltip.
- Questions that got a sure answer to something else: "8 seconds ahead, do I go?" is about closing a gap, no longer an
  attack of 8 seconds; "can I attack in 2 minutes?" is no longer judged as an attack made now; "300 W to the top?" stops
  at the top of the climb, not at the finish; "can I recover now?" is answered with the reserve and "who should I watch?"
  with the riders around. A question must also look closer to a known one before it gets its answer.
- The natural voice says French words it misread: "watts" without its t, "soixante" with an x, "vingt pour cent" with a
  k, "Partiel" with a t. The gap to another rider is said "12 seconds ahead" instead of "plus 12 seconds", durations
  "2 minutes 30", and "90 tr/min", "1h05" and "5 min 0 s" are read as a person would.
- Local AI: a model that can think (Qwen3.5, Gemma 4, Granite 4.2…) no longer leaves the coach silent. Ollama and
  llama.cpp make such a model think before each answer, without a word for the rider, until the app gives up after
  20 s. Borduro now asks it to answer at once.
- Numbers in questions: "1,200 watts" was read as 200 W and "10 W/kg" as 10 W, "half an hour" as an hour, and "1 h 30",
  "one minute" or "500 m to go" were ignored.
- Windows: the race window asks to stay in front of a full-screen game, also when the race starts with the game in front
  (not yet tried with a real game). Its page has its full size inside the title bar and borders, a maximized window
  shrinks for the race and is maximized again afterwards, and the side panel opens inside the screen.
- The file of an earlier Zwift ride, or a warm-up left for the menu without being saved, is no longer taken for the ride
  being raced: the distance could be about 100 m off, and the race did not end by itself at the finish.
- The check of the model's sentences no longer lets a best effort through as a power to hold ("480 watts will hold to the
  line"), nor a plain yes when the answer is "only for two minutes", "wait" or "you are not in that zone".
- That check no longer takes "jusqu'à l'arrivée", "until the finish" or "below your best minute" for the limit of a yes:
  "Oui, tu peux tenir 362 watts jusqu'à l'arrivée" could be read aloud when the power holds for two minutes only.
- "You can hold 362 watts to the finish" is checked like "Yes, you can hold 362 watts to the finish": without the word yes, it
  went through when the power holds for two minutes, or not at all.
- "Not now" and "pas encore" are refused when the computed answer is a yes, like "no".
- "Il te reste moins de 12 %" is refused when the reserve is 12 % below zero: "moins" alone was taken for the minus sign.
- "Yes, bridge now and recover in the group" is refused when the answer is to wait for the reserve to refill first, and
  "saute maintenant" when it is to stay.
- "Should I bridge?" close to the finish no longer says to wait for a better moment when there is not enough road left to
  close the gap: the answer is no, with that reason.
- The alert over critical power says how long the rider can hold, no longer "your reserve lasts about 60 min more" when the
  length of the effort is the limit and not the reserve.
- Settings: a forgotten sensor no longer shows again after leaving the screen, and a sensor connected since the app opened
  is listed at once. The summary of the first-time setup shows it too.
- Without a language model, the answers answer the question. "How long can I hold this?" gets the time first ("About 7 min
  at 300 W.") and "how hard can I go?" the power, no longer "Yes" or "Partly" with a time to the second. "Am I in zone 2?"
  is a no one zone off, no longer "Partly". A free question gets the figure it asks for (heart rate, cadence, speed,
  watts, distance or time), or hears that it cannot be answered without a model: the coach used to recite the reserve and
  the watts, whatever was asked.
- An answer says that the power or the heart rate is lost, and that the reserve stands still since the last watts.
- A question that has nothing to do with the race, such as a recipe or a timer, no longer gets a decision to push.
- After "Stop riding now", a question about pushing gets the same warning again for five minutes. The reserve, which knows
  nothing of a chest that hurts, used to answer it with a yes.
- "Can I do 400 W for 2 minutes?" in the last minute of a race is judged to the finish line. It got a no with a higher
  power allowed to the finish in the same sentence.
- The coach answers about the rider clicked in the table or named in the question, by their last name too. It gave the
  figures of another rider when a name was also a word of the question, or when two riders share a first name.
- Questions: "drop to 200 watts", "increase my power by 30 watts" and "30 watts above my threshold" are read as the power
  they mean, "stay in zone 2" is about the zone, "wait for the sprint" about attacking, and "how long to the finish?" is no
  longer taken for how long the effort can last.
- A short scene said before or after a question no longer answers for it: "They look tired. Do I go?" and "J'attaque ? C'est
  plat." are about attacking, no longer about the group or the road, and "500 m. Sprint now?" counts the distance to go.
- A gap told the way riders say it is no longer an effort of that length: "ils sont à 10 secondes, j'y vais ?" got "yes: you
  can hold 340 W for 10 s". It is about bridging, and a rider who holds the gap ("I've got 20 seconds on them, do I push?")
  is answered about an attack to the finish.
- "Ils attaquent, faut suivre ?", "on suit ?" and "can I hop back on the group?" are about bridging too, "is everything OK?"
  gets the reserve, and "il faut quoi maintenant ?" no longer gets the numbers of the rider ahead.
- "Should I attack in 2 km?", "how long do I need to recover?" and "can I recover before the sprint?" go to the model, like
  "can I attack in 5 minutes?": the coach answered about the watts of the moment.
- Numbers in questions: "je lève le pied de 20 watts ?" and "should I ease up by 20 watts?" are about 20 W less, "I'm at 300,
  20 watts more?" about 20 W more, and "is 280 too much?" about 280 W.
- A rider who says "I feel terrible" or "I feel awful" is told to stop, like one who says "I don't feel well": the coach
  answered with the watts of an attack. So is one who only says "Dizzy, can I hold this?".
- First-time setup: going back keeps the values typed in the step.
- A model is no longer told that the reserve will be empty when a short record, or fatigue, stops the effort first.
- First-time setup and Settings: the state of the voice questions is written in the language just chosen, no longer in the
  one before.
- A race left unfinished is no longer erased by a double click on Discard: the confirmation needs a second, separate click.
  When saving or discarding it fails, the message says so instead of "Could not resume the race".
- "Open history" at the end of a race shows the whole history, no longer an older race opened before it.
- A race with a home trainer and no game is no longer called "Zwift live": the race window, the review, the history and its
  export say "Sensors only" as long as no game is seen. The distance typed for such a race, which nothing measured, no longer
  shows on the image to share, nor counts in the usual race distance the coach knows.
- Windows: Electron's English menu bar is gone, with its keys that could end a race (Ctrl+R loaded the page again,
  Ctrl+W closed the app, Ctrl+Shift+I opened the developer tools). The zoom keys still work.
- Windows: an update or an uninstall closes Borduro as its close button does, instead of ending it by force, and works
  in a user folder with an apostrophe (`C:\Users\O'Brien`), where it stopped halfway. The installer no longer leaves a
  copy of itself behind (140 MB).
- Windows, portable version: starting it a second time no longer empties the files of the one already open, which lost
  its voices and its speech engine. Its window shows in half the time.
- A saved API key or Strava connection that can no longer be read (settings copied from another computer, for example)
  is said in Settings, instead of looking as if none had been saved.
- Windows: voice questions failed for every rider whose user folder has an accent or letters of another alphabet
  (`C:\Users\Éloïse`). They now work there; an emoji in the folder name still stops them.
- Windows: the Pocket voices and the screen reader did not start on a PC without Microsoft's C++ runtime, as a new one.
  The app now brings it.
- Windows: a voice model held by the antivirus just after its download no longer fails ("EBUSY") or downloads twice.
- When the network is missing or keeps being cut, the download of a natural voice or of the larger speech model says to
  check the Internet connection, in the language of the rider, instead of "fetch failed" or "terminated".
- A natural voice or a larger speech model that does not fit on the disk no longer leaves it full, which also kept the
  settings and the race from being saved: the part downloaded is removed, and the message gives the size of the model.
- When the number reader or the speech model cannot be downloaded, the message gives the reason in plain words and what
  works in the meantime, instead of "Download failed." or the words of the system.
- Windows: a voice question no longer waits behind a game that keeps the processor busy (up to 38 s, now 2 to 3 s on the
  same 4 cores).
- Windows: with the microphone turned off in the privacy settings, Borduro says where to allow it instead of recording
  silence, and no longer needs a restart afterwards.
- Windows: when no system voice speaks the rider's language, the settings say so and what to do. They no longer promise
  a more natural voice in the Windows settings, which have none for apps.
- A processor without AVX2 (before 2013, mostly) is named as the reason why voice questions cannot work, instead of
  "Speech recognition failed" at each question.
- Windows: rides left in Documents or OneDrive when Zwift moved its folder to `%LOCALAPPDATA%` count again in the power
  profile and in the profile of a route. The folder followed is the one the game wrote in last, even if that changes
  while Borduro is open.
- Windows: Borduro starts when the Documents folder is on a missing drive or was deleted, reads the game's files again
  at once when Windows refuses them for a moment, and finds the icon of a game whose path has accents. Listing the
  rides no longer opens the old ones, which OneDrive may keep online only.
- Bluetooth sensors: a link that drops while it is being set up again, or an attempt that never answers, no longer
  leaves the sensor shown as connected (or searching) with no data. A connected sensor that sends nothing says so after
  10 s, with what to do, and is connected again once after 30 s. Covered by tests with simulated sensors only.
- Connecting a sensor: with the computer's Bluetooth switched off, **Connect** did nothing and said nothing. A search
  that finds nothing ends after a minute, when the system stops looking, and says what to try; before, it seemed to go on
  for ever, and going on with the setup meanwhile left no way to connect a sensor without restarting Borduro.
- Cadence: no false value after a stop of more than a minute or when the sensor restarts its counters, and the
  trainer's own cadence is used when its crank counter never moves. Power falls back on the Fitness Machine profile
  while the Cycling Power profile is silent.
- A heart rate repeated without skin contact is no longer taken for a measurement. A sensor that only sends impossible
  values no longer keeps the game's numbers out, and one impossible value no longer hides the good one before it.
- One power gets one answer: the alert over critical power, "how long can I hold this?" and "should I bridge?" now count the
  rider's best short efforts and the limit of long ones, like the other answers. A power just over critical was promised for
  hours, and a bridge got a yes at a power the coach refused when asked about it.
- "Can I hold this to the finish?" is judged against the finish, like "can I hold 320 W?": 500 m from the line, the coach
  answered "Partly: 320 W for 2 min 9 s at most" instead of yes.
- Told "267 W max to the finish", a rider who asks "can I hold 267 W?" gets a yes: the maximum is shown rounded, and nearly
  one time in two the coach answered "Partly: 267 W for 14 min 42 s at most" with 15 minutes to go.
- "300 watts, too much?" no longer gets a yes when the power holds, nor a no when it does not: the coach gives the figures
  alone ("you can hold 250 W to the finish"). The same for "will I crack at this pace?" and "is it too early to attack?".
- "Am I above threshold?" is no longer answered like "am I at threshold?": it got a yes just below it, and a no far above.
  The coach says the zone and the power of the moment.
- "How long can I hold 800 W?" is answered with the seconds, no longer with "800 W empties your reserve in 11 s": the best
  efforts end that sprint with nearly half of the reserve left.
- Claude answers cut at the token limit or declined are no longer shown as complete: the computed answer is used. The
  server leaves room for models that think before answering, such as Claude Haiku 5.5.
- The model is no longer given a finish that does not exist: asked "can I hold 400 watts for two minutes?" in a ride, it read
  "maximum power sustainable to the finish" and "time remaining: 2 minutes". Asked about a power above the rider's best
  sprint, it no longer reads that a reserve still 80 % full is empty in 0 seconds.
- A reserve below zero can no longer be said by the model as what is left ("you'd have 35 percent left" for -35%). Once
  the finish line is crossed, the alerts say nothing more about the reserve. The return of a lost signal is also
  announced when Borduro was restarted meanwhile.
- Small local models warn far less often about a heart rate that is fine: the rule about warnings is
  sent only when the facts hold one.
- Spoken answers start with the first sentence as it arrives, one sentence earlier than before, and an answer with a line
  break in it is no longer read again from the start. An answer more than a minute old stays silent when the voice is
  turned back on.
- Figures read aloud: "45–61 W" is a range, no longer two figures; "1:30" is a duration; "1 200 m" is one number; and
  French says "une minute". With an empty reserve, the coach says so instead of "in 0 s".
- A long ride: from an hour on, durations are given in hours. The coach says "214 watts for 4 hours 7 minutes" instead of
  "247 minutes 30", and the screens write "4 h 7 min".
- Spoken alerts: a sensor that drops twice within two minutes is announced as back when it is, instead of leaving
  "signal lost" as the last word; and a heart rate too high again less than five minutes after the first warning is
  said once those five minutes are over, if it is still too high.
- The model phrases the answer again in big events (more than 200 riders around), more than ten minutes from the other
  riders, next to a rider far above a wrong public FTP, with a reserve far below zero and on the finish line: the server
  refused these requests, and only the computed text was given.
- French text follows French typography, in the interface and in the coach's sentences: at the end of a line, a figure
  no longer parts from its unit, nor a question mark or a colon from its word.
- In French, a small local model (measured with Qwen2.5 3B) no longer says "reste dans les roues" whatever the question,
  to a rider alone on the road too: it repeated the racing words given as examples in its instructions. They give none
  any more.
- Coach prompt: instructions that contradicted each other or could not be followed are gone, and the peloton question
  no longer feeds the model the jargon it must avoid.
- On a Mac in French, macOS says in French why Borduro asks for Bluetooth, the microphone or the Documents folder.
- In French, texts that still came in English: the menu of macOS, the first words at each start, the keys of the remote,
  and the reasons given by the system, the voice engine or a local model when something fails. Decimals have their comma
  in every field. A test now fails when a text is written without its translation.
- macOS installers: the whole app now carries an ad hoc signature, checked in CI. The previous signature was incomplete,
  so macOS would likely call a copy downloaded with a browser "damaged".
- A race started before the ride, or before Zwift first writes its file (about 40 s in), counts from the start of the
  ride: the distance to go was several hundred metres too long all race, and the finish was not detected.
- The finish learned from the game's log is kept across a restart of Borduro and once Zwift saves the ride: the
  distance to go no longer jumps, and a race already finished stays finished.
- On a very long route, Borduro no longer stops for a moment each time Zwift writes in its log: it searched for every
  checkpoint again from the start of the ride, which took up to 0.2 s after six hours on 150 km.
- A race resumed after a restart is still the one it was: Rouvy or MyWhoosh stays its game once closed, a cool-down after
  the finish is not added to its distance, and in a ride joined under way the earlier answers and alerts are no longer
  dated in the future, which kept new ones off the race window.
- A ride Zwift has saved is over at once: its distance no longer keeps moving for up to 15 minutes, nor passes for the
  start of the next race.
- A second ride on a route in the same session uses the profile and the finish of the first one, without restarting
  Borduro.
- A climb ridden once is announced at its foot, with its whole length. The road was unknown again when that ride had gone on
  past the summit, a false flat kilometres before the foot passed for its start, the answers stopped at 10 km, and a climb
  to the finish that starts early in the ride could go unannounced. When the earlier ride stopped halfway up, the end of
  the known road no longer passes for the summit: "how hard can I go to the top?" got 504 W for a minute, with half an
  hour to climb.
- The time and the power to the finish follow the road when the finish falls up to 200 m past the end of the route, as the
  game or a rounded distance can put it. At the foot of a simulated climb of 54 minutes, the answer counted 20.
- In a race of many short laps, the distance to go no longer drifts by 50 m or more after the second lap.
- The relief kept with a race goes up to the finish on a road never ridden before: its last 40 seconds were missing, and
  the highest point of the image to share was too low after a finish at a summit.
- Two races in a row on the same Zwift route: the second one no longer ends as soon as it starts, and it knows the finish
  seen in the first ride, even when that ride was not saved.
- A race started in Borduro during the cool-down of the one before, or begun again after giving up, counts from the start
  of its own ride to its own finish. It was up to 690 m short in the simulated races.
- When Zwift crashes or is closed during a race, the distance to go stops with the rider instead of running down to the
  finish, and the first metres of the ride that follows are counted.
- The automatic start no longer opens a race in the cool-down of the one just finished.
- The time, the average power, the lowest reserve and the curves kept with a race stop at the finish line, or where the
  rider gave up: the cool-down was in them until the press on Finish. A simulated race of 20:56 at 199 W was saved as
  24:57 at 179 W. A race whose line was crossed is saved as finished even if Borduro was closed first, and a race given
  up no longer counts as a race of the whole distance in the coach's history.
- The image to share gives the time of the whole distance when the race was joined under way, and a ride that takes
  another route no longer shows the climbs of the first one from there on.
- The coach keeps quiet when it has nothing useful to say: no reserve warning in the last 20 seconds of a sprint, no lost
  signal nor "you can go again" once the race is over, no "you can go again" in the middle of an attack or with the pedals
  still, and no lost signal for a power meter that falls asleep at a stop.
- "5 km to go" said late, behind another alert, gives the distance there is by then.
- "Can I attack?" no longer says yes with an empty reserve because the rider is coasting, and "what's ahead?" no longer
  gives a climb an absurd time at a stop.
- Race distance: it no longer goes back by up to 200 m at the moment the game's file gets 20 s old, and goes on while
  Sauce for Zwift is silent instead of standing still for 15 s. The distance to go typed by the rider is the one shown.
  A game closed and opened again counts the race from zero, and the finish learned on a Zwift route is forgotten when
  the rider goes on in another game.
- On a route ridden before, Borduro builds the course profile when the ride has moved on, about every 40 s, no longer
  each time Zwift writes in its log. With ten earlier rides of 150 km, it stopped for 0.1 s every few seconds.
- The race goes on when the computer's clock is set back: its time went back with it, and a race resumed after the
  change ignored the power until the clock caught up.
- MyWhoosh read on its screen: its five numbers could all go missing for 3 to 6 s at a time because one letter of "km/h" was
  lost, and the distance nearly all along in a window of 2560 x 1440. Each text of a line is now read by itself, and the
  unit is recognized with a letter missing. Checked on a drawing of the game, not on a ride.
- Numbers read on a game's screen: MyWhoosh's "21.1 km" could be shown as 1 km, the distance now has to be read the same
  two ways. A distance stuck to its "km", a heart rate such as 144, a power such as 171 and Rouvy's zeros in a descent
  are no longer left out. Checked on drawings of the games, not on a ride.
- A race read on the screen of Rouvy or MyWhoosh is no longer mixed with a Zwift left open behind it: neither its distance,
  nor the numbers of Sauce, which only knows Zwift.
- Several games open: with Rouvy and MyWhoosh, or with a Zwift left in its menu, Borduro reads the one being ridden, and
  no longer takes an old ride left open in another game for the race. Sauce and a Zwift left open have no part in a
  race ridden elsewhere.
- Going on in another game during a race keeps the distance to go, also when Borduro was closed in between: 0.6 km was
  shown instead of 2.7. A race that starts from zero after a warm-up counts from its start, even with its first kilometres
  unread. Tried with the built app next to drawn games, not on a ride.
- Rouvy and MyWhoosh: Borduro's memory no longer grows for as long as the game's window is hidden, left on a menu or not
  recognized. Each new try, two or three a minute, kept the last pictures of the one before: close to 5 MB for a window
  of 1600 × 1000.
- Cadence: no false value (up to 120 rpm) on the first turn of the pedals after a stop longer than the sensor's own
  clock counts, 64 s.
- Image of the race to share: with the game read on its screen, the distance is that of the race, no longer that of the
  whole ride with its warm-up. After a crash of the game, the relief leaves blank the part ridden before it.
- Race review: on a long ride, the marks of the advice no longer cover each other on the curves: of 300 in six hours,
  only 69 could be reached. Pieces of advice too close together now share one mark, which shows how many they are, names
  them and opens the first one.
- A rider who says they feel unwell ("I feel dizzy", "my chest hurts", "j'ai la tête qui tourne") is told to stop and
  when to call for help. Such a sentence could be taken for a question on the effort and answered with a yes. The
  answer is fixed: no figure and no language model has a part in it. The coach then says nothing by itself
  until the rider asks again: "2 km to go: you can hold 351 W to the line" could follow, and take its place on screen.
- In Rouvy and MyWhoosh, the reserve, the averages and the curves count the seconds between two readings of the power, up
  to 10 s. They stopped as soon as a picture could not be read for 3 s: after a set of hard efforts next to a drawn
  MyWhoosh, the reserve showed 60% instead of 40%, now 41%. "Signal lost" no longer comes back between two readings.
- When Rouvy or MyWhoosh is no longer read (window hidden, results), its last numbers no longer pass for the current ones,
  and Borduro says that the game is not read instead of blaming a sensor. The rider's own strap and trainer are shown
  when the game has none, in place of its "0 bpm" and "0 rpm".
- The end of a Rouvy or MyWhoosh race is offered once the typed distance is done. In these games, or with no game seen, the
  coach and the window no longer send the rider to Zwift or Sauce, and a race whose power was never read no longer shows
  a reserve of 100% nor a duration of 0:00. The ride that goes on after a race no longer starts another one by itself.
- The coach no longer says yes to an effort its own numbers refuse: "plus 80 watts" is an increase, not a target of
  80 W, and a distance in a question ("320 W for 1 km", "the climb is 3 km") is the distance to the finish only when
  the question says so.
- What the model writes is checked before it is shown or read aloud, sentence by sentence while it streams in: a
  figure the facts do not contain, or a decision opposite to the computed one, and the text computed by the code is
  given instead. Figures written in words count too ("three hundred and ninety watts"), a figure must be in the unit of
  its fact (a reserve at 45 % does not allow "hold 45 watts"), and the computed answer comes as soon as a sentence is
  wrong, without waiting for the model to finish.
- A heart rate given by the language model without its unit ("your heart rate now is 207", from a power of 207 watts,
  with the sensor lost) is checked against the heart rate of the facts, and the computed answer is read instead.
- A remaining distance corrected by the rider wins over Sauce for Zwift, and goes down as they ride.
- In a race without a game, "Attack?" was refused, and saying "5 km to go" as advised led to a second refusal. The answer now
  comes from the reserve, and says that it leaves the finish out. The start screen says beforehand that the distance will not
  count down, and the race window says it next to a distance typed by the rider, which stays as typed.
- A question about the rider behind ("is the rider behind me strong?", "celui qui me suit il est cuit ?") is answered
  about that rider: it was answered about the closest one ahead.
- Imported rides are dated by their content, not by the date of the file, so an old ride no longer raises the power
  profile of the day; two files with the same name are both kept.
- The setup counted the files, not what they hold: it promised a profile that rides without power, or too short, cannot
  give. It now computes the profile before it ends, says when the rides are not enough and names the other ways to start;
  the start screen then opens the settings, where they all are. An imported ride of a few minutes counts too: files under
  10 KB were left out without a word.
- Short efforts are capped by the rider's best 5 s and 1 min: no more "4264 W at most" near the line.
- Without a power meter, questions are answered between two writes of the game's activity file, with the age of the
  power, instead of being refused most of the time.
- A profile without a real 5-minute or 20-minute effort says so on the start and profile screens.
- Rides that cannot give a profile (no power meter, too short) say what is missing, in the language of the rider, instead of
  an English "A 5-min or 20-min effort is missing."; imported files that cannot be read are no longer blamed on Zwift's
  folder.
- Training load: a stop during a ride no longer lowers its normalized power (the saved rides are read once more).
- A rider named "Al" is no longer recognized inside another word; the highest heart rate seen needs several rides
  before it holds the rider back; a second loss of power is announced too.
- Strava: one ride in error no longer stops the synchronization of the older ones.
- Race window: the answer is readable when only the race is in dark theme.
- Race window: "Heart rate at your highest, ease off" stays on screen when it comes before the answer to "am I in zone 3?".
  It was read aloud and cut from the text.
- "Reserve under 25%" no longer comes with a power to hold while the coach asks to ease off for the heart rate.
- A ride is called a ride from its window to its review, its curves and the button for the next one: they said "race".
- The history counts the races and the rides, no longer out of five, a goal of the first prototype.
- Automatic start: finishing a race no longer starts another one on the same ride.
- A double click no longer goes through the confirmation of "Finish" and "Delete"; "Disconnect Strava" now asks.
- Without an AI, a double click on a question button no longer asks twice, says the answer twice and saves both.
- Setup: the summary no longer shows the test of one AI beside another, chosen since.
- Settings: leaving with unsaved changes asks what to do; saving no longer undoes a change of theme.
- The reason is given when a sensor does not connect, when the microphone cannot be used, when the log file cannot be
  opened and when the settings cannot be read. A display error shows a "Reload" button instead of a blank window.
- Keyboard and screen readers land on the title of each new screen; the chosen option of a group is easier to see.
- The server's Docker image builds again, and no longer runs as root.
- Settings: a file that cannot be read (a typo in a setting edited by hand, a file held by another program) is kept as
  `settings.json.damaged` instead of being written over with the defaults, keys and sensors included; and a file saved
  by a Windows editor with a byte order mark is read. A server address copied with a query (`?...`) or a fragment
  (`#...`) is refused at once, instead of making every question fail.
- The rider's own model: the answers of Mistral's reasoning models are read ("[object Object]" was shown and spoken),
  an answer cut at the token limit or by the provider's filter gives way to the computed one, and no word is lost when
  the network cuts a line end in two (coach server included).
- Strava: the latest rides are no longer missed when Strava sends a short page of the list, and the reason is given when
  Strava cannot be reached. The Strava and imported rides stay in the profile when the system refuses the game's folder.
- A race followed on the game's screen or with Sauce keeps its distance to go when Borduro restarts. After a crash, the
  automatic start waits until Borduro knows whether a race is left to resume, instead of starting another one over it.
- Race review: the curve of a heart rate that never moved is drawn. A reserve just under zero reads 0 %, not -0 %.
- Race review: on a long ride, "Over the next 2 min" is about the two minutes that follow the advice. Past four
  hours the curves have steps of 40 s: the two minutes could start 40 s late, and the reserve at the advice could be the
  one left after the attack that followed.
- Ride files: a file still being written, or cut when the app or the computer stopped, no longer adds a power read from
  empty bytes; a clock corrected backwards during the ride no longer mixes up its times; a heart rate of 0, written when
  there is no strap, is no longer announced as a lost sensor.
- Zwift's ride file is no longer decoded from its start each time the game adds to it, every 40 s: the longer the ride,
  the longer everything else waited, up to 0.2 s after six hours.
- Zwift's log: a line still being written is left for the next reading, instead of giving half a position; a route just
  chosen no longer shows the length of the one before; and positions of the day before are no longer dated today when
  the game stayed open overnight.
- Heart-rate drift: riding a little easier than at the start no longer reads as a drift, and riding harder no longer
  hides one. At 17 % less power the old formula showed about +10 %, the level of the warning, without any drift.
- Heart-rate drift: a strap that loses its signal for more than ten seconds between the fifth and the tenth minute no
  longer leaves the rest of the ride without its drift and its warning.
- Close to the line on a known route, the power to the finish was too high: the rider's best short efforts were read for
  the time of a faster ride than the one they allow. In the last 300 m at 8 %, one profile was told 617 W, a power the
  coach answers "no" to when asked; it is now 472 W.
- Windows: find the Zwift rides and log folders in `%LOCALAPPDATA%\Zwift`, where Zwift keeps them since
  February 2026; older installs in Documents or OneDrive still work. Settings shows the folder really used.
- Live race: Bluetooth power samples were discarded after a fallback sample used a different clock,
  which froze the W′ reserve at 100 % and left the 30 s average empty.
- Live race: recalibrating the remaining distance relied on a stale game file and showed no distance.
- Live distance: position lines with space-padded coordinates were skipped, leaving gaps of several minutes;
  the distance now uses the dated activity file the game rewrites every ~40 s, corrects for corners, keeps moving
  through gaps (shown with "≈") and is refreshed every second. Median error 108 m → 2 m on a replayed ride.
- Live speed reacts faster: last ~16 s of positions instead of 30 s.
- Questions: a speed ("38 km/h") was read as a remaining distance; "an hour" is now understood as a duration.
- Route length: a "Route stats" line written with a comma before the ascent was skipped.
- On a route ridden many times, the course profile is built three to five times faster. Each earlier ride made it
  longer: with ten rides of 150 km, or a hundred on a short loop, Borduro stopped for 0.1 s every 40 s.
- Race on a route: the finish is no longer taken as lead-in + route length alone, which the game does not always
  follow (Douce France ends 525 m earlier). Borduro reads the route checkpoints and "Route complete" from Log.txt,
  keeps where each saved ride's route ended, and lays that finish on the checkpoints of the next ride on the route,
  moving the remaining distance by 25 m/s at most and never after a manual correction. The race window says the
  finish line is crossed when the game logs the last lap complete. Replayed on 8 saved rides: off by 15 to 524 m
  at 5, 2 and 1 km to go before, 0 to 1 m on a route ridden before (climb portals excepted).

### Security

- Impossible times or values in the curves of a saved race can no longer freeze its review: the curves are left out and
  the rest of the race stays readable.
- Server: a refused request is cut when it goes on sending, a request has 10 seconds to arrive, and `docker stop` lets
  the answers under way finish instead of killing them after 10 seconds. An empty answer of the model is an error in
  JSON too, as it was in streaming.
- The server's Docker image installs exactly the files of the lockfile, checked against their hashes. CI no longer runs
  the install scripts of the packages, nor keeps its GitHub token on disk. No known vulnerability in the packages used
  to build the app (`semver` under electron-builder).
- The route, its finish, the rider's position and the end of a ride are read only from the lines the game itself writes
  in its log. Words of other riders that the game logs too are left out.
- A voice recording left behind when the app stopped in the middle of a transcription is deleted at the next launch.
- The installed app ignores the development variables that replaced its page, and can no longer be started as a plain
  Node.js or with a debugger.
- On Windows, the system's own commands are started by their full path. A malformed request during the Strava sign-in no
  longer raises an error in the app, and the speech model's download stops as soon as it passes the expected size.
- Borduro no longer asks Google for a spelling dictionary when it starts: nothing is downloaded before the rider asks.
  The end-to-end check now fails when the window contacts anyone by itself.
- A saved API key or access token is forgotten when its address changes to another host, instead of being sent there; the
  access token is now hidden from the interface like the API keys.
- The address of an AI provider or of the coach server is completed (`https://`) or refused, never replaced by
  another host: a key can no longer reach a provider the rider did not choose. Plain `http://` is only accepted on
  this computer and on the home network. **An `http://` address on the internet, accepted until now, must be entered
  again with `https://`.**
- The check of the coach's answers reads figures in any characters and in kilowatts, no longer takes the figures of a
  free question for facts, and recognizes a yes in either language or without the word.
- The name of a rider nearby is also removed from a free question when it is said in part, without its team tag or with
  other separators, and it is no longer saved in the race journal. Web addresses without `http` and phone numbers in
  more layouts are removed too. [docs/LEGAL.md](docs/LEGAL.md) says what the journal keeps about the riders around,
  that a full copy of each imported ride is kept, and what stays after disconnecting Strava.
- The server refuses to start with a quota it cannot read, or with the public `dev-token` when it is open to the
  network. It stops the model when the rider leaves instead of paying for the rest of the answer.
- The server also refuses to start with an access token under 16 characters when it is open to the network, which
  includes the Docker image. **A shorter token must be replaced, on the server and in Settings.**
- The app's window cannot be sent to another page, only its own page gets the microphone and the sensors, and the
  paths of the programs it runs can no longer be set from the page.
- Disconnecting Strava renews an expired access first, so that Strava really revokes it, and says when it could not.
- Names typed without their accents are removed from free questions too.
- A damaged ride file can no longer freeze the app at every launch: one far too heavy to be a ride is refused when it is
  imported or restored from a backup, and skipped when it is already among the rides.
- An answer from a model or a coach server is limited in size: past it, the computed answer is given. The Anthropic key
  no longer follows a redirect to another host.
- Erasing one's data also removes the settings the app could not read and had kept aside: a key can be in them.
- Secrets are encrypted with Electron's asynchronous keychain API, which replaces the deprecated synchronous one;
  existing values still decrypt, plain-text or rotated ones are encrypted again at launch.
- `.dockerignore` keeps `server/.env` and local data out of Docker images; `.gitignore` excludes `.fit` files.

### Removed

- On-screen reading of Rouvy and MyWhoosh, with its settings, its test recordings and its text recognition model. Both
  offer no public live data API, and their terms of use forbid automated data extraction. Borduro still works next to
  them with the rider's own sensors, and races already saved still open. A `.FIT` file import after the ride is planned.
- Internal working documents from the repository: the UI anti-pattern guide and the branding notes (their
  lasting rules are now in [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md)), the early mockups, and the product
  requirements document. The field-test protocol is now [docs/FIELD-TESTS.md](docs/FIELD-TESTS.md).
- French README (`README.fr.md`).
- Stripe subscriptions and billing endpoints: Borduro is a non-commercial project. The server now uses access
  tokens from `server/.env` and an hourly quota.
- FIT replay mode: the start screen only offers live races and the history only keeps races ridden with Borduro.
  Journals saved by the replay mode stay on disk but no longer appear. The automated UI test still plays back a
  recorded ride through a hidden demo source (`COACH_DEMO_RIDE`).
