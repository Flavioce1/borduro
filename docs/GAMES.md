# Games and data sources

What Borduro reads from each game, how good each value is, and what has really been tried.

Zwift and the sensors-only mode each go through a small adapter ([`src/game/adapter.ts`](../src/game/adapter.ts)) that
declares what it offers, with a quality: **exact** (from the game), **estimated** (computed by Borduro) or **none**.
Rouvy and MyWhoosh go through a screen reader ([`app/main/screenReader.ts`](../app/main/screenReader.ts)). The game being
played is found by itself, from the names of the running programs
([`src/game/running.ts`](../src/game/running.ts)).

| | Zwift | Rouvy and MyWhoosh | Sensors only (any game, or none) |
| --- | --- | --- | --- |
| How | The files Zwift writes on the computer | The numbers in the game's window, read on the computer. Off by default | Your trainer and heart-rate strap |
| Distance and speed | Exact: activity file every ~40 s, positions in the log every ~8 s | The game's own numbers, about once a second | Not used by the coach. An estimate from power, marked "≈", shows in the sensor diagnostics |
| Power, heart rate, cadence | Your sensors, else Sauce for Zwift, else the activity file, ignored past 90 s | The game's numbers on display, your sensors' where it has none; your sensors, when connected, for the reserve | Your sensors |
| Grade | None from the game | None | The grade the game sends the trainer, if the trainer shares it |
| Course profile | Estimated from your earlier rides on the same route | None | None |
| Event distance | The route length in the log, or Sauce for Zwift (optional) | Typed by the rider | Typed by the rider, but nothing counts it down |
| Riders nearby | Sauce for Zwift (optional), names never saved | None | None |
| Ride history | FIT files in the Zwift folder | None: import FIT files or connect Strava | None: import FIT files or connect Strava |
| **Tried on a real ride** | Distance, clock and sensors, on 6 December 2026. The course profile, pace plan, alerts and finish were only replayed offline or simulated | **No.** MyWhoosh was read correctly at a standstill; Rouvy only on public screenshots and a simulated window | **No** |

These tries were on a Mac. On Windows, only automatic tests have run, without a game or a sensor.

Protocols and results, ride by ride: [FIELD-TESTS.md](FIELD-TESTS.md).

## Zwift

Read from the files it writes ([`src/game/zwift.ts`](../src/game/zwift.ts)), never on screen.

The game records the ride in a dated activity file every ~40 seconds, with a header that only becomes valid once the
ride is saved; Borduro reads it while it grows. Between two writes, the distance advances with the rider positions the
game logs every ~8 seconds, corrected for the corners that straight segments cut. Replayed on 8 saved rides, the median
error was 1.3 m and the 95th percentile 15 m; the code has changed since ([EVALUATION.md](EVALUATION.md#5-the-distance)).

How the course profile, the finish and the time left are worked out: [AI-DESIGN.md](AI-DESIGN.md#the-road-ahead).

## Rouvy and MyWhoosh

They write no live ride file. When the rider turns it on (**Settings → Rouvy and MyWhoosh**), Borduro reads the numbers
in the game's window ([`src/screen`](../src/screen)), so that both show the same distance, speed, power, heart rate and
cadence. One part of that one window is captured once a second and read on the computer by a small text recognition
model (13 MB, downloaded once); no picture is sent. A number read with doubt, or that jumps without being confirmed, is
left out rather than guessed. Expect a delay of one to two seconds, sometimes a few more when a number has to be
confirmed. When it is off, the race is followed as with [sensors only](#sensors-only), and Borduro says that the distance
does not count down.

- Two readings of the power can be several seconds apart: a picture that cannot be read, a slow computer. Up to 10 s,
  the time between them counts at the mean of both, in the reserve and in the averages. Longer, it is left out, as after
  3 s without a sensor ([`src/live/session.ts`](../src/live/session.ts)). In simulation, with one picture in two unread,
  the reserve was off by 1 to 7 points on average, against 5 to 18 when that time was left out.
- **The game must run on the same computer as Borduro.** With the game on a tablet, a phone or an Apple TV, Borduro
  neither detects it nor sees its numbers. The coach still works from the rider's own sensors, when they accept a second
  Bluetooth connection, but without the game's distance or speed.
- With both games open, Borduro looks at the window of each in turn, 20 seconds at a time, until one shows the numbers of
  a ride, and stays with that one as long as it shows them. It also looks at them while nobody moves in Zwift. An old
  ride left open in the other game does not count as long as nobody moves there.
- A game update that moves its numbers can stop the reading until Borduro is updated. The window must stay open, with
  its numbers visible.
- On macOS, Borduro needs the **Screen Recording** permission, to be given again after each update as long as the app
  has no Apple certificate ([DEPLOYMENT.md](DEPLOYMENT.md#macos-signing-and-the-hardened-runtime)).
- The terms of both games forbid robots and data extraction, and do not mention reading one's own numbers on screen. It
  is a grey area, so it is off by default and the app says so before it is turned on ([LEGAL.md](LEGAL.md)).

## Sensors only

Works with the rider's own trainer and sensors and nothing else
([`src/game/sensorsOnly.ts`](../src/game/sensorsOnly.ts)). The coach follows the power, the heart rate and the reserve.
No game gives it the distance left or the speed, so it cannot count the finish: **Attack?** tells how long you can hold that
power, and that the finish is left out. A distance left typed during the race stays as you typed it. Choose **Ride** on the
start screen, which has no finish, or put a duration in the question: *"+80 W for 2 min?"*.

As long as no game is seen, the race window, the review, the history and its export say **Sensors only**. A game seen
later in the race gives it its name, even if it is closed before the end. Zwift is seen by its program, its ride file, its
log or Sauce for Zwift. Ridden on a tablet, a phone, an Apple TV or another computer, without Sauce, it is not seen: such a
race stays **Sensors only**.

An estimate of the speed and distance is being tried out. It comes from the standard power-to-speed model
([`src/game/virtualSpeed.ts`](../src/game/virtualSpeed.ts)): gravity, rolling resistance and air drag, with the rider's
weight from Settings (no weight, no estimate) and an 8 kg bike. The grade comes from the trainer's Fitness Machine Status
notifications when they arrive, else the road is taken as flat and the estimate says so. Whether a trainer sends these
notifications to a second app while the game controls it has not been tested yet
([protocol](FIELD-TESTS.md#trainer-grade-alongside-the-game-not-yet-run)).

**How good is the estimate?** On a synthetic Zwift-like ride with hidden game physics and stretches of draft
(`npx tsx scripts/virtual-speed-benchmark.ts --synthetic`), the default model ends about 7 % short of the game's
distance; fitted to the game's speed (possible on Zwift, where the exact speed is known), the error falls to about
0.2 %. Without any grade, on a hilly course, it is off by about 24 %: the trainer grade matters. The estimate is shown in
**Settings → Sensor diagnostics** and is not used by the coach yet.
