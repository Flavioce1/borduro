# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Open-source release under the GNU AGPL v3.0: contributing guide, code of conduct, security policy,
  citation metadata, third-party notices, issue and pull request templates, Dependabot.
- English README and AI design document ([docs/AI-DESIGN.md](docs/AI-DESIGN.md)).
- Borduro interface: profile and race journal screens, floating race window, light and dark themes.
- Peloton mode: group clustering, bridge-or-stay and rival assessment.
- Voice questions transcribed on device with whisper.cpp; spoken answers.
- Server: Stripe subscriptions, hourly quotas, streamed answers (SSE), Dockerfile.
- Packaging for macOS and Windows with electron-builder; CI on both systems.

### Fixed

- Live race: Bluetooth power samples were discarded after a fallback sample used a different clock,
  which froze the W′ reserve at 100 % and left the 30 s average empty.
- Live race: recalibrating the remaining distance relied on a stale game file and showed no distance.

## [0.1.0] - 2026-11-30

### Added

- First working version: Bluetooth sensors, power profile from FIT files, critical power and W′ balance,
  attack decisions, coach server with fact validation, replay mode, phase 0 sensor bench.
