// Client-side black site background (desaturates torn-paper background image without touching children).
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style into document.head',
  src.includes("_bwStyle.id = 'gn-bw-site-style'") && src.includes('document.head.appendChild(_bwStyle)'));
check('uses background-color: #000 and background-blend-mode: luminosity on .game-container / .game',
  src.includes('.game-container, .game') &&
  src.includes('background-color: #000 !important; background-blend-mode: luminosity !important;'));
check('does not hide logo or override cards/buttons',
  !src.includes('#app .content-box') && !src.includes('img.logo, .logo'));
check('removes #gn-bw-site-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()"));

process.exit(ok ? 0 : 1);
