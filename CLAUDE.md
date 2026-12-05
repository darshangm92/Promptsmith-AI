# PromptSmith AI: notes for coding agents

Chrome MV3 side-panel extension that forges rough prompts into precision prompts with the LYRA v3
method, calling the user's own LLM provider keys from the service worker.

## Sources of truth
- `Build_Spec.md`: 1.0 behaviour (C2 stack, C13 UI, C15 security, C16 pitfalls).
- `docs/v1.1-improvements.md`: all new work (releases A to F, requirement IDs).
- `PROGRESS.md`: current release, decisions, next action. Update it at the end of every session.
- These three files and the release reports (`docs/release-*`) are local only and git-ignored. Read
  them from disk; never commit them or link to them from tracked files.

## Layout
- `background/`: service worker, key storage, jobs, LLM adapters, Lyra prompt (`prompts/lyra.js`).
- `shared/`: pure modules (no `chrome.*` at import), used by panel, worker and tests.
- `sidepanel/`: panel HTML, CSS and ES modules. Renders only; logic lives in `shared/`.
- `tests/*.test.mjs`: `node:test` unit tests. `tools/`: icons and User Guide scripts.

## Commands
- `npm test`: unit tests (`node --test "tests/*.test.mjs"`).
- `npm run icons`: regenerate PNG icons.
- `npm run e2e`: browser tests, once QA-01 (Release D) exists.

## Hard rules
1. No build step, no runtime dependencies, plain ES modules (C2). Load unpacked must work as-is.
2. C15 security and C16 pitfalls apply to every change. On a conflict, stop and ask.
3. Never `innerHTML` with model, page or user text. Use `el()` from `sidepanel/ui.js`.
4. No telemetry, remote code or web fonts. A new network call needs a recorded decision.
5. Check whether an item already exists before building it; report "already built" with file and line.
6. Put the requirement ID (HLT-, FRG-, LIB-, AGT-, QA-, ENT-) in a comment on the implementing
   function and in test names.
7. Pure logic (analyzer, placeholders, diff, templates, cost) goes in `shared/` with unit tests.
8. `shared/placeholders.js` is the only place that parses `[bracket]` placeholders in the Forge box.
9. Accessibility: keyboard reachable, visible focus, accessible names, colour never the only
   signal, AA contrast in both themes, usable at 300 px, `prefers-reduced-motion` respected.
10. No em-dashes in UI copy or docs. Do not change the LYRA prompt without a recorded decision.
11. End of a release: tests pass, README and guide text updated, PROGRESS.md updated,
    `docs/release-<letter>-report.md` written, then stop for review.
