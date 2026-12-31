---
name: borduro
description: Analyze cycling .fit files with Borduro - average and normalized power, heart rate, best efforts, power curve, critical power (CP) and W′, and ride comparison. Use when the user gives the path of one or more .fit rides on this computer, or asks about their cycling power, best efforts, CP or W′ from recorded rides.
license: MIT
compatibility: Needs Node.js 22 or later on this computer. Reads local .fit files only.
---

# Analyze cycling .fit files with Borduro

The `borduro` MCP server computes every figure from the user's own `.fit` files, with the engine of the Borduro app. It
only reads: nothing is written or sent over the network by the server. Take the figures from its tools, never from a
calculation of your own.

## Pick a tool

| The user wants | Tool | Input |
| --- | --- | --- |
| The figures of one ride | `analyze_ride` | `path` |
| Several rides side by side | `compare_rides` | `paths` |
| Their best power over given durations, and the ride each comes from | `power_curve` | `paths`, `durations` in whole seconds (optional: 5, 60, 300, 1200 and 3600 by default) |
| Their critical power and W′ | `estimate_critical_power` | `paths` |

- Give absolute paths of `.fit` files: no folder, no symbolic link, 32 MiB at most per file, 200 files at most per call.
  If the user names a folder, list its `.fit` files first. If no path is known, ask for one.
- `power_curve` takes 50 durations at most, from 1 to 86400 s.
- For critical power, use the rides of the last weeks or months: old ones describe an older form.
- With more than 200 files, ask which period matters. Results of separate `estimate_critical_power` calls cannot be
  averaged or merged.

## Present the results

- Keep the units of the field names: `_w` watts, `_s` seconds, `_bpm` beats per minute, `_m` metres, `_j` joules. Durations
  read better as h:min:s, distances in km and W′ in kJ.
- `start_time` is in UTC: say so, or convert it when the user's time zone is known.
- **Invent nothing.** An absent field was not in the file, or the ride was too short for it. Say it is missing; do not
  estimate it or show it as 0. `has_power: false` means the ride has no power, so distance and heart rate are absent too,
  even if the device recorded them.
- **Name each file in `errors`**, with its `message`, and say that the other figures leave it out. `analyze_ride` returns
  the error itself (`reason`, `message`).
- **Pass on `warnings`**: `crc` means the checksum is wrong and the file may be damaged, so its figures may be wrong;
  `still-recording` means the ride was never finished. `power_curve` and `estimate_critical_power` do not return
  warnings: when a figure looks odd, check its ride with `analyze_ride`.
- `durations_not_covered_s` lists the durations longer than every ride read: there is no figure for them.
- `status: "not_enough_data"` is an answer, not a failure: give its `message`, and no critical power of your own.
- With `doubt`, give its `message` next to the critical power: one of the two efforts was probably not all-out.
- These are estimates for pacing and training, not medical advice.

## What the figures mean

- `elapsed_time_s`: time from start to end, pauses included.
- `timer_time_s`: time with the recording running, pauses left out; absent when the file does not give it.
- `distance_m`: distance ridden, to the nearest 100 m.
- `average_power_w`: average over the seconds with a power reading.
- `normalized_power_w`: average that gives more weight to surges, closer to how hard the ride felt; rides of 5 minutes or
  more only.
- `average_heart_rate_bpm`: average heart rate, read in the records with power only.
- `best_efforts` and `power_curve`: highest average power held for each duration; seconds without a reading count as 0 W.
- `critical_power_w` (CP): border between a steady effort and one that drains the reserve; usually held for 20 to 40
  minutes, not for ever, and not the same as FTP.
- `w_prime_j` (W′): the work available above CP before the rider has to ease off.
- `safety_factor`: 0.95, the app's default. The best 5 and 20 minutes are lowered by 5 % before the model, so CP and W′
  are already cautious: do not lower them again.
- `best_5min_w` and `best_20min_w`: the two efforts behind CP and W′, as ridden, without the 5 %.

CP and W′ come from two efforts only, and nothing in a file proves they were all-out. The formulas, the studies behind
them and their limits: [PHYSIOLOGY.md](https://github.com/Flavioce1/borduro/blob/main/docs/PHYSIOLOGY.md).
