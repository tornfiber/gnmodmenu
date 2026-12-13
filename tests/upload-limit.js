// The picture/flicker size fallbacks were raised from 3.5 MB to 10 GB on request; make sure nobody sneaks the old cap back in.
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8');
check('no 3.5 MB constant left', !/3_?500_?000|3\.5 ?MB/.test(src));
check('still-picture fallback threshold is 10 GB', /blob\.size > 10_000_000_000/.test(src));
check('flicker (APNG) threshold is 10 GB', /apng\.length <= 10_000_000_000/.test(src));
process.exit(ok ? 0 : 1);