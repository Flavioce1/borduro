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
| [`@fontsource/barlow`](https://github.com/fontsource/font-files) (Barlow font) | 5.3.0 | OFL-1.1 |
| [`@fontsource/barlow-condensed`](https://github.com/fontsource/font-files) (Barlow Condensed font) | 5.3.0 | OFL-1.1 |
| [`@radix-ui/react-*`](https://github.com/radix-ui/primitives) (collapsible, label, progress, separator, slot, switch, tabs, toggle, toggle-group) | 1.x–2.x | MIT |
| [`class-variance-authority`](https://github.com/joe-bell/cva) | 0.7.1 | Apache-2.0 |
| [`clsx`](https://github.com/lukeed/clsx) | 2.1.1 | MIT |
| [`fit-file-parser`](https://github.com/jimmykane/fit-parser) | 6.2.10 | MIT |
| [`lucide-react`](https://github.com/lucide-icons/lucide) | 1.85.0 | ISC |
| [`react`, `react-dom`](https://github.com/facebook/react) | 19.3.1 | MIT |
| [`tailwind-merge`](https://github.com/dcastil/tailwind-merge) | 3.7.2 | MIT |

The desktop app is built on [Electron](https://github.com/electron/electron) (MIT), which bundles Chromium and
Node.js under their own licenses.

## Optional components fetched at runtime

| Component | Use | License |
| --- | --- | --- |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | On-device speech-to-text | MIT |
| [Whisper model weights](https://huggingface.co/ggerganov/whisper.cpp) (`ggml-tiny`, `ggml-base`) | Downloaded on first use of voice input | MIT |

## External services

The coach server calls a hosted language model (Anthropic API) with the operator's own API key. It is used under
the provider's terms and is not part of this repository.

## Trademarks

Zwift, Wahoo, KICKR and other names are trademarks of their owners. They are used only to describe compatibility;
Borduro is not affiliated with or endorsed by them.
