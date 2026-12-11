// ==UserScript==
// @name         GN Image Bridge
// @namespace    https://github.com/tornfiber/gnmodmenu
// @version      1.1.0
// @description  Helper for GN Mod Menu: lets the Garage Tracker read car pictures from the game's image host so it can draw a picture grid for your profile. Also lets GN Mod Menu refresh the game's green "ready" icons instantly.
// @match        https://www.gangsternation.net/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      vehicle-images.gangsternation.net
// @updateURL    https://raw.githubusercontent.com/tornfiber/gnmodmenu/main/gn-image-bridge.user.js
// @downloadURL  https://raw.githubusercontent.com/tornfiber/gnmodmenu/main/gn-image-bridge.user.js
// ==/UserScript==

/**
 * Why this exists: the car pictures live on vehicle-images.gangsternation.net, which sends no CORS headers.
 * A page script can show those pictures but cannot export a canvas that contains them, so GN Mod Menu
 * could not turn them into one profile image. Tampermonkey's GM_xmlhttpRequest is not subject to that rule.
 *
 * What it does: adds window.__gnFetchImage(url) -> Promise<data: URL>. Data URLs never taint a canvas.
 * It only answers for the one image host above, so other scripts on the page cannot use it as a general proxy.
 * It sends no cookies and no login details (those requests go to the image host, not to the game API).
 */
(() => {
  'use strict';
  const ALLOWED = /^https:\/\/vehicle-images\.gangsternation\.net\//;
  const MAX_BYTES = 5 * 1024 * 1024;

  const toDataUrl = blob => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject('could not read image');
    fr.readAsDataURL(blob);
  });

  unsafeWindow.__gnFetchImage = url => new Promise((resolve, reject) => {
    if (typeof url !== 'string' || !ALLOWED.test(url)) { reject('url not allowed'); return; }
    GM_xmlhttpRequest({
      method: 'GET',
      url,
      responseType: 'blob',
      timeout: 20000,
      anonymous: true,                       // no cookies to the image host
      onload: r => {
        if (r.status < 200 || r.status >= 300 || !r.response) { reject('http ' + r.status); return; }
        if (r.response.size > MAX_BYTES) { reject('image too large'); return; }
        toDataUrl(r.response).then(resolve, reject);
      },
      onerror: () => reject('network error'),
      ontimeout: () => reject('timeout'),
    });
  });

  // ── Instant green icons ────────────────────────────────────────────────────
  // This has to run before the game does (hence document-start). The game refreshes its own state every 15 s with
  // setInterval(...). We keep a reference to that callback as window.__gnStatePoll so GN Mod Menu can run it on demand
  // (and answer it locally) right after the script learns a new cooldown, instead of waiting for the next tick.
  // Nothing is sent anywhere, and the callback is only ever called by GN Mod Menu inside the page.
  try {
    const origSet = unsafeWindow.setInterval, origClear = unsafeWindow.clearInterval;
    let pollId = null;
    unsafeWindow.setInterval = function (fn, ms, ...args) {
      const id = origSet.call(this, fn, ms, ...args);
      try {
        if (ms === 15000 && typeof fn === 'function' && /\.get\(["'`]state["'`]/.test(Function.prototype.toString.call(fn))) {
          unsafeWindow.__gnStatePoll = fn; pollId = id;
        }
      } catch (e) { /* never get in the page's way */ }
      return id;
    };
    unsafeWindow.clearInterval = function (id) {
      if (id != null && id === pollId) { pollId = null; try { delete unsafeWindow.__gnStatePoll; } catch (e) { /* ignore */ } }
      return origClear.call(this, id);
    };
  } catch (e) { /* the icons then simply catch up on the game's own 15 s poll */ }

  unsafeWindow.__gnImageBridge = '1.1.0';  // lets GN Mod Menu tell the helper is installed
})();
