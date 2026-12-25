# Field tests, phase 0: sensor test bench

Goal: check the technical risks (Bluetooth alongside the game, game file timing, overlay window) before building the coach.
Run: `npm run dev` **from the macOS Terminal app** (see "Bluetooth permission").

## What the test bench does
- Reads power, cadence and heart rate over Web Bluetooth, using the standard profiles
  Cycling Power (0x1818), Fitness Machine (0x1826, smart trainer, read-only) and Heart Rate (0x180D).
- Shows the number of samples per second for each value, and "lost for X s" or
  "value rejected" instead of making up a number.
- Reconnects automatically (5 attempts) and keeps a timestamped log of drop-outs.
- Race distance input, a "Start" button, and the distance left.
- Follows the `Zwift/Activities/inProgressActivity.fit` file (in Documents, or `%LOCALAPPDATA%` on recent Windows installs) that Zwift writes during
  the ride: distance and speed **from the game**, with no third-party software or network access.
- "Always on top" toggle to keep the window above Zwift.

## Test protocol (20 minutes)
1. Zwift closed. Run `npm run dev`, "Connect" the smart trainer, then the heart-rate strap. Note the samples per second.
2. Launch Zwift and pair the same sensors in Zwift (over Bluetooth).
   Check whether the test bench keeps its values or shows "lost".
3. If a sensor is lost: note it, then try the reverse order (Zwift first, test bench second).
4. Ride for 10 minutes. Compare the watts on the test bench with those shown by Zwift.
5. Enter a distance (e.g. 20 km), click "Start" at the beginning, then note the write interval
   shown ("written every X s") and the difference from Zwift's distance.
6. Zwift in full screen, then windowed: does the "Always on top" window stay in front?

## Bluetooth permission (macOS)
On the first "Connect", macOS asks for Bluetooth access. If the window freezes:
System Settings > Privacy & Security > Bluetooth, allow "Electron", or "Borduro" once installed
(or the Terminal that launched `npm run dev`), then restart.

## Hardware
Zwift Ride with a Wahoo KICKR CORE 2 smart trainer, Bluetooth heart-rate strap.

## Results
| Check | Result |
| --- | --- |
| Electron + Vite + React interface, local fonts | OK (screenshot checked) |
| Bluetooth available in Electron (`getAvailability`) | OK: `true` on this Mac |
| Sensor scan (`requestDevice`) | OK after granting macOS Bluetooth permission (the block came from the permission prompt) |
| Heart-rate strap read by Zwift and the application at the same time | OK (tested by Flavien, Nov 30) |
| KICKR CORE 2 smart trainer (Zwift Ride) read alongside Zwift | OK (ride of Dec 6): 1 sample/s, same watts as Zwift (129 W / 129 W) |
| Reading `inProgressActivity.fit` from Electron | OK: read and decoded (ride of Nov 26: 32.2 km) |
| Write frequency of this file during a ride | Measured on Dec 6: about every 10 min (writes at 10:08:48 then 10:18:49, i.e. 601 s). Lag of the last sample at write time: 0.3 s. Too infrequent to track distance live. Identical race clock |
| Dated activity file (`YYYY-MM-DD-HH-MM-SS.fit`) | Created when the ride starts and rewritten every ~38 s in 4 KB blocks, last record at the write time. Its header declares a data size of 0 until the ride is saved, so a standard parser reads no records; declaring the bytes written so far makes it readable. This is the live anchor |
| Rider positions in `Logs/Log.txt` | `FPS` lines every ~8 s with x, y, z in cm, padded with spaces to a fixed width (`-120906,  9846`). A parser expecting a single space missed those lines, which looked like gaps of several minutes |
| Live distance accuracy | Replay of the Dec 6 ride against the game's 1 Hz distance (`scripts/live-distance-benchmark.ts`): median error 108 m → 2 m, 95th percentile 854 m → 23 m, blank readings 3.9 % → 0 %. On 8 saved rides, after a change of Dec 21: median 1.3 m, 95th percentile 15 m |
| Reading the sensors alongside Zwift | OK with KICKR CORE + TRACKR HR strap (Dec 6), Zwift paired over Bluetooth to the same sensors |
| Window above Zwift in full screen | To be tested |

## After a ride: reading the sensor log

Borduro writes what happened to each sensor to `sensors-YYYY-MM-DD.jsonl` in the app's `logs` folder
(Settings → Sensor diagnostics → **Show log file**), so nothing needs noting during the ride. Then:

```bash
npx tsx scripts/sensor-log-report.ts "<path to>/logs/sensors-2026-12-07.jsonl"   # or the whole logs folder
```

For each sensor the report lists every drop-out (start, length, likely cause), each lost connection with the time
it took to come back, and a one-line verdict. The causes point to different fixes:

| Cause | What the log shows | Usual fix |
| --- | --- | --- |
| link lost | `disconnected` during the drop-out, then reconnection attempts | Range or interference: computer or USB Bluetooth adapter closer to the bike, away from Wi-Fi and USB 3 |
| stale, link up | Readings stop, no `disconnected` (`silent` after 30 s: Borduro connects again once) | Weak battery or a sensor falling asleep; a notification rate that falls during the ride points to the battery |
| poor skin contact | The strap's contact flag turns `false` | Moisten the electrodes, tighten or wash the strap |
| aberrant values | Values outside the plausible range (e.g. 0 bpm) with the link up | Heart rate: contact or interference; power: calibration |

Cadence also stops when coasting: its gaps are listed but not counted in the verdict. Times in the file are UTC
(`t`) plus milliseconds since the app started (`ms`); the report prints local times.

## Sensor drop-outs on purpose (not yet run)

**Status: not yet run.** Covered by unit tests with simulated sensors only. Zwift open and paired to the same sensors.

1. Connect the trainer and the strap in Borduro, and ride two minutes. Compare power and cadence with Zwift's.
2. Unplug the trainer for 20 s, then plug it back in: the row should say "reconnecting…", then "connected", and the
   watts should come back without touching anything. Note the delay.
3. Take the strap off for a minute, then put it back on. Note what the row says and how long the last heart rate stays
   on screen (at most about 15 s once contact is lost).
4. Stop pedaling for 90 s, then start again: cadence should go to 0, then come back without a wrong value. Note
   whether the trainer keeps sending 0 W, or whether the row says "connected, no data".
5. Put the computer to sleep for a minute, wake it up, and note whether both sensors come back by themselves.
6. Check that Zwift kept its sensors through all of this. Then run the report above on the day's log.

| Check | Result |
| --- | --- |
| Trainer unplugged and plugged back in | Not yet run |
| Strap taken off and put back on | Not yet run |
| Cadence after a 90 s stop | Not yet run |
| Computer asleep, then awake | Not yet run |
| Zwift keeps its sensors when Borduro connects again | Not yet run |

## Trainer grade alongside the game (not yet run)

**Status: not yet run.** Nothing below has been checked on real hardware.

Question: while the game controls the smart trainer, does the trainer tell a second app (Borduro) the grade the
game sends it? The Fitness Machine Service spec (v1.0.1, section 4.17.1) says a change made by one client "shall"
be notified to the other connected clients, through the Fitness Machine Status characteristic (0x2ADA, op code
0x12 "Indoor Bike Simulation Parameters Changed"). Two things can still prevent it: the trainer may not implement
it, and the game may drive the trainer through a proprietary protocol instead of the FTMS control point (then no
FTMS status changes at all). Only a ride tells.

Hardware to note: trainer model and firmware version, game and its version, how the game is paired to the trainer
(Bluetooth FTMS, the brand's own protocol, a companion app, ANT+).

1. Zwift closed. `npm run dev`, **Settings → Sensor diagnostics**, connect the smart trainer as the power sensor.
   Note whether the log says "Trainer status notifications active" and whether the "Trainer grade" panel says
   "This trainer does not share its status".
2. Launch Zwift, pair the trainer for power **and controllable**. Start a free ride on a route with hills.
3. Ride 15 minutes. Every few minutes, note from the "Trainer grade" panel: notification count, notifications
   with a grade, last grade and its age; and the road grade Zwift shows at the same moment.
4. Note whether the grade arrives at all, how often (on every change, or only now and then), and how it compares
   with Zwift's: equal, about half (Zwift's trainer difficulty setting scales what it sends the trainer), or
   clipped on descents. Change the trainer difficulty once and note the effect.
5. On a long steady stretch, note whether the age keeps growing (the trainer only notifies on change): the grade
   is marked stale after 30 s.
6. In the "Estimated from power" panel, note the estimated speed next to Zwift's speed on a flat part, on a climb
   and on a descent, and the distance after 10 minutes against Zwift's (press "Reset the estimate" at the start).
7. Ride 5 minutes of a structured workout in ERG mode: the game then sends a target power instead of a grade.
   Note whether "Last status" shows op code 0x08 ("Target Power Changed").

To fill in afterwards:

| Check | Result |
| --- | --- |
| Trainer offers Fitness Machine Status to a second app | Not yet run |
| Grade notifications while Zwift controls the trainer | Not yet run |
| Grade received compared with the road grade in Zwift (trainer difficulty) | Not yet run |
| Notification rate on a steady grade | Not yet run |
| Estimated speed and distance against Zwift's (flat, climb, descent) | Not yet run |

## Alerts and a handlebar remote (not yet run)

**Status: not yet run.** The alerts and the remote keys are covered by unit tests and the end-to-end test only.

1. Pair a Bluetooth media remote with the computer. In **Settings → Handlebar remote**, press its play/pause button
   in **Ask by voice**, and its next-track button in **Status?**. Note what the panel says (macOS: allow
   Accessibility when asked, restart Borduro if the key still does not respond). Try a volume button too and note
   whether macOS lets it through.
2. Start a race of 20–30 km in Zwift with voice on. Press the remote's buttons with Zwift in front: note whether
   each press reaches Borduro, and the delay before recording starts.
3. Ride the race without asking anything for the first 10 minutes. Note every alert (time, text), whether it came
   at a bad moment (sprint, corner, during a question), and whether one ever overlapped the voice or a sound.
4. Turn the heart-rate strap off for a minute, then back on: note "Heart rate signal lost" and "is back".
5. After the race, rate every alert in the review. Note thresholds that felt too early, too late or too frequent.

| Check | Result |
| --- | --- |
| Media keys from a BT remote reach Borduro with Zwift in front (macOS / Windows) | Not yet run |
| Volume keys usable on macOS | Not yet run |
| Alert timing and frequency during a real race | Not yet run |
| No overlap between alerts, answers and interface sounds | Not yet run |

## Installing a release on a Mac (not yet run)

**Status: never run with a file downloaded by a browser**, the only one macOS warns about. CI checks the signature of the
app in each `.dmg` and starts it. On a Mac that never had Borduro, with [INSTALL.md](INSTALL.md) open:

1. Download the `.dmg` with Safari, install it and open Borduro. Note the exact message and buttons of macOS, then
   whether **Open Anyway** works as written. "Damaged" instead means the signature is broken: nothing to publish.
2. In the setup, note when macOS asks for the Documents folder. Refuse once: the step **Zwift rides** should say so.
3. Connect a sensor, then press **Test the microphone** in the setup: Bluetooth, then the microphone, are asked for once.
   The test should wait for your answer before it listens, and a question out loud in a race should ask for nothing more.
   Then turn the microphone off for Borduro in Privacy & Security: the test should say where to allow it. Allow it again,
   and note whether Borduro must restart to hear you.
4. Save an API key, then install another build over this one. Note whether macOS asks for the Mac password, and which
   permissions it asks for again.

| Check | Result |
| --- | --- |
| Install from a browser download | Not yet run |
| Permissions at the first start | Not yet run |
| Update over an installed version | Not yet run |

## On a Windows PC (not yet run)

**Status: never run on a rider's PC.** CI's Windows machines install, start, update and remove the app, drive it from the
setup to the review, ask it a recorded question and play its local voices. They have no game, no sensor, no microphone,
no OneDrive account and no antivirus at work, and run Windows Server in English. This is what is left for a real PC:

1. Download the installer with a browser and open it. Note SmartScreen's message, any reaction of the antivirus, and the
   time until the window shows. Do the same with the portable version. Check the download with the PowerShell command of
   [INSTALL.md](INSTALL.md), and note whether Smart App Control is on: it may block the app with no way around.
2. Open Zwift, then Rouvy and MyWhoosh. Note whether Borduro names the game and shows its icon, and for Zwift the folder
   in use (Documents, OneDrive or `%LOCALAPPDATA%`) and whether the older rides are listed.
3. Start a race with the game in full screen, then in a window. The race window should stay in front, without the game
   leaving full screen or stuttering.
4. Pair the trainer and the strap in both apps. Note whether each keeps its values.
5. In the setup, press **Test the microphone**, then again with the microphone turned off in the privacy settings of
   Windows: it should say where to allow it, and work again as soon as it is. Ask three questions while the game runs,
   and note the time until the answer. Then press the remote's buttons with the game in front.
6. Save an API key, restart the PC, and check that the coach still answers. Shut Windows down during a race: at the next
   start Borduro should offer to resume it.
7. Install the next version over this one with Borduro open, then uninstall it.

Worth a try on other PCs: a user folder with an accent or an apostrophe, an account that is not an administrator, a
display scaled to 125 or 150 %, a screen 768 pixels high, a processor without AVX2 (voice questions should say why they
cannot work).

| Check | Result |
| --- | --- |
| Install from a browser download (SmartScreen, antivirus) | Not yet run |
| Game named, its folder and older rides found | Not yet run |
| Race window above Zwift, Rouvy and MyWhoosh in full screen | Not yet run |
| Trainer and strap shared with the game | Not yet run |
| Spoken question during a game, with a real microphone | Not yet run |
| Handlebar remote with the game in front | Not yet run |
| Key kept and race resumed after a shutdown | Not yet run |

## Fallback if Web Bluetooth fails under Electron
1. **Bluetooth on the Node side** (`@stoprocent/noble`, CoreBluetooth on Mac, WinRT on Windows):
   same standards, same decoders (`src/sensors`), only the transport changes.
2. **ANT+ with a USB stick** (about €25): ANT+ broadcasts to every receiver, so
   there can be no conflict with Zwift. TypeScript library `incyclist-ant-plus`.
3. **Zwift's file only**: `inProgressActivity.fit` also contains power, heart rate and cadence,
   delayed by its write interval. Enough for the W′ reserve, not for live use.

## Course profile in a live ride (not yet run)

**Status: not yet run in the app.** The route matching and the time to the finish were measured offline on saved
rides (`scripts/course-benchmark.ts`); the live path (Log.txt, the ride file being recorded, the race screen) has
not been checked on a ride.

`tests/liveRace.test.ts` replays this path with a simulated Zwift that writes its files as time passes. It does not
replace the ride below.

1. Pick a route ridden before (its ride file still in the Activities folder) and start Borduro before Zwift.
2. On the start screen, after choosing the route in Zwift: the line "Course from your earlier rides: …" should
   appear; note whether its distance and climbs match the route.
3. During the ride, ask "what's ahead?" before a known climb; compare the distance, length and grade with the
   game's own route profile, and the time given with the time the climb took.
4. In a race on that route, ask "can I attack?" 5 km and 2 km out; note the time to go given and the time it took.
5. On a route never ridden, check that "what's ahead?" says the road is unknown.
6. With the alerts on, note when each climb is announced (distance to the foot, length, grade) against the game's
   profile, and whether the power given left some reserve at the top.
7. Before a race on that route, note the pace plan of the start screen: its time, its watts on each climb and the
   reserve at the finish. After the race, compare them with the time ridden, alone or in a group, and the reserve left.


## Finish from the game's route markers (not yet run)

**Status: not yet run in the app.** Reading "Hit checkpoint", "Route complete" and "Crossed finish line" from
Log.txt and placing the finish was measured offline on 8 saved rides with their logs
(`scripts/finish-benchmark.ts`). None of those routes was ridden twice, so the gain on a second ride was measured by
replaying a ride against its own record (an upper bound), and the live path (Log.txt read every 2 s, the ride file
written every ~40 s, the race window) has not been checked.

`tests/liveRace.test.ts` replays this path with a simulated Zwift that writes its files as time passes. It does not
replace the ride below.

1. Ride Douce France again as a race, with the distance filled in from the route. Note the distance on the start
   screen: after the first ride it should be about 24.3 km, not 24.8 km.
2. At 5, 2 and 1 km to go on the game's HUD, note Borduro's remaining distance next to it. The two should agree
   within about 50 m, and Borduro's distance should never jump (at most 25 m per second).
3. At the game's finish line, note the delay before the race window says "Finish line crossed".
4. Ride a race of several laps on a short route (The Classic, for example): note whether the finish is reached at
   the last lap, not the first one.
5. In another race, correct "Remaining km" by hand once: check that the distance then follows only that value and
   that the window does not end the race by itself.
6. Ride a route never ridden before: check that the distance stays lead-in + length until the game logs the finish.

| Check | Result |
| --- | --- |
| Start screen distance on a route ridden before (Douce France) | Not yet run |
| Remaining distance against the HUD at 5, 2, 1 km | Not yet run |
| Delay of "Finish line crossed" after the game's finish | Not yet run |
| Several laps: finish at the last lap only | Not yet run |
| Manual correction kept, no automatic finish after it | Not yet run |

## Race resume after a restart (not yet run)

**Status: not yet run in the app.** The autosave, the resume decision, the W′ gap fill and the interrupted save are
covered by unit tests, and the end-to-end test kills a demo race and resumes it. The live path (sensors, Zwift
rewriting its ride file about every 40 s, the gap filled from that file) has not been checked on a ride.

`tests/liveRace.test.ts` replays this path with a simulated Zwift that writes its files as time passes. It does not
replace the ride below.

1. Start a race of 20–30 km in Zwift with sensors. After about 10 minutes, ask a question, then quit Borduro from
   the Dock (or kill it) while Zwift keeps recording. Note the reserve and the remaining distance just before.
2. Wait 2–3 minutes, riding steadily, then relaunch Borduro. The start screen should offer "Resume the race in
   progress, … km to go": compare that distance with the game's HUD.
3. Resume. Note the notice under the coach ("Reserve replayed over …"), and compare the reserve with what you
   expect for the effort ridden while the app was closed. Note how many seconds were left without power (the last
   ~40 s before relaunch are not yet in the game's file).
4. Check that the earlier question is in the window and that the remaining distance then follows the HUD.
5. In another ride, quit Borduro, end the Zwift ride, and relaunch an hour later: the race should be in the
   journal as interrupted, and its questions and alerts should be ready to rate.
6. Repeat step 1 with "Remaining km" corrected by hand before the quit: the correction should still hold after the
   resume.

| Check | Result |
| --- | --- |
| Remaining distance offered at relaunch against the HUD | Not yet run |
| Reserve after the gap fill against the effort ridden | Not yet run |
| Seconds left without power at the resume | Not yet run |
| Manual correction kept across the restart | Not yet run |
| Stale race saved as interrupted and rated in the review | Not yet run |

## Rouvy and MyWhoosh on screen

**Status: no ride yet.** On December 24, 2026, on a Mac with MyWhoosh in a window, standing still and without sensors,
the game was detected and its window captured, but only the power (0 W) was read: the icon that touches each value was
mistaken for a digit. The values are now located on the pixels, icon left out. On the picture of that window, all five
zeros are read at four sizes; on 160 variants of it with other values and backgrounds, no number was wrong, and 88%
of the distances, 92% of the speeds and nearly all the others were read. Tried again
in the game the same day, still without riding: the five numbers shown were the game's (0 km, 0 km/h, 0 W, 0 bpm, 0 rpm)
and the ride could be started.
Rouvy was only tried on public screenshots and on a simulated window.
A drawing of both displays (made-up values, backgrounds and fonts, not the games themselves) was read at nine window
sizes, from 900 x 600 to 3840 x 2160 and up to a 32:9 screen, 15 pictures each. MyWhoosh: 674 numbers out of 675, none
wrong. Rouvy, with the units of five languages: 640 out of 675, one wrong ("8" for "8.2"), the others left out; a
speed that loses its decimal now waits to be confirmed. A window that is no longer drawn, a change of game, a ride
left without saving and a misread digit that lasts are covered by automatic tests only.
Zwift was tried the same day on that Mac, standing still and without sensors, on The Uber Pretzel: the route was found,
but its length read 128.8 km against 129.0 km in the game, and the ride could not be started. The log gives 128.3 km
and a 0.5 km lead-in; 129.0 is not in it. It does say that a ride is open, which now lets it start. Tried again
the same day with that change, still at a standstill, on Four Horsemen: "about 90 km" (90.1 km in the game), 0 km and
0 km/h as in the game, and the ride could be started. Not ridden yet.
On December 25, 2026, the built app ran for a minute at a time next to a drawing of MyWhoosh whose numbers change as on a
ride, its window captured and read once a second at three sizes. A letter lost in "km/h" left out the five numbers on 4 to
6 pictures out of 10, and at 2560 x 1440 the distance on 45 out of 52. Read again after the fixes, the same 158 pictures
give them all but one power. No wrong number was shown, before or after. On drawings of longer rides, "21.1 km" was
read as 1 km: the two readings of the distance now have to agree.

1. Open the game **on the computer that runs Borduro** (not a tablet), then Borduro. The start screen should say "MyWhoosh detected" or "Rouvy detected".
2. Turn on **Settings → Rouvy and MyWhoosh → Show the same numbers as the game**, download the number reader, and on
   macOS allow Screen Recording (then restart Borduro). Turn on **Record a test**.
3. Leave another game open in its menu for the first minute: the start screen should follow the one you ride in. Then
   ride 10 minutes. The start screen, then the race window, should show the game's numbers. Include a sprint, a stop,
   a menu opened and closed, the window minimized for 30 seconds (its last numbers must not stay as if they were
   current), and the game in full screen then in a window.
4. Look at the two distances at the same moment five times, and note any difference and the delay.
   Then close the game and go on in the other one, and quit Zwift in the middle of a race: the distance to go must stay
   where it was, then count down again in the new game.
5. Afterwards, **Open the tests**: on each line, compare the picture with the numbers next to it. A "?" is a number
   left out; a wrong number is the thing to report, with its picture.
6. In a race or an event, note whether the distance starts again from zero at the start, and whether Rouvy's first
   distance is the one ridden.
7. Ride for a minute without the heart rate strap in the game, then with the strap connected to Borduro only: note what the
   game writes (0, "--", nothing), and whether Borduro shows the strap.
8. At the finish, note whether the end is offered at the line, and what Borduro shows on the results page.
9. For Zwift, which is read from its files, take a photo showing both screens five times during the ride.

| Check | MyWhoosh | Rouvy |
| --- | --- | --- |
| Game detected | Yes (macOS) | Not yet run |
| Window captured | Yes (macOS, in a window) | Not yet run |
| Window captured in full screen | Not yet run | Not yet run |
| Distance, speed, power, heart rate and cadence equal to the game's | Not yet run | Not yet run |
| Delay | Not yet run | Not yet run |
| Wrong numbers in the recorded test | Not yet run | Not yet run |
