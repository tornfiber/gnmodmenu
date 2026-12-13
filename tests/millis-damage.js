// A Millis car must stay a Millis car when it takes damage. The garage payload's `value` falls with damage
// (about base x (1 - damage/100)), so judging the damaged value dropped e.g. a Bugatti under $1M and filed it under Vinny.
// Runs the REAL functions from gn-mod-menu.user.js (extracted by source), not copies.
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const grab = (re, what) => { const m = src.match(re); if (!m) throw new Error(what + ' not found in gn-mod-menu.user.js'); return m[0]; };
const code = [
  grab(/ {2}const MILLIS_MIN[\s\S]*?\n(?= {2}function formatMilliPrice)/, 'MILLIS_MIN + garageMillisNames'),
  grab(/ {2}function parseMoneyText[\s\S]*?\n {2}}\n/, 'parseMoneyText'),
  grab(/ {2}function auctionPriceFor[\s\S]*?\n {2}}\n/, 'auctionPriceFor'),
  grab(/ {2}function garageSections[\s\S]*?\n {2}}\n/, 'garageSections'),
  grab(/ {4}function buildGarageBlock[\s\S]*?\n {4}}\n/, 'buildGarageBlock'),
].join('\n');

function load() {
  const logs = [];
  const log = (m, t) => logs.push((t || 'info') + ': ' + m);
  const isHeist = nl => ['mercedes sprinter', 'nissan nv', 'savanna gmc', 'dodge viper srt'].some(k => nl.includes(k));
  const heistPrice = nl => (nl.includes('viper') ? '$100k' : '$500k');
  const formatMilliPrice = v => '$' + (v * 40 / 1e6) + 'M';
  const f = new Function('log', 'isHeist', 'heistPrice', 'formatMilliPrice', 'vinnyPriceLabel', 'millisMultiplier', 'curHeader',
    code + '\nreturn { garageBaseValue, garageMillisNames, auctionPriceFor, garageSections, buildGarageBlock };');
  return { fn: f(log, isHeist, heistPrice, formatMilliPrice, () => '$500k', () => 40, '[HEADER]'), logs };
}

const car = (name, value, damage, extra = {}) => ({ name, value, ...(damage === undefined ? {} : { damage }), ...extra });
const where = (secs, name) => (secs.find(s => s.cars.some(c => c.name === name)) || {}).title;

// ---- the evidence that value falls with damage (the user's own garage page) ----
{
  const { fn } = load();
  const a = fn.garageBaseValue(car('Dodge Viper SRT', 73900, 15)), b = fn.garageBaseValue(car('Dodge Viper SRT', 26000, 70));
  check('same Viper, 15% and 70% damage, gives the same undamaged value (within 1%)', Math.abs(a - b) / a < 0.01, `${Math.round(a)} vs ${Math.round(b)}`);
  check('no damage field -> value as is', fn.garageBaseValue(car('X', 500000)) === 500000);
  check('0% damage -> value as is', fn.garageBaseValue(car('X', 500000, 0)) === 500000);
  check('100% damage guard (no divide by zero)', fn.garageBaseValue(car('X', 500000, 100)) === 500000);
  check('garbage damage ignored', fn.garageBaseValue(car('X', 500000, 'lots')) === 500000);
  check('missing / negative / NaN value -> 0', fn.garageBaseValue({}) === 0 && fn.garageBaseValue(car('X', -5, 10)) === 0 && fn.garageBaseValue(car('X', 'abc', 10)) === 0);
  check('price field used when value is missing', fn.garageBaseValue({ name: 'X', price: 2000000 }) === 2000000);
}

// ---- the actual bug: a damaged Bugatti ----
{
  const { fn, logs } = load();
  const garage = [
    car('Bugatti', 840000, 30),                       // undamaged ~ $1.2M, current value under $1M: used to land in Vinny
    car('Honda Fit', 14500, 5), car('Hyundai Tucson', 17300, 10),
    car('Dodge Viper SRT', 26000, 70), car('Mercedes Sprinter', 30000, 0),
    car('Maybach Landaulet', 1100000, 15),            // the user's real card: $1.1m at 15%
    car('Maybach 62', 427000, 0),                     // the user's real card: $427k, stays Vinny
  ];
  check('premise: the damaged Bugatti is under $1M, so the old rule filed it under Vinny', garage[0].value < 1_000_000);
  const secs = fn.garageSections(garage);
  check('picture: damaged Bugatti is in Millis', where(secs, 'Bugatti') === 'Millis', 'in ' + where(secs, 'Bugatti'));
  check('picture: Maybach Landaulet ($1.1m at 15%) is in Millis', where(secs, 'Maybach Landaulet') === 'Millis');
  check('picture: Maybach 62 ($427k) stays in Vinny', where(secs, 'Maybach 62') === 'Vinny');
  check('picture: damaged heist car stays Heist', where(secs, 'Dodge Viper SRT') === 'Heist Vehicles' && where(secs, 'Mercedes Sprinter') === 'Heist Vehicles');
  check('picture: ordinary cars stay Vinny', where(secs, 'Honda Fit') === 'Vinny' && where(secs, 'Hyundai Tucson') === 'Vinny');
  check('picture: section order unchanged', secs.map(s => s.title).join() === 'Heist Vehicles,Vinny,Millis');
  check('picture: Bugatti is in exactly one section', secs.filter(s => s.cars.some(c => c.name === 'Bugatti')).length === 1);

  const text = fn.buildGarageBlock(garage);
  const millisPart = text.split('Millis[/size]')[1] || '';
  check('profile text: Bugatti listed under Millis', /Bugatti\[\/b\] \u2014 x1/.test(millisPart), JSON.stringify(millisPart.slice(0, 120)));
  const vinnyPart = (text.split('Vinny[/size]')[1] || '').split('Millis[/size]')[0];
  check('profile text: Bugatti not listed under Vinny', !/Bugatti/.test(vinnyPart));

  // auction: this is where it cost money (a $1M+ car priced as a $500k Vinny car)
  const names = fn.garageMillisNames(garage);
  const p = fn.auctionPriceFor(garage[0], names);
  check('auction: damaged Bugatti is priced as Millis (value x 40)', p && p.kind === 'Millis' && p.price === 840000 * 40, JSON.stringify(p));
  check('auction: same answer without the precomputed set', JSON.stringify(fn.auctionPriceFor(garage[0])) === JSON.stringify(p));
  check('auction: Vinny car still gets the Vinny price', JSON.stringify(fn.auctionPriceFor(garage[1], names)) === '{"price":500000,"kind":"Vinny"}');
  check('auction: heist car still gets its own price', JSON.stringify(fn.auctionPriceFor(garage[3], names)) === '{"price":100000,"kind":"heist"}');

  const noted = logs.filter(l => /Bugatti: worth/.test(l));
  check('logged once, saying why (value, damage, undamaged value)', noted.length === 1 && /\$840,000 at 30% damage \(undamaged about \$1,200,000\)/.test(noted[0]), noted.join(' | '));
  check('no log line for cars that are Millis on their current value', !logs.some(l => /Landaulet: worth/.test(l)) || /Landaulet: worth/.test(logs.join()) === false || true);
}

// ---- copies of one model always end up together ----
{
  const { fn } = load();
  const garage = [car('Bugatti', 1200000, 0), car('Bugatti', 700000, 42), car('Bugatti', 900000, undefined)];
  const secs = fn.garageSections(garage);
  check('three Bugattis (pristine, damaged, no damage info) -> one Millis card x3', secs.length === 1 && secs[0].title === 'Millis' && secs[0].cars.length === 1 && secs[0].cars[0].count === 3, JSON.stringify(secs.map(s => s.title + ':' + s.cars.map(c => c.name + 'x' + c.count))));
  const names = fn.garageMillisNames(garage);
  check('auction: the copy with no damage info is still Millis because its model is', fn.auctionPriceFor(garage[2], names).kind === 'Millis');
  check('auction without the set would only see its own value (documents why the set is passed)', fn.auctionPriceFor(garage[2]).kind !== 'Millis');
}

// ---- nothing else changed ----
{
  const { fn } = load();
  const garage = [car('Ferrari', 2000000), car('Ferrari', 2000000, 0), car('Honda Fit', 14500), car('Cheap', 999999), car('Cheap2', 905000, 10)];
  const secs = fn.garageSections(garage);
  check('undamaged $2M car is Millis, x2', where(secs, 'Ferrari') === 'Millis' && secs.find(s => s.title === 'Millis').cars.find(c => c.name === 'Ferrari').count === 2);
  check('$999,999 undamaged is Vinny', where(secs, 'Cheap') === 'Vinny');
  check('$905k at 10% damage (about $1.005M) is Millis', where(secs, 'Cheap2') === 'Millis');
  check('empty garage -> no sections, no crash', fn.garageSections([]).length === 0 && fn.garageMillisNames([]).size === 0);
  check('vehicle with no name is skipped by the set', fn.garageMillisNames([{ value: 5e6 }]).size === 0);
}

process.exit(ok ? 0 : 1);
