// The picture cap must never drop Millis cars (e.g. a Bugatti) while Vinny cars still fit.
// Runs the REAL gtLimitCards from gn-mod-menu.user.js, not a copy.
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const m = src.match(/ {2}function gtLimitCards[\s\S]*?\n {2}}\n/);
if (!m) throw new Error('gtLimitCards not found in gn-mod-menu.user.js');
const gtLimitCards = new Function(m[0] + '\nreturn gtLimitCards;')();
const maxCards = +(src.match(/MAX_CARDS:\s*(\d+)/) || [])[1];

const mk = (title, n, prefix) => ({ title, cars: Array.from({ length: n }, (_, i) => ({ name: prefix + i })) });
const garage = () => [mk('Heist Vehicles', 10, 'heist'), mk('Vinny', 50, 'vinny'), { title: 'Millis', cars: [...Array.from({ length: 21 }, (_, i) => ({ name: 'mil' + i })), { name: 'Bugatti' }] }];
const count = s => s.reduce((n, x) => n + x.cars.length, 0);
const has = (s, name) => s.some(x => x.cars.some(c => c.name === name));

let r = gtLimitCards(garage(), 60);
check('cap 60: exactly 60 kept', count(r) === 60, 'got ' + count(r));
check('cap 60: Bugatti and all 22 Millis cars kept', has(r, 'Bugatti') && r.find(s => s.title === 'Millis').cars.length === 22);
check('cap 60: Vinny is what gets cut', r.find(s => s.title === 'Vinny').cars.length === 28 && r.find(s => s.title === 'Heist Vehicles').cars.length === 10);
check('section display order unchanged', r.map(s => s.title).join() === 'Heist Vehicles,Vinny,Millis');
r = gtLimitCards(garage(), 20);
check('cap 20: Millis still wins over Heist/Vinny', r.length === 1 && r[0].title === 'Millis' && r[0].cars.length === 20);
r = gtLimitCards(garage(), 120);
check('cap 120: nothing dropped', count(r) === 82 && has(r, 'Bugatti'));
check('real MAX_CARDS fits an 82-car garage', maxCards >= 82, 'MAX_CARDS=' + maxCards);
process.exit(ok ? 0 : 1);