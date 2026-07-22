# Gangster Nation — Offline Frontend Archive + Mod Tools

## Project Overview

Offline snapshot of the [Gangster Nation](https://www.gangsternation.net/app/) browser game frontend, downloaded with the Offline Downloader browser extension. Contains the static HTML, JS, CSS, and image assets of the game client. Actual game logic and data live on GN's servers.

**Goals:**
- Study and explore the frontend code
- Modify the UI
- Automate actions on the live game (via `safe_cracker_browser.js`)

## How to Run the Local Server

```bash
python server.py
```

The workflow **"Start application"** runs this automatically on port 5000.

`server.py` does three things:
1. Serves static files from the project root
2. Patches the JS bundle at startup to rewrite hardcoded `gangsternation.net` URLs to use the local proxy (`/gn-api/*`, `/gn-ws`)
3. Proxies `/gn-api/*` → `https://www.gangsternation.net/api/*` and `/gn-ws` → WebSocket

## Project Structure

```
app/
  index.html                         — Main entry point (loads the game)
resources/
  www.gangsternation.net/app/
    assets/
      index-BMFH_Cjp.js             — Main bundled JS (minified ~1MB, patched at runtime)
      index-Ap225NK_.css             — Styles
      *.webp / *.png / *.ttf        — Game assets
server.py                            — Static + proxy server (port 5000)
safe_cracker.py                      — Python CLI safe cracker (run locally, NOT on Replit)
safe_cracker_browser.js             — Browser mod menu (paste into DevTools console)
__site-map.json                      — Offline Downloader metadata
```

## Mod Menu (`safe_cracker_browser.js`)

**How to use:** Log in at gangsternation.net → DevTools (F12) → Console → paste the entire file.

This injects a draggable floating panel (Shadow DOM, so game CSS can't interfere) with:

| Feature | What it does |
|---|---|
| 🔐 Safe Cracker | Binary-searches the current safe (≤14 guesses). Loops continuously. Auto-waits on rate limit cooldowns with a live countdown timer. |
| 🐎 Horse Auto-Bet | Polls every 30s for scheduled races with exactly 3 horses. Bets max on the 2 highest-odds horses. Auto-waits on rate limits with countdown. |

**Controls:**
- Toggle switches to start/stop each feature independently
- Status badge: `OFF` / `RUNNING` / `WAITING` / `ERROR`
- Countdown timer appears next to the badge during cooldowns (format `M:SS`)
- Press `` ` `` (backtick) to hide/show the panel
- ✕ button to remove it entirely

**Why the browser script, not Python?** GN's API blocks POST requests from datacenter IPs (Replit, VPS, etc.) with a VPN/proxy error. The browser script runs on the user's real IP as a same-origin request, so it's not blocked. GET requests work fine from Python but POSTs (submitting guesses, placing bets) are blocked.

## GN API Reference (reverse-engineered from JS bundle)

All requests need these headers:
```
Authorization: Bearer <gn-session-key>   ← from localStorage
GN-CID: <gn-cid>                         ← from localStorage
GN-Version: 2
GN-Interface: desktop
GN-Platform: website
Accept: application/json
Cache-Control: no-cache
```

| Endpoint | Method | Body | Notes |
|---|---|---|---|
| `api/safe` | GET | — | Returns `payload.safe_id`, `payload.range`, `payload.holding`, `payload.last_attempts` |
| `api/safe` | POST | `{safe_id, guess: "NNNN"}` | Returns `payload.attempt.success`, `payload.attempt.clue` ("up"/"down"), `payload.range` |
| `api/horseracing` | GET | — | Returns `payload.races.items[]` with `id`, `state`, `horse_count`, `starts_at` |
| `api/horseracing/:id` | GET | — | Returns `payload.race.horses[]` (with `number`, `name`, `odds_decimal`), `payload.bet_amounts.money[]`, `payload.current_bets` |
| `api/horseracing/:id/bet` | POST | `{asset: "money", amount, horse_number}` | `bet_amounts.money` last element = max bet |

Rate limit error shape: `{type: "error", context: {code: null, message: "You must wait before performing this action (N seconds)."}}`

## Python CLI (`safe_cracker.py`)

**Must be run on the user's local machine**, not on Replit (VPN block on POST).

Prompts for `gn-session-key` and `gn-cid` (both from DevTools → Application → Local Storage → gangsternation.net). Manual 4-digit guessing with higher/lower feedback.

## User Preferences

- User wants to automate actions on the live Gangster Nation site and study/modify the frontend.
- Mod menu should have a proper UI injected into the page (not just console commands).
- Countdown timers should display during API cooldowns.
