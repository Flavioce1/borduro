# Evaluation

How each part of Borduro is measured, what came out, and what the result does **not** prove.

Read this first: the questions and situations below were **made up for the project**, not collected from riders. The only
rides so far are the author's, no answer was graded by a person, and only nine cloud models were measured, by a script
alone: Grok 4.7 ([how](COACH-MODELS.md#grok-47-a-hosted-model)), Grok 4.3 and Grok 4.20
([how](COACH-MODELS.md#grok-420-and-grok-43-hosted-models-fast-but-not-good-enough)), and six other fast models
([how](COACH-MODELS.md#six-other-fast-hosted-models-two-that-meet-the-rule)). The default one of the
server was not. The figures say whether each part does what it was built to do, not whether it makes anyone
faster.

| Part | Result | Measured on | What it does not prove |
| --- | --- | --- | --- |
| [Decisions](#1-the-decisions) | All as expected, checked at each change of the code | 49 made-up situations, 29 with a verdict to find | That the rules suit a given rider |
| [Understanding](#2-understanding-the-question), typed | 74 % of the questions read right, 11 % taken for another | 300 questions set aside | How real riders ask |
| [Understanding](#spoken-questions), spoken | 52 % read right, 16 % taken for another | 800 recordings of these questions by synthetic voices, with breathing and trainer noise | How a real rider on a real trainer is heard |
| [Words of a small local model](#3-the-words-of-the-model) | No model out of 14 does better than the computed answers. With the best ones, 25 % of what the rider hears holds something false, against 4 % without a model | 49 situations in French and English, graded by a script, then partly by two blind readings of a large language model | How a cloud model does: only nine were measured, by the script alone: [Grok 4.7](COACH-MODELS.md#grok-47-a-hosted-model) (97 % good), [Grok 4.3 and Grok 4.20](COACH-MODELS.md#grok-420-and-grok-43-hosted-models-fast-but-not-good-enough) (fast, but 58 % and 50 % good, under the bar of 80 %), and [six other fast models](COACH-MODELS.md#six-other-fast-hosted-models-two-that-meet-the-rule), of which Gemini 3.5 Flash-Lite (82 %) and GPT-6 Luna (80 %) reach the bar. Most of the situations chose the prompt |
| [Reserve](#4-the-reserve) | Reads −13 % on average when it should read 0; typical error of 25 points | 13 cyclists of a published study | The error with a profile taken from past rides |
| [Distance](#5-the-distance) | Median error of 1.3 m, 15 m at the 95th percentile | 8 saved rides, replayed | Other routes, a ride under way |
| [Voice](#6-the-voice) | Every figure understood by a speech recognizer | 44 lines the coach says | That a rider hears them over a fan |
| [On the bike](#7-on-the-bike) | Not measured | | |

## 1. The decisions

The verdict (yes, partly, no) and every figure come from code, so they are tested like code. The part that computes
(`src/` and `server/`) has 99 % of its lines run by the tests, and [`scenarios.ts`](../scripts/coach-eval/scenarios.ts)
adds forty-nine made-up situations of four riders, half in a race and half in a ride, half in English and half in French:
attacks, holding a power, zones, the state of the rider, a gap to bridge, a rival, the riders around, the road ahead,
lost signals, free and off-topic questions. A plain yes is right for about one decision in four, so a coach that always
says yes does not score well.

`npm test` checks, for each one, what the code decides, the facts the model receives, that the request survives the
server's validation unchanged, and that the computed answer says no number the facts lack
([`tests/coachEval.test.ts`](../tests/coachEval.test.ts)).

**Limit.** These tests prove that the code follows its rules, not that the rules are right. The rules rest on the
[studies](PHYSIOLOGY.md), and on thresholds chosen by hand.

## 2. Understanding the question

[`scripts/question-eval`](../scripts/question-eval) holds 1,240 made-up questions of a rider out of breath, half in
French and half in English: short, casual, cut or repeated words, numbers in words, likely mistakes of the speech
recognizer, and questions that are not for the coach. Each has its expected intent and numbers.

The rules were written in rounds. Each new batch was **scored before it was read**, then used to improve the rules and
added to the examples. The last set was written at the start and only scored, never read.

| Questions, scored before they were read | Before: right / free / wrong | After: right / free / wrong |
| --- | --- | --- |
| 240 written to be tricky | 27 / 51 / 23 % | 46 / 28 / 25 % |
| 200 in everyday words | 39 / 51 / 11 % | 75 / 20 / 6 % |
| 200 more in everyday words, also used to set how close an example must be | 34 / 57 / 10 % | 80 / 16 / 5 % |
| **300 never read, with the final version** | **34 / 54 / 12 %** | **74 / 15 / 11 %** |

*Free* is a coaching question sent to the model for want of a rule: it still gets an answer from the facts. *Wrong* is
another intent or a wrong number: a sure answer to something the rider did not ask. Twice as many questions now get a
computed answer, and the share taken for another question has not moved: it is the next thing to improve.

**Limits.** With 300 questions, the 95 % interval goes from 69 to 79 %. They were made the same way as the examples the
rules learned from, so they are probably easier than the questions of a stranger. A test now fails when their score drops,
which means that later changes are, in part, chosen on them. Off-topic questions are the weak spot: 5 out of 36 get a
computed answer about the ride. The "after" figures of the first three batches come from versions of the rules that are no
longer in the repository; the last line can be run again.

### Spoken questions

Spoken, a question also loses words. [`scripts/hearing-eval`](../scripts/hearing-eval) has the same 300 questions read by
synthetic voices, adds breathing and trainer noise, plays the 800 clips to the app's own recorder and transcribes them with
the app's speech model (whisper `base`):

| 800 clips of the 300 questions | Right | Free | Wrong |
| --- | --- | --- | --- |
| The first rules | 28 % | 60 % | 12 % |
| **Today's rules** | **52 %** | **32 %** | **16 %** |
| Today's rules, with the optional larger model (Parakeet Ultra) | 61 % | 24 % | 15 % |

In a quiet room 63 % are read right with whisper and 68 % with Parakeet, in race noise 44 and 56 %. The larger model is
optional ([figures and cost](DEPLOYMENT.md#the-larger-speech-model-optional)); its gain is clear in French, and could be
chance in English. Reading more questions has a price here: a garbled transcript is also taken for another question more
often. A few more rules and a stricter comparison with the known examples, set on other recordings, took these mistakes
from 18 to 16 %, for about one right answer less in a hundred. The mistakes that whisper repeats ("320 mois" for "320
watts", a short question cut in two by a full stop) are repaired in [`heard.ts`](../src/coach/heard.ts).

**Limits.** The voices are synthetic and the noise is added: nobody has asked these questions while riding. Some of the
noises and voices are for non-commercial use only, so the recordings are not published; the scripts make them again.

## 3. The words of the model

The same forty-nine situations are sent to a model. The report gives the time to the first words, the total time, and
how many answers pass each check:

| Check | What it catches |
| --- | --- |
| Given to the rider | An answer the app would reject for the computed one: invented number, contradicted decision, no answer |
| ≤ 35 words, ≤ 2 numbers | Too long, or too many figures to follow by ear, in digits or in words |
| No invented number | A figure, in digits or in words, found nowhere in the facts in the same unit (2 % and spoken rounding allowed) |
| No false alarm | A heart rate called too high although the facts hold no warning about it |
| Wording rules | Jargon (CP, W′, verdict), a zone number without its name, symbols, markdown, "vous" to a rider the prompt says to call "tu" |
| Expected content | The point a good answer makes in that situation |
| Not false or dangerous | What the facts make wrong to say: "go for it" to a rider told to ease off, a power when it is lost |
| The rider's language | An answer in English to a question in French, or the reverse |

Each answer then gets one grade, by what the rider ends up with: **good**; **clumsy**, right but long, full of figures
or in jargon; **beside**, without the point or in the other language; **wrong**, false or dangerous; and **blocked**,
which is safe, since the app reads the computed answer instead.

**The judge is a script, not a person.** Its patterns are tested on 451 written answers
([`tests/fixtures/coachAnswers.ts`](../tests/fixtures/coachAnswers.ts)), with negations, synonyms and right words in false
sentences, and can still misread one: read some by hand before trusting a small difference. It also shares blind spots
with the app: "no invented number" and "≤ 2 numbers" read figures with the same code as the
[check on each answer](AI-DESIGN.md#limitations). It does not see every real figure in the wrong place (the power of the
group given as the power to hold), so "none wrong" means none that the script can see. On 150 answers read without
knowing the model nor the script's grade, 8 of the 43 it called good held something false.

**A judge can favor a model.** The script used to count the numbers written in digits only. qwen3.5:4b often writes "two
hundred seventy-four watts": counting these too, and the "vous", took it from 47 to 29 % of good answers, and qwen2.5:3b
from 60 to 57 %. The figures of the first two tables below were counted the old way.

[`compare.ts`](../scripts/coach-eval/compare.ts) puts the saved answers of several models side by side, scored again with
the current checks. Each share comes with a 95 % interval, found by drawing the situations again at random, and two
models are compared on the same situations: three answers to one question are not three independent proofs.

**The score to beat is the one of no model at all.** The computed answers, which the app reads when there is no model or
when it rejects what the model said, go through the same checks. None is wrong, but many hold too many figures. For a free
question they only gave the state of the ride, until reading them [changed the
wording](COACH-MODELS.md#method).

**Fourteen models were compared this way**, then the best ones were read: [COACH-MODELS.md](COACH-MODELS.md) says which one to
take, why no small model beats the computed answers yet, and what this taught about judging a model.

**Which situations are new?** Seventeen were read while the prompt was written. The twenty-four in French then served to
choose the French wording. Only twelve, all in English, have never been used for a choice.

### What the measures changed

Three faults of small models were found by reading answers, then turned into a check, then fixed. All three have the same
cause: **a small model repeats what it is given**. The prompt and the checks changed after each one, so the tables cannot be
compared with each other: only the third one was measured on today's prompt.

**1. It gave the warning it was told to look for.** qwen2.5:3b often told a rider whose heart rate was fine "caution,
ease off, heart rate is too high": it took the rule about warnings for a warning to give. The rule is now sent only when
the facts hold a warning.

| qwen2.5:3b, 17 situations × 3 | Rule always sent | Rule sent when needed |
| --- | --- | --- |
| No false alarm | 28/51 | 48/51 |
| Expected content | 6/30 | 9/30 |
| No invented number | 51/51 | 51/51 |
| ≤ 35 words | 50/51 | 50/51 |
| ≤ 2 numbers | 46/51 | 36/51 |
| Wording rules | 33/51 | 24/51 |

The last two went down: the false alarms were short and held no number, and the real answers that replace them hold more
figures and symbols. The app accepted all 51 answers in both cases: its own check does not catch a false warning.

**2. It copied the wording of the facts**, symbols and "partial" included, and misread the legend of the decision ("up to
20 minutes" for a power that empties the reserve in 7). The facts are now
[worded for the ear](AI-DESIGN.md#written-for-the-ear). Same model and seeds before and after, both scored with the later
version of the checks, which is why the first column differs from the table above:

| qwen2.5:3b | Before, 17 situations × 3 | After | Before, 10 new situations × 2 | After |
| --- | --- | --- | --- | --- |
| Expected content | 8/36 | 34/36 | 0/4 | 4/4 |
| Wording rules | 25/51 | 49/51 | 8/20 | 19/20 |
| ≤ 2 numbers | 36/51 | 45/51 | 19/20 | 19/20 |
| No false alarm | 47/51 | 51/51 | 18/20 | 20/20 |
| No invented number | 47/51 | 50/51 | 20/20 | 19/20 |
| ≤ 35 words | 49/51 | 51/51 | 20/20 | 20/20 |

The new situations have another rider and other questions. Their answers were read once before the last changes, so they
are not a clean test either. Free questions remain the weak point: the model answers them with unrelated figures.

**3. It repeated the example words of the prompt.** The French instructions gave racing words as examples of the tone. No
check saw it, reading the answers did: the model said "dans les roues" (on the wheels) in most French answers, to a rider
alone on the road too. The examples are gone, and `compare.ts` now shows the words that come back most.

| qwen2.5:3b, 24 French situations × 3 | With the example words | Without | Without, last line in French |
| --- | --- | --- | --- |
| Says "dans les roues" | 52/72 | 0/72 | 0/72 |
| Wrong answers | 4/72 | 0/72 | 1/72 |
| Good answers | 34/72 | 30/72 | 30/72 |
| Answers in English | 0/72 | 5/72 | 2/72 |
| Symbols, abbreviations, jargon or "vous" | 2/72 | 11/72 | 12/72 |

The shares of good answers are too close to be told apart (47 and 42 %, each give or take 17 points), so the second
version was kept for what it no longer says, not for its score. It pays with a few answers in English, one of them the
decision line of the facts repeated as it is written. These situations served to choose the wording: they no longer prove
anything about it.

An older version of the prompt held an example answer, and a 3B model copied its figure into 7 of 12 answers. That is why
the prompt has no example at all.

### Speed

Measured early in December 2026, on twelve situations and an Apple Silicon Mac, with an older and shorter prompt:

| Model | First words (median) | Total (median) | ≤ 35 words | ≤ 2 numbers | No invented number |
| --- | --- | --- | --- | --- | --- |
| qwen2.5-coder:3b | 0.14 s | 0.43 s | 11/12 | 9/12 | 12/12 |
| qwen3:8b, thinking off | 0.31 s | 1.1 s | 12/12 | 7/12 | 12/12 |

A model that only reasons (thinking cannot be turned off) answers after 10 to 45 s, which is unusable in a race. The
rider still reads the computed answer at once.

## 4. The reserve

The reserve above critical power (W′) decides most answers, and no sensor measures it. The only check available is the
moment a rider gives up: the reserve should then read 0. Replayed on the intervals of 13 competitive cyclists published
in 2025, the formula reads −13 % on average, with a typical error of 25 points for one rider. The formula used before
December 2026 read −95 %. The table and the sources are in [PHYSIOLOGY.md](PHYSIOLOGY.md#recovery-of-the-reserve).

**Limit.** The formula was chosen on these 13 riders, so they cannot confirm it. Their critical power came from the
study's own tests; Borduro takes it from the best efforts of past rides, which adds an error nobody has measured.

## 5. The distance

Zwift writes the distance in its file every 40 seconds or so. In between, Borduro works it out from the positions in the
game's log.

| Measure | Result | Measured on | Limit |
| --- | --- | --- | --- |
| Distance during the ride | Median error 1.3 m, 15 m at the 95th percentile. With the game's file alone, on one ride: 108 m and 854 m | 8 saved rides replayed on 21 December 2026, against the game's own distance | The code has changed since, and was not measured again |
| Finish line, first ride on a route | Off by 15 to 184 m on most routes and 524 m on one, now 46 to 116 m. On a climb portal, over 3 km | 8 saved rides whose log holds the finish | |
| Finish line, on a route already ridden | Off by 0 to 1 m | The same rides against their own record | An upper bound: no route was ridden twice |
| Time to the finish on a known course | Off by a median of 0.5 %, against 22.9 % for distance ÷ speed | 4 simulated rides without draft | They use the app's own speed model with other settings: they show that the correction works, not how well it does in a game |
| Distance from power alone (sensors only) | About 7 % short; 24 % off without the grade, on a hilly course | 4 simulated rides | The same. Never fed to the coach |

Scripts: [`live-distance-benchmark.ts`](../scripts/live-distance-benchmark.ts) and
[`finish-benchmark.ts`](../scripts/finish-benchmark.ts), on your own ride files;
[`course-benchmark.ts`](../scripts/course-benchmark.ts) and
[`virtual-speed-benchmark.ts`](../scripts/virtual-speed-benchmark.ts), on simulated rides or on yours.

## 6. The voice

[`scripts/voice-eval`](../scripts/voice-eval) reads 44 lines the coach says with the app's own code, times them, and has
Whisper write down what it hears. On a cloud machine with four cores and no graphics card, the first word comes after
0.50 s in French and 0.48 s in English (medians). Whisper large-v3-turbo found every figure (58 of 58 in French, 52 of 52
in English), and got 2.3 % of the French words wrong and none of the English ones. **Limit:** Whisper writes the word it
expects, so it hides most wrong sounds. How the voices were chosen is in
[AI-DESIGN.md](AI-DESIGN.md#the-natural-voice).

## 7. On the bike

After each race, the rider rates every piece of advice as useful or not, and the race journal keeps the ratings. There
are not enough rated races yet to say anything. What was tried on real rides, and the protocols still to run, are in
[FIELD-TESTS.md](FIELD-TESTS.md).

## Not measured yet

- **Any cloud model other than the [nine measured](COACH-MODELS.md)**, the default one of the server included: the scripts are ready, but each run is billed to the key.
- **Real voices**, recorded on a trainer.
- **The answers, graded by people**: riders, or a coach.
- **Usefulness**, rated by riders other than the author.
- **The thresholds of the alerts**, chosen from the model and not from rides.
- **The time of the pace plan** against a real race.

## Run it yourself

```sh
npm test                                          # decisions, facts and checks (no model needed)
npx tsx scripts/question-eval/run.ts              # typed questions (add "examples --errors" to list what went wrong)
npx tsx scripts/course-benchmark.ts --synthetic   # time to the finish
npx tsx scripts/coach-eval/run.ts qwen2.5:3b      # words of a local model, with Ollama
ANTHROPIC_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider claude --model claude-haiku-4-5 --runs 3
```

A cloud model (`claude` or `openai`) goes through the app's own client, so its timeouts and rejections count, and each
run is billed to the key. `--runs` repeats the situations and `--out` keeps every answer in a JSON file. `--parallel` asks
several questions at once, faster but without a meaningful time.
