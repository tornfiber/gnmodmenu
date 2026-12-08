# GN Mod Menu

## Install (Tampermonkey — recommended)
1. Install Tampermonkey in your browser.
2. Open `gn-mod-menu.user.js` in the browser (raw GitHub URL) and click **Install**.
3. Log in at gangsternation.net — the panel appears automatically. Press `` ` `` to hide/show.
   Every module starts OFF.

Auto-updates come from the `@updateURL` in the script header once the file is on `main`.

## No Tampermonkey?
Paste `gn-mod-menu.user.js` into DevTools → Console on gangsternation.net. Pasting it again
toggles the panel off and fully stops everything.

## Local server (optional)
```
python server.py                      # HOST=127.0.0.1 PORT=5000 SYNC_TOKEN=secret python server.py
```
Sync box URL: `https://<your-host>/?token=secret`

## Changes in 2.1
- ✕ / re-paste now fully stops loops, timers, sync socket and restores `window.fetch`
- Live session key used on every request (survives token rotation)
- Non-JSON / network / 429 responses handled instead of crashing a module
- Toggling a module off/on quickly can no longer start two copies
- Untrusted strings escaped before `innerHTML`
- Sync messages validated; `ws://` upgraded to `wss://` except localhost; optional token
- Backtick no longer toggles the panel while you are typing
- server.py: path traversal blocked + allow-list, no wildcard CORS, optional sync token,
  size-limited and validated relay, shared HTTP session
