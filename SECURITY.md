# Security policy

## Supported versions

Borduro is in early development. Only the latest commit on `main` receives security fixes.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub:
<https://github.com/Flavioce1/coach-course/security/advisories/new>

Include what you found, the steps to reproduce it, and its impact. You will get a first answer within 7 days.
Once a fix is released, you will be credited in the advisory unless you prefer otherwise.

## Scope

In scope:

- the API server in `server/` (authentication, subscription checks, quotas, Stripe webhooks, fact validation);
- the desktop app in `app/` (preload bridge, inter-process messages, local storage of settings and tokens);
- leaks of personal data (ride files, audio, rider names) outside the user's computer;
- prompt injection that makes the coach state numbers that are not in the computed facts.

Out of scope: vulnerabilities in third-party services (the game, the model provider, Stripe) and attacks that
need full control of the user's computer.

## Secrets

API keys belong in `server/.env`, which is ignored by Git. Never commit a key; if you did, revoke it immediately,
even if the commit was removed.
