# Third-party notices

Borduro is licensed under the [MIT License](LICENSE). It uses the third-party components below, under their own
licenses, all permissive and compatible with MIT. The full license texts ship with each package in `node_modules`, or at
the linked repositories.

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

## External services

The coach server calls a hosted language model (Anthropic API) with the operator's own API key. It is used under
the provider's terms and is not part of this repository.

## Trademarks

Zwift, Wahoo, KICKR and other names are trademarks of their owners. They are used only to describe compatibility;
Borduro is not affiliated with or endorsed by them.
