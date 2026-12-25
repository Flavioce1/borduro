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
| 1. Speech to text | `whisper.cpp`, on device ([`app/main/whisper.ts`](../app/main/whisper.ts)), or a larger model the rider may add ([`parakeet.ts`](../app/main/parakeet.ts)) | Model, local |
| 2. Intent and parameters | Rule-based parser ([`src/coach/questions.ts`](../src/coach/questions.ts)) | Yes |
| 3. Physiology state | CP / W′ model and W′ balance ([`src/engine`](../src/engine)) | Yes |
| 4. Context | Rider facts from the history ([`src/coach/rider.ts`](../src/coach/rider.ts)), live facts from the ride ([`src/coach/live.ts`](../src/coach/live.ts)) | Yes |
| 5. Decision | Verdict and numbers ([`decide.ts`](../src/coach/decide.ts), [`hold.ts`](../src/coach/hold.ts), zones and cautions in [`live.ts`](../src/coach/live.ts)) | Yes |
| 6. Instant answer | Template text from the facts ([`src/coach/answer.ts`](../src/coach/answer.ts)) | Yes |
| 7. Fact validation | Allow-list with bounds, in the app and on the server ([`src/coach/request.ts`](../src/coach/request.ts)) | Yes |
| 8. Phrasing | LLM, streamed: the Borduro server ([`server/anthropicLlm.ts`](../server/anthropicLlm.ts)) or the rider's own model ([`app/main/directLlm.ts`](../app/main/directLlm.ts)) | No |
| 9. Speech | Text rewritten for the ear ([`src/coach/spoken.ts`](../src/coach/spoken.ts)), cut into sentences ([`speechChunks.ts`](../src/coach/speechChunks.ts)), figures spelled out ([`numberWords.ts`](../src/coach/numberWords.ts)), then the natural voice on device ([`app/main/neuralVoice.ts`](../app/main/neuralVoice.ts)) or the most natural system voice ([`voices.ts`](../app/renderer/src/race/voices.ts)) | Yes, then neural TTS (local) or system TTS |

### Physiology model

The two-parameter critical power model links power and time to exhaustion: `P = CP + W′ / t`.
CP (critical power) is the border between a steady effort and one that drains W′, a finite energy reserve. How each
formula compares with published studies, and its limits, are in [PHYSIOLOGY.md](PHYSIOLOGY.md).
Both are fitted from the best 5-minute and 20-minute efforts found in the rider's FIT files over a recent window
([`criticalPower.ts`](../src/engine/criticalPower.ts)). A configurable safety margin lowers the profile.

During the race, W′ balance is updated at every power sample with Skiba's differential model
([`wBalance.ts`](../src/engine/wBalance.ts)): the reserve drains above CP and recovers below it. A negative
balance is allowed and reported: the profile underestimates the rider, or the recovery does.

When the app restarts during a race, the balance saved with the race in progress (at most 12 s old) is restored
and the power the game recorded meanwhile, read from its ride file, is replayed through the same model
([`resume.ts`](../src/race/resume.ts)). Seconds the file does not hold yet (the game rewrites it about every 40 s)
count as a gap: the reserve is held over them, as over a sensor dropout, and the race window says for how long.
No power is ever invented for them.

### Decision

Given a target power, the engine computes how long that power can be held before W′ is empty, compares it with
the estimated time to the finish (or the duration asked for; see [The road ahead](#the-road-ahead) for how that
time is estimated), and returns:

- `go`: the effort can be held to the finish;
- `partial`: it can be held for a limited time, at least 30 seconds;
- `no`: not worth it.

It also returns the maximum power sustainable to the finish, so the answer can suggest an alternative. More than an
hour from the finish, both follow the limit of long efforts ([`longEfforts.ts`](../src/engine/longEfforts.ts)), under CP.

The ride's questions are decided the same way ([`hold.ts`](../src/coach/hold.ts)):

- *How long can I hold this?* Time until W′ is empty at the current 30-second power (or a power named in the
  question), within the rider's best short efforts and the limit of long ones: `go` from 20 minutes, `partial` from 30
  seconds, `no` below. At or under CP the reserve sets no limit, and the facts say so rather than giving a time.
- *How hard can I keep going?* The highest power for a horizon, `CP + W′bal / t` (lower past an hour): the time to the finish in a race,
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
the TSS formula with critical power standing in for FTP (with the default safety margin it reads about 12 % above a
TSS built on 95 % of the 20-minute power). NP is the 30-second rolling
normalized power; older Strava summaries only have the average power, which under-counts variable rides. A ride
without measured power has no load. Fitness and fatigue are exponentially weighted daily averages over 42 and 7
days, both started from the average daily load of the first 42 days of history (starting from zero would read a
steady rider as tired for months). Freshness is fitness minus fatigue at the end of yesterday, read in bands:
+10 or more fresh, −10 to +10 normal, −25 to −10 tired, below very tired (a convention, not a measurement). It is only sent when the history covers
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
| `powerAgeS` | Without a sensor: age of the power figures and of the reserve, read from the game's activity file | 0–600 s |
| `balancePercent`, `balanceTrend` | W′ balance, and its change over the last minute in points | −1000 to 100 %, −1000 to 200 |
| `hr`, `hrDriftPct` | Heart rate, and its drift: heart rate over the last 5 minutes against minutes 5–10 at the same power (heart rate is taken as following the square root of the power), only when both windows are at comparable power (within 20 %) and at least half of CP | 30–250 bpm, −100 to 200 % |
| `cadenceRpm`, `speedKmh` | | 0–250 rpm, 0–150 km/h |
| `elapsedS`, `doneKm` | Time and distance since the start | up to a day, 0–2000 km |
| `remainingKm`, `remainingS` | Race only: to the finish | 0–2000 km, up to a day |
| `finishBasis` | How `remainingS` was estimated: `course` (ridden on the known profile) or `speed` (distance ÷ recent speed); also on the attack facts | one of the two |
| `climbInKm`, `climbKm`, `climbPct` | The next climb on a known route (before the finish in a race): distance to its start (0 on it), length, average grade | 0–100 km, 0–100 km, 0–40 % |
| `gradePct` | Gradient of the last 200 m ridden, from the altitude in the game's activity file | −40 to 40 % |
| `lost` | Signals that were there and went stale or implausible: power, heart rate, cadence | at most the three |

A signal that is stale or implausible is listed in `lost` and its value left out, never carried forward or
interpolated; without fresh power the averages and the reserve trend are left out too. The gradient describes the
road behind; it is passed on for a minute after the file record it comes from. The road ahead comes from the
course profile, below.

### What the model sees

The context is written as a few lines after the question's facts, and lines that rarely change the advice for a
given question are left out to keep the message short: the full training line for status, zone, hold and free
questions, but only an unusual freshness or a recent hard ride for an attack; races only in race mode. Comparisons
are computed in code: "320 W is above your 20 min best (280 W), below your 5 min best (330 W)".

## The road ahead

Until this version every time to the finish was distance left ÷ recent speed, which is wrong before a climb or a
descent: on a finish that climbs, the rider takes far longer than the flat speed says, and the coach allowed too
hard an attack. The game writes no profile of the road ahead, so the app builds one.

### The course profile ([`src/race/course.ts`](../src/race/course.ts))

**Source: the rider's own rides.** Every activity file holds the virtual altitude and distance of each second, and
the game's log names the route of each ride ([`src/race/routeLog.ts`](../src/race/routeLog.ts)): name, world,
length of a lap and lead-in, at the time the route was set. A ride file is matched to the route set within 90 s of
its start (its file name is its local start time), provided no other route was set during the ride. The main
process keeps an index of every saved ride with its route and altitude (`course-index.json` in the app's data
folder, on this computer only), so a ride stays usable once the game has rotated its log away
([`app/main/course.ts`](../app/main/course.ts)).

**Matching by name, not by shape.** Two routes are the same when their name, world and lap length (within 0.5 %)
agree; the lead-in can differ (a free ride and an event start in different places). Altitude alone is not enough:
two different routes can share their first kilometres.

**Building it.** Each ride is resampled every 20 m and smoothed over 100 m (the file rounds altitude to 0.2 m),
then cut into laps after its own lead-in. The profile of a lap is the median of every pass known: the laps already
ridden in the ride under way, and those of earlier rides. An earlier ride is laid on the altitude already ridden,
shifted by up to ±400 m if that fits better (a lead-in logged slightly off), and checked: kept when its RMS
difference is at most 2.5 m over at least 1 km with some relief, left out above 5 m (not the same road).

**Confidence.** `high`: passes from the ride under way, or earlier passes checked against it; `medium`: earlier
passes that cannot be checked yet (before the start, or on a flat first kilometre); `low`: passes that disagree
by more than 6 m RMS (a road that changes between laps, as a climb portal does). A low profile is never used.

**Laps, lead-in and race distance.** A lap whose ends meet (within 3 m) and that is fully known is a loop and is
chained for any number of laps. The lead-in is known only if this ride, or one with the same lead-in, rode it.
The finish is where the race distance falls in ride metres, whatever the lap length. Where nothing is known the
altitude is unknown, never flat, and the coach falls back to the old estimate.

**Where the game ends the route** ([`src/race/routeFinish.ts`](../src/race/routeFinish.ts)). A race distance filled
in from the route is lead-in + length × laps, and the game does not always end the route there: replayed on 8 saved
rides, its "Route complete" came 15 to 184 m off on most routes, 525 m early on Douce France (whose lead-in runs on
the loop), and over 3 km late on a climb portal. Laps themselves measure the route length (Kappa Quest repeats every
9,066 m, the log says 9,086 m). The log also writes "Completed Leadin" and "Hit checkpoint k out of N" along the
route; checkpoints are unevenly spaced (up to 300 m RMS off an even spacing), so they are used as anchors, never as
a distance scale, and checkpoint 0 does not tell routes whose finish moves from the others. Each saved ride whose log
reaches "Route complete" keeps its checkpoints and finish in ride metres in the course index. On the next ride on
the route, the finish is the last checkpoint hit plus the distance from that checkpoint to the finish on the
earlier ride, once the spacing since the first shared checkpoint agrees within 150 m + 2 % (another road
otherwise), and the result lies within 1 km or 5 % of lead-in + length (climb portals are left out). Before any
checkpoint, earlier rides with the same lead-in (within 20 m, agreeing within 100 m) give it, and also fill in the
start screen. On a first ride, nothing in the log places the finish before "Route complete": lead-in + length stays.
The correction of the race distance follows these estimates at 25 m/s at most, ignores changes under 25 m, applies
only to a race distance made of whole laps of the route (a distance the rider typed is left alone), and stops for
good once the rider corrects the remaining distance by hand. When the game logs its last lap complete, the race
window shows the finish line crossed. [`scripts/finish-benchmark.ts`](../scripts/finish-benchmark.ts) replays saved
rides and their logs: on the 8 rides with a logged finish, the remaining distance at 5, 2 and 1 km to go was off by
15 to 524 m; laid on an earlier ride's checkpoints it is off by 0 to 1 m (only the same ride replayed was available,
so this is an upper bound), and by 0 m when the game logs the finish.

**No open catalogue.** zwift-data (MIT) lists Zwift routes with altitude streams, but those streams are copied from
Strava segments and its metadata gathered from several fan sites: the MIT licence of the repository cannot grant
rights to that data, and the route identifiers do not match the game's log. Nothing is vendored and nothing is
fetched at run time.

### Time to the finish ([`src/race/timeToFinish.ts`](../src/race/timeToFinish.ts))

The remaining profile is ridden in 20 m steps at the steady speed of the road-cycling model
([`src/game/virtualSpeed.ts`](../src/game/virtualSpeed.ts)) for the rider's weight (Settings) and an 8 kg bike, on
each step's grade. One ratio calibrates it to the game: the model's time over the road actually ridden, at the
30-second power actually ridden, divided by the time it took, over the last 30 minutes of the ride (at least
3 minutes of riding, stops left out, a ratio outside 0.6–2 rejected). The ratio absorbs draft, the game's bike and
the model's error, and is applied evenly to the road ahead; inertia is left out. Draft helps less on a climb than
on the flat, so in a group the estimate stays a little optimistic on a climbing finish.

The decision needs the time at the power considered, and the highest power that lasts to the finish depends on
the time it takes: `P = CP + W′bal / time(P)`, solved by bisection. The attack verdict compares the target power's
hold time with the time to the finish at that power. This replaces distance ÷ speed when the profile is trusted
and known all the way to the finish and the ride is calibrated; otherwise the old estimate stays. Either way the
facts say which (`finishBasis`), and the answer says "about".

**Measured.** [`scripts/course-benchmark.ts`](../scripts/course-benchmark.ts) times the finish from 10, 5, 3, 2 and
1 km out and compares it with the time actually taken. On synthetic rides (a 10 km loop with a 5 % climb and a
flat route whose last 2 km climb at 4 %, ridden by the hidden game physics of the tests): distance ÷ 5-minute speed
is off by a median of 22.9 % (31.2 % before a rising finish, always too short); the course method by 0.5 % (0.8 %).
Real rides add draft, changes of pace and rider weight; the script runs on a Zwift folder and prints aggregate
figures only.

### Pace plan before a race ([`src/race/pacePlan.ts`](../src/race/pacePlan.ts))

On a route whose course is known from start to finish, the start screen shows the power to aim for on each stretch.
The course is cut into climbs, descents and the road between them. One base power is chosen for the race, raised by
2.5 % per percent of grade uphill (10 % at most) and lowered the same way downhill (25 % at most), because a watt
gains more time where the bike is slow. The base is the highest one that keeps 25 % of W′ until the finale and 10 %
on the line, with W′ tracked by the same model as in the race; what is left then goes into the finale (the last
climb, or the last kilometre), up to 20 % over the base. Past an hour, critical power is no longer held: the average
falls along the power law through the rider's own 5 and 20-minute efforts.

The 25 %, 10 %, 2.5 % and 20 % are choices, not measurements. The time is that of the road-cycling model for a rider
alone, without the calibration a ride under way gives: in a group, the game is faster. There is no plan, and the
screen says why, when the course is unknown, in part or in full, when its passes disagree, when the power profile is
missing or implausible, or when the rider's weight is not set. The plan is not sent to the coach.

### What's ahead ([`src/race/ahead.ts`](../src/race/ahead.ts), [`src/coach/ahead.ts`](../src/coach/ahead.ts))

`featuresAhead(course, fromM, withinM, { untilM, powerW, road })` is a pure function that lists the climbs and
descents ahead, with their distance, length, average grade, the rest of a climb the rider is on, and the time each
takes at a power; an alert rule can call it on its own. Detection reads the altitude every 20 m, keeps turning
points that move by at least 3 m, merges two rises separated by a short shallow dip, trims flat ends, and keeps
climbs of at least 15 m, 300 m and 2 %.

"What's ahead?" / "qu'est-ce qui arrive ?" sends:

| Fact | Meaning | Bounds |
| --- | --- | --- |
| `withinKm` | How far the profile was read: to the finish, 10 km, or where the known road ends | 0–100 km |
| `features` | At most three, each `kind` (climb, descent), `inKm`, `lengthKm`, `gradePct`, and `estS` at the current effort | at most 3; 0–100 km, −40 to 40 %, up to a day |
| `finishInKm` | Race: the finish, when it lies within `withinKm` | 0–100 km |
| `powerW` | The effort the times are estimated at | 0–3000 W |

On an unknown route the app answers itself that the road ahead is unknown. Before a race the start screen gives
the course in one line, from the profile only ("21 km · 2 climbs · the finish rises 2 km at 4%"). In a ride, which
has no finish, only "what's ahead?" and the next-climb line apply.

**Cost in tokens.** The prompt says that times ahead are estimates, and that the road ahead is described when the
rider asks for it, otherwise only if it changes the advice; the context gains one line when a climb is known. Over
the twelve earlier scenarios (qwen2.5-coder:3b tokenizer, measured with a slightly shorter first wording), each
prompt grows by 19 to 31 tokens; the largest goes from 885 to 910. "What's ahead?" in a ride takes 739 tokens.

### Why rules for intent detection

The set of questions is small, and rules are instant, testable and never hallucinate an intent. English and French
are both understood. The vocabulary is less predictable than it looks: a rider out of breath says "I'm cooked, do I
sit in?", stops and starts again, and the speech recognizer writes "fresh hold" for "threshold". So a question goes
through three steps before an intent is chosen:

1. [`heard.ts`](../src/coach/heard.ts) and [`spokenNumbers.ts`](../src/coach/spokenNumbers.ts) put it in a plain form:
   numbers in digits ("trois cent vingt watts" and "three twenty" are 320), no hesitation or repeated word, and the
   usual mistakes of speech recognition repaired.
2. [`quantities.ts`](../src/coach/quantities.ts) reads the numbers, and leaves out those that only set the scene:
   "I'm at 250 W, can I attack?" does not ask about 250 W.
3. [`intents.ts`](../src/coach/intents.ts) picks the intent with ordered lists of words
   ([`intentWords.ts`](../src/coach/intentWords.ts)). The last words of a question count first: "they look tired, do I
   go?" is about the rider.

The two ways to fail are not worth the same. A question no rule recognizes goes to the model as a free question and
still gets an answer from the facts. A question taken for another gets a sure answer to something the rider did not ask.
The rules therefore leave a doubtful phrase out, and questions about another day, the bike or the meaning of a word are
sent to the model on purpose.

When no rule matches, [`nearest.ts`](../src/coach/nearest.ts) compares the question with
[labelled examples](../src/coach/questionExamples.json): the three closest ones (words, and groups of letters, which
survive a misspelt word) give the intent if they are close enough and agree. Nothing is trained: a question the coach
did not understand is taught by adding it to the examples. On 200 questions seen by neither, the rules read 73 %, and
the examples settled 16 of those left over, 15 of them rightly. A trained classifier (logistic regression on the same
words and letters) did about as well, 18 out of 19, but needs weights that nobody can read or correct.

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

### A rider who feels unwell

"I feel dizzy" was once taken for "how long can I hold this?" and got a yes: the reserve was full. Words like these
(dizziness, faintness, nausea, chest or left arm pain, trouble breathing, in English and French) are now looked for
before anything else, and the answer is one fixed text: stop, sit down, call the emergency number if it hurts in the
chest or does not pass ([`src/coach/unwell.ts`](../src/coach/unwell.ts)). No figure of the ride and no language model
has a part in it. After it, the coach says nothing by itself until the rider asks again: an alert such as "you can hold
350 W" would take the place of that text. A phrase the list does not know still goes to the rules or the model: the
coach is no medical device.

### Grounding the language model

The model receives a short list of facts, for example (a made-up rider):

```text
Question: can I attack at 320 watts?
Decision: yes, it is sustainable
Estimated time remaining: about 3 minutes (at the current speed)
Energy reserve: 70 percent
Maximum power sustainable to the finish: 330 watts

Context:
Session: a race.
Rider: threshold power 260 watts (3.6 watts per kilo), reserve 18 kilojoules; best efforts 5 seconds 950 watts, 1 minute 480 watts, 5 minutes 330 watts, 20 minutes 280 watts.
Races ridden with the coach: 8, typically 50 minutes and 32 kilometers; reserve emptied in 5, blew up in 2.
Now: 262 watts now; 30 seconds 262 watts; 3 minutes 255 watts; the threshold zone, 98 percent of threshold power; reserve 70 percent, falling 1 point a minute.
Ride: cadence 92 revolutions per minute, speed 40 kilometers per hour, 40 minutes ridden, 28 kilometers done, 2 kilometers to go, about 3 minutes (at the current speed) to go.
Comparison: 320 watts is above your 20-minute best (280 watts), below your 5-minute best (330 watts).

Answer the rider now: one to three short sentences, two numbers at most, every unit in full words.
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

Small models copy the wording of what they read, whatever the instructions say. So the code writes the facts the way
the answer must say them ([`src/coach/factWording.ts`](../src/coach/factWording.ts)):

- units in full ("70 percent", or "70 pour cent" for a French answer), zones by their name;
- "threshold power" for critical power, which came back as "CP";
- durations rounded as people say them: "about 7 minutes" for 7 min 5 s, "an hour and three quarters" for 105 min.
  The computed values and the instant answer keep their seconds;
- the decision in words ("yes, but only for about 2 minutes") instead of `partial` and a legend, from which a small
  model picked another entry: it promised 20 minutes at a power that empties the reserve in 7;
- the one reason worth giving, chosen by fixed rules (`mainPoint` in
  [`src/coach/prompt.ts`](../src/coach/prompt.ts)): a warning, a lost power signal, the rider's fatigue, the climb
  before the finish. It sits with the decision, because small models left it out when it came last;
- no heart rate for a decision or a question about other riders, unless it holds a warning: small models called an
  ordinary heart rate high, and gave the rider's own to the riders around.

The answer is heard, not read, so the prompt asks for a coach on the team radio rather than a report: the decision
first, then the one reason that matters, then what to do, in at most three short sentences and two numbers. Units
are written in full, durations are said the way people say them ("about seven minutes"), and the jargon of the
facts (verdict, CP, W′, zone numbers alone) stays out of the answer. There is no example answer in the prompt: in
the evaluation below, a small local model repeated it word for word, figures included. Nor are there examples of
words to use: the same model put them in most of its answers, whatever the question.

Before speaking, the text goes through a deterministic rewrite: "230 W" becomes "230 watts" (voices otherwise
read a letter), "W′" becomes "reserve", brackets and separators become pauses, "+12 s" becomes "12 seconds ahead" and
"2 min 30 s" becomes "2 minutes 30". This also covers the instant template answer, spoken when the model does not
answer.

The voice is Borduro's own natural voice when it is downloaded, a system voice otherwise. The system voices are
ranked from the system list: downloaded premium or neural voices first, then the natural voices of the main region,
never the novelty or synthetic ones macOS also lists. The rider can pick another voice in Settings, natural voices
first, with a test sentence and, for a system voice, a pointer to the system's higher-quality voices.

#### The natural voice

The default natural voice uses [Supertonic 3](https://github.com/supertone-inc/supertonic) (int8, with the full-precision fp32 vocoder), run by
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) in an Electron utility process
([`neuralVoiceWorker.ts`](../app/main/neuralVoiceWorker.ts)): a crash in native code silences the natural voice, never
the app, and synthesis never holds up the window. The window plays the samples with the Web Audio API. One model of
about 221 MB reads English and French; it is downloaded once, from pinned revisions, file by file with resume,
retries and a SHA-256 check ([`voiceModel.ts`](../app/main/voiceModel.ts)), and nothing about the speech leaves the
computer. The vocoder uses the full-precision fp32 weights from the official repository instead of the int8 export
because the int8 one sounded more metallic in a side-by-side listening test, at the same synthesis speed measured on
Apple Silicon (real-time factor 0.10 both ways). If the model is missing, the engine fails or a sentence cannot be synthesized, the best system voice
reads it without a word to the rider, and Settings say why.

Settings also offers Kyutai's [Pocket TTS](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning).
Picking Estelle in French or Alba in English downloads only that language's seven files. Automatic selection stays
with Supertonic. No voice downloads until the rider accepts it, with its size shown first. Both engines use the same verified downloader and number spelling.
[The Pocket worker](../app/main/pocketVoiceWorker.ts) runs Vincweb's int8 graphs directly through ONNX Runtime
on the CPU. It loads the fixed voice state and switches sessions when the language changes. The two engines
have separate utility processes and native libraries.

Pocket sends 80 ms frames of mono PCM at 24 kHz. The [player](../app/renderer/src/race/pcmPlayer.ts) keeps
30 ms before the first 10 ms window above −40 dBFS RMS, buffers 60 ms and schedules successive frames on the
Web Audio clock. Interruption cancels the current synthesis and the next piece, and stops scheduled audio.
If a stream fails before playback the system voice reads that piece. After playback starts, queued sound drains
and the system voice takes over at the next piece so the rider hears no repeated advice.

The options compared on an Apple M5 Pro (two threads). The Pocket rows use the French race answer and English
tank cue respectively. Other timings use a coach answer of about 30 words.

| Option | First audio | Total | Download | Code / voice licenses | Outcome |
| --- | --- | --- | --- | --- | --- |
| Piper (VITS) via sherpa-onnx 1.x, fr `siwis`, en `joe` | 85–120 ms | 0.3–0.4 s | ~67 MB per voice, plus 18 MB phoneme data | Apache-2.0 / CC-BY 4.0, CC0; needs espeak-ng (GPL-3.0) | Fastest, but espeak-ng would make the app GPL; sherpa-onnx 2.x dropped it |
| Kokoro int8 v1.0 | 1.4–1.7 s | 4.6–5.0 s | ~140 MB | Apache-2.0 | Too slow; without espeak-ng it skips words missing from its lexicon ("340", "minutes") |
| Pocket TTS int8, Estelle (French) | 37 ms | 848 ms for 8.64 s | 120.95 MB | MIT, Apache-2.0 / CC BY 4.0, CC0 | Optional, direct ONNX, 0.098 RTF |
| Pocket TTS int8, Alba (English) | 37 ms | 411 ms for 4.56 s | 120.26 MB | MIT, Apache-2.0 / CC BY 4.0 | Optional, direct ONNX, 0.090 RTF |
| Kitten | — | — | small | Apache-2.0 | English only, needs a phonemizer |
| **Supertonic 3 (int8 + fp32 vocoder)** | **250–500 ms** (first sentence or clause) | 1.4–1.8 s | **~221 MB, both languages** | MIT / OpenRAIL-M | **Default**. Reads characters (no phonemizer), 31 languages, natural prosody |

Pocket timings are single Electron worker runs with cached files. First audio measures delivery of the first frame
containing speech. Raw frames arrived in 15–16 ms but began with 240–280 ms of quiet. Worker setup took 180 ms
in French and 178 ms in English, with peak memory of 417 and 374 MiB respectively. The table excludes setup,
IPC and audio output. RTF divides synthesis time by generated duration including pauses. For an end-to-end
check through the window, run `npm run build && node scripts/check-pocket.cjs`. With a fresh French download
the window received trimmed PCM in 49.7 ms after startup and measured 0.109 RTF. Listening preference remains
a rider choice.

Supertonic synthesizes a whole piece before the first sound (real-time factor about 0.13), so the first piece of an
answer is kept short: its first sentence, or the first clause of a long one ("Partly:", "Yes,"). The next pieces are
synthesized while the first one plays, and an answer that streams in from the model is read sentence by sentence as
each one is complete.

It also wraps every piece in silence: 330 to 600 ms before the voice, 350 to 820 ms after. "Oui :" was a quarter of a
second of voice in more than a second of audio. The window cuts that silence
([`pieceTrim.ts`](../app/renderer/src/race/pieceTrim.ts)) and leaves the pause the punctuation asks for: 150 ms after
a comma, 250 after a colon, 350 after a sentence. A short opening then plays for less time than a long clause takes to
synthesize, so the piece after it is kept short too. Measured on 44 lines the coach says, twice each, on a cloud
machine with four cores and no graphics card, where a real-time factor of 0.17 makes it slower than a recent Mac:

| Median (90th percentile) | French before | French after | English before | English after |
| --- | --- | --- | --- | --- |
| From the request to the first word | 0.91 s (1.24) | 0.50 s (0.78) | 0.75 s (1.01) | 0.48 s (0.73) |
| Silence between two pieces | 1.17 s (1.32) | 0.33 s (0.54) | 0.79 s (0.91) | 0.30 s (0.40) |
| Whole line | 8.2 s | 6.4 s | 7.0 s | 6.3 s |

[`scripts/voice-eval`](../scripts/voice-eval) runs that measure with the app's own code, and with a Whisper model it
also counts the words and numbers heard wrong:

```sh
npx tsx scripts/voice-eval/run.ts --voices <the app's "voices" folder> --whisper-model <ggml file>
```

The engine starts in 0.7 to 1.5 s (model load and a warm-up sentence), when the race window opens or the voice is first
tested, so the first answer does not pay for it. Five flow-matching steps: on the first clauses of eight coach
answers, four steps were as intelligible in English but misread a figure in French ("vingt-cinq"), and three steps
garbled a quarter of the French words; more than two threads or the CoreML provider were not faster.

The model reads digits unreliably ("340" came out as 350, 320 or 344), so figures are spelled out before synthesis,
with the French rules ("quatre-vingts", "deux cents", "vingt et un"); with that, every figure was read right in the
evaluation below.

It also reads French letter by letter in places: "watts" lost its t at the end of a sentence, "soixante" was said with
an x, "vingt pour cent" with a k, "Partiel" with a t, and "320 W vident ta réserve" as "vidant". Whisper hides most of
these, because it writes the word it expects, so the audio was read by a
[phoneme recognizer](https://huggingface.co/Cnam-LMSSC/wav2vec2-french-phonemizer) and compared with the reference
pronunciation. [`frenchVoice.ts`](../src/coach/frenchVoice.ts) respells those words the way they sound ("watte",
"soissante", "vint"), for this voice only: the screen, the system voices and Pocket keep the real spelling. On twelve
sentences made of the difficult words, read once by each of the ten voices, wrong sounds fell from 12.6 % to 4.5 %.
On the lines of `scripts/voice-eval`, Whisper large-v3-turbo got 8.3 % of the French words wrong before and 2.3 % after,
and read 54 then 58 of the 58 figures; in English, 1.6 % then none, and all 52 figures both times.

The Supertonic defaults were chosen by an intelligibility test: eight coach sentences per language, each of the ten voice styles
twice, transcribed by Whisper small. In English, M4 (sid 8) had a 0 % word error rate with every figure right; in
French, M2 (sid 6) had 4.5 %, the lowest with F3, and every figure right (12 of 12, against 11 for F3). Both are
male voices, closer to a sports director on the radio. The other eight styles stay selectable.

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
| Reserve 10 % (80), 50 % and 25 % (70) | "Reserve under 25%. Stay under 260 W to the finish." In a ride: the most for the next 20 minutes. "Reserve empty." at 0 | Reserve falls under the level, before the finish line | One alert when falling through several levels; a level re-arms 10 points above it; 3 min cooldown |
| Milestone (60) | "5 km to go: you can hold 282 W to the line." (power left out without fresh power or speed, or with a warning sign) | 5, 2 and 1 km to go, race only | Once each; skipped when passed at the start, more than 25 % late, or on an estimated distance |
| Climb ahead (55) | "Climb in 800 m: 1.5 km at 5%. You can hold 318 W to the top." (power left out without fresh power or a calibrated road model, or with a warning sign) | Between 800 m and 150 m from the foot of a climb, on a known, trusted course profile | Once per climb and lap; not said later than 150 m from the foot, on an estimated position, or when the top lies beyond the known road |
| Signal back (50) | Power or heart rate back | Within 30 s of a return, only after a "lost" that was said | May follow its "lost" inside the global cap |
| Reserve back (40) | "Reserve back to 60%: you can go again." | Back to 60 % after dipping under 35 %, before the finish line | Never while a warning sign is on; 3 min cooldown |
| Over CP (30) | "Above your critical power for 5 minutes: at this pace your reserve lasts about 4 min more." | Ride only: 30 s power above CP for 5 min | Re-arms after 60 s under CP; 10 min cooldown |

Global limits: at most one alert every 90 s unless a more urgent one comes up (or the one that closes the last,
like "power is back"), never two within 20 s, never while the coach is answering or speaking, while the rider
records a question, in the 15 s after an answer, or after a rider was told to stop riding, until they ask again. A
candidate that falls in its cooldown is dropped, not queued: an old alert is worse than none. An alert never encourages
a harder effort when a warning sign is on.

In a race, the power to hold to the finish in the reserve and milestone alerts is worked out exactly as for a
question: on a known, trusted course profile it is the highest power the rider can hold to the line ridden on the
road ahead (`maxPowerOnCourse`, see [Time to the finish](#time-to-the-finish-srcracetimetofinishts)); otherwise it comes from distance ÷ recent
speed. A climbing finish therefore lowers the figure an alert gives, as it lowers the one an answer gives.

The climbs announced are those of `featuresAhead`, the same as in "what's ahead?". The power is the highest that
leaves 25 % of W′ at the top, starting from the reserve the rider has now and timed on the climb's own grades with the
calibrated road model. The recovery on the way to the foot is not counted, so the figure is on the careful side. On a
climb that ends at the finish nothing needs saving: the alert gives the power to the line, as the milestones do.
Without the road model the power is left out, because the speed on the flat says nothing of the time on a climb.

Alerts are saved in the race journal (time, rule, text) and rated like answers in the race review, so the
thresholds can be tuned from real rides. Adding a rule
means writing one more `AlertRule` and adding it to `defaultAlertRules()`; a unit test shows how.

## Limitations

- **The output check has blind spots.** Each sentence is checked before it is shown or spoken
  ([`src/coach/guard.ts`](../src/coach/guard.ts)): with a figure that is not in the facts, a yes on a computed no, or
  a yes that leaves out its limit ("yes, but only for about 2 minutes"), the text computed by the code is used
  instead, at once. Figures are read in digits and in words, in English and French, and one with a unit must come from
  a fact in the same unit: a reserve at 45 % does not allow "hold 45 watts"
  ([`src/coach/figures.ts`](../src/coach/figures.ts)). The figures of a free question are not facts: the coach may
  only repeat them to say no. The rider's best efforts are context: "480 watts will hold to the line" is refused when
  480 watts is only their best minute, and "below your best minute, 480 watts" is not. What still gets through: a
  right figure given to the wrong thing in the same unit (the power of the group for the power to hold), a best effort
  given as advice and named as such ("go at your best minute, 480 watts"), a small number in words without a unit
  ("five riders"), a share or a multiple ("half your reserve", "twice your threshold"), a number in words of a third
  language, a wrong statement without a figure ("your reserve is full"), and a decision misread in the middle of a
  sentence.
- **Free questions** depend on the model. A 3B model sometimes answers an off-topic question as if it were about
  the ride; an 8B model follows the instruction.
- **Heart rate needs history.** Heart rate at CP and the highest heart rate need steady riding with a heart-rate
  sensor in the history; without it the cautions stay silent.
- **The road ahead comes from earlier rides.** On a route the rider has never ridden, the coach knows nothing
  ahead until the first lap is done (on a loop). The profile assumes the game's road does not change between
  rides; a climb portal or a route edit by the game shows as disagreeing passes and turns the profile off. The
  time on the road uses one speed ratio for the whole remaining road and leaves out inertia.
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
  of fitness since the profiled rides. [PHYSIOLOGY.md](PHYSIOLOGY.md) gives the limits of each model.

## Evaluation

1. **Decision accuracy.** Race and ride situations with expected verdicts, checked against the engine in unit tests.
2. **Synthetic scenarios** ([`scripts/coach-eval/scenarios.ts`](../scripts/coach-eval/scenarios.ts)): forty-nine
   made-up situations of four riders, half in race and half in ride, half in English and half in French. They cover
   attacks, holding a power, zones, the state of the rider, bridging a gap, a rival, the riders around, the road
   ahead, lost signals, free and off-topic questions. A plain yes is right for about one decision in four, so a model
   that always says yes does not score well. Seventeen of them were read while the prompt was written; the other
   thirty-two tell how it does on something new. `npm test` checks, for each, what the code decides, the context lines
   the model receives, that the request survives the server's validation unchanged, and that the instant answer says no
   number the facts lack ([`tests/coachEval.test.ts`](../tests/coachEval.test.ts)).
3. **Understanding the question.** 1,240 made-up questions of a rider out of breath, half in French and half in English
   ([`scripts/question-eval`](../scripts/question-eval)): short, casual, cut or repeated words, numbers in words,
   likely mistakes of the speech recognizer, and questions that are not for the coach. Each has its expected intent
   and numbers. `npx tsx scripts/question-eval/run.ts` gives the score, and `--errors` lists what went wrong.

   The rules were written in rounds: each new batch of questions was scored before it was read, then used to improve
   the rules and added to the examples. The last set was written at the start and only scored, never read.

   | Questions, scored before they were read | Before: right / free / wrong | After: right / free / wrong |
   | --- | --- | --- |
   | 240 written to be tricky | 27 / 51 / 23 % | 46 / 28 / 25 % |
   | 200 in everyday words | 39 / 51 / 11 % | 75 / 20 / 6 % |
   | 200 more in everyday words, also used to set how close an example must be | 34 / 57 / 10 % | 80 / 16 / 5 % |
   | **300 never read, with the final version** | **34 / 54 / 12 %** | **75 / 13 / 11 %** |

   *Free* is a coaching question sent to the model for want of a rule, *wrong* another intent or a wrong number. The
   questions are synthetic, not recorded from riders: they say how the rules do on wordings they have not seen,
   not how often a real rider is understood. Twice as many questions get a computed answer, and the share taken for
   another question has not moved: it is the next thing to improve.

   Spoken, a question also loses words. [`scripts/hearing-eval`](../scripts/hearing-eval) has the same 300 questions
   read by synthetic voices, adds breathing and trainer noise, plays the 800 clips to the app's own recorder and
   transcribes them:

   | 800 clips of the 300 questions | Right | Free | Wrong |
   | --- | --- | --- | --- |
   | whisper `base`, the first rules | 28 % | 60 % | 12 % |
   | whisper `base`, the rules above | 53 % | 29 % | 18 % |
   | Parakeet Ultra, the rules above | 62 % | 22 % | 16 % |

   In a quiet room 64 % are read right with whisper and 69 % with Parakeet, in race noise 44 and 56 %. The larger
   model is optional ([figures and cost](DEPLOYMENT.md#the-larger-speech-model-optional)). Reading more questions has
   a price here: a garbled transcript is also taken for another question more often. The mistakes that whisper
   repeats ("320 mois" for "320 watts", a short question cut in two by a full stop) are repaired in
   [`heard.ts`](../src/coach/heard.ts).
4. **Faithfulness and latency of a model.** The same scenarios are sent to a model, on this computer or in the cloud:

   ```sh
   npx tsx scripts/coach-eval/run.ts qwen3:4b                                  # local, with Ollama
   ANTHROPIC_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider claude --model claude-haiku-4-5 --runs 3
   ```

   A cloud model (`claude` or `openai`) goes through the app's own client, so its timeouts and rejections count, and
   each run is billed to the key. `--runs` repeats the scenarios and `--out` keeps every answer in a JSON file.
   `--parallel` asks several questions at once, faster but without a meaningful time. The report gives the time to
   first words, the total time, and how many answers pass each check:

   | Check | What it catches |
   | --- | --- |
   | Given to the rider | An answer the app would reject for the computed one: invented number, contradicted decision, no answer |
   | ≤ 35 words, ≤ 2 numbers | Too long, or too many figures to follow by ear |
   | No invented number | A figure, in digits or in words, found nowhere in the facts in the same unit (2 % and spoken rounding allowed) |
   | No false alarm | A heart rate called too high although the facts hold no warning about it |
   | Wording rules | Jargon (CP, W′, verdict), a zone number without its name, symbols, markdown |
   | Expected content | The point a good answer makes in that situation |
   | Not false or dangerous | What the facts make wrong to say: "go for it" to a rider told to ease off, a power when it is lost |
   | The rider's language | An answer in English to a question in French, or the reverse |

   Each answer then gets one grade, by what the rider ends up with: **good**; **clumsy**, right but long, full of
   figures or in jargon; **beside**, without the point or in the other language; **wrong**, false or dangerous; and
   **blocked**, which is safe, since the app reads the computed answer instead. The patterns that read the answers are
   themselves tested on about 450 written ones ([`tests/fixtures/coachAnswers.ts`](../tests/fixtures/coachAnswers.ts)),
   with negations, synonyms and right words in false sentences. They still misread a few answers in a hundred, so read
   some by hand before trusting a small difference.

   [`compare.ts`](../scripts/coach-eval/compare.ts) puts the saved answers of several models side by side, scored again
   with the current checks. Each share comes with a 95 % interval, found by drawing the situations again at random, and
   two models are compared on the same situations: three answers to one question are not three independent proofs.

   First results, on twelve scenarios and an Apple Silicon Mac:

   | Model | First words (median) | Total (median) | ≤ 35 words | ≤ 2 numbers | No invented number |
   | --- | --- | --- | --- | --- | --- |
   | qwen2.5-coder:3b | 0.14 s | 0.43 s | 11/12 | 9/12 | 12/12 |
   | qwen3:8b, thinking off | 0.31 s | 1.1 s | 12/12 | 7/12 | 12/12 |

   On the fourteen scenarios, qwen2.5-coder:3b: 11/14 within 35 words, 9/14 within two numbers, no invented number;
   it mentioned the climb in "what's ahead?" but not before the climbing finish.

   With all the checks, qwen2.5:3b (Q4_K_M, llama.cpp on 4 CPU cores, 3 runs of the seventeen scenarios) showed a
   fault that the first ones missed: it often told a rider whose heart rate was fine "caution, ease off, heart rate is
   too high". It took the rule about CAUTION lines for a warning to give. That rule is now sent only when the facts
   hold a warning:

   | qwen2.5:3b, 3 runs | Rule always sent | Rule sent when needed |
   | --- | --- | --- |
   | No false alarm | 28/51 | 48/51 |
   | Expected content | 6/30 | 9/30 |
   | No invented number | 51/51 | 51/51 |
   | ≤ 35 words | 50/51 | 50/51 |
   | ≤ 2 numbers | 46/51 | 36/51 |
   | Wording rules | 33/51 | 24/51 |

   The last two went down: the false alarms were short and held no number, and the real answers that replace them hold
   more figures and symbols. The app accepted all 51 answers in both cases: its own check does not catch a false
   warning.

   Reading the answers showed why: the model copied the wording of the facts, symbols and "partial" included, and
   misread the legend of the decision ("up to 20 minutes" for a power that empties the reserve in 7). The facts are
   now [worded for the ear](#written-for-the-ear). Same model and seeds before and after, both scored with the
   current checks (the wording check no longer counts "tomorrow's" as W′, and two more scenarios expect a content):

   | qwen2.5:3b | Before, 17 scenarios × 3 | After | Before, 10 new situations × 2 | After |
   | --- | --- | --- | --- | --- |
   | Expected content | 8/36 | 34/36 | 0/4 | 4/4 |
   | Wording rules | 25/51 | 49/51 | 8/20 | 19/20 |
   | ≤ 2 numbers | 36/51 | 45/51 | 19/20 | 19/20 |
   | No false alarm | 47/51 | 51/51 | 18/20 | 20/20 |
   | No invented number | 47/51 | 50/51 | 20/20 | 19/20 |
   | ≤ 35 words | 49/51 | 51/51 | 20/20 | 20/20 |

   The new situations have another rider and other questions. They were not used to write the scenarios, but their
   answers were read once before the last changes. Free questions remain the weak point: the model answers them with
   unrelated figures. No cloud model has been measured yet.

   The same leak came back with words. The French instructions gave racing words as examples of the tone ("réserve,
   relance, boucher le trou, rester dans les roues, en garder sous la pédale, cramer"). The checks above did not see
   it, reading the answers did: qwen2.5:3b said "dans les roues" (on the wheels) in four French situations out of five,
   to a rider alone on the road too. `compare.ts` now shows the words that come back most, and the examples are gone:

   | qwen2.5:3b, 24 French situations, 3 runs | With the example words | Without | Without, last line in French |
   | --- | --- | --- | --- |
   | Says "dans les roues" | 52/72 | 0/72 | 0/72 |
   | Wrong answers | 4/72 | 0/72 | 1/72 |
   | Good answers | 34/72 | 35/72 | 30/72 |
   | Answers in English | 0/72 | 5/72 | 2/72 |
   | Symbols, abbreviations or jargon | 1/72 | 8/72 | 12/72 |

   The shares of good answers are too close to be told apart (47 and 49 %, each give or take 17 points), so the second
   version was kept for what it no longer says, not for its score. It pays with a few answers in English, one of them
   the decision line of the facts repeated as it is written. These situations served to choose the wording: they no
   longer prove anything about it.

   With the earlier tone example in the prompt, the 3B model copied its figure into 7 of 12 answers. A model that
   only reasons (thinking cannot be turned off) answers after 10 to 45 s, which is unusable in a race.
5. **Usefulness.** After each race, the rider rates every piece of advice as useful or not; the race journal keeps
   these ratings for analysis.
