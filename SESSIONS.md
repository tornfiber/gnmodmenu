# Sessions

Several Claude sessions work on this repo. This file is how they avoid stepping on each other.
**Read it at the start of a session (`node scripts/checkin.js` prints it), and add or update your row before you edit.**

## Rules

1. **One folder per session.** Never edit in a folder another session is using. Make your own:
   `node scripts/new-session.js <topic>` creates `..\wt-<topic>` on branch `claude/<topic>` from the latest `origin/main`.
2. **Check in first.** `node scripts/checkin.js` fetches and shows branch state, versions, recent commits, worktrees and this file. Then read `HANDOFF.md`.
3. **Don't pick the version yourself.** `scripts/ship.js` sets `// @version` to origin/main's version + 1 at push time, so two sessions can't both ship the same number.
4. **Claim before you edit.** One row per topic below. Name the feature or the area of `gn-mod-menu.user.js` you are changing. If a row overlaps your work, ask the user before starting.
5. **Tests live in `tests/`.** `node tests/run-all.js` runs them all (plus a syntax check of the script). `ship.js` runs them before every push.
6. **Ship with one command:** `node scripts/ship.js -m "what changed"` (fetch, rebase, version, tests, push). Use `--dry-run` to rehearse. It never force-pushes.
7. **Clean up after shipping:** `git worktree remove ..\wt-<topic>` and `git branch -d claude/<topic>`, then set the row to done or delete it.

## Claims

| Topic | Branch / folder | Status | Notes |
|---|---|---|---|
| Session tooling (this file, `scripts/`, `tests/`) | `claude/session-tooling` / `wt-tooling` | shipped | no change to the userscript |
| Garage Tracker: Bugatti missing from profile | `claude/garage-bugatti` / `wt-bugatti` | shipped in 2.11.1 | folder can be removed once the fix is confirmed in-game |
| Armed Robbery weapon + mask picker, Black Market refactor | â€” | dropped | user said to drop this; uncommitted draft was discarded, nothing pushed |
| Garage picture: gold neon look (Brittany Signature text, gold outlines, flicker) + Bleppy's Dealership banner | `claude/neon-garage` / `wt-neon-garage` | shipped | `renderGarageImage` and helpers only; flicker = animated PNG, switch off with `GT_GRID.FLICKER` / `NEON` |
| Garage picture: turn off flicker, outline-only glow (names plain white), confirm banner text | `claude/garage-glow-tweaks` / `wt-garage-glow-tweaks` | in progress | follow-up to neon-garage; `renderGarageImage`/`GT_GRID`/`NEON` only |
| Garage profile heading: banner picture instead of the text heading ("Upload banner" button in the Garage Tracker card) | `claude/garage-banner` / `wt-garage-banner` | in progress | Garage Tracker card markup, `GARAGE_BLOCK_START` helpers, `uploadGarageImage`; flicker question (APNG vs what the host keeps) |
| Garage picture: remove the 3.5 MB size fallbacks (cap set to 10 GB) | `claude/upload-limit` / `wt-upload-limit` | shipped | two constants + one log message inside `renderGarageImage`; user OK'd overlapping with garage-glow-tweaks / garage-banner |
| Garage: file Millis cars by undamaged value (a damaged Bugatti fell under $1M and was sorted into Vinny) | `claude/millis-damage` / `wt-millis-damage` | shipped | classification only: new helpers next to `millisMultiplier`, used by `garageSections`, `buildGarageBlock`, `auctionPriceFor`/`auctionPlan`. The GIF/APNG picture work (`wt-gif-cards`, `wt-apng-flicker`) is not touched |
| Garage picture: flicker as an animated GIF, and only 20 random cards blink, one at a time, each as a small frame (the whole-picture blink lagged) | `claude/gif-cards` / `wt-gif-cards` | shipped | `gtGif*` helpers, `gtFlickerPlan`, the flicker block at the end of `renderGarageImage`, `GT_GRID.FLICKER_CARDS` / `FLICKER_GAP` / `FLICKER_START`. The abandoned `wt-apng-flicker` attempt was removed |
| Garage picture: flicker blinks 20 random cards 5 at a time (about 22 frames instead of ~98, the 98-frame GIF got an HTTP 500); banner as a flickering GIF | `claude/flicker-groups` / `wt-flicker-groups` | shipped | `gtFlickerPlan`, `grab` and `GT_GRID.FLICKER_*` only (follow-up to gif-cards); adds `images/bleppys-dealership-banner.gif`. `garage-glow-tweaks` and `garage-banner` rows above are shipped (2780e2a, c2bf4e0) but still say in progress |
| Garage picture: if the server refuses the flickering GIF (HTTP 500), upload a still picture instead of the text list | `claude/upload-fallback` / `wt-upload-fallback` | shipped | `buildGarageImageBlock` (+ an `opt.animate` argument on `renderGarageImage`) only; `tests/garage-fallback.js` |
| Garage picture: only 10 random cards flicker, 2-3 at a time | `claude/flicker-10` / `wt-flicker-10` | shipped | `gtFlickerPlan` (group size can be `[min, max]`) and `GT_GRID.FLICKER_CARDS` / `FLICKER_GROUP` / `FLICKER_REACH` only |
| Garage picture: paged GIF - each category shows 6x3 cards, all categories slide to the next page together every 2 s | `claude/paged-gif` / `wt-paged-gif` | shipped | `GT_GRID.PAGE_*`, `gtGifSeq`, `gtPagePlan`/`gtPageSteps` and `renderGarageImage` (split into `drawState`); `tests/garage-paged.js`. The blink flicker only runs when no category needs a second page |
| Garage picture: paged GIF page size is 3 across x 6 down (was 6 x 3) | claude/paged-gif / wt-paged-gif | shipped | two constants, GT_GRID.PAGE_COLS / PAGE_ROWS |
| Garage picture: paged GIF holds each page 4 s instead of 2 s | claude/paged-hold / wt-paged-hold | shipped | one constant, GT_GRID.PAGE_HOLD |
| Garage picture: GIF encoding no longer freezes the page (encoder runs in ~10 ms slices) | claude/gif-lag / wt-gif-lag | shipped | gtGif* helpers become generators with sync wrappers, callers in enderGarageImage use gtDrainAsync; 	ests/garage-paged.js |
| Floating alert popups: every new game alert pops up in the top-left corner and stays until dismissed (the mod's alert check is what marks alerts read on the game's side, so the popups keep them visible) | `claude/alert-popups-ship` / `wt-alert-popups-ship` | shipped | a new popup section just above `_checkAlerts`, one line inside `_checkAlerts`, a switch in the Notifications tab, `tests/alert-popups.js`. NOTE: `wt-alert-popups` exists with no changes and no claim (created 12:04); the user asked me directly, so that session should stand down |
| Auto-buy mods: spends Mod Coins in the Mod Coin store (Missions tab card with preview) | claude/mod-coins / wt-mod-coins | shipped | new module section just above the garage picture code, card after Auction all cars, stop flag / saved-settings lists; 	ests/mod-coins.js |
| Auto-buy mods: never buy the Exhaust Flamethrower | claude/mod-skip / wt-mod-skip | shipped | MODS_NEVER list in modsParseStore, 	ests/mod-coins.js |
| Auto-buy mods: also shops in the Hustle Coin and Money stores; items picked with tick boxes (all/none buttons) instead of text boxes | claude/mod-stores / wt-mod-stores | shipped | the Auto-buy mods module and its card only; 	ests/mod-coins.js |
| Add `AGENTS.md`; Armed Robbery `mask_id` fix; Auto-buy mods `blackmarket/store` endpoint fix | `claude/armed-mods-agents` / `wt-armed-mods-agents` | shipped | `AGENTS.md`, `runRobbery` (`pickRobMask`), `modsLoad` (`blackmarket/store?id=`), `tests/armed-mask.js`, `tests/mod-coins.js` |
| Garage Tracker: toggle to also track cars in the family garage (`GET family/vehicles`) | `claude/family-garage` / `wt-family-garage` | shipped | `#gtrk-fam` toggle in Garage Tracker card, `fetchTrackerVehicles`, `runGarageTracker`, `gtrkPrev`, `tests/family-garage.js` |
| Chat car colours: sync owned cars with family garage toggle (`gtrkFam`) and Garage Tracker polls | `claude/chat-fam-sync` / `wt-chat-fam-sync` | shipped | `cvUpdateOwnedFromVehicles`, `cvRefreshGarage`, `runGarageTracker`, `gtrkFam` change listener, `tests/family-garage.js` |
| Garage picture: trim a few cars (Vinny first) when animated GIF exceeds ~9.8 MB / HTTP 413 | `claude/gif-size-trim` / `wt-gif-size-trim` | shipped | `renderGarageImage` `opt.maxCards` + `drawn`, `buildGarageImageBlock` trim loop, `tests/gif-size-trim.js` |
| Property Auto-Takeover: check every 15s when strength hits 0 and takeover immediately when available | `claude/property-takeover` / `wt-property-takeover` | shipped | `#take-tog`/`#take-prop` in Market tab, `runTakeover`, `tests/property-takeover.js` |
| Bomb Defusal: expand clue parser (either/or, last, is not) and pick highest-probability next wire | `claude/bomb-solver` / `wt-bomb-solver` | shipped | `parseClues`, `solveBomb`, `pickNextBombWire`, `runBomb`, `tests/bomb-solver.js` |
| Client-side B&W site theme + hide Gangster Nation logo | `claude/bw-site-theme` / `wt-bw-site-theme` | shipped | `#gn-bw-site-style` injected on `#app` + `img.logo` hidden, removed on teardown, `tests/bw-site-theme.js` |
| Client-side B&W site restyle (clean dark glass surfaces, no grayscale filter, keep fonts & special colors) | `claude/bw-site-restyle` / `wt-bw-site-restyle` | shipped | `#gn-bw-site-style` CSS rules, `tests/bw-site-theme.js` |
| Site background: undo card/logo overrides and turn blue background black | `claude/bw-bg-only` / `wt-bw-bg-only` | shipped | `#gn-bw-site-style` background-only rule, `tests/bw-site-theme.js` |
| Site background: turn blue torn-paper background image black via `background-blend-mode: luminosity` | `claude/bw-torn-bg` / `wt-bw-torn-bg` | shipped | `#gn-bw-site-style`, `tests/bw-site-theme.js` |
| Site background: include `.game-container, .game` in `#gn-bw-site-style` | `claude/bw-game-container` / `wt-bw-game-container` | shipped | `#gn-bw-site-style`, `tests/bw-site-theme.js` |
| Site background: add `#bw-bg-tog` switch and `.desktop-menu--root` sidebar selector | `claude/bw-bg-toggle` / `wt-bw-bg-toggle` | shipped | `#bw-bg-tog` in General tab, `.desktop-menu--root`, `tests/bw-site-theme.js` |
| Site background: gray sidebar, image-only luminosity blend, replace logo | `claude/bw-bg-polish` / `wt-bw-bg-polish` | shipped | `#gn-bw-site-style`, `#gn-bw-logo`, `tests/bw-site-theme.js` |
| Site background: remove `#gn-bw-logo` and force `#262626` on `.desktop-menu--root` | `claude/bw-bg-fix` / `wt-bw-bg-fix` | shipped | `#gn-bw-site-style`, `tests/bw-site-theme.js` |
| Site background: remove `.game` so inner `.page-inner` is not darkened | `claude/bw-outer-only` / `wt-bw-outer-only` | shipped | `#gn-bw-site-style`, `tests/bw-site-theme.js` |
| Site UI: always hide Gangster Nation logo (`#gn-hide-logo-style`) | `claude/hide-logo` / `wt-hide-logo` | shipped | `#gn-hide-logo-style`, `tests/bw-site-theme.js` |
| Small Crimes: start at lowest unlocked crime when not all are 100% | `claude/small-crimes-order` / `wt-small-crimes-order` | shipped | `pickSmallCrime`, `runCrimes`, `tests/small-crimes.js` |
| Safe Cracker: guard `JSON.stringify(res.payload)` against `undefined.slice` crash | `claude/safe-slice-fix` / `wt-safe-slice-fix` | shipped | `runSafe` line 1935 |
| Small Crimes: pick lowest unlocked crime below 100% so it advances past 100% | `claude/small-crimes-next` / `wt-small-crimes-next` | shipped | `pickSmallCrime`, `tests/small-crimes.js` |
| Vercel auto-loader (`vercel.json` + `gn-mod-loader.user.js`) | `claude/vercel-loader` / `wt-vercel-loader` | shipped | `vercel.json`, `gn-mod-loader.user.js` |
| Set Vercel loader URL to `https://gnmodmenu.vercel.app` | `claude/vercel-url` / `wt-vercel-url` | shipped | `gn-mod-loader.user.js` |
| Armed Robbery: weapon select dropdown (was hardcoded to knife only); BM buy panel now buys whatever weapon is chosen | `claude/armed-weapon` / `wt-armed-weapon` | shipped in 2.11.27 | folder removed; Armed Robbery card markup (`#rob-weapon`), `pickRobWeapon`/`isWeaponOwned` (inside `<armed-mask-pure>`), `showRobBuyPanel`/`wireRobBuyButtons`, `runRobbery`, `_LATE_SELECTS`, `tests/armed-mask.js`. Mask/target selection untouched. |
| Armed Robbery: Auto weapon pick caps out at Hammer (does not auto-upgrade past it; anything stronger must be picked by hand) | `claude/armed-weapon-cap` / `wt-armed-weapon-cap` | shipped in 2.11.28 | folder removed; `pickRobWeapon` (inside `<armed-mask-pure>`) and the `rob-weapon` Auto option label only |
| Script loads then immediately unloads: a second copy auto-loading (installed userscript + the Vercel loader) switched the first one off. A duplicate load within 30 s is now ignored; a copy in another JS context is detected via the panel host | `claude/double-load` / `wt-double-load` | shipped | `__gnBoot` guard, `host.dataset.startedAt`, `window.__gnModStartedAt`, `tests/double-load.js` |
| Safe Cracker: coerce `range[0]`/`range[1]` to `Number` to prevent string concatenation (`"2498" + "4998" -> 12492499`) | `claude/safe-range-num` / `wt-safe-range-num` | shipped | `runSafe` lines 1862-1876 |
| @mention autocomplete: fetch online gangsters and autocomplete `@` on Tab/click in chat, DMs, trade, and family | `claude/mention-ac` / `wt-mention-ac` | shipped | `mention-ac` pure helpers + DOM listener, `tests/mention-autocomplete.js` |
| Bomb Defusal: log updated clues when bomb explodes | `claude/bomb-log-clues` / `wt-bomb-log-clues` | shipped | `bombCut` |
| Restore: speed up module restore stagger from 2–3.5s to 400–700ms | `claude/fast-restore` / `wt-fast-restore` | shipped | `restoreSettings` |
| Error handling: add `isRetryableError` to Exchange, Bomb, Bullets, and Garage Tracker | `claude/error-inventory` / `wt-error-inventory` | shipped | `runExchange`, `runBomb`, `runBullets`, `runGarageTracker`, `tests/error-handling.js` |
| Events: stop logging hourly bullet stock restock as an event | `claude/event-cleanup` / `wt-event-cleanup` | shipped | `startStatePoll` |
| Vehicle Theft: add `#vtft-dups` toggle to sell/scrap duplicate non-Millis/Heist cars | `claude/vtft-dups` / `wt-vtft-dups` | shipped | `#vtft-dups`, `findVtftDuplicates`, `disposeVtftDuplicates`, `tests/vtft-dups.js` |
| Bullets: retry `isRetryableError` on `bank/withdraw` instead of stopping | `claude/bull-withdraw-retry` / `wt-bull-withdraw-retry` | shipped | `runBullets` |
| Chat GIF Pool: add GIF button beside chatbar to upload/pick & auto-send `[imgupload]` GIFs | `claude/chat-gif-pool` / `wt-chat-gif-pool` | shipped | `parseGifRef`, `gn-chat-gifs` pool, `#gn-gif-pool-pop`, `tests/chat-gif-pool.js` |
| Chat GIF Pool: relax chatbar form detection so GIF button appears on all chat/DM forms | `claude/chat-gif-fix` / `wt-chat-gif-fix` | shipped | `injectChatGifButtons` |
| Auto crush: repairs, then crushes cars for bullets (most valuable first), only as many as the game allows each hour, waits for the hour to turn | `claude/auto-crush` / `wt-auto-crush` | in progress | a new module section just above `wire()`, a card after Auction all cars, `stop.crsh`, `_MODULE_TOGS`, `_NO_AUTOSTART`, `tests/auto-crush.js`; uses `garageBaseValue` and `isHeist` read-only. No row overlaps |
