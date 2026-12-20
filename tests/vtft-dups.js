// Vehicle Theft: duplicate non-Millis/Heist car disposal.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <vtft-dups-pure>'), b = src.indexOf('// </vtft-dups-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { findVtftDuplicates } = new Function(src.slice(a, b) + '\n;return { findVtftDuplicates };')();
const isHeist = nl => ['mercedes sprinter', 'nissan nv'].some(k => nl.includes(k));
const millis = new Set(['bugatti veyron']);

const dups = findVtftDuplicates([
  { id: 1, name: 'Bugatti Veyron', value: 2000000 },
  { id: 2, name: 'Bugatti Veyron', value: 2000000 },
  { id: 3, name: 'Mercedes Sprinter', value: 480000 },
  { id: 4, name: 'Mercedes Sprinter', value: 480000 },
  { id: 5, name: 'Honda Civic', value: 12000 },
  { id: 6, name: 'Honda Civic', value: 15000 },
  { id: 7, name: 'Honda Civic', value: 10000, locked: true },
], millis, isHeist);

check('skips Millis, Heist, and locked cars, keeps highest-value copy of Vinny/normal duplicates',
  dups.length === 1 && dups[0].id === 5);

check('wiring: #vtft-dups toggle, listener, and runVehicleTheft hook exist',
  /id="vtft-dups"/.test(src) &&
  src.includes("vtftDups?.addEventListener('change', () => { if (vtftDups.checked) disposeVtftDuplicates(); })") &&
  src.includes('await disposeVtftDuplicates();'));

process.exit(ok ? 0 : 1);
