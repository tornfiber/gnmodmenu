# Gangster Nation — Offline Frontend Archive + Mod Tools

## Project Overview

Offline snapshot of the [Gangster Nation](https://www.gangsternation.net/app/) browser game frontend, downloaded with the Offline Downloader browser extension. Contains the static HTML, JS, CSS, and image assets of the game client. Actual game logic and data live on GN's servers.

**Goals:**
- Study and explore the frontend code
- Modify the UI
- Automate actions on the live game (via `safe_cracker_browser.js`)

## How to Use the Mod Menu

**You do not need the local server to use the mod menu.**  Paste `safe_cracker_browser.js` directly into DevTools on `gangsternation.net` — that is the entire workflow.

## Local Development Server (optional)

`server.py` is a development aid that lets you inspect the game's frontend assets locally:

```bash
python server.py
```

The workflow **"Start application"** runs this automatically on port 5000.

`server.py` does three things:
1. Serves the offline static asset snapshot from `resources/`
2. Patches the JS bundle at startup to rewrite hardcoded `gangsternation.net` URLs to use the local proxy (`/gn-api/*`, `/gn-ws`)
3. Proxies `/gn-api/*` → `https://www.gangsternation.net/api/*` and `/gn-ws` → WebSocket

It is useful for reading/editing the frontend assets without opening a live browser session, but **you must be logged in at `gangsternation.net` for any API calls to work**, and POST requests from Replit IPs are blocked by the game server (see note below).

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

This injects a draggable floating panel (Shadow DOM, so game CSS can't interfere) anchored to the top of the viewport (won't hide behind the bookmark bar). Organised into **5 tabs**:

### General tab
| Feature | What it does |
|---|---|
| 🏦 Auto-Deposit | Deposits full cash balance every 10 minutes. |
| 🔫 Bullets Auto-Buy | Withdraws and buys all bullet stock; waits for hourly restock. |
| 🎰 Scratch & Win | Claims all free + bonus scratch cards; waits for midnight refill. |
| 💎 Jewels Deposit | Deposits exactly 25 jewels to the bank every 10 minutes. |

### Crime tab
| Feature | What it does |
|---|---|
| 🔐 Safe Cracker | Binary-searches the current safe (≤14 guesses). Null-clue guesses are recorded and skipped — steps to adjacent number for a real direction. Loops continuously. |
| 🐎 Horse Auto-Bet | 3-horse races only — bets max on the 2 highest-odds horses. |
| 💰 Extortion | Targets the richest available victim continuously. |
| 🚔 Police Chase | Completes at first step where escape chance > 40%. |
| 💣 Bomb Defusal | Solves wire-order constraints and defuses continuously. |
| 🔫 Small Crimes | Farms the highest unlocked small crime continuously. |
| 🔨 Armed Robbery | Targets richest victim. Requires shotgun or higher. If no qualifying weapon, shows in-panel black market buy buttons (Submachine Gun / Shotgun / Assault Rifle — auto-withdraw + buy). |
| 🚗 Vehicle Theft | Smart priority: 750k+ car first (most expensive), then Sprinter → Nissan NV → Savanna GMC, then highest-chance car (skips ≥90%), tie-break by value. |

### Market tab
| Feature | What it does |
|---|---|
| 🔄 BM Exchange | Takes all available black market exchange deals; rechecks every 30 seconds. |

### Prison tab
| Feature | What it does |
|---|---|
| 🔓 Prison Busting | Busts the easiest prisoner (highest success chance) on each loop. |

### Fraud tab
| Feature | What it does |
|---|---|
| 🧾 Fraud Planner | Plans the most advanced active fraud stage until chance ≥ 70%, then attempts. Loops. |

### Loot tab
| Feature | What it does |
|---|---|
| 📜 Auto-Loot | Greedily selects items (cheapest `chance_deduction` first) keeping total chance ≥ 70%, then attempts. Loops. |

**Controls:**
- Tab bar at top: General | Crime | Prison | Fraud | Loot
- Toggle switches to start/stop each feature independently
- Status badge: `OFF` / `RUNNING` / `WAITING` / `ERROR`
- Countdown timer appears next to the badge during cooldowns (format `M:SS`)
- `‖` (pause) button in titlebar — freezes all API calls instantly; toggles preserved. Click `▶` to resume.
- `⏳ Account Buffer` banner appears below the titlebar whenever any module hits the "played on different device" error, with a live countdown. Auto-dismisses.
- Press `` ` `` (backtick) to hide/show the panel
- `–` button to minimise; ✕ button to remove entirely
- Panel is draggable; clamped so it can't be dragged above the viewport top

**Known API quirks:**
- All fetch calls use `credentials: 'include'` so session cookies are forwarded correctly.
- Auto-Deposit GETs `api/character` first to read the live cash balance, then POSTs the exact amount to `api/bank/deposit`.
- Black market buy: GET `api/blackmarket` to find item + price, withdraw from bank, POST `api/blackmarket` to purchase.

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
