# Games and data sources

What Borduro reads from each game, how good each value is, and what has really been tried.

Zwift and the sensors-only mode each go through a small adapter ([`src/game/adapter.ts`](../src/game/adapter.ts)) that
declares what it offers, with a quality: **exact** (from the game), **estimated** (computed by Borduro) or **none**.
Zwift is found by itself, from the names of the running programs ([`src/game/running.ts`](../src/game/running.ts)).

| | Zwift | Sensors only (any other game, or none) |
| --- | --- | --- |
| How | The files Zwift writes on the computer | Your trainer and heart-rate strap |
| Distance and speed | Exact: activity file every ~40 s, positions in the log every ~8 s | Not used by the coach. An estimate from power, marked "≈", shows in the sensor diagnostics |
| Power, heart rate, cadence | Your sensors, else Sauce for Zwift, else the activity file, ignored past 90 s | Your sensors |
| Grade | None from the game | The grade the game sends the trainer, if the trainer shares it |
| Course profile | Estimated from your earlier rides on the same route | None |
| Event distance | The route length in the log, or Sauce for Zwift (optional) | Typed by the rider, but nothing counts it down |
| Riders nearby | Sauce for Zwift (optional), names never saved | None |
| Ride history | FIT files in the Zwift folder | None: import FIT files or connect Strava |
| **Tried on a real ride** | Distance, clock and sensors, on 6 December 2026. The course profile, pace plan, alerts and finish were only replayed offline or simulated | **No** |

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

Rouvy and MyWhoosh offer no public live data API, and their terms of use forbid automated data extraction. Borduro
therefore reads nothing from them.

You can still ride with Borduro next to them, with [sensors only](#sensors-only): the coach follows your power, your heart
rate and your reserve, without the game's distance or speed. Your sensors must accept a second Bluetooth connection.

A `.FIT` file import after the ride is planned for a later version. Today, imported `.fit` files only feed the power
profile and the training load.

## Sensors only

Works with the rider's own trainer and sensors and nothing else
([`src/game/sensorsOnly.ts`](../src/game/sensorsOnly.ts)). The coach follows the power, the heart rate and the reserve.
No game gives it the distance left or the speed, so it cannot count the finish: **Attack?** tells how long you can hold that
power, and that the finish is left out. A distance left typed during the race stays as you typed it. Choose **Ride** on the
start screen, which has no finish, or put a duration in the question: *"+80 W for 2 min?"*.

As long as Zwift is not seen, the race window, the review, the history and its export say **Sensors only**. Seen later in
the race, it gives the race its name, even if it is closed before the end. Zwift is seen by its program, its ride file, its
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
