// ==UserScript==
// @name         GN Mod Menu (Vercel Auto-Loader)
// @namespace    https://github.com/tornfiber/gnmodmenu
// @version      1.0.0
// @description  Loads the latest gn-mod-menu.user.js from your Vercel deployment on every page load.
// @match        https://www.gangsternation.net/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      vercel.app
// ==/UserScript==

(() => {
  'use strict';
  // Replace this with your own Vercel deployment URL:
  const SCRIPT_URL = 'https://YOUR-PROJECT.vercel.app/gn-mod-menu.user.js';

  if (SCRIPT_URL.includes('YOUR-PROJECT')) {
    console.warn('GN Mod Loader: set SCRIPT_URL to your Vercel URL first.');
    return;
  }

  GM_xmlhttpRequest({
    method: 'GET',
    url: `${SCRIPT_URL}?t=${Date.now()}`,
    onload: res => {
      if (res.status < 200 || res.status >= 300) {
        console.error('GN Mod Loader: HTTP', res.status);
        return;
      }
      try {
        (0, eval)(res.responseText);
      } catch (e) {
        console.error('GN Mod Loader: failed to run script', e);
      }
    },
    onerror: err => console.error('GN Mod Loader: network error', err),
  });
})();
