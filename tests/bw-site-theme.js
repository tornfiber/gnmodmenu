// Client-side black-and-white site theme and Gangster Nation logo removal.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style into document.head',
  src.includes("_bwStyle.id = 'gn-bw-site-style'") && src.includes('document.head.appendChild(_bwStyle)'));
check('applies grayscale(100%) to body > #app',
  /body > #app\s*\{\s*filter:\s*grayscale\(100%\)/.test(src));
check('hides img.logo / .logo',
  /img\.logo,\s*\.logo\s*\{\s*display:\s*none\s*!important;\s*\}/.test(src));
check('removes #gn-bw-site-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()"));

process.exit(ok ? 0 : 1);
