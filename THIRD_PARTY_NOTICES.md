# Third-party notices

Borduro is licensed under the [MIT License](LICENSE). It uses the third-party components below, under their own
licenses, all permissive and compatible with MIT, with one exception noted below: the weights of the natural voice,
which are downloaded at runtime and never stored in this repository. The full license texts ship with each package
in `node_modules`, or at the linked repositories.

## Code included in this repository

| Component | Location | License |
| --- | --- | --- |
| [shadcn/ui](https://github.com/shadcn-ui/ui) components | `app/renderer/src/components/ui/` | MIT |
| AffectUI components | `app/renderer/src/components/affectui/` | MIT, see [its license](app/renderer/src/components/affectui/LICENSE.md) |

## Runtime dependencies

| Package | Version | License |
| --- | --- | --- |
| [`@fontsource-variable/archivo`](https://github.com/fontsource/font-files) ([Archivo](https://github.com/Omnibus-Type/Archivo) variable font) | 5.3.1 | OFL-1.1 |
| [`@radix-ui/react-*`](https://github.com/radix-ui/primitives) (collapsible, label, progress, separator, slot, switch, tabs, toggle, toggle-group) | 1.x–2.x | MIT |
| [`class-variance-authority`](https://github.com/joe-bell/cva) | 0.7.1 | Apache-2.0 |
| [`clsx`](https://github.com/lukeed/clsx) | 2.1.1 | MIT |
| [`fit-file-parser`](https://github.com/jimmykane/fit-parser) | 6.2.10 | MIT |
| [`lucide-react`](https://github.com/lucide-icons/lucide) | 1.85.0 | ISC |
| [`react`, `react-dom`](https://github.com/facebook/react) | 19.3.1 | MIT |
| [`tailwind-merge`](https://github.com/dcastil/tailwind-merge) | 3.7.2 | MIT |
| [`three`](https://github.com/mrdoob/three.js) (3D rendering of the home trainer) | 0.187.0 | MIT |

The desktop app is built on [Electron](https://github.com/electron/electron) (MIT), which bundles Chromium and
Node.js under their own licenses.

## Native components shipped with the app

| Component | Use | License |
| --- | --- | --- |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (`sherpa-onnx-node` 2.0.3 and its per-platform packages) | Runs the natural voice on the computer | Apache-2.0 |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) (bundled in the sherpa-onnx packages) | Neural network runtime for the natural voice | MIT |

These are copied into the installers by `scripts/fetch-tts-runtime.mjs` from the npm registry, at the version and
integrity recorded in `package-lock.json`. Version 2 of sherpa-onnx no longer includes espeak-ng (GPL-3.0), and the
voice Borduro uses does not need it.

## Original assets

The 3D home trainer (an aero road bike on a direct-drive trainer), its flat fallback drawing and the interface sounds
are original work made for Borduro and covered by the project's MIT License. The model is built in code
(`app/renderer/src/three/`) and the sounds are synthesized at runtime (`app/renderer/src/sfx/`): the repository
contains no third-party 3D model, texture, HDRI or audio file. The bike follows the general proportions of a modern
race bike and reproduces no manufacturer's design, name or logo.

## Binary shipped with the installers

The `whisper-cli` program inside the app (`<resources>/whisper/`) is built from source by
[`scripts/whisper/build.mjs`](scripts/whisper/build.mjs) and is not stored in this repository. Its licence text ships
next to it as `LICENSE-whisper.cpp.txt`.

| Component | Version | Use | License |
| --- | --- | --- | --- |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp), with the [ggml](https://github.com/ggml-org/ggml) library it includes | v1.9.6 | On-device speech-to-text | MIT, Copyright (c) 2023-2026 The ggml authors |
| [miniaudio](https://github.com/mackron/miniaudio) and [stb_vorbis](https://github.com/nothings/stb), compiled into `whisper-cli` to read audio files | as included in whisper.cpp v1.9.6 | WAV decoding | Public domain, or MIT-0 / MIT at the user's choice |

## Downloaded at runtime

| Component | Use | License |
| --- | --- | --- |
| [Whisper model weights](https://huggingface.co/ggerganov/whisper.cpp) (`ggml-base-q5_1`, formerly `ggml-tiny`), converted from [OpenAI Whisper](https://github.com/openai/whisper) | Downloaded once, during setup or from Settings | MIT |
| [Supertonic 3](https://github.com/supertone-inc/supertonic) (Supertone Inc.), code | Text-to-speech model behind the natural voice | MIT |
| [Supertonic 3 model weights](https://huggingface.co/Supertone/supertonic-3): int8 export for sherpa-onnx ([`csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11`](https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11), pinned revision), and full-precision fp32 vocoder from [`Supertone/supertonic-3`](https://huggingface.co/Supertone/supertonic-3/tree/3cadd1ee6394adea1bd021217a0e650ede09a323) (pinned revision `3cadd1ee`) | Downloaded on first use of the natural voice, checked against SHA-256 sums in `app/shared/neuralVoice.ts` | [BigScience OpenRAIL-M](https://www.licenses.ai/ai-licenses) |

The OpenRAIL-M license of the voice weights is open and royalty-free, but not an OSI license: it carries
use-based restrictions (no use to break the law, harm minors, impersonate people without consent, and so on). The
weights are fetched by each user from Hugging Face, not redistributed by Borduro, and the coach uses them only to
read its own advice aloud. Anyone who prefers a strictly permissive setup can keep a system voice in Settings.

## External services

The coach server calls a hosted language model (Anthropic API) with the operator's own API key. It is used under
the provider's terms and is not part of this repository.

## Trademarks

Zwift, Wahoo, KICKR and other names are trademarks of their owners. They are used only to describe compatibility;
Borduro is not affiliated with or endorsed by them.
