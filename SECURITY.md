# Security policy

## Supported versions

Borduro is in early development. Only the latest [release](https://github.com/Flavioce1/borduro/releases) and the latest
commit on `main` receive security fixes. The app does not update itself: a fix reaches you when you
[install the new version](docs/INSTALL.md#update).

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub:
<https://github.com/Flavioce1/borduro/security/advisories/new>

Include what you found, the steps to reproduce it, and its impact. You will get a first answer within 7 days.
Once a fix is released, you will be credited in the advisory unless you prefer otherwise.

How the app and the server are protected, and what is known to be left open: [docs/SECURITY.md](docs/SECURITY.md).

## Scope

In scope:

- the API server in `server/` (access tokens, quotas, fact validation);
- the desktop app in `app/` (preload bridge, inter-process messages, local storage of settings and tokens);
- leaks of personal data (ride files, audio, rider names) outside the user's computer;
- prompt injection that makes the coach state numbers that are not in the computed facts.

Out of scope: vulnerabilities in third-party services (the game, the model provider) and attacks that
need full control of the user's computer.

## Secrets

API keys belong in `server/.env`, which is ignored by Git. Never commit a key; if you did, revoke it immediately,
even if the commit was removed.
