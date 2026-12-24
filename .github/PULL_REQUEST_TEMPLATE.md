## What and why

<!-- What does this change, and which problem does it solve? Link the issue if there is one. -->

## How it was tested

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm test`
- [ ] Manual or field test (describe the hardware and what you checked):

## Checklist

- [ ] Every number shown or spoken comes from deterministic code, not from the language model.
- [ ] No raw ride data, audio or rider names are sent outside the user's computer.
- [ ] New facts sent to the server are allow-listed with bounds in `src/coach/request.ts`.
- [ ] Documentation and `CHANGELOG.md` are updated if needed.
