# Instructions for AI coding agents (Antigravity, Claude Code, Cursor, Codex ...)

This repo is **GN Mod Menu**: one Tampermonkey userscript, `gn-mod-menu.user.js`, for gangsternation.net.
Several agents work on it at the same time, so follow the session rules below. `HANDOFF.md` is the architecture and
history; `SESSIONS.md` is who is editing what.

## Every session, in this order
1. **Own folder.** Never edit in a folder another session uses. From the main clone run
   `node scripts/new-session.js <topic>`: it makes `..\wt-<topic>` on branch `claude/<topic>` from the latest `origin/main`.
   Open THAT folder in your editor.
2. **Check in.** In your folder run `node scripts/checkin.js` (read-only), then read `SESSIONS.md` and `HANDOFF.md`.
3. **Claim.** Add one row for your topic to `SESSIONS.md` before you edit. If another row overlaps your area, stop and ask the user.

## Editing
- `gn-mod-menu.user.js` is one big file with Windows (CRLF) line endings. Make small, targeted edits; never rewrite or reformat
  the whole file, and keep the line endings as they are.
- Do **not** change `// @version` by hand. `scripts/ship.js` sets it to origin/main's version + 1 when it pushes.
- Write or update a test in `tests/` for any logic you change. The tests pull functions out of the real script, so they cannot drift.

## Check, then ship
- `node --check gn-mod-menu.user.js` and `node tests/run-all.js` must pass.
- Land your work with `node scripts/ship.js -m "what changed"` (fetch, rebase, version, tests, push). Rehearse with `--dry-run`.
- Never force-push, and never push to `main` any other way. Docs-only changes also go through `ship.js`.

## Windows notes
- PowerShell here blocks `.ps1` scripts, so `npm` fails; use `npm.cmd`. The repo's own tools are plain `node` scripts.
- Browser-simulation tests need `jsdom` (`npm.cmd install` once in your folder).

## About the game code
- The game's API replies carry a top-level `state` (character, timers). The script reads cash and cooldowns from it instead of
  sending probe requests; keep it that way.
- The game's own client is archived in `resources/` (it can be older than the live site, so treat it as a hint, not the truth).
