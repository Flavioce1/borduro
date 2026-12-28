# Contributing to Borduro

Thanks for your interest. Bug reports, field-test results, documentation fixes and code are all welcome.

## Before you start

- Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Security problems go through [SECURITY.md](SECURITY.md), never through a public issue.

## Development setup

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run server:fake   # coach server with a simulated model
npm run dev           # desktop app
```

Node.js 22.15 or later is required. No API key is needed for development: choose **Borduro server** in **Settings → Coach
AI** (its address and token are already filled in), and the simulated model streams answers built from the facts. Use
**Try a demo** on the start screen if you have no sensors.

Voice questions need the `whisper-cli` binary that ships with the app. Build it once with `npm run whisper:build`
(needs CMake and a C++ compiler, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#3-local-speech-recognition-whispercpp));
on macOS, a Homebrew `whisper-cpp` is used instead when it is installed.

## Images of the documentation

The images in `docs/images` are taken from the built app with a made-up rider, so no personal data ends up in them:

```bash
npm run screenshots                       # build, then retake all the images but the film
node scripts/screenshots/run.mjs relief   # one set only: start, setup, dark, share, relief or plan
node scripts/screenshots/run.mjs film     # the film of the demo, in real time (5 minutes, needs ffmpeg)
```

The rides, the route log and the race journal are written to a temporary folder (see
[`scripts/screenshots`](scripts/screenshots)), with dates relative to today so that the profile never goes stale.
The committed images come from a 2x screen; on a 1x screen the window shots come out narrower. Without a graphics card,
the 3D trainer of `start` and `setup` becomes a flat drawing, unless the set is run by hand after a build:

```bash
SHOT_SET=start npx electron --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist scripts/screenshots/capture.cjs
```

Never use a screenshot of a real race: it shows other riders.

## Project principles

These rules keep the coach trustworthy. Pull requests that break them will be asked to change. What the product is for is in
[docs/PRODUCT.md](docs/PRODUCT.md), and the security rules, with the test of each, in [docs/SECURITY.md](docs/SECURITY.md).

1. **The code computes, the model phrases.** Every number in an answer must come from deterministic code. Never ask
   the language model to compute, estimate or invent a value.
2. **Facts only leave the computer.** Raw power series, FIT files, audio and names of other riders stay local.
   If you add a fact sent to the server, add it to the allow-list with bounds in `src/coach/request.ts` and test it.
3. **Do not guess missing data.** A stale, missing or out-of-range sensor value is reported as such, never interpolated.
4. **Test what you change.** Engine, coach and parsing code needs unit tests in `tests/`. `npm run test:coverage` shows the
   lines they miss, and fails when `src/` and `server/` fall under the thresholds of [vitest.config.ts](vitest.config.ts).
   The `tests/fuzz*.test.ts` files throw made-up and damaged inputs at them, the same ones every run: a failure gives
   the seed that replays it, and `FUZZ_RUNS=10 npx vitest run tests/fuzz --testTimeout 0` tries ten times more.
   What the rider reads and clicks is tested on the real screens in `tests/screens/`, over a fake main process and sensors.
5. **Real-world claims need a field test.** Anything about sensors or the game should say on which hardware it was
   checked (see [docs/FIELD-TESTS.md](docs/FIELD-TESTS.md)).

## Code style

- TypeScript in strict mode; `npm run typecheck` must pass.
- `npm run lint` must pass. Its rules are few, each with its reason in [eslint.config.mjs](eslint.config.mjs).
- Small, focused modules. Comments explain *why*, not *what*.
- The code and the documentation are in English. Every text of the interface also has its French in
  `app/shared/i18n/fr/`: `npm test` names the missing ones. The coach answers in both languages.
- The look follows [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request to one topic.
3. Run `npm run typecheck && npm run lint && npm test` before pushing; CI runs the same checks, the end-to-end test and
   a build on macOS and Windows.
4. Describe what changed, why, and how you tested it. Fill in the pull request template.

## License of contributions

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE),
the license of this project.
