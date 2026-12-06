# PRD: real-time race coach for Zwift

Nov 30, 2026 · @Flavien

## Vision and problem

A race coach that knows the race as it unfolds and answers "can I attack?" in under 4 seconds.

Today, an AI assistant connected to Strava can coach a rider before and after a session. During the race, it sees neither the rider's power, nor the distance left, nor the riders nearby.

The project adds two sources that the coach reads continuously: live race data and the rider's history, computed from their Zwift activity files. Nearby riders come in a later phase. Target answers: "Yes, 100 W more for 5 minutes, no longer" or "No, hold your current pace or you will blow up."

## Users and scenarios

The first user is Flavien, who races on Zwift with a Mac. The product then targets regular Zwift racers who want a coach during races.

Reference scenarios:

1. **Attack or not.** The rider asks "can I attack?" 5 km from the finish. The coach compares available power, fatigue and distance left.
2. **Manage the effort.** The rider asks "how am I doing?". The coach sums up the energy reserve in one sentence.
3. **Choose a group.** The rider asks "should I stay or bridge?". The coach looks at the gap to the group ahead and its power (phase 4).
4. **Read a rival.** The rider asks "is the rider ahead strong?". The coach uses that rider's live watts and level (later phase).

## MVP scope (Mac)

The MVP covers a single rider on a Mac, with a spoken question and a short answer. Rivals and Windows come later.

| Feature | MVP | Later |
| --- | --- | --- |
| Reading the rider's sensors over Bluetooth (watts, heart rate, cadence) | Yes |  |
| Profile computed from FIT files (best 5 s, 1 min, 5 min, 20 min efforts, critical power) | Yes |  |
| Question by button, short text answer | Yes |  |
| Spoken answer in the earphones | Yes, if time allows |  |
| Indicators computed in code (reserve, sustainable power) | Yes |  |
| Live data on nearby rivals (Sauce for Zwift) |  | Phase 4 |
| Rival history (ZwiftPower, public profiles) |  | Phase 4 |
| Windows version |  | Phase 5 |
| Opening to other users |  | Phase 6 |

## Architecture

A local agent runs on the user's Mac or PC. Only the model call goes through the operator's server. The chain from sensor to ear has seven steps.

1. **Live source.** The rider's sensors (smart trainer, power meter, heart-rate strap) are read directly over Bluetooth: watts, heart rate, cadence. The reader is our own code, built on open Bluetooth standards: no third-party tool is needed for the rider's own race. In phase 4, we will consider building our own equivalent of Sauce to read rivals without depending on third-party software.
2. **Profile from files.** The code reads the FIT files that Zwift saves on the Mac and computes best efforts, critical power and the energy reserve. The calculations are verified: they match Strava (922 W over 5 s, 264 W over 5 min, 212 W over 20 min). No Strava API call. Users can still export their Strava and/or Zwift data to provide more context.
3. **Computation in code.** A module turns raw data into simple indicators: average power over 30 s and 5 min, estimated reserve above threshold, distance left.
4. **Button.** A keyboard shortcut, a Stream Deck key, or possibly a button combination on the Zwift Play controllers starts recording the question.
5. **Transcription.** whisper.cpp, shipped with the application, turns speech into text.
6. **Model.** Haiku 5.5 receives only facts already computed by the code (verdict, sustainable duration, maximum power to the finish), then answers in one or two sentences.
7. **Voice.** Text-to-speech reads the answer in the rider's earphones.

Key principle: the code computes, the model phrases. A language model is poor at estimating how long a rider can hold a given power, so that estimate comes from a known formula (critical power), not from the model.

A note on Sauce for Zwift (relevant from phase 4, for rivals): [it logs in with a second Zwift account and behaves like a game client](https://zwiftinsider.com/?p=97731). It does not "capture" the screen. It requires that second account (a free or trial account is enough, according to [Zwift Insider](https://zwiftinsider.com/sauce-for-zwift/)).

## Technology, installation and server

Design rule: no third-party software between the rider and their data, and every dependency stays replaceable behind an interface we own.

- **Local agent.** A desktop application (Mac and Windows) reads the sensors and FIT files, computes everything and transcribes speech. User data stays on the user's machine.
- **Minimal server.** It checks the access token and forwards only the computed facts (verdict, durations, power values) to the model, never the files.
- **Packaging.** TypeScript application (Electron or Tauri) for one-click installation. Bluetooth reading to be validated in phase 0.
- **Model.** Haiku 5.5 through the operator's server for the MVP. The model interface is swappable: a small local model can be tested later.
- **Accepted limitation.** If Zwift changes how it works, access to game data may break. Bluetooth sensors, being standards-based, are the least exposed.

* **Technology.** TypeScript only. Speech uses whisper.cpp, shipped with the application, so users have nothing to install.
* **Open source.** Non-commercial project, public GitHub repository under the MIT license: anyone can reuse and improve it.
* **Installation.** Basic level: Bluetooth sensors, no extra account. Advanced level (phase 4): Sauce for Zwift and a second Zwift account to read rivals.
* **Server.** The API key stays on the operator's server, never in the application: the server checks an access token and an hourly quota before every model call.
* **Name.** No "Zwift" in the product name. The name should be memorable and, above all, not already in use.

## Data

The coach relies on three families of data, all read before answering, never guessed.

| Data | Source | When | Use |
| --- | --- | --- | --- |
| Watts, heart rate, cadence | Bluetooth sensors | Live, every second | Current state |
| Race profile: distance left, upcoming gradient | Entered at the start, to be confirmed in phase 0 | At the start | Deciding when to attack |
| Best 5 s, 1 min, 5 min, 20 min efforts, critical power | Zwift FIT files (local folder) | Before the race | What the rider can sustain |
| Power and heart rate on past rides | Zwift FIT files (local folder) | Before the race | Typical fatigue on long efforts |
| Nearby riders and their watts | Sauce for Zwift | Live, phase 4 | Reading rivals |
| Rivals' level and past results | ZwiftPower, public profiles | Before or during, phase 4 | Anticipating their strength |

**Indicators computed in code:**

- Average power over 30 s and over 5 min.
- Critical power and the energy reserve above that threshold, estimated from the rider's best efforts in their FIT files.
- Sustainable duration at a target power: "100 W more, sustainable for 5 minutes".
- Estimated time left at the current pace.

Each indicator is checked for consistency before it is sent to the model: an outlier (a sensor spike, a missing value) is flagged, not used.

## Voice and latency

The goal is an answer at most 4 seconds after the end of the question. The values below are estimated targets, to be measured on the Mac during the prototype.

| Step | Target (s) |
| --- | --- |
| Local Whisper transcription | 0.5 to 1 |
| Context preparation in code | under 0.1 |
| Haiku 5.5 answer, first word | 0.5 to 1 |
| Speech synthesis, first sound | 0.3 to 1 |
| Total after the question | 1.5 to 3 |

**Design choices:**

- **Push-to-talk or toggle**: the rider either holds a button while speaking, or presses it once to start recording and again to stop. No always-on listening, so no accidental triggers during the effort.
- **Short answers**: two sentences at most, decision first ("Yes, 100 W for 5 minutes"), reason second.
- **Whisper rather than Wispr Flow**: Wispr Flow is built for dictating into text fields. For an automated pipeline, local Whisper is a better fit and reuses an existing local dictation setup. To be confirmed by testing.
- **Text fallback**: if speech is too slow, the answer is shown on a secondary screen or on the phone.

## Requirements and success criteria

The MVP succeeds if the rider actually uses it during a race and its advice is actionable.

**Functional requirements**

- [ ] Continuously read watts, heart rate and cadence from the rider's Bluetooth sensors.
- [ ] Compute the rider's profile (best efforts, critical power) from FIT files before the start.
- [ ] Trigger a question with a keyboard shortcut.
- [ ] Transcribe the question locally.
- [ ] Give an answer of two sentences at most, decision first.
- [ ] Refuse to answer, and say so, if a live value is missing or looks wrong.

**Success criteria**

| Criterion | Threshold |
| --- | --- |
| Delay between the end of the question and the answer | 4 s maximum |
| Advice rated useful over 5 test races | 4 out of 5 minimum |
| Cases where the coach makes the rider blow up (rated afterwards) | 0 out of 5 |
| Crashes mid-race | 0 |

## Risks and fallbacks

For the MVP, the main risk is technical: reading the sensors over Bluetooth while Zwift is running, without the game's distance left. Sauce for Zwift, a third-party tool that Zwift does not officially support, only matters from phase 4.

| Risk | Severity | Response |
| --- | --- | --- |
| Zwift closes the access Sauce relies on. Some users [anticipate this on the Zwift forum](https://forums.zwift.com/t/are-data-overlays-like-sauce-for-zwift-cheating/590022?page=5). | High | The MVP does not depend on it: it reads the sensors directly over Bluetooth. |
| Zwift terms of use. [Some players consider these tools contrary to the terms](https://zwiftinsider.com/s4z-apple-tv), others do not. No official Zwift position was found. | Medium | Personal use only, read-only, no storage of other riders' data. To be reviewed before any public launch. |
| Rival data: [Zwift sends up to 100 nearby riders](https://forums.zwift.com/t/sauce-for-zwift/598301?page=7) to the client, but storing them raises privacy questions. | Medium | No history kept, live reading only, public data for the rest. |
| Latency too high during an attack | Medium | Short answers, fast model, text option. The coach helps decide; it is not meant to react within one second. |
| Wrong advice that makes the rider blow up | High | Computation in code, data checks, an explicit uncertainty message when a value is missing. |
| Distraction during the race | Low | No screen reading required, short spoken answers. |
| Sensors cannot be read alongside Zwift, or do not provide the game's distance left | High | To be tested in phase 0 on the actual hardware. Options: distance entered at the start, or Sauce as an option for the rider's own race. |

**Technical fallback:** read Zwift's network packets with a capture library. The [zwifty-packets](https://github.com/ruffk/zwifty-packets/blob/main/README.md) project does this in Python, and the capture API is available natively on macOS. It is heavier to set up, so it is kept for the case where Sauce stops working.

## Roadmap

Each phase has an exit criterion: the project only moves on once the previous phase works in a real race. Timelines are not fixed yet.

| Phase | Content | Exit criterion |
| --- | --- | --- |
| 0. Preparation | Check that the sensors can be read over Bluetooth while Zwift is running, how to get the distance left, and whether Bluetooth works from a desktop application (Electron or Tauri) | Live watts and heart rate shown in a terminal |
| 1. Text MVP | TypeScript application that reads the sensors, computes the profile from FIT files, the indicators and the decision, then answers a typed question | A correct answer in under 3 s on a training ride |
| 2. Voice | Button, local Whisper, speech synthesis in the earphones | Total under 4 s on 5 consecutive questions |
| 3. Real races | Test over 5 races, log of advice rated useful or not | Success criteria met |
| 4. Rivals | Nearby riders: reading Zwift's network packets with our own code (feasibility to be validated, Sauce as a stopgap), then level from ZwiftPower | The coach mentions a relevant rival in a real race |
| 5. Windows | Port of the code and the installer | Same test as phase 2 on a PC |
| 6. Product | Simple interface, one-click installation, self-hosted server, open-source release | Test users outside the author's circle |

**Implementation status:** phase 1 is in progress, in TypeScript only (no Python in the product). Done: FIT file reading, best efforts verified against Strava, critical power, energy reserve, coach decision (39 tests). Remaining: sensor link, voice, real Haiku call. Each phase stays small and testable on its own.

## Open questions

- [ ] Which hardware provides watts, heart rate and cadence: smart trainer, power meter, heart-rate strap? This decides the Bluetooth fallback.
- [ ] Are earphones or a speaker available during races, and a microphone that picks up the voice despite the effort?
- [ ] For phase 4 (rivals): is creating a second Zwift account for Sauce acceptable?
- [ ] Keep Haiku 5.5, or compare it with another fast model during phase 1?
- [ ] The sensors do not provide the game's distance left: is entering it at the start acceptable, or should Sauce be offered as an option for the rider's own race?
