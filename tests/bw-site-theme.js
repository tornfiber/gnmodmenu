// Client-side black-and-white site theme and Gangster Nation logo removal.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style into document.head',
  src.includes("_bwStyle.id = 'gn-bw-site-style'") && src.includes('document.head.appendChild(_bwStyle)'));
check('does not use a grayscale() filter on the page',
  !src.includes('grayscale(100%)'));
check('styles #app surfaces and cards in clean black & white without overriding fonts',
  src.includes('html, body, #app { background: #0a0a0a !important;') &&
  src.includes('#app .content-box, #app .box-outline') &&
  !/_bwStyle\.textContent[\s\S]*?font-family/.test(src));
check('hides img.logo / .logo',
  /img\.logo,\s*\.logo\s*\{\s*display:\s*none\s*!important;\s*\}/.test(src));
check('removes #gn-bw-site-style on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()"));

process.exit(ok ? 0 : 1);
