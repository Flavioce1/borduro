# Product principles

What Borduro is for, what it refuses to be, and what wins when two good ideas disagree. How it is built is in
[AI-DESIGN.md](AI-DESIGN.md), how it looks in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md), how it protects the rider in
[SECURITY.md](SECURITY.md).

## The rider and the moment

A rider on a home trainer, in an online race, out of breath, a meter away from the screen. They have one question,
*"can I attack?"*, and a few seconds to use the answer. They cannot read a paragraph, look for a button or check a
number.

The same coach follows a training ride, where there is no finish line: it then talks about time, intensity and zones.

## What Borduro promises

1. **A decision first.** Yes, partly or no, then one figure or two. The reasons wait for the review.
2. **Figures that come from code.** The language model phrases a decision already made. For a question outside those
   the app knows, it answers in its own words, from the computed figures it is given.
3. **Silence rather than a guess.** A lost sensor, an unknown road or an unread number is said to be missing.
4. **An answer in every case.** Without a model, a network or a known route, the coach still answers with what it has.
5. **The rider's data stays with the rider.** What leaves the computer, and when, is listed in
   [LEGAL.md](LEGAL.md#1-local-data-first-architecture-gdpr).
6. **Claims no larger than their proof.** What was tried on the bike, only simulated or not measured is written next to
   the result.

## When two ideas disagree

The first line wins over the ones under it.

| Order | What counts | In practice |
| --- | --- | --- |
| 1 | The rider's health | A heart rate far too high for the power turns a yes into a no, even in a race |
| 2 | A right answer | A sentence of the model in which the check finds a foreign figure is refused, and the computed one stays |
| 3 | The race goes on | Rivals, Strava, voice and AI are options: one that fails never stops the ride |
| 4 | Speed | The computed answer shows at once; the model's words come after, or not at all |
| 5 | Little to read | One priority per screen; an alert that changes nothing for the rider should not be spoken |
| 6 | Natural words | A flat sentence that is right is better than a lively one that is not |

## What Borduro is not

- **Not a medical device.** Its cautions compare the rider with their own history and detect no illness.
- **Not a robot.** It presses nothing in the game and sends no command to the trainer.
- **Not a way to watch others.** Riders nearby are read through Sauce for Zwift, kept in memory while Borduro is open, and
  their names are never saved. It can be turned off.
- **Not a service.** No account, no subscription, no use statistics. The server is optional and anyone can host it.
- **Not a training plan.** It helps with the ride under way, and with the start and the review of it.

## Before adding something

- Which question of a rider does it answer, and at which moment: before, during or after the ride?
- What does the rider see when its data is missing, late or wrong?
- Does it work on macOS and on Windows, in English and in French?
- Which measure or test would show that it is wrong? The measures so far are in [EVALUATION.md](EVALUATION.md).
- If it needs a real ride to be proven, which line does it add to [FIELD-TESTS.md](FIELD-TESTS.md)?
