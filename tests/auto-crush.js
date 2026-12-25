// Auto crush: the plan must pick the most valuable cars first, never touch locked / in-use / auction / heist cars,
// and never exceed the game's hourly allowance. Runs the REAL crushPlan and crushWaitMs from gn-mod-menu.user.js.
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const grab = n => { const m = src.match(new RegExp(' {2}function ' + n + '\\([\\s\\S]*?\\n {2}}\\n')); if (!m) throw new Error(n + ' not found'); return m[0]; };
const CRSH_RECHECK_MS = 5 * 60000;
const isHeist = n => n.includes('heist');
const garageBaseValue = v => Number(v.value);
const { crushPlan, crushWaitMs } = new Function('isHeist', 'garageBaseValue', 'CRSH_RECHECK_MS',
  grab('crushPlan') + grab('crushWaitMs') + '\nreturn { crushPlan, crushWaitMs };')(isHeist, garageBaseValue, CRSH_RECHECK_MS);

const car = (id, name, value, x = {}) => ({ id, name, value, ...x });
const garage = [
  car(1, 'Civic', 20000), car(2, 'Veyron', 1000000, { damage: 60 }), car(3, 'Ferrari', 300000),
  car(4, 'Locked Lambo', 900000, { locked: true }), car(5, 'Busy', 800000, { in_use: true }),
  car(6, 'Auctioned', 700000, { status_text: 'On auction' }), car(7, 'heist van', 500000), car(8, 'Gone', 600000, { discarded_at: 'x' }),
  car(9, 'Audi', 90000),
];
let p = crushPlan(garage, 2, true);
check('most valuable first, damaged Veyron counts at full value', p.picks.map(v => v.id).join() === '2,3', p.picks.map(v => v.id).join());
check('allowance respected', crushPlan(garage, 1, true).picks.length === 1);
check('allowance 0 -> nothing', crushPlan(garage, 0, true).picks.length === 0);
p = crushPlan(garage, 99, true);
check('locked / in use / auction / heist / discarded never picked', !p.picks.some(v => [4, 5, 6, 7, 8].includes(v.id)), p.picks.map(v => v.id).join());
check('counts reported', p.locked === 1 && p.inUse === 2 && p.heist === 1 && p.pool === 4, JSON.stringify({ l: p.locked, u: p.inUse, h: p.heist, pool: p.pool }));
p = crushPlan(garage, 99, false);
check('heist cars only when "keep heist cars" is off', p.picks.some(v => v.id === 7));
check('bad input does not throw', crushPlan([null, {}], 'x', true).picks.length === 0);
const H = 3600000;
check('wait: never more than 5 minutes', crushWaitMs(0) === CRSH_RECHECK_MS);
check('wait: just after the top of the hour', crushWaitMs(H - 1000) === 6000, String(crushWaitMs(H - 1000)));
process.exit(ok ? 0 : 1);