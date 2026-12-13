# GN Mod Menu — handoff notes

Last updated for **v2.5.4** (2026-12-10).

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
| 2.4.5 | Geist font, timers persist across reload, no blind requests on restore. |
| 2.5.0 | **Events no longer scraped from the DOM.** Mini events are read from the game's alerts API (`unread_alerts` in `state` → `GET alerts?page=1`), drug surges also from `GET drugs/prices` (`price_trend === 'surge'`). The fetch hook now also feeds the game's own replies (incl. its 15s `GET state`) into `ingestState`. Event cards use the server's `created_at`; dedupe/window fixes; safe-deposit card shows even when Safe Cracker is off. |
| 2.5.1 | Font fix: Plus Jakarta Sans embedded in the script (FontFace API) instead of loading from Google Fonts, which the site CSP blocked. |
| 2.5.2 | Thin CSS pause icon; loot category checkboxes styled as switches; Slots retries "too many simultaneous requests"; non-event alert types no longer logged; legacy prison path stops bribe-spamming after "already left prison". |
| 2.5.3 | Prison loop fix: removed the poller's early-wake probe (GET crimes succeeds while imprisoned, so it always reported "free" and woke every module at once); once the server says there are no bribes, bribing is skipped for 10 min. NOTE: __gnPrison() and state-driven prison release (prison_until) do not exist in this version. |
| 2.5.4 | Auto-Loot no longer sends an empty `taken` list (server rejected it and the module switched itself off). When nothing fits above the chance floor it logs the skipped priority items with their chance cost and waits 60s. Open question: should priority items be allowed below the floor? |
| 2.6.0 | Garage Tracker can write a picture grid (car photos, names, quantities) to the profile instead of text. Needs the separate `gn-image-bridge.user.js` helper (Tampermonkey) because the car image host has no CORS headers. |
| 2.6.1 | Turning the Garage Tracker off removes the garage section (picture and text) from the profile. |
| 2.6.2 | A module that switched itself off after an error is saved as still ON, so a reload turns it back on (you switching it off yourself stays off; gambling bots still never auto-start). Scratch & Win no longer sleeps blindly until midnight: it reads `state.available_scratch` from every reply and wakes as soon as the count rises (level-up cards etc.), and after a reload it checks straight away instead of sitting out the saved countdown. |
| 2.7.2 | **Slots** resumes by itself after a reload (Roulette and Horses still never auto-start) and, on a "not enough money" error, withdraws about 20 bets from the bank (just one bet if the bank is short) and spins again; if the bank is empty it stops cleanly (status OFF). `isMoneyError` now also matches "do not / does not have enough". **Horses** remembers every race it bets on (localStorage `gn-hors-pending`), checks finished races about every 30s and, when one of its horses finished 1st, deposits the cash to the bank (retries once if the payout has not landed yet). Its 10-minute waits can now be interrupted by toggling it off. |
| 2.7.3 | `isMoneyError` also matches the game's "You need $X to complete this action, you currently have $Y." wording (the one Slots actually hit on first run, so its withdraw-from-bank recovery now fires). It deliberately does not match "You need 1 Prison Bribe, you currently have 0." |
| 2.9.2 | **Chat car colours**: the panel now shows only the two colour pickers, a one-line status ("N cars known, list updated ...") with a refresh button, and a folded "extra names" section. The full per-car list is gone. Every car name now comes from `vehicletheft/log` (names only, all other fields dropped) and is stored in its own key `gn-chat-veh-catalog` (no 300-name cap, refetched about weekly or on the refresh button). Your own list (`gn-chat-veh-rules`) keeps only extras the catalogue lacks (hand-added names, garage cars it has not seen). Matching uses one combined regex (longest name first) instead of one per name, so hundreds of names stay fast. |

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
- **Notifs tab / events:** `addEvtNotif(kind, icon, label, city, {ts})` is fed from server data, not the page:
  - **Alerts.** Mini events (drug surge, bullet restock, safe deposit) are server alerts. `ingestState` watches
    `state.unread_alerts`; when it rises, `_checkAlerts()` reads `GET alerts?page=1` (`data[]: {id, type, message, created_at, read_at}`),
    handles ids above `gn-alert-last-id` (localStorage) and classifies the text with `_EVT_RES`. Requires the in-game
    **Mini Event Alerts** setting. Unknown alert types are logged once as `[alerts] type "..." is not an event`.
    Console: `await __gnAlerts()` lists recent alerts as plain text with their `type`.
  - **Drug prices.** `_checkSurges()` reads `GET drugs/prices` every 5 min; `drugs[].locations[].price_trend === 'surge'`.
  - **Bullets.** The state poller's `GET bullets` stock check (unchanged).
  - The game's realtime socket (`wss://www.gangsternation.net/ws`, `{channel, type, data}`) carries chat, prison,
    slots, rps, horse races and properties only — no mini-event channel, so it isn't used for this.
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
- The UI font (Plus Jakarta Sans, variable) is embedded as base64 and registered with the `FontFace` API on `document.fonts` - no network request, so the site CSP cannot block it. `@font-face` inside the shadow root does not work, which is why it is registered on the document. Source files are in `_fonts/`.
- `vehicle_abandoned` handling is a guess: any non-empty value is treated as "abandoned". Not yet seen set in the wild.
  Scratch testing is paused until more cards are available. (Auto-pausing Scratch on an abandoned car was offered and declined.)
- Slots now sends a generated `socket_id`. If spins start being rejected, the server may want a real one.
- Cooldown pre-checks do not cover every module (Bullets and Scratch rely on their own waits).
- Bonus scratch-card loop does not yet retry "too many simultaneous requests".
- Idea not built: collapsible sections on the Crime tab to shorten it.
- v2.5.0 not yet confirmed in a browser. Unknowns: the exact alert `type` strings for mini events (the text regexes do
  the matching until they're known; once seen in the log, matching on `type` would be stricter), and whether
  `GET alerts` marks alerts read server-side (the game's own client zeroes its badge after the same call).

## Working on it (maintainer's PC)
- Clone: `C:\Users\Fiber\Claude\my-project` (remote `tornfiber/gnmodmenu`, branch `main`). Git identity is set per-repo, not globally.
- Workflow: edit → `node --check` → bump `@version` → commit → push → Tampermonkey picks it up. To roll back: `git revert <sha>` and push.

## Working with several sessions

Read **SESSIONS.md** first (or run `node scripts/checkin.js`). Each session works in its own git worktree (`node scripts/new-session.js <topic>`), tests are in `tests/` (`node tests/run-all.js`), and `node scripts/ship.js` rebases, bumps the version, tests and pushes.
