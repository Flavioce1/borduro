# Legal framework and privacy

This document sets out the data protection principles and the usage limits of Borduro, a non-commercial open-source project.

## 1. "Local data first" architecture (GDPR)

- **On the user's computer only:**
  - `.fit` activity files (read-only).
  - Raw power, heart rate and cadence series.
  - Voice recordings (transcribed locally with `whisper.cpp`, then deleted from the temporary folder immediately; the
    optional Parakeet model reads them from memory, without a file). The speech model is downloaded once from Hugging Face (a plain file download, checked against its SHA-256);
    no audio or text is ever sent.
  - Course index (`userData/course-index.json`): for each saved ride, its file name, the game route the logs give it (name, world, lap length, lead-in) and its virtual altitude every 20 m, used to know the road ahead, and where the route's checkpoints and finish fell in the ride (in metres from its start), used to place the finish of the next ride on the route. Built from the game's files, never sent.
  - Sensor log (`userData/logs/sensors-YYYY-MM-DD.jsonl`): connections and drop-outs of the rider's own Bluetooth sensors (their device id and name), changes of each reading's status with its last value, the heart-rate strap's skin-contact flag, and one line per sensor per minute (notification count, longest gap, min/median/max). No position, no name of other riders, no sample-by-sample series. Files older than 30 days are deleted; never sent.
  - Race under way (`userData/race-in-progress.json`): what is needed to resume it after a crash, removed once the race is saved or discarded. Never sent.
  - Ride summaries (`userData/fit-cache.json`): best efforts and load of each ride file already read, so as not to read it again. Never sent.
  - Natural voice models: downloaded once from Hugging Face when the rider accepts, each file checked against its SHA-256. The text read aloud is never sent.
  - Race journal (`userData/courses/`): for each race, its summary, the questions, answers and alerts, and the curves of the review (average power, average heart rate and lowest reserve per step of 5 s or more, 720 steps at most), and the road ridden: its distance, the route's name and 161 altitudes at most. Deleted with the race; the curves and the road are never sent and are left out of the Markdown export.
  - Image to share: drawn on this computer when the rider asks for it, then saved where they choose or put on the clipboard; Borduro sends it nowhere. It never holds other riders, the coach's advice or the name of the game; average heart rate, W/kg and weight are on it only when the rider turns them on.
  - Imported rides (`userData/imported-fits/`): a full copy of each `.fit` file the rider imports, positions included if the file holds them, kept until the rider deletes it. Never sent.
  - Settings (access token and the rider's own API keys encrypted at rest with the system keychain through `safeStorage`; they are never sent back to the interface, and a key is forgotten when the address it was saved for changes).
  - **Settings → Your data** answers a rider's request to take away or erase their data. A backup is one file, written where the rider chooses and not encrypted: race journal, imported `.fit` files, preferences and the names of the saved sensors. API keys, tokens, addresses, folders and Strava data are never in it. **Erase everything** removes the settings, keys, race journal, imported rides, Strava data, sensor logs and indexes from `userData/` and revokes the Strava access; downloaded models, the games' files and the backups the rider saved stay.
- **On our minimal server (`server/`), only when the rider chooses it in Settings** (by default no AI phrases the answers, and no fact leaves the computer):
  - Receives only **aggregated facts that are already computed**, filtered field by field by `validateCoachRequest`, each within numeric bounds:
    - the question's facts (e.g. verdict, target watts, reserve percentage, time left);
    - the ride mode (race or ride);
    - the rider's profile and history as rounded aggregates: critical power, W′, weight, best 5 s / 1 / 5 / 20 min powers, number of rides in the profile and age of the newest in days, rides, hours and kilometres of the last 7 and 28 days, days since the last hard ride, a freshness band, usual heart rate at critical power, highest heart rate seen, and a summary of the races ridden with the coach (count, median duration and distance, how many emptied the reserve or ended in a blow-up). No date, place, ride name or data series;
    - the ride right now: power, its 30 s / 3 / 5 min averages and its age when no sensor gives it, reserve and its trend, heart rate and its drift, cadence, speed, elapsed time, distance done and (in a race) to go, gradient of the last 200 m, whether the time to go was estimated on the known course or from the speed, the distance, length and grade of the next climb when the route is known, and which signals were lost;
    - for "what's ahead?": up to three climbs or descents ahead (distance, length, grade, estimated time), the distance read, the distance to the finish and the power the times are estimated at. No route name, no altitude series.
  - **Free questions** (typed with *Other* or spoken): the text of the question is sent, after removing email and web addresses, numbers of eight digits or more, every character outside letters, digits and punctuation, and the names of the riders read around (whole, without the team tag, or one word of three letters or more); it is capped at 160 characters. A nickname, a misspelt name or the name of someone who is not nearby is not recognised. The server rejects a question that was not cleaned this way. Avoid saying anything personal in a free question.
  - Stores no race history, no FIT profiles, no audio data and no names of other riders.
  - Keeps only the question count per access token, in memory, for the hourly quota.
- **With the rider's own AI (optional, chosen in Settings):**
  - Own API key (Anthropic, xAI or an OpenAI-compatible provider): during a race, the same aggregated facts go straight from the computer to Anthropic or the OpenAI-compatible provider, under the rider's own account and that provider's terms; Grok (xAI) receives nothing during a race. With any of them, the debrief summary described below is sent only when the rider presses the debrief button. The Borduro server is not involved.
  - Local model (Ollama, LM Studio): the facts stay on the computer.
  - **Coach debrief:** when the rider presses **Ask the coach for a debrief** after a race or a ride, a summary of computed facts about it goes to the chosen provider (own API key), under the rider's own account and that provider's terms, or stays on the computer with a local model. Nothing is sent until the button is pressed, and the Borduro server is not involved. The summary holds:
    - the ride mode (race or ride), the target distance of a race, the duration, the average power, the lowest reserve, how long the power signal was lost, whether the app closed before the end, and the rider's answer to "Did the coach make you blow up?";
    - the rider's questions and the coach's alerts (the last 30 at most): when each came, the text of the question or the title of the alert, the coach's verdict or that data was missing, whether the rider found it useful, and what the rider did in the two minutes after it (average power, reserve at the start and at the end). No curve, date, route or file name.

## 2. Sensors, game and rivals (read-only)

- **Bluetooth sensors:** open standard profiles (Cycling Power 0x1818, Fitness Machine 0x1826, Heart Rate 0x180D), **read-only** (no resistance command is ever sent). Borduro subscribes to the trainer's Fitness Machine Status notifications to read the grade the game sends it; it never writes the control point, so it never takes control of the trainer.
- **Rivals (phase 4, optional):**
  - On by default; **Settings → Live rivals** turns it off.
  - Live reading only: the list of riders is read while Borduro is open and Sauce for Zwift runs, before and after the race too. Only the latest list is kept, in memory; it is gone when Borduro closes or the option is turned off.
  - When the rider asks about someone nearby, the coach's answer is saved in the race journal with the figures it gives (gap, power, W/kg, heart rate). The name is not: a question that holds it is saved with "the rider" in its place.
  - No name of a rival read by Borduro is sent to the server or to the language model (`riderLabel: "Rider ahead"`). For a question about a rival, their figures (gap, power, W/kg, heart rate, effort as a share of their threshold, category, racing score, threshold in W/kg, best 5 minutes) are sent without a name.
  - Before using rival reading, check compliance with the current terms of use of the virtual cycling platform in use.

- **Games:**
  - **Rouvy and MyWhoosh:** they offer no public live data API, and their terms of use forbid automated data extraction, so Borduro reads nothing from them. Riders can still use it next to them with their own sensors only; a `.FIT` file import after the ride is planned.
  - **Zwift:** its terms forbid data extraction by any application without authorization. Borduro reads the game only through the ride and log files that Zwift writes on the rider's computer.

- **Strava (optional):**
  - Uses the rider's **own** Strava API application (client ID and secret entered in the app); no Borduro credentials exist or ship with the code.
  - Scopes `read,activity:read_all,profile:read_all`: the rider's own activities and weight only. The Strava API gives no access to other riders' activities.
  - Kept on the computer in `userData/strava.json` (mode 600): the client secret and tokens are encrypted with the system keychain; for each ride, a summary (name, date, distance, time, average power and heart rate) and its power curve (best 5 s, 1, 5 and 20 min). Raw streams are read, reduced to the curve, and never stored.
  - Sent to the coach server: no Strava data as such. Rides with a power meter feed the rider aggregates above (best efforts, training load, weekly and monthly hours and distance), the same way as the game's files.
  - **Disconnect Strava** deletes the rides and the tokens kept on the computer and revokes access on Strava (`/oauth/deauthorize`). When Strava cannot be reached, the app says so and points to the page of Strava's settings where access can be removed. The client ID and the encrypted client secret of the rider's own application stay, to connect again without typing them.

## 3. Sports and health disclaimer

Borduro provides mathematical estimates (critical power, Skiba's W′ model) for guidance only, to help manage effort. The application is neither a medical device nor a cardiac monitoring tool. Its heart-rate cautions (a heart rate unusually high for the power, or near the highest seen) only compare the rider with their own history: they detect nothing medical and their absence proves nothing. Users remain solely responsible for the intensity of their effort and for their physical safety.

## 4. If you distribute a version of Borduro

- Never put an API key in the application: it stays in `server/.env`, on the server. Riders who bring their own key enter it themselves in Settings.
- If your server is reachable by other people, publish who hosts it and how to contact you, and log only aggregated facts.
- Do not use a third-party brand in the name of a derived version.
