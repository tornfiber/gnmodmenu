// Client-side black site background (desaturates torn-paper background image and sidebar, with toggle).
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style via applyBwBg() and wires #bw-bg-tog',
  /id="bw-bg-tog"/.test(src) &&
  src.includes("const bwBgTog = ref('bw-bg-tog')") &&
  src.includes("bwBgTog?.addEventListener('change', applyBwBg)"));
check('uses background-color: #000 and background-blend-mode: luminosity on .game-container, .game, and .desktop-menu--root',
  src.includes('.game-container, .game, .desktop-menu--root') &&
  src.includes('background-color: #000 !important; background-blend-mode: luminosity !important;'));
check('does not hide logo or override cards/buttons',
  !src.includes('#app .content-box') && !src.includes('img.logo, .logo'));
check('removes #gn-bw-site-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()"));

process.exit(ok ? 0 : 1);
