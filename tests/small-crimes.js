// Small Crimes: pick lowest unlocked crime when not all are 100%, highest when all are 100%.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <small-crimes-pure>'), b = src.indexOf('// </small-crimes-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { pickSmallCrime } = new Function(src.slice(a, b) + '\n;return { pickSmallCrime };')();

check('all unlocked at 100% -> picks highest unlocked (last)',
  pickSmallCrime([
    { name: 'A', chance: 100, locked: false },
    { name: 'B', chance: 100, locked: false },
    { name: 'C', chance: 100, locked: false },
  ]) === 2);

check('not all 100% -> skips 100% crimes and picks lowest unlocked below 100%',
  pickSmallCrime([
    { name: 'A', chance: 100, locked: false },
    { name: 'B', chance: 50, locked: false },
    { name: 'C', chance: 50, locked: false },
  ]) === 1);

check('skips locked crimes at start and picks first unlocked when not all 100%',
  pickSmallCrime([
    { name: 'A', chance: 10, locked: true },
    { name: 'B', chance: 50, locked: false },
    { name: 'C', chance: 50, locked: false },
  ]) === 1);

check('returns -1 when all locked or empty',
  pickSmallCrime([{ name: 'A', chance: 100, locked: true }]) === -1 &&
  pickSmallCrime([]) === -1);

check('wiring: runCrimes calls pickSmallCrime(tasks)',
  /const idx = pickSmallCrime\(tasks\);/.test(src));

process.exit(ok ? 0 : 1);
