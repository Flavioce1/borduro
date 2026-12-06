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
System Settings > Privacy & Security > Bluetooth, allow "Electron"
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
| Live distance accuracy | Replay of the Dec 6 ride against the game's 1 Hz distance (`scripts/live-distance-benchmark.ts`): median error 108 m → 2 m, 95th percentile 854 m → 23 m, blank readings 3.9 % → 0 % |
| Reading the sensors alongside Zwift | OK with KICKR CORE + TRACKR HR strap (Dec 6), Zwift paired over Bluetooth to the same sensors |
| Window above Zwift in full screen | To be tested |

## Fallback if Web Bluetooth fails under Electron
1. **Bluetooth on the Node side** (`@stoprocent/noble`, CoreBluetooth on Mac, WinRT on Windows):
   same standards, same decoders (`src/sensors`), only the transport changes.
2. **ANT+ with a USB stick** (about €25): ANT+ broadcasts to every receiver, so
   there can be no conflict with Zwift. TypeScript library `incyclist-ant-plus`.
3. **Zwift's file only**: `inProgressActivity.fit` also contains power, heart rate and cadence,
   delayed by its write interval. Enough for the W′ reserve, not for live use.
