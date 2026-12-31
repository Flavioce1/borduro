# Third-party notices

Borduro is licensed under the [MIT License](LICENSE). It uses the third-party components below, under their own
licenses. Most are permissive. These ask for more, and none of them changes the license of Borduro's own code:

- FFmpeg in Electron, and three small files of the Windows installers, are under the LGPL; Eigen in sherpa-onnx is
  under the MPL-2.0. They are used unmodified, and their source code is linked below.
- The Supertonic 3 voice model, downloaded by the app, forbids some uses (OpenRAIL-M).
- Four files of Microsoft's C++ runtime, in the Windows installers, are not open source.

## Where the license texts are

The installed app carries them in its `licenses` folder. **Settings → Open-source licenses** opens it. By hand: on macOS,
right-click Borduro, choose Show Package Contents, then `Contents/Resources/licenses`; on Windows, `resources\licenses` in
the folder where Borduro is installed.

| File | Covers |
| --- | --- |
| `Borduro.txt` | Borduro itself |
| `THIRD_PARTY_NOTICES.txt` | This document |
| `packages.txt` | The npm packages and the copied components, with their exact versions |
| `electron.txt`, `chromium.html` | Electron, then Chromium, Node.js, FFmpeg and everything else Electron contains |
| `sherpa-onnx.txt` | sherpa-onnx and the libraries compiled into it |
| `onnxruntime.txt`, `onnxruntime-notices-pocket.txt`, `onnxruntime-notices-sherpa.txt` | The two copies of ONNX Runtime |
| `whisper.cpp.txt` | whisper.cpp and ggml |
| `supertonic-3.txt` | The Supertonic 3 voice model |

[`scripts/licenses.mjs`](scripts/licenses.mjs) writes this folder when the app is packaged. `npm run build` fails when a
package of the app has no license text, no row below, or another license than its row.

## Code included in this repository

| Component | Location | License |
| --- | --- | --- |
| [shadcn/ui](https://github.com/shadcn-ui/ui) components | `app/renderer/src/components/ui/` | MIT, see [its license](app/renderer/src/components/ui/LICENSE.md) |
| [AffectUI](https://www.affectui.com) components | `app/renderer/src/components/affectui/` | MIT, see [its license](app/renderer/src/components/affectui/LICENSE.md) |

## Packages built into the app

| Package | License |
| --- | --- |
| [`@fontsource-variable/archivo`](https://github.com/fontsource/font-files) ([Archivo](https://github.com/Omnibus-Type/Archivo) variable font) | OFL-1.1 |
| [`@huggingface/tokenizers`](https://github.com/huggingface/tokenizers.js) (cuts the text for Pocket TTS) | Apache-2.0 |
| [`@radix-ui/*`](https://github.com/radix-ui/primitives) (behavior of the interface controls) | MIT |
| [`class-variance-authority`](https://github.com/joe-bell/cva) | Apache-2.0 |
| [`clsx`](https://github.com/lukeed/clsx) | MIT |
| [`fit-file-parser`](https://github.com/jimmykane/fit-parser) | MIT |
| [`lucide-react`](https://github.com/lucide-icons/lucide) | ISC, and MIT for the icons that come from Feather |
| [`react`, `react-dom`, `scheduler`](https://github.com/facebook/react) | MIT |
| [`tailwind-merge`](https://github.com/dcastil/tailwind-merge) | MIT |
| [`tailwindcss`](https://github.com/tailwindlabs/tailwindcss) (base styles) | MIT |
| [`three`](https://github.com/mrdoob/three.js) (3D rendering of the home trainer) | MIT |

## Packages built into the Grok Build plugin

The server of the plugin, in `plugins/grok/`, is not part of the app. It is built with these packages; their license texts
are in `plugins/grok/server/LICENSES.txt`. `npm run build:grok-plugin` writes both files, and fails when this table is not
up to date.

| Package | License |
| --- | --- |
| [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) (connection with Grok Build) | MIT |
| [`ajv`](https://github.com/ajv-validator/ajv), [`ajv-formats`](https://github.com/ajv-validator/ajv-formats) (used by the SDK) | MIT |
| [`fast-deep-equal`](https://github.com/epoberezkin/fast-deep-equal), [`json-schema-traverse`](https://github.com/epoberezkin/json-schema-traverse) (used by ajv) | MIT |
| [`fast-uri`](https://github.com/fastify/fast-uri) (used by ajv) | BSD-3-Clause |
| [`fit-file-parser`](https://github.com/jimmykane/fit-parser) | MIT |
| [`zod`](https://github.com/colinhacks/zod) (checks the arguments of the tools) | MIT |
| [`zod-to-json-schema`](https://github.com/StefanTerdell/zod-to-json-schema) (used by the SDK) | ISC |

## Electron

The desktop app is built on [Electron](https://github.com/electron/electron) (MIT), which contains Chromium, Node.js and
many other projects under their own licenses. One of them, [FFmpeg](https://ffmpeg.org), is under the LGPL-2.1-or-later:
it is a separate library file (`ffmpeg.dll`, `libffmpeg.dylib`), which you may replace with your own build. Its
[source code](https://chromium.googlesource.com/chromium/third_party/ffmpeg) is published by Chromium, and the
[Electron releases](https://github.com/electron/electron/releases) say which Chromium each one uses. On Windows, Electron
also brings Microsoft's `d3dcompiler_47.dll`, unmodified.

## Native components

| Component | Use | License |
| --- | --- | --- |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (`sherpa-onnx-node` and its per-platform packages) | Runs the natural voice and the larger speech model on the computer | Apache-2.0 |
| Libraries compiled into sherpa-onnx: kaldi-native-fbank, kaldi_native_io, kaldifst, kaldi-decoder, kaldi-hmm-gmm, OpenFst, simple-sentencepiece, KISS FFT, hclust-cpp, utf8proc, JSON for Modern C++, node-addon-api | Part of sherpa-onnx | Apache-2.0, BSD or MIT, listed with their sources in [`licenses/sherpa-onnx.txt`](licenses/sherpa-onnx.txt) |
| [Eigen](https://gitlab.com/libeigen/eigen), compiled into sherpa-onnx, unmodified | Part of sherpa-onnx | MPL-2.0, [source code](licenses/sherpa-onnx.txt) |
| [Microsoft ONNX Runtime](https://github.com/microsoft/onnxruntime) (`onnxruntime-node` and `onnxruntime-common`, N-API binding and CPU library) | Runs Pocket TTS, in a separate process | MIT, with third-party notices |
| Microsoft ONNX Runtime, a newer version inside the sherpa-onnx packages | Runs the natural voice and the larger speech model | MIT, with third-party notices |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and its [ggml](https://github.com/ggml-org/ggml) library, built from source as `whisper-cli` at the version of [`scripts/whisper/version.mjs`](scripts/whisper/version.mjs) | Turns voice questions into text on the computer | MIT, Copyright (c) 2023-2026 The ggml authors. Its [YaRN](https://github.com/jquesnelle/yarn) code: MIT, Copyright (c) 2023 Jeffrey Quesnelle and Bowen Peng |
| [miniaudio](https://github.com/mackron/miniaudio) and [stb_vorbis](https://github.com/nothings/stb), compiled into `whisper-cli` | Read the recorded question | Public domain, or MIT-0 / MIT at the user's choice |

[`scripts/fetch-tts-runtime.mjs`](scripts/fetch-tts-runtime.mjs) copies sherpa-onnx and ONNX Runtime from the npm registry,
at the version and integrity recorded in `package-lock.json`. Version 2 of sherpa-onnx no longer includes espeak-ng
(GPL-3.0), and the voice Borduro uses does not need it.

## Only in the Windows installers

Four files of the Microsoft Visual C++ Runtime, unmodified, lie next to the ONNX Runtime of Pocket TTS, which needs them:
`msvcp140.dll`, `msvcp140_1.dll`, `vcruntime140.dll` and `vcruntime140_1.dll`. Copyright (c) Microsoft Corporation. They are
not under an open source license: they are "Distributable Code" of the
[Microsoft Visual Studio license terms](https://visualstudio.microsoft.com/license-terms/), which allow an application
to [ship them in its own folder](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files). They come
to you as a part of Borduro, for use with it, and those terms still apply to them.

The installer itself is made by [electron-builder](https://github.com/electron-userland/electron-builder) (MIT) with
[NSIS](https://nsis.sourceforge.io) (zlib license). Three files it carries, unmodified, are under the LGPL-2.1-or-later,
whose text is in `chromium.html` under "ffmpeg":

| File | Use | Source code |
| --- | --- | --- |
| StdUtils, Copyright (C) 2004-2018 LoRd_MuldeR | Part of the installer | [lordmulder/stdutils](https://github.com/lordmulder/stdutils) |
| Nsis7z, Copyright (c) 1999-2016 Igor Pavlov, Nik Medved, Marek Mizanin, Stuart Welch | Unpacks the app during the installation | [7-zip.org](https://www.7-zip.org) |
| `elevate.exe`, Copyright (C) 2007 Johannes Passing | Added by electron-builder, not used by Borduro | [jpassing/elevate](https://github.com/jpassing/elevate) |

## Original assets

The 3D home trainer (an aero road bike on a direct-drive trainer), its flat fallback drawing and the interface sounds
are original work made for Borduro and covered by the project's MIT License. The model is built in code
(`app/renderer/src/three/`) and the sounds are synthesized at runtime (`app/renderer/src/sfx/`): the repository
contains no third-party 3D model, texture, HDRI or audio file. The bike follows the general proportions of a modern
race bike and reproduces no manufacturer's design, name or logo.

## Downloaded at runtime

| Component | Use | License |
| --- | --- | --- |
| [Whisper model weights](https://huggingface.co/ggerganov/whisper.cpp) (`ggml-base-q5_1`, formerly `ggml-tiny`), converted from [OpenAI Whisper](https://github.com/openai/whisper) | Downloaded once, during setup or from Settings | MIT |
| [Parakeet Ultra](https://huggingface.co/moondream/parakeet-ultra) by Moondream, trained further from [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA, exported to ONNX and quantized to int8 for sherpa-onnx by csukuangfj ([pinned revision `4b0343ca`](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8/tree/4b0343cafa24552cee726dedd0c36d7aaf97d87d)) | Optional speech-to-text model for voice questions, downloaded from Settings and checked against the SHA-256 sums in `app/main/parakeet.ts` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Supertonic 3](https://github.com/supertone-inc/supertonic) (Supertone Inc.), code | Text-to-speech model behind the natural voice | MIT |
| [Supertonic 3 model weights](https://huggingface.co/Supertone/supertonic-3): int8 export for sherpa-onnx ([`csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11`](https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/tree/cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4), pinned revision `cca5a0e6`), and full-precision fp32 vocoder from [`Supertone/supertonic-3`](https://huggingface.co/Supertone/supertonic-3/tree/3cadd1ee6394adea1bd021217a0e650ede09a323) (pinned revision `3cadd1ee`) | The natural voice, downloaded when the rider accepts and checked against the SHA-256 sums in `app/shared/neuralVoice.ts` | [BigScience OpenRAIL-M](licenses/supertonic-3.txt), Copyright (c) 2026 Supertone Inc. |
| [Pocket TTS weights by Kyutai](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning), converted to ONNX and quantized to int8 by Vincweb. Pinned exports for [French, 84541283](https://huggingface.co/Vincweb/pocket-tts-french-onnx/tree/84541283b060685dbc7f9f9d8066f4b00235820c) and [English, c7cd567b](https://huggingface.co/Vincweb/pocket-tts-english-onnx/tree/c7cd567b25ddd2b7c1646256e9eb3ab50a342a27) | Graphs, text embeddings, tokenizer and manifest for the selected language | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Estelle](https://huggingface.co/kyutai/tts-voices/blob/1fc7395b7e012e2bbebfca14b942a4ef62ccc899/unmute-prod-website/developpeuse-3.wav) | French recording processed into a fixed voice state by Kyutai and exported by Vincweb | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [Alba MacKenna, casual recording](https://huggingface.co/kyutai/tts-voices/blob/main/alba-mackenna/casual.wav) | English recording by Alba MacKenna and its derived fixed voice state, preprocessed by Kyutai and exported by Vincweb | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

Borduro downloads the exported files unchanged and uses only these two preset Pocket voices.

The OpenRAIL-M license of the Supertonic weights is open and royalty-free, but not an OSI license: it carries
use-based restrictions (no use to break the law, harm minors, impersonate people without consent, give medical advice,
and so on; the full list is in Attachment A of the license). They apply to whoever uses the voice. The export of
`csukuangfj2` only shows the MIT license of the code; the license of the weights is Supertone's. The weights are fetched
by each user from Hugging Face, not redistributed by Borduro, and the coach uses them only to read its own advice aloud.
Anyone who prefers a strictly permissive setup can keep a system voice in Settings.

## External services

The coach server calls a hosted language model (Anthropic API) with the operator's own API key. It is used under
the provider's terms and is not part of this repository.

## Trademarks

Zwift, Wahoo, KICKR and other names are trademarks of their owners. They are used only to describe compatibility;
Borduro is not affiliated with or endorsed by them.
