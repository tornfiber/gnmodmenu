const fs = require('fs');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(require('path').join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('  // Heist builds.');
const b = src.indexOf('  // Inject the "Optimize for Heist" button row');
if (a < 0 || b < 0) throw new Error('heist block not found in the patched file');
const code = src.slice(a, b);

const NAMES = ['Body Kit', 'Bucket Seats', 'Cargo Box', 'Ceramic Brakes', 'Chrome Spinners', 'ECU Chip', 'Exhaust Flamethrower', 'Flux Capacitor', 'Neon Underglow', 'Nitro', 'Racing Decals', 'Racing Gearbox', 'Roll Cage', 'Spoiler', 'Sports Exhaust', 'Sports Suspension', 'Sports Tyres', 'Subwoofer', 'Supercharger', 'Turbocharger', 'Utility Trailer', 'Vanity Plates', 'Window Tints'];
const idOf = n => n.toLowerCase().replace(/ /g, '_');

function run(profileKey, { limit = 10, canEdit = true, locked = {}, failInstall = {}, missing = [], numericIds = false, flaky = null } = {}) {
  const calls = [], logs = [];
  const mk = () => NAMES.filter(n => !missing.includes(idOf(n))).map((n, i) => ({ id: numericIds ? i + 1 : idOf(n), name: n, installed: false, count: 1, locked_message: locked[idOf(n)] ?? null, stats: {} }));
  let attemptsFor = {};
  const fetchStub = async (url, opts = {}) => {
    const path = url.replace(/^.*\/api\//, '');
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ path, method: opts.method || 'GET', body });
    const reply = obj => ({ json: async () => obj });
    if (path.endsWith('/clear-mods')) return reply({ type: 'data', payload: { vehicle: {}, mod_options: mk() } });
    if (path.endsWith('/change-mod')) {
      const key = String(body.mod);
      attemptsFor[key] = (attemptsFor[key] || 0) + 1;
      if (flaky && key === flaky && attemptsFor[key] === 1) return reply({ type: 'error', context: { message: 'You are making too many simultaneous requests, please try again later.' } });
      if (failInstall[key]) return reply({ type: 'error', context: { message: failInstall[key] } });
      return reply({ type: 'data', payload: { vehicle: {}, mod_options: [] } });
    }
    return reply({ type: 'data', payload: { vehicle: { id: 7, mod_limit: limit, can_edit_mods: canEdit }, mod_options: mk() } });   // GET vehicles/7
  };
  const localStorage = { getItem: () => 'KEY' };
  const f = new Function('log', '_gnHoOrigFetch', 'localStorage', 'setTimeout', code + '\n;return { GN_HEIST_PROFILES, gnHoApply, gnHoPlan };');
  const api = f((m, t) => logs.push((t || 'info') + ': ' + m), fetchStub, localStorage, fn => fn());
  return api.gnHoApply(7, profileKey).then(res => ({ res, calls, logs, api, installs: calls.filter(c => c.path.endsWith('/change-mod')).map(c => c.body.mod) }));
}

(async () => {
  const SPEED = ['ecu_chip', 'supercharger', 'turbocharger', 'ceramic_brakes', 'racing_gearbox', 'sports_tyres', 'sports_exhaust'];

  let r = await run('traphouse');
  check('TH (Viper): 7 speed mods, Nitro, Sports Suspension, Neon Underglow = 10, in that order',
    JSON.stringify(r.installs) === JSON.stringify([...SPEED, 'nitro', 'sports_suspension', 'neon_underglow']), r.installs.join(','));
  check('mods are cleared first, then installed with installed:true', r.calls[1].path.endsWith('/clear-mods') && r.calls.filter(c => c.path.endsWith('/change-mod')).every(c => c.body.installed === true));
  check('succeeds', r.res === true && r.logs.some(l => /10\/10 mods applied/.test(l)), r.logs.at(-1));

  r = await run('dh');
  check('DH uses the same speed build as TH', JSON.stringify(r.installs) === JSON.stringify([...SPEED, 'nitro', 'sports_suspension', 'neon_underglow']));

  r = await run('bank');
  check('BR (Sprinter): Utility Trailer first, then all 7 speed mods, then Nitro + Sports Suspension',
    JSON.stringify(r.installs) === JSON.stringify(['utility_trailer', ...SPEED, 'nitro', 'sports_suspension']), r.installs.join(','));
  check('BR never fits the Cargo Box', !r.installs.includes('cargo_box'));

  r = await run('dh', { locked: { ceramic_brakes: 'You do not own this mod.' } });
  check('a mod you don\'t own is skipped, and the build carries on with the rest', !r.installs.includes('ceramic_brakes') && r.installs.length === 9 && r.res === true);
  check('the skip is explained in the log', r.logs.some(l => /skipped.*Ceramic Brakes.*do not own/.test(l)), r.logs.filter(l => /skipped/.test(l)).join(' | '));

  r = await run('traphouse', { limit: 6 });
  check('only as many mods as the vehicle has slots (6 -> the first six)', JSON.stringify(r.installs) === JSON.stringify(SPEED.slice(0, 6)), r.installs.join(','));

  r = await run('traphouse', { failInstall: { supercharger: 'Something went wrong.' } });
  check('one install failing does not stop the others', r.installs.length === 10 && r.res === true && r.logs.some(l => /warn: .*Supercharger.*Something went wrong.*skipped/.test(l)) && r.logs.some(l => /9\/10 mods applied/.test(l)), r.logs.at(-1));

  r = await run('traphouse', { canEdit: false });
  check('a vehicle whose mods can\'t be edited right now: false, nothing cleared', r.res === false && !r.calls.some(c => c.path.endsWith('/clear-mods')));

  r = await run('bank', { numericIds: true });
  check('works when ids are numbers: matched by name, the number is what gets sent', r.installs.length === 10 && r.installs.every(x => typeof x === 'number'));

  r = await run('traphouse', { flaky: 'ecu_chip' });
  check('"too many simultaneous requests" gets one retry instead of a skip', r.installs.filter(x => x === 'ecu_chip').length === 2 && r.logs.every(l => !/skipped/.test(l)) && r.logs.some(l => /10\/10/.test(l)));

  r = await run('traphouse', { missing: NAMES.map(idOf) });
  check('nothing available: false, nothing installed, clear explanation', r.res === false && r.installs.length === 0 && r.logs.some(l => /none of this build/.test(l)));

  // the three profile labels still carry the original button text
  const keep = r.api.GN_HEIST_PROFILES;
  check('profile labels are intact strings', ['traphouse', 'bank', 'dh'].every(k => typeof keep[k].label === 'string' && keep[k].label.length > 3), Object.values(keep).map(p => p.label).join(' / '));

  console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
