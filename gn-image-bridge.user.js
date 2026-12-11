// ==UserScript==
// @name         GN Image Bridge
// @namespace    https://github.com/tornfiber/gnmodmenu
// @version      1.0.0
// @description  Helper for GN Mod Menu: lets the Garage Tracker read car pictures from the game's image host so it can draw a picture grid for your profile.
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

  unsafeWindow.__gnImageBridge = '1.0.0';  // lets GN Mod Menu tell the helper is installed
})();
