const fs = require('fs');
const code = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'patch-errored-on.txt'), 'utf8');

// stand-ins: a panel with some checkboxes and status labels
function collect(boxes, stats) {
  const _MODULE_TOGS = ['safe-tog', 'crim-tog', 'sync-tog'];
  const shadow = { querySelectorAll: () => boxes.map(([id, checked]) => ({ id, checked })) };
  const ref = id => (id in stats ? { textContent: stats[id] } : null);
  const checks = {};
  new Function('shadow', '_MODULE_TOGS', 'ref', 'checks', code)(shadow, _MODULE_TOGS, ref, checks);
  return checks;
}

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

let c = collect([['safe-tog', false], ['crim-tog', true], ['sync-tog', false], ['loot-vehicles', false]],
                { 'safe-stat': 'ERROR', 'crim-stat': 'RUNNING', 'sync-stat': 'OFF' });
check('errored module (off + ERROR) is saved as ON', c['safe-tog'] === true);
check('running module stays ON', c['crim-tog'] === true);
check('module the user switched off (OFF) stays OFF', c['sync-tog'] === false);
check('plain checkbox is never touched', c['loot-vehicles'] === false);

c = collect([['safe-tog', false]], { 'safe-stat': 'WAITING' });
check('off + WAITING is OFF', c['safe-tog'] === false);

c = collect([['safe-tog', false]], {});
check('module with no status label does not crash, stays OFF', c['safe-tog'] === false);

c = collect([['loot-vehicles', false]], { 'loot-vehicles': 'ERROR' });
check('ERROR on a non-module id is ignored', c['loot-vehicles'] === false);

console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
process.exit(ok ? 0 : 1);
