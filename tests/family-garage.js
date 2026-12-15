// Garage Tracker: optional family garage inclusion (GET family/vehicles).
// Runs the real fetchTrackerVehicles helper extracted from gn-mod-menu.user.js.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <gtrk-fam-pure>'), b = src.indexOf('// </gtrk-fam-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

function make(replies) {
  const calls = [];
  const GET = async p => {
    calls.push(p);
    return replies[p] ?? { type: 'error', context: { message: 'unmocked ' + p } };
  };
  const isPrisonError = msg => /prison/i.test(msg);
  const parseWait = msg => (/wait (\d+)s/i.test(msg) ? Number(RegExp.$1) * 1000 : null);
  const { fetchTrackerVehicles } = new Function(
    'GET', 'isPrisonError', 'parseWait',
    src.slice(a, b) + '\n;return { fetchTrackerVehicles };'
  )(GET, isPrisonError, parseWait);
  return { fetchTrackerVehicles, calls };
}

(async () => {
  // 1. Toggle OFF: only fetches personal garage, never calls family/vehicles
  {
    const m = make({
      garage: { type: 'success', payload: { vehicles: [{ id: 1, name: 'Bugatti' }] } },
    });
    const r = await m.fetchTrackerVehicles(false);
    check('toggle OFF fetches only garage and returns personal vehicles',
      m.calls.join(',') === 'garage' && r.vehicles.length === 1 && r.familyCount === 0);
  }

  // 2. Toggle ON: fetches both garage and family/vehicles, merges and deduplicates by id
  {
    const m = make({
      garage: { type: 'success', payload: { vehicles: [{ id: 1, name: 'Bugatti' }, { id: 2, name: 'Sprinter' }] } },
      'family/vehicles': { type: 'success', payload: { vehicles: [{ id: 2, name: 'Sprinter' }, { id: 3, name: 'Nissan NV' }] } },
    });
    const r = await m.fetchTrackerVehicles(true);
    check('toggle ON fetches garage + family/vehicles and deduplicates shared ids',
      m.calls.join(',') === 'garage,family/vehicles' &&
      r.vehicles.map(v => v.id).join(',') === '1,2,3' &&
      r.personalCount === 2 && r.familyCount === 1);
  }

  // 3. Personal garage failure returns hard error (source: garage)
  {
    const m = make({
      garage: { type: 'error', context: { message: 'token expired' } },
    });
    const r = await m.fetchTrackerVehicles(true);
    check('personal garage failure stops before family call',
      m.calls.join(',') === 'garage' && r.error === 'token expired' && r.source === 'garage' && !r.soft);
  }

  // 4. Not in a family -> falls back cleanly to personal garage with familyNote
  {
    const m = make({
      garage: { type: 'success', payload: { vehicles: [{ id: 1, name: 'Bugatti' }] } },
      'family/vehicles': { type: 'error', context: { message: 'You are not in a family.' } },
    });
    const r = await m.fetchTrackerVehicles(true);
    check('not in a family falls back to personal garage without erroring',
      !r.error && r.vehicles.length === 1 && /not in a family/i.test(r.familyNote));
  }

  // 5. Transient family error -> soft error so profile is not overwritten with fewer cars
  {
    const m = make({
      garage: { type: 'success', payload: { vehicles: [{ id: 1, name: 'Bugatti' }] } },
      'family/vehicles': { type: 'error', context: { message: 'Server error' } },
    });
    const r = await m.fetchTrackerVehicles(true);
    check('transient family error returns soft: true',
      r.soft === true && r.source === 'family' && r.error === 'Server error');
  }

  // 6. Prison / cooldown error from family/vehicles propagates as non-soft wait/prison error
  {
    const m = make({
      garage: { type: 'success', payload: { vehicles: [{ id: 1, name: 'Bugatti' }] } },
      'family/vehicles': { type: 'error', context: { message: 'You are in prison!' } },
    });
    const r = await m.fetchTrackerVehicles(true);
    check('prison error on family/vehicles propagates for waitOutPrison',
      !r.soft && /prison/i.test(r.error));
  }

  // 7. Wiring checks
  {
    check('wiring: #gtrk-fam checkbox exists in Garage Tracker card (unchecked by default)',
      /<input type="checkbox" id="gtrk-fam">/.test(src));
    check('wiring: gtrkFam ref is bound',
      /gtrkFam\s*=\s*ref\('gtrk-fam'\)/.test(src));
    check('wiring: runGarageTracker uses fetchTrackerVehicles(gtrkFam.checked) and tracks lastFamMode',
      /fetchTrackerVehicles\(gtrkFam\.checked\)/.test(src) && /gtrkFam\.checked\s*!==\s*lastFamMode/.test(src));
    check('wiring: Preview button also uses fetchTrackerVehicles(gtrkFam.checked)',
      /gtrkPrev\.addEventListener\('click'[\s\S]*?fetchTrackerVehicles\(gtrkFam\.checked\)/.test(src));
    check('wiring: cvRefreshGarage uses fetchTrackerVehicles(gtrkFam.checked)',
      /async function cvRefreshGarage\(\)[\s\S]*?fetchTrackerVehicles\(gtrkFam\.checked\)/.test(src));
    check('wiring: gtrkFam change refreshes chat car colours and runGarageTracker syncs them',
      /gtrkFam\.addEventListener\('change',\s*\(\)\s*=>\s*\{\s*cvRefreshGarage\(\);\s*\}\)/.test(src) &&
      /renderGview\(\);\s*cvUpdateOwnedFromVehicles\(vehicles\);/.test(src));
  }

  process.exit(ok ? 0 : 1);
})();
