// Client-side black site background, gray sidebar, and logo hiding.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style via applyBwBg() and wires #bw-bg-tog',
  /id="bw-bg-tog"/.test(src) &&
  src.includes("const bwBgTog = ref('bw-bg-tog')") &&
  src.includes("bwBgTog?.addEventListener('change', applyBwBg)"));
check('targets outer .game-container (not .game) and sets .desktop-menu--root to solid gray (#262626)',
  src.includes('.game-container, .actionbar, .no-focus-character') &&
  !src.includes('.game-container, .game,') &&
  src.includes('.desktop-menu--root { background: #262626 !important; background-image: none !important; }'));
check('hides logo unconditionally via #gn-hide-logo-style',
  src.includes("_logoStyle.id = 'gn-hide-logo-style'") &&
  src.includes('img.logo, .logo, img[src*="logo"] { display: none !important; }') &&
  !src.includes('gn-bw-logo'));
check('removes #gn-bw-site-style and #gn-hide-logo-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()") &&
  src.includes("document.getElementById('gn-hide-logo-style')?.remove()"));

process.exit(ok ? 0 : 1);
