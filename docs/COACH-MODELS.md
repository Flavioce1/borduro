# Which small model for the coach?

Borduro can phrase the coach's answers with a model that runs on the rider's own computer. Fourteen free models of 1 to
8 billion parameters answered the same questions, in December 2026. Nine hosted models answered them on 1 January 2027,
and were graded by the script only: Grok 4.7, Grok 4.20, Grok 4.3, Claude Haiku 5.5, GPT-6 Luna, Gemini 3.5 Flash-Lite,
Mistral 5 Flash, DeepSeek V4.1 Flash and Qwen4 35B-A3B. This page says what came out, how it was measured, and what it
does not prove.

## The short answer

- **No small model beats having no model**, which is what the app starts with: it reads the answer its code computes.
  Read one by one, 4 % of these answers held something false, against 25 to 44 % of what the rider hears with a model.
- **A model is only of use for free questions** ("should I eat something now?", "I want to give up"). The computed
  answer recites the state of the ride there, 0 usable answers out of 10. The six models reach 1 to 4 out of 10, and say
  something false in 2 to 5. On the 38 other situations the code wins: 32 usable answers, against 18 to 28.
- **To use one anyway, the app now suggests Gemma 4 E4B** (`gemma4:e4b` in Ollama). With SmolLM3 3B and Qwen3.5 4B it
  comes out best by reading, and the three are too close to be ranked. [Why this one](#the-model-the-app-suggests).
  Llama 3.2 3B, which the app suggested before, is the worst of the six that were read.
- The first grades came from a script, and **the script was too kind**: it caught 3 of the 41 false answers that two
  readers agreed on, and the local model it put first comes fifth out of six by reading.
- **Grok 4.7, a hosted model, gets 97 % of good answers from that same script**, but the readers did not read it, so it
  cannot be ranked with the models that were read. Through OpenRouter it is also too slow for a race, where the
  app gives the computed answers. The app uses it after the ride, for the
  [debrief](AI-DESIGN.md#debrief-after-the-ride). [How it was measured](#grok-47-a-hosted-model).
- **What the app recommends.** During a race, GPT-6 Luna (about 80 % of good answers, none wrong for the script), then
  Gemini 3.5 Flash-Lite (82 % good, 6 % wrong), and without a model the computed answers. For the debrief, Grok 4.7, for
  its 97 %, which come from the script and from in-race questions: no debrief was measured. The rider can still choose
  any model.
- **Grok 4.20 and Grok 4.3, also hosted, are fast enough but not good enough.** All their answers start within 6 s, but
  the script calls only 58 % of them good for Grok 4.3 and 50 % for Grok 4.20, under the 80 % set before the measurement.
  Neither is fit for the in-race coach today. [How they were measured](#grok-420-and-grok-43-hosted-models-fast-but-not-good-enough).
- **Of six other fast hosted models, two meet that same rule, for the script only**: Gemini 3.5 Flash-Lite, with 82 % of
  good answers, and GPT-6 Luna, with 80 %, just at the bar. Mistral 5 Flash, DeepSeek V4.1 Flash, Qwen4 35B-A3B and Claude
  Haiku 5.5 do not. The readers did not read any of these answers. For the script, Gemini 3.5 Flash-Lite has 6 % wrong
  answers, more than the computed answers (0 %); GPT-6 Luna has none, but 13 % clumsy ones. The 4 % of computed answers
  holding something false, given in the README, comes from reading them one by one, a different grading.
  [How they were measured](#six-other-fast-hosted-models-two-that-meet-the-rule).

The readers are two passes of a large language model that did not know which model had answered. No person graded the
answers.

## What the rider hears

An answer with a figure that is not in the facts, or that contradicts the decision, never reaches the rider: the app
[checks each answer](AI-DESIGN.md#limitations) and reads the computed one instead. The chart counts what is left.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/coach-reading-dark.svg">
  <img src="images/coach-reading-light.svg" alt="Share of good, clumsy, off-target and false answers heard by the rider, for no model and six models" width="860">
</picture>

One answer for each of 48 situations, graded by reading, in percent. The last two columns compare the same situations
with and without the model, in points, with a 95 % interval: a real difference is one whose interval leaves out 0.

| Model | Good | Clumsy | Misses the point | Holds something false | of which without doubt | Good or clumsy, against no model | False, against no model |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **No model** | 38 | 29 | 29 | **4** | 0 | | |
| Gemma 4 E4B | 42 | 21 | 13 | 25 | 15 | -4 (-19 to +10) | +21 (+8 to +33) |
| SmolLM3 3B | 33 | 29 | 13 | 25 | 13 | -4 (-21 to +13) | +21 (+6 to +35) |
| Gemma 4 E2B | 33 | 17 | 25 | 25 | 15 | -17 (-31 to -4) | +21 (+10 to +33) |
| Qwen3.5 4B | 27 | 33 | 8 | 31 | 17 | -6 (-23 to +10) | +27 (+15 to +42) |
| Qwen2.5 3B | 31 | 25 | 13 | 31 | 25 | -10 (-27 to +8) | +27 (+15 to +42) |
| Llama 3.2 3B | 21 | 19 | 17 | 44 | 29 | -27 (-42 to -12) | +40 (+25 to +54) |

The first five models cannot be told apart with 48 situations. Two things can be said: every model says more false
things than the code, and Llama 3.2 3B is behind.

### How they get it wrong

The figures are nearly always real ones. They are attached to the wrong thing, and a check on numbers cannot see that.

| What happens | What was said | What the facts say |
| --- | --- | --- |
| The figure of something else | "you can hold 20 minutes at 251 watts" (Qwen2.5 3B, in French) | 211 watts for 20 minutes |
| The current effort given as the target | "Your heart rate is too high for this effort. Drop to 185 watts and recover" (Gemma 4 E2B) | 185 watts is what the rider does now |
| What is left taken for what is spent | "you have already spent 62 percent of your reserve" (Llama 3.2 3B, in French) | 62 percent left |
| The rival's place mixed up | "you should keep your lead" (Qwen3.5 4B) | The rival is in front |
| A warning made up | "Your heart rate is a bit high for this intensity" (Gemma 4 E4B, three times out of three) | Normal heart rate |

Questions about a rival are the worst: 15 of the 21 answers heard hold something false, often a figure of one rider
given to the other.

## The fourteen models, graded by the script

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/coach-models-dark.svg">
  <img src="images/coach-models-light.svg" alt="Share of good, clumsy, off-target, false and blocked answers for fourteen models and for no model" width="860">
</picture>

49 situations asked three times, 147 answers per model, in percent. The script is
[`check.ts`](../scripts/coach-eval/check.ts): [EVALUATION.md](EVALUATION.md#3-the-words-of-the-model) explains each
grade. The chart shows the local models only. The table adds the nine hosted models,
which were graded by the script only.

| Model | Good | 95 % interval | Clumsy | Misses the point | Wrong | Blocked | English | French | File | Licence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Grok 4.7 (hosted, script only) | **97** | 94 to 100 | 0 | 3 | 0 | 0 | 96 | 99 | | Hosted API |
| Gemini 3.5 Flash-Lite (hosted, script only) | **82** | 73 to 90 | 3 | 6 | 6 | 2 | 81 | 83 | | Hosted API |
| GPT-6 Luna (hosted, script only) | **80** | 71 to 88 | 13 | 3 | 0 | 3 | 79 | 82 | | Hosted API |
| Mistral 5 Flash (hosted, script only) | **75** | 66 to 83 | 0 | 3 | 0 | 22 | 85 | 64 | | Hosted API |
| DeepSeek V4.1 Flash (hosted, script only) | **63** | 52 to 74 | 31 | 0 | 1 | 5 | 77 | 49 | | Hosted API |
| Qwen4 35B-A3B (hosted, script only) | **59** | 49 to 68 | 24 | 5 | 2 | 10 | 57 | 60 | | Hosted API |
| Grok 4.3 (hosted, script only) | **58** | 46 to 70 | 22 | 12 | 1 | 7 | 67 | 49 | | Hosted API |
| Grok 4.20 (hosted, script only) | **50** | 39 to 62 | 25 | 6 | 3 | 16 | 45 | 56 | | Hosted API |
| Claude Haiku 5.5 (hosted, script only) | **19** | 12 to 28 | 70 | 2 | 3 | 5 | 19 | 19 | | Hosted API |
| Grok 5 (hosted) | — | — | — | — | — | — | — | — | — | — |
| Qwen2.5 3B | **57** | 45 to 69 | 12 | 21 | 2 | 8 | 71 | 43 | 2.1 GB | Research only |
| Gemma 4 E2B | **46** | 33 to 59 | 9 | 24 | 1 | 20 | 32 | 61 | 3.1 GB | Apache 2.0 |
| Gemma 4 E4B | **46** | 33 to 59 | 11 | 16 | 12 | 16 | 41 | 50 | 5.0 GB | Apache 2.0 |
| SmolLM3 3B | **41** | 31 to 52 | 27 | 12 | 1 | 19 | 41 | 40 | 1.9 GB | Apache 2.0 |
| *No model* | **41** | 27 to 55 | 27 | 33 | 0 | 0 | 36 | 46 | | |
| Phi-4-mini | **31** | 20 to 42 | 25 | 28 | 6 | 10 | 39 | 22 | 2.5 GB | MIT |
| Qwen3.5 4B | **29** | 18 to 39 | 31 | 19 | 3 | 18 | 41 | 15 | 2.7 GB | Apache 2.0 |
| Llama 3.2 3B | **25** | 15 to 36 | 10 | 21 | 10 | 34 | 29 | 21 | 2.0 GB | Llama 3.2 Community |
| Qwen3.5 2B | **25** | 16 to 35 | 17 | 24 | 7 | 27 | 35 | 15 | 1.3 GB | Apache 2.0 |
| Granite 4.2 3B | **23** | 13 to 34 | 27 | 35 | 2 | 14 | 35 | 11 | 2.2 GB | Apache 2.0 |
| Qwen3 4B 2507 | **20** | 12 to 30 | 40 | 14 | 5 | 20 | 21 | 19 | 2.5 GB | Apache 2.0 |
| Gemma 3 4B | **18** | 10 to 27 | 48 | 12 | 3 | 20 | 8 | 28 | 2.5 GB | Gemma terms |
| Ministral 3 3B | **12** | 5 to 20 | 16 | 22 | 3 | 47 | 23 | 1 | 2.1 GB | Apache 2.0 |
| Llama 3.2 1B | **12** | 4 to 21 | 11 | 29 | 0 | 48 | 23 | 0 | 0.8 GB | Llama 3.2 Community |
| LFM3 1.7B | **3** | 0 to 6 | 39 | 14 | 1 | 42 | 1 | 4 | 1.1 GB | Free under a revenue limit |

Grok 5: not measured yet. It will be measured with the same protocol once it is available.

"File" is the 4-bit file that was measured (Q4_K_M); Ollama's own can be larger: 4.6 GB for `gemma4:e2b`.

- **Grok 4.7 is far ahead for the script**: +40 points of good answers (+27 to +54) against Qwen2.5 3B, and +56 (+41 to
  +71) against the computed answer. It passes every check 100 % of the time, except the expected content, at 97 %. Nobody
  has read its answers, and [the script alone is not enough](#what-this-taught-about-judging-a-model).
- **Grok 4.3 and Grok 4.20 cannot be told apart from the best local model for the script**: +1 point of good answers (-14
  to +15) and -7 (-23 to +10) against Qwen2.5 3B. Against the computed answer: +17 (-3 to +36) and +10 (-10 to +27).
- **Below 2 billion parameters, almost half of the answers are blocked.** French goes first: 0 to 4 % of good answers.
- **A score in one language says nothing of the other.** Gemma 4 E2B does twice as well in French. Qwen3.5 4B does
  almost three times as well in English, partly because it says "vous" to a rider it should call "tu".
- **"Clumsy" is often a matter of figures.** Gemma 3 4B and Qwen3 4B know the point, then give more than two numbers.
- **A newer local model is not a better one here.** Release dates go from September 2024 to October 2026, and one of the
  two oldest is first among them.

### By kind of question

Good answers, in percent, for the Grok models, for the first four local models and without a model:

| Model | Attack | Hold | Zone | Free | Status | Road ahead | Riders around | Bridge | Rival |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Grok 4.7 (hosted, script only) | 100 | 100 | 100 | 100 | 83 | 83 | 100 | 100 | 100 |
| Grok 4.3 (hosted, script only) | 42 | 63 | 100 | 50 | 50 | 42 | 67 | 58 | 75 |
| Grok 4.20 (hosted, script only) | 29 | 67 | 100 | 40 | 17 | 58 | 83 | 58 | 33 |
| Grok 5 (hosted) | — | — | — | — | — | — | — | — | — |
| No model | **75** | 67 | 25 | 0 | **75** | 25 | 0 | 50 | 25 |
| Qwen2.5 3B | 71 | 56 | 75 | **30** | 67 | **83** | **50** | 58 | 50 |
| Gemma 4 E2B | 54 | **70** | **92** | 13 | 25 | 42 | 0 | 42 | **67** |
| Gemma 4 E4B | 38 | 63 | 83 | 20 | 17 | 58 | 0 | **83** | 50 |
| SmolLM3 3B | 50 | 67 | 75 | 23 | 17 | 25 | 0 | 50 | 25 |

Bold marks the best figure among the local models and no model.

Grok 5: not measured yet. It will be measured with the same protocol once it is available.

There are 2 to 10 situations of each kind: read this table for its gaps, not for its figures. The computed answer is
strong where a rule decides. Its weak spots are zones ("Partly: zone 3" when the answer is no), the riders around and
free questions.

## Speed

Twelve questions of a race in French, one at a time, on a cloud machine with 4 cores and no graphics card, without a game
beside. Median time, and the share of good answers for the script:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/coach-models-speed-dark.svg">
  <img src="images/coach-models-speed-light.svg" alt="Share of good answers of six models against the median time to their first words" width="860">
</picture>

| Model | First words | Whole answer |
| --- | --- | --- |
| Gemma 4 E2B | 1.6 s | 3.8 s |
| Qwen2.5 3B | 3.8 s | 6.9 s |
| Llama 3.2 3B | 4.0 s | 9.8 s |
| SmolLM3 3B | 4.6 s | 10.5 s |
| Gemma 4 E4B | 4.8 s | 10.2 s |
| Qwen3.5 4B | 8.2 s | 14.2 s |

**Only the order is worth keeping, not the seconds.** A Mac or a gaming PC runs a model on its graphics chip, much
faster: a 3B model [gave its first words in 0.14 s](EVALUATION.md#speed) on an Apple Silicon Mac, with a shorter prompt. A
game beside it would slow it down, by how much was not measured.

Without a model there is no wait: the computed answer is there at once.

## The model the app suggests

Gemma 4 E4B, for whoever wants a model in spite of the figures above:

- by reading, it is among the three best, and has the most good answers (42 %);
- its Apache 2.0 licence allows any use, unlike the one of Qwen2.5 3B, kept to research;
- Ollama offers it by name, which it does not for SmolLM3 3B, and it answers before Qwen3.5 4B.

It weighs 6.6 GB in Ollama. When memory is short, Gemma 4 E2B (4.6 GB) starts to speak three times sooner, with as many
false answers (25 %) and more that miss the point.

## What this taught about judging a model

**1. Measure doing nothing.** The question was "which model is best?". Grading the computed answers with the same rules
changed it to "is a model worth it?".

**2. Check the judge.** Two readers graded 150 answers picked at random, ten per model, without the model's name nor the
script's grade.

| | |
| --- | --- |
| Same grade from both readers | 91 %, kappa 0.85 |
| Good or not, script against each reader | kappa 0.54 and 0.48 |
| "Good" for the script | 43, of which 8 false for both readers |
| Said by a model and heard by the rider | 105, of which 41 false for both readers. The script caught 3 of them |
| Blocked by the app | 35, of which 33 false for both readers |

(Kappa is the agreement beyond chance: 0 is chance, 1 is full agreement.) A pattern sees that an answer says "ease off".
It does not see that the power given is the one to leave. It errs the other way too: three of the "wrong" answers of
Gemma 4 E4B are the same advice, which both readers found good. The check of the app itself comes out well: what it blocks deserves it.

**3. The model used to build the prompt has a home advantage.** The prompt and the script were both improved by reading
Qwen2.5 3B. It is the first local model for the script, with 80 % of good answers on the seventeen situations used for that work and 61
% on the twelve never used, and fifth out of six by reading.

**4. A judge can prefer a way of writing.** The script first counted numbers in digits only, which spared the models
that write "two hundred watts". Counting them, and the "vous", took Qwen3.5 4B from 47 to 29 %.

**5. A small model repeats what it is given.** Each has its phrase: "for the next" in 72 % of Gemma 4 E2B's English
situations, "tu peux continuer" in 54 % of Llama 3.2 3B's French ones. The prompt no longer holds [any
example](EVALUATION.md#what-the-measures-changed), since they came back in most answers.

**6. A fix made on one model has to be tried on others.** That wording was changed after reading Qwen2.5 3B alone. Asked
the 24 French situations again with the older prompt, Gemma 4 E2B said the example word for "wheels" in 18 answers out
of 72, and Llama 3.2 3B in 22. With the new prompt, neither says it once. The share of good answers barely moves: 50 to
61 % for the first, 24 to 21 % for the second, within the luck of so few situations.

Reading the answers also showed faults of the app, now fixed: models that think before they speak said nothing for two
minutes, a rider with chest pain got a pacing tip, a question on the rider behind was answered about the one in front,
"heart rate 207" passed when 207 was watts, and a ride without a finish line was given one.

## Method

- **Questions.** The 49 situations of [`scenarios.ts`](../scripts/coach-eval/scenarios.ts): four made-up riders, half in
  a race, half in French. The model gets the app's own prompt and facts. One line of the facts, on how long an effort can
  last, was reworded after the measures.
- **Local models.** The files of [`models.json`](../scripts/coach-eval/models.json), 4 bits, temperature 0.3, thinking turned
  off, served by llama.cpp on a cloud machine with 4 cores and no graphics card. The app leaves the temperature to the
  server. Gemma 4 E2B was asked everything again that way: 48 % of good answers, against 46 %.
- **No model.** Its answers are what the app computed on the day of the comparison, kept in
  [`computed.json`](../scripts/coach-eval/results/computed.json). The app can word them otherwise since without moving
  this page: `compare.ts` adds a line with the script's grades for the code of today, which nobody has read. What the
  readers found has since changed the answers on zones, on "how long can I hold this?", on free questions and on lost
  sensors. For the script, good answers went from 41 to 61 %, mostly because it accepts "I can't answer that without an
  AI model" for a free question.
- **Intervals.** The situations are drawn again at random 4,000 times, with their three answers kept together.
- **Reading.** Two separate passes of a large language model, not people. After the 150 answers read twice, five of the
  best models for the script, the one the app suggested then and the computed answers were read on 48 situations. Each
  situation went to one reader, with all its answers. A blocked answer counts as the computed one, since that is what
  the rider hears.
- **Correction.** Four computed answers were graded false for "2 minutes 3 seconds" where the facts say "about 2
  minutes". The first is the exact value, so their grade was changed, and the file says so. Without this, 12 % of the
  computed answers would be false instead of 4 %, and 25 to 46 % with a model.

### Grok 4.7, a hosted model

Measured on 1 January 2027 through [OpenRouter](https://openrouter.ai), as `x-ai/grok-4.7`, with the provider restricted
to xAI. The [answers file](../scripts/coach-eval/results/answers/grok-4.7-openrouter.json) records the settings.

- **Same request as the local models**: the app's prompt, temperature 0.3, seeds 1 to 3, at most 400 tokens, streamed, the
  same checks, and none of the app's time limits. The measurement went through the same path as the local models: the
  evaluation script's local path (`askLocal` in [`run.ts`](../scripts/coach-eval/run.ts)), without the app's timeouts. All
  147 answers came, none cut, none blocked.
- **What differs.** Reasoning cannot be turned off for this model on OpenRouter, so it was set to "low", the lowest effort
  offered. The temperature and the seed were sent, but a hosted API does not guarantee them, and the model actually served
  depends on OpenRouter and xAI.
- **Time, through the network and with no time limit.** First words: median of 13.5 s, from 2.2 to 39.3 s. Whole answer:
  median of 13.7 s. 13 of the 147 answers started within 6 s.
- **In the app.** The app's own client was tried on 2 situations, with the request the app sends and only the address
  changed to OpenRouter's. Both ended with "Model too slow": no visible text within the app's limit of 6 s for the first
  words. One more try with the reasoning effort set to "low" also timed out. At least through OpenRouter, the app today
  falls back to the computed answer with Grok 4.7. The reason is the model's reasoning, which cannot be turned off for
  Grok 4.7 on OpenRouter (see "What differs"). In the measurement without the app's time limit, the same two situations got
  their first words after 18.7 s ("race: attack with a fresh reserve near the line", run 1) and 16.3 s ("race (French):
  fresh climber near the line", run 1), that is about 15 to 19 s, well past the app's 6 s. The app, as it is today, can
  therefore answer "Model too slow" with Grok.
- **In the app, since then.** During a race the app does not use its Grok setting: the rider hears the computed answer at
  once, without "Model too slow". Grok serves after the ride, for the [debrief](AI-DESIGN.md#debrief-after-the-ride), and
  for the test in the Settings; both wait up to 45 s for the first words. A Grok model reached through the
  OpenAI-compatible setting, as in this trial, keeps the limit of 6 s during a race.
- **Not tested.** The app's fixed address, `https://api.x.ai/v1`, and the model name `grok-4.7` at xAI were not tested with
  an xAI key. OpenRouter does list `x-ai/grok-4.7`.
- **Script only.** The two readers did not read these answers. When the local models were read, 8 of the 43 answers the
  script called good were false for both readers.
- **Cost.** The OpenRouter usage counter went from 0 to 1.12 USD for 150 requests: 147 for the measurement and 3 for the
  tries with the app's client.

### Grok 4.20 and Grok 4.3, hosted models, fast but not good enough

Measured on 1 January 2027 through [OpenRouter](https://openrouter.ai), as `x-ai/grok-4.20` and `x-ai/grok-4.3`, with the
provider restricted to xAI and no fallback. The answers files
([Grok 4.20](../scripts/coach-eval/results/answers/grok-4.20-openrouter.json),
[Grok 4.3](../scripts/coach-eval/results/answers/grok-4.3-openrouter.json)) record the settings.

- **Same request as Grok 4.7 and the local models**: the same path (`askLocal`), the app's prompt, temperature 0.3, seeds
  1 to 3, at most 400 tokens, streamed, and none of the app's time limits.
- **Reasoning, Grok 4.3.** The request sent `"reasoning_effort": "none"`. xAI documents "none" as turning reasoning off,
  and only for `grok-4.3`.
- **Reasoning, Grok 4.20.** The request sent `"reasoning": {"enabled": false}`, OpenRouter's way to turn reasoning off.
  OpenRouter does not list `reasoning_effort` for this model, so it was left out, which the answers file records as
  `null`. Whether OpenRouter served a non-reasoning variant was not checked directly. The times below are those of a model
  that does not reason first.
- **Time, through the network and with no time limit.** Percentiles are nearest-rank, over the 147 answers of each model:

  | Model | First words, median | 90th percentile | Longest | Within 6 s | Whole answer, median |
  | --- | --- | --- | --- | --- | --- |
  | Grok 4.3 | 0.72 s | 0.86 s | 1.36 s | 147 of 147 | 1.2 s |
  | Grok 4.20 | 0.60 s | 0.74 s | 3.05 s | 147 of 147 | 0.9 s |
  | Grok 4.7 | 13.5 s | 22.2 s | 39.3 s | 13 of 147 | 13.7 s |

- **Quality, for the script:**

  | Model | Good | 95 % interval | Wrong | No invented number |
  | --- | --- | --- | --- | --- |
  | Grok 4.3 | 58 % | 46 to 70 | 1 % | 93 % |
  | Grok 4.20 | 50 % | 39 to 62 | 3 % | 84 % |

- **The rule, set before the measurement.** A model is fit for the in-race coach if at least 95 % of its answers start
  within 6 s and the script calls at least 80 % of them good. Both models pass on speed and fail on quality. **Neither is
  fit for the in-race coach today.**
- **Script only.** The two readers did not read these answers.
- **Not tested.** The direct xAI address, `https://api.x.ai/v1`, was not tested with an xAI key. The names differ there:
  `grok-4.3` for Grok 4.3, and for Grok 4.20 `grok-4.20-0309-reasoning` (alias `grok-4.20`) and a separate
  `grok-4.20-0309-non-reasoning` (alias `grok-4.20-non-reasoning`).
- **Cost.** The OpenRouter usage counter went from 1.12 to 1.33 USD, that is 0.21 USD for 296 requests: 0.105 USD for Grok
  4.3 and 0.104 USD for Grok 4.20, with 148 requests each, 147 for the measurement and 1 pilot. Nothing was reduced or
  skipped.

### Six other fast hosted models, two that meet the rule

Measured on 1 January 2027 through [OpenRouter](https://openrouter.ai), with no restriction on the provider that serves
each model. The answers files record the settings:
[Claude Haiku 5.5](../scripts/coach-eval/results/answers/claude-haiku-5.5-openrouter.json),
[GPT-6 Luna](../scripts/coach-eval/results/answers/gpt-6-luna-openrouter.json),
[Gemini 3.5 Flash-Lite](../scripts/coach-eval/results/answers/gemini-3.5-flash-lite-openrouter.json),
[Mistral 5 Flash](../scripts/coach-eval/results/answers/mistral-5-flash-openrouter.json),
[DeepSeek V4.1 Flash](../scripts/coach-eval/results/answers/deepseek-v4.1-flash-1214-openrouter.json) and
[Qwen4 35B-A3B](../scripts/coach-eval/results/answers/qwen4-35b-a3b-openrouter.json).

- **Same request as the Grok models and the local models**: the same path (`askLocal`), the app's prompt, temperature 0.3,
  seeds 1 to 3, at most 400 tokens, streamed, and none of the app's time limits. 147 answers per model.
- **Reasoning.** Each model got the lowest effort OpenRouter lists for it:

  | Model | Name on OpenRouter | `reasoning_effort` | Reasoning, for OpenRouter |
  | --- | --- | --- | --- |
  | Claude Haiku 5.5 | `anthropic/claude-haiku-5.5` | `none` | Not mandatory |
  | GPT-6 Luna | `openai/gpt-6-luna` | `none` | Not mandatory |
  | DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash-1214` | `none` | Not mandatory |
  | Qwen4 35B-A3B | `qwen/qwen4-35b-a3b` | `none` | Not mandatory |
  | Gemini 3.5 Flash-Lite | `google/gemini-3.5-flash-lite` | `minimal` | Mandatory |
  | Mistral 5 Flash | `mistralai/mistral-5-flash` | `low` | Mandatory |

  The answers files keep no count of reasoning tokens, so it is not proven directly that reasoning was off where "none" was
  sent. No answer held reasoning tags.
- **Time, through the network and with no time limit.** Percentiles are nearest-rank, over the answers that have visible
  text. "Within 6 s" counts out of all 147 answers, and an answer with no visible text does not count as within 6 s:

  | Model | First words, median | 90th percentile | 95th percentile | Longest | Within 6 s | Whole answer, median |
  | --- | --- | --- | --- | --- | --- | --- |
  | Qwen4 35B-A3B | 0.48 s | 0.81 s | 0.84 s | 1.84 s | 147 of 147 | 0.65 s |
  | DeepSeek V4.1 Flash | 0.49 s | 0.80 s | 0.89 s | 10.18 s | 146 of 147 | 0.76 s |
  | Claude Haiku 5.5 | 0.59 s | 0.67 s | 0.70 s | 1.10 s | 147 of 147 | 1.04 s |
  | GPT-6 Luna | 0.64 s | 0.88 s | 1.01 s | 1.41 s | 147 of 147 | 0.90 s |
  | Gemini 3.5 Flash-Lite | 0.69 s | 0.87 s | 0.97 s | 1.27 s | 147 of 147 | 0.87 s |
  | Mistral 5 Flash | 1.92 s | 2.79 s | 3.08 s | 3.70 s | 115 of 147 | 2.21 s |

- **Mistral 5 Flash, empty answers.** 32 of its 147 answers came back with no visible text, and the script grades them
  blocked. Why is not known: the answers file keeps no raw stream. They are saved with first words at 0 ms, so
  `compare.ts`, which counts them, gives a median of 1.8 s instead of 1.92 s.
- **Quality, for the script:**

  | Model | Good | 95 % interval | Clumsy | Wrong | Blocked | No invented number |
  | --- | --- | --- | --- | --- | --- | --- |
  | Gemini 3.5 Flash-Lite | 82 % | 73 to 90 | 3 % | 6 % | 2 % | 98 % |
  | GPT-6 Luna | 80 % | 71 to 88 | 13 % | 0 % | 3 % | 97 % |
  | Mistral 5 Flash | 75 % | 66 to 83 | 0 % | 0 % | 22 % | 100 % |
  | DeepSeek V4.1 Flash | 63 % | 52 to 74 | 31 % | 1 % | 5 % | 95 % |
  | Qwen4 35B-A3B | 59 % | 49 to 68 | 24 % | 2 % | 10 % | 90 % |
  | Claude Haiku 5.5 | 19 % | 12 to 28 | 70 % | 3 % | 5 % | 95 % |

  Claude Haiku 5.5 is mostly too long: only 35 % of its answers have at most 35 words.
- **The rule, the one set before the measurement of Grok 4.3 and Grok 4.20.** At least 95 % of the answers start within
  6 s, and the script calls at least 80 % of them good:

  | Model | Starts within 6 s | Good | Meets the rule |
  | --- | --- | --- | --- |
  | Gemini 3.5 Flash-Lite | 147 of 147 | 82 % | **Yes** |
  | GPT-6 Luna | 147 of 147 | 80 % | **Yes**, just at the bar |
  | Mistral 5 Flash | 115 of 147 (78 %) | 75 % | No, on both |
  | DeepSeek V4.1 Flash | 146 of 147 | 63 % | No, on quality |
  | Qwen4 35B-A3B | 147 of 147 | 59 % | No, on quality |
  | Claude Haiku 5.5 | 147 of 147 | 19 % | No, on quality |

  The intervals of the two models that meet it go below 80 %: with other situations, either could miss the bar.
- **Script only.** The two readers did not read these answers, and the script was
  [too kind](#what-this-taught-about-judging-a-model) to the local models. Meeting the rule is not proof that a model is
  good enough for a race.
- **Cost.** The OpenRouter usage counter went from 1.3277 to 1.4733 USD, that is 0.1456 USD: 0.0030 USD for a pilot of 18
  requests, 3 per model, and the rest for the 147 requests of each model. Mistral 5 Flash cost 0.0476 USD, Gemini 3.5
  Flash-Lite 0.0443, Claude Haiku 5.5 0.0221, GPT-6 Luna 0.0135, DeepSeek V4.1 Flash 0.0099 and Qwen4 35B-A3B 0.0053.

## What it does not prove

- **No person graded anything**, and no rider heard these answers in a race. One of the two passes had also seen the
  situations and their expected answers before.
- **Phi-4-mini was not read**, although the script puts it level with Qwen3.5 4B.
- **The three answers of a local model to a question are close to each other**: nearly all runs used the same seed, and 63
  to 95 % of the answers of a model are distinct. The intervals account for it, since they draw situations and not answers.
  Two models were asked everything again with three different seeds: from 46 to 48 % of good answers for Gemma 4 E2B,
  and from 25 to 29 % for Llama 3.2 3B.
- **One prompt for all.** Another wording could suit another model better.
- **Fourteen models and nine kinds of questions make many comparisons**: some gaps are luck.
- **Nine cloud models were measured, by the script only and through OpenRouter**: Grok 4.7, Grok 4.20, Grok 4.3, Claude
  Haiku 5.5, GPT-6 Luna, Gemini 3.5 Flash-Lite, Mistral 5 Flash, DeepSeek V4.1 Flash and Qwen4 35B-A3B. The default model
  of the server and the other cloud models were not measured, and nothing here speaks about them.
- **Meeting the rule for the script does not make Gemini 3.5 Flash-Lite or GPT-6 Luna safe in a race**: nobody has read
  their answers.
- **Grok 4.7's 97 % is not what a rider hears.** During a race the rider hears the computed answers. After it,
  Grok can comment on the race, but the 97 % were measured on in-race questions, not on debriefs. The direct xAI address
  was not tested with an xAI key.
- **Local speed was measured on six models only**, on a cloud machine that says little about a Mac or a gaming PC, and without a
  game beside it.
- **The suggested model was not tried in Ollama**, nor on a real computer: it was measured with llama.cpp.

## Do it again

With these commands, nothing leaves the computer and nothing is billed.

```sh
npx tsx scripts/coach-eval/compare.ts      # the tables of the script, from the saved answers
npx tsx scripts/coach-eval/reading.ts      # the tables of the readers

# another model, with a llama.cpp or LM Studio server
npx tsx scripts/coach-eval/run.ts --provider local --model my-model --url http://127.0.0.1:8080/v1 --runs 3 --out answers/my-model.json
npx tsx scripts/coach-eval/compare.ts answers/
```

These commands repeat the measurements of Grok 4.7, Grok 4.3 and Grok 4.20, in this order. They send the made-up
situations to OpenRouter and xAI, and **each run is billed to the key**. `--key-env` names the variable that holds the key: without it, `--provider local` sends none.

```sh
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model x-ai/grok-4.7 --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"low","provider":{"only":["xai"],"allow_fallbacks":false,"sort":"price"}}' --out answers/grok.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model x-ai/grok-4.3 --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"none","provider":{"only":["xai"],"allow_fallbacks":false,"sort":"price"}}' --out answers/grok-4.3.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model x-ai/grok-4.20 --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":null,"reasoning":{"enabled":false},"provider":{"only":["xai"],"allow_fallbacks":false,"sort":"price"}}' --out answers/grok-4.20.json
```

These repeat the measurements of Claude Haiku 5.5, GPT-6 Luna, Gemini 3.5 Flash-Lite, Mistral 5 Flash, DeepSeek V4.1 Flash
and Qwen4 35B-A3B, in this order. They send the made-up situations to OpenRouter and to the provider it chooses, and **each
run is billed to the key** too.

```sh
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model anthropic/claude-haiku-5.5 --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"none"}' --out answers/claude-haiku-5.5.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model openai/gpt-6-luna --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"none"}' --out answers/gpt-6-luna.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model google/gemini-3.5-flash-lite --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"minimal"}' --out answers/gemini-3.5-flash-lite.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model mistralai/mistral-5-flash --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"low"}' --out answers/mistral-5-flash.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model deepseek/deepseek-v4.1-flash-1214 --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"none"}' --out answers/deepseek-v4.1-flash-1214.json
OPENROUTER_API_KEY=<OpenRouter key> npx tsx scripts/coach-eval/run.ts --provider local --model qwen/qwen4-35b-a3b --url https://openrouter.ai/api/v1 --key-env OPENROUTER_API_KEY --runs 3 --no-warmup --label openrouter --extra-body '{"reasoning_effort":"none"}' --out answers/qwen4-35b-a3b.json
```

The [saved answers](../scripts/coach-eval/results) are in the repository. A change to the checks applies to all of them
without asking the models again.
