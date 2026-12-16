// Client-side black site background, gray sidebar, and logo replacement.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

check('injects #gn-bw-site-style via applyBwBg() and wires #bw-bg-tog',
  /id="bw-bg-tog"/.test(src) &&
  src.includes("const bwBgTog = ref('bw-bg-tog')") &&
  src.includes("bwBgTog?.addEventListener('change', applyBwBg)"));
check('does not force #000 on html/body/#app, uses gray (#262626) on .desktop-menu--root',
  !src.includes('html, body, #app') &&
  src.includes('.desktop-menu--root { background-color: #262626 !important; background-blend-mode: luminosity !important; }'));
check('hides img.logo and inserts #gn-bw-logo replacement',
  src.includes('img.logo { display: none !important; }') &&
  src.includes("rep.id = 'gn-bw-logo'"));
check('removes #gn-bw-site-style and #gn-bw-logo on teardown',
  src.includes("document.getElementById('gn-bw-site-style')?.remove()") &&
  src.includes("document.getElementById('gn-bw-logo')?.remove()"));

process.exit(ok ? 0 : 1);
