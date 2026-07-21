# Gangster Nation — Offline Frontend Archive

## Project Overview

This is an offline snapshot of the [Gangster Nation](https://www.gangsternation.net/app/) browser game frontend, downloaded with the Offline Downloader browser extension. It contains the static HTML, JS, CSS, and image assets of the game client. The actual game logic and data live on Gangster Nation's own servers — this is client-side only.

**Primary goals:**
- Study and explore the frontend code
- Modify the UI
- Automate actions on the live game website

## How to Run

A Python static file server serves the archive locally:

```bash
python server.py
```

Then open: `http://localhost:5000/app/`

The workflow **"Start application"** runs this automatically.

## Project Structure

```
app/
  index.html                  — Main entry point
resources/
  www.gangsternation.net/app/
    assets/
      index-BMFH_Cjp.js      — Main bundled JS (minified, ~1MB)
      index-Ap225NK_.css      — Styles
      *.webp / *.png / *.ttf  — Game assets
server.py                     — Static file server (port 5000)
__site-map.json               — Offline Downloader metadata
zipFile.zip                   — Original downloaded archive
```

## Key Notes

- The JS bundle (`index-BMFH_Cjp.js`) is **minified/bundled** — use browser devtools or a JS beautifier to read it.
- The app connects to `www.gangsternation.net` live APIs — when served locally it will try to reach those APIs from the browser.
- For automation work, browser devtools (Network tab) is the best way to capture the API calls the game makes.

## User Preferences

- User wants to automate actions on the live Gangster Nation site and study/modify the frontend.
