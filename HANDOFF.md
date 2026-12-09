# GN Mod Menu — handoff notes

Last updated for **v2.4.4** (2026-12-08).

## What this is
`gn-mod-menu.user.js` is a Tampermonkey userscript for gangsternation.net. It injects a floating glass panel
(shadow DOM, press `` ` `` to hide/show) with toggleable automation modules. All real work is in this one file (~4,200 lines).

- **Install / update:** Tampermonkey reads `@updateURL` / `@downloadURL` pointing at the raw file on `main`. Bump `// @version`
  on every change or Tampermonkey will not update.
- Other files (`server.py`, `safe_cracker.py`, `safe_cracker_browser.js`, `bookmarklet.html`, `resources/`, `app/`) are older
  Replit-era leftovers and a copy of the game's own client bundle (`resources/.../index-*.js`), which is useful for checking
  how the real client calls the API. `ui-theme/` is a reference copy of the v2.4.0 theme pieces (already applied to the script).

## Version history (what changed and why)
| Version | Change |
|---|---|
| 2.2.x | Glass restyle, body max-height / scroll. |
| 2.3.x | Network errors now retry every 5s instead of killing modules (`_doFetch`). Cooldown pre-checks added to Bomb and Prison (`preflight`). Scratch: withdraws cash from the bank when a card needs it, retries "too many simultaneous requests", logs the real prize (`prize_name`) and flags abandoned vehicles (`vehicle_abandoned`). |
| 2.4.0 | Madium black-glass UI (Inter + JetBrains Mono loaded from Google Fonts, pill tabs). New **Notifs** tab (cash, prison status, 12h event window, live cooldown board from server timers, event cards, optional desktop alerts). Old floating events box removed. |
| 2.4.1 | Slots bet dropdown was never filled (stuck on "loading…"). Now loaded from `GET slots` → `payload.valid_amounts`. |
| 2.4.2 | Slots no longer opens its own websocket (it always timed out, cost ~6s per start). Uses a generated `socket_id`. |
| 2.4.3 | Settings persistence (`gn-mod-settings` in localStorage): toggles, dropdowns, fields, loot categories, theft mode, open tab. Saved modules resume on load, staggered 1.2s apart. |
| 2.4.4 | Gambling bots (Slots, Roulette, Horses) are remembered but never auto-start. |

## How the script is built (key ideas)
- **Everything lives inside `__gnBoot`.** Re-running the script tears down the previous instance (`window.__gnModTeardown`).
- **One request queue** (`apiRequest`) serialises all API calls (400ms gap) and freezes during a prison hold (`_inPrisonHold`).
  `rawGet` / `rawPost` bypass it for the state poller and the bribe attempt.
- **Server state is read passively.** Every reply carries `state.character.money` and `state.timers`; `_cash` / `_timers` are
  filled from them. `preflight(name, ...)` waits out a known cooldown *before* sending, avoiding "wait N seconds" errors.
  Run `__gnTimers()` in the console to see timer names and seconds left.
- **Modules** are `run*()` async loops started by `wire(toggle, status, key, fn)`. Pattern: preflight → request → handle
  cooldown (`parseWait`) / prison (`waitOutPrison`) / retryable errors (`isRetryableError`) → loop.
- **Wake tokens** (`addWake` / `fireWake`) let the 30s state poller end a wait early (prison release, bullet restock).
- **Notifs tab / events:** `addEvtNotif(kind, icon, label, city)` is called by DOM observers (drug surge, bullet restock, safe deposit).
- **Settings:** `saveSettings` (on change + every 3s), `restoreSettings` (on boot). `_NO_AUTOSTART` lists modules never resumed.
  Dropdowns that fill late (`slot-amount`, `rob-tier`) get a temporary option so the saved value can be selected.

## Pitfalls we hit (avoid repeating)
- The CSS lives inside a JS template literal. **Never put `</style>`, a backtick or `${` inside the CSS** (a `</style>` in a
  comment once dumped the whole panel as raw text).
- A stray `}` once broke the whole script. **Always run `node --check gn-mod-menu.user.js` before committing.**
- The working copy on Windows is CRLF; any scripted edit must preserve line endings.
- Many requests at once cause "too many simultaneous requests" — that is why resume is staggered and why modules retry after 10s.

## Known gaps / unverified
- v2.4.0–2.4.4 were syntax-checked but **not confirmed in a browser** after release. If the panel misbehaves, check the F12 Console first.
- Google Fonts may be blocked by the site's CSP; the UI then falls back to Segoe UI / system font (harmless).
- `vehicle_abandoned` handling is a guess: any non-empty value is treated as "abandoned". Not yet seen set in the wild.
  Scratch testing is paused until more cards are available. (Auto-pausing Scratch on an abandoned car was offered and declined.)
- Slots now sends a generated `socket_id`. If spins start being rejected, the server may want a real one.
- Cooldown pre-checks do not cover every module (Bullets and Scratch rely on their own waits).
- Bonus scratch-card loop does not yet retry "too many simultaneous requests".
- Idea not built: collapsible sections on the Crime tab to shorten it.

## Working on it (maintainer's PC)
- Clone: `C:\Users\Fiber\Claude\my-project` (remote `tornfiber/gnmodmenu`, branch `main`). Git identity is set per-repo, not globally.
- Workflow: edit → `node --check` → bump `@version` → commit → push → Tampermonkey picks it up. To roll back: `git revert <sha>` and push.
