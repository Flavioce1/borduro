# Hearing evaluation

How much of a spoken question reaches the coach: from the rider's voice to the intent and the numbers the parser finds.
[`scripts/question-eval`](../question-eval) scores the parser on typed questions; here the same questions are spoken.

Everything runs on this computer, in five steps that each read the files of the one before. The header of each script
says what it needs, where to get it and what it writes.

| Step | Script | What it does |
| --- | --- | --- |
| 1 | `speak.ts` | Synthetic voices (Supertonic 3 and Piper) read the questions, whole and cut by breaths |
| 2 | `clips.ts` | Adds breathing, a fan, a trainer and room echo, at a set level |
| 3 | `capture.ts` | Plays each clip to the app's own recorder in Electron, with Chromium's noise suppression |
| 4 | `transcribe.ts` | Transcribes the clips with one configuration of `configs.ts` |
| 5 | `score.ts` | Words wrong, questions understood, and what changed between two configurations |

`speed.ts` times the configurations on an idle computer. `<data>` is a folder outside the repository (about 10 GB): the
noises (ESC-50) and several voices are for non-commercial use only, so neither they nor the clips are published.

- `dev` clips read questions of [`questionExamples.json`](../../src/coach/questionExamples.json). The parser was written
  with these, so their "right" is far too high: use them only to compare two configurations.
- `heldout` clips read [`heldout.json`](../question-eval/heldout.json), with other voices and other noises. Score them
  once, when every choice is made, and never read their errors.

What it cannot tell: how a real rider on a real trainer is understood. The voices are synthetic and the noise is added.
