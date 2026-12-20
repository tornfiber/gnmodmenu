// Error handling coverage: every polling module handles retryable errors without dying.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

for (const fn of ['runSafe', 'runCrimes', 'runBullets', 'runExtortion', 'runPoliceChase', 'runBomb', 'runScratch', 'runFraud', 'runLooting', 'runRobbery', 'runVehicleTheft', 'runGarageTracker', 'runTakeover', 'runExchange', 'runSlots']) {
  const idx = src.indexOf(`async function ${fn}(`);
  const next = src.indexOf('\n  async function ', idx + 20);
  const body = idx >= 0 ? src.slice(idx, next > idx ? next : idx + 4000) : '';
  check(`${fn} handles isPrisonError`, /isPrisonError/.test(body));
  check(`${fn} handles isRetryableError`, /isRetryableError/.test(body));
}

process.exit(ok ? 0 : 1);
