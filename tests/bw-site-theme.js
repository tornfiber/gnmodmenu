// Client-side black site background (background only, no card/logo/font overrides).
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style into document.head',
  src.includes("_bwStyle.id = 'gn-bw-site-style'") && src.includes('document.head.appendChild(_bwStyle)'));
check('sets html, body, #app background to black (#000)',
  src.includes("html, body, #app { background: #000 !important; background-image: none !important; }"));
check('does not hide logo or override cards/buttons',
  !src.includes('#app .content-box') && !src.includes('img.logo, .logo'));
check('removes #gn-bw-site-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()"));

process.exit(ok ? 0 : 1);
