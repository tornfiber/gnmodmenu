// Property Auto-Takeover: target selection, 15s check cooldown, and takeover wiring.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <takeover-pure>'), b = src.indexOf('// </takeover-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { pickTakeoverTarget, nextTakeoverAction } = new Function(
  src.slice(a, b) + '\n;return { pickTakeoverTarget, nextTakeoverAction };'
)();

// ---- pickTakeoverTarget ----
{
  const props = [
    { id: 1, name: 'Casino', units_remaining: 50, character: { id: 99 } },
    { id: 2, name: 'Club', units_remaining: 0, takeover_pending: true, character: { id: 42 } },
    { id: 3, name: 'Docks', units_remaining: 0, takeover_available: true, last_check_id: 'chk1', character: { id: 42 } },
  ];
  check('auto skips own property and prefers takeover_available',
    pickTakeoverTarget(props, '__auto', 99)?.id === 3);
  check('auto picks takeover_pending / 0 strength when none available yet',
    pickTakeoverTarget(props.slice(0, 2), '__auto', 99)?.id === 2);
  check('explicit selection picks requested property',
    pickTakeoverTarget(props, '2', 99)?.id === 2);
  check('returns null when only own properties exist',
    pickTakeoverTarget([props[0]], '__auto', 99) === null);
}

// ---- nextTakeoverAction ----
{
  const now = 1_700_000_000_000;
  check('takeover_available + last_check_id -> takeover immediately',
    nextTakeoverAction({ id: 3, takeover_available: true, last_check_id: 'chk9' }, now).action === 'takeover');

  check('0 strength with no active check_wait_until -> check',
    nextTakeoverAction({ id: 2, units_remaining: 0, takeover_pending: true }, now).action === 'check');

  const future = new Date(now + 12_000).toISOString();
  const w = nextTakeoverAction({ id: 2, units_remaining: 0, takeover_pending: true, check_wait_until: future }, now);
  check('0 strength during 15s check cooldown -> wait remaining ms',
    w.action === 'wait' && w.ms >= 11_000 && w.ms <= 12_500);

  const s = nextTakeoverAction({ id: 1, units_remaining: 45 }, now);
  check('positive strength -> wait (capped at 30s)',
    s.action === 'wait' && s.ms === 30_000);
}

// ---- wiring ----
{
  check('wiring: #take-tog, #take-prop, stop.take, _MODULE_TOGS, _LATE_SELECTS, wire(takeTog)',
    /id="take-tog"/.test(src) &&
    /id="take-prop"/.test(src) &&
    /take:\s*false/.test(src) &&
    /'take'\]\.map/.test(src) &&
    /'take-prop'/.test(src) &&
    /wire\(takeTog,\s*takeStat,\s*'take',\s*runTakeover\)/.test(src));
  check('wiring: calls property/{id}/check and property/{id}/takeover',
    /POST\(`property\/\$\{prop\.id\}\/check`/.test(src) &&
    /POST\(`property\/\$\{prop\.id\}\/takeover`/.test(src));
}

process.exit(ok ? 0 : 1);
