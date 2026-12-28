# Security principles

How Borduro is protected, where each rule lives in the code, and what is known to be left open. To report a
vulnerability, follow the [security policy](../SECURITY.md). The list of the data, and of what leaves the computer, is in
[LEGAL.md](LEGAL.md).

## What is worth protecting

- The rider's rides, heart rate, voice and history.
- Their keys: AI providers, the coach server, Strava.
- Their computer: Borduro reads files it did not write (rides, logs, backups) and downloads models.
- The model key and the quota of whoever hosts a server.
- The answer itself: a false figure in a race is a failure too.

## Where trust stops

```mermaid
flowchart LR
  F["Files, backups, downloads<br/>not trusted"] --> M["Main process<br/>files, keys, network"]
  B["Sensors, picture of the game<br/>not trusted"] --> W["Window<br/>sandboxed, no saved key"]
  W <-- "preload bridge" --> M
  M -- "bounded facts only" --> S["Coach server or<br/>the rider's own AI"]
  S -- "text, not trusted" --> G["Check against the facts"]
  G --> W
```

## The rules

| Rule | Where | Checked by |
| --- | --- | --- |
| Only computed facts are sent, each on an allow-list and within bounds | [`src/coach/request.ts`](../src/coach/request.ts) | [`requestBounds`](../tests/requestBounds.test.ts), [`coachContext`](../tests/coachContext.test.ts), [`fuzzRequests`](../tests/fuzzRequests.test.ts) |
| A free question loses addresses, long numbers and the names read around before it leaves | [`src/coach/free.ts`](../src/coach/free.ts) | [`coachContext`](../tests/coachContext.test.ts) |
| The words of a model are checked against the facts before they are shown or spoken | [`src/coach/guard.ts`](../src/coach/guard.ts) | [`guard`](../tests/guard.test.ts) |
| The window stays on the app's own page, and no other page gets the microphone or the sensors | [`app/main/windowGuard.ts`](../app/main/windowGuard.ts) | [`windowGuard`](../tests/windowGuard.test.ts), for the page and the microphone |
| The window never receives a saved key, only a mask | [`app/main/settingsStore.ts`](../app/main/settingsStore.ts) | [`securityAndClient`](../tests/securityAndClient.test.ts) |
| A key is encrypted by the system's keychain, and forgotten when its address leads to another host | [`app/main/settingsStore.ts`](../app/main/settingsStore.ts) | [`securityAndClient`](../tests/securityAndClient.test.ts) |
| A backup holds no key, token or address, and a damaged or foreign one changes nothing | [`app/main/backup.ts`](../app/main/backup.ts) | [`backup`](../tests/backup.test.ts) |
| A model Borduro downloads is installed only when it matches its pinned SHA-256; later, only its size is checked | [`app/main/voiceModel.ts`](../app/main/voiceModel.ts), [`app/main/whisper.ts`](../app/main/whisper.ts) | [`voiceModel`](../tests/voiceModel.test.ts), [`whisper`](../tests/whisper.test.ts) |
| A server open to the network refuses to start with a public or short token, except with the simulated model | [`server/config.ts`](../server/config.ts) | [`serverConfig`](../tests/serverConfig.test.ts) |
| The installed app cannot run as plain Node.js, nor take Node's options or debugger | [`electron-builder.yml`](../electron-builder.yml) | The CI, on the packaged app, for the first |
| The CI runs no install script of a package but Electron's, and keeps no GitHub token on disk | [`ci.yml`](../.github/workflows/ci.yml) | [`workflows`](../tests/workflows.test.ts), for the token |

## When you change something

- **A new fact for the model**: add it to the allow-list with its bounds, and to the list of [LEGAL.md](LEGAL.md).
- **A new file read**: it may be damaged, huge or made to harm. Bound its size, and add it to the `tests/fuzz*` tests.
- **A new thing kept about the rider**: decide whether the backup takes it, and make **Erase everything** remove it.
- **A new address contacted**: only after the rider's choice. The end-to-end test fails if the window contacts anyone by
  itself.
- **A new key**: it stays in the main process, encrypted, tied to its address.

## Left open, on purpose

- Without a system keychain, or when it fails, keys are kept in plain text in a file only the user can read (mode 600 on macOS).
- The macOS app is not signed with an Apple certificate: another program of the same user could inject code into it.
- The check of the model's words [has blind spots](AI-DESIGN.md#limitations).
- The hourly quota of the server lives in memory: a restart sets it back to zero.
- The base image of the server follows the fixes of Node.js 22, so it is not pinned by its hash.
