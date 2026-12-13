#!/usr/bin/env node
// Runs every test in tests/ (*.js and *.mjs) against the repo's current gn-mod-menu.user.js.
// A test fails if it exits non-zero OR prints a line that starts with FAIL.
// Usage: node tests/run-all.js [name-filter]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const here = __dirname;
const filter = process.argv[2];
const files = fs.readdirSync(here)
  .filter(f => /\.(js|mjs)$/.test(f) && f !== 'run-all.js')
  .filter(f => !filter || f.includes(filter))
  .sort();

// Syntax-check the userscript itself first: a typo there breaks every module.
const script = path.join(here, '..', 'gn-mod-menu.user.js');
const chk = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
let failed = 0;
if (chk.status !== 0) { console.log('FAIL syntax  gn-mod-menu.user.js\n' + chk.stderr); failed++; }
else console.log('ok   syntax  gn-mod-menu.user.js');

for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(here, f)], { encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const lines = out.split(/\r?\n/);
  const pass = lines.filter(l => /^PASS\b/.test(l)).length;
  const fails = lines.filter(l => /^FAIL\b/.test(l));
  const bad = r.status !== 0 || fails.length > 0 || r.error;
  console.log((bad ? 'FAIL ' : 'ok   ') + f.padEnd(18) + pass + ' passed' + (fails.length ? ', ' + fails.length + ' failed' : '') + (r.status !== 0 ? ', exit ' + r.status : ''));
  if (bad) { failed++; console.log(lines.filter(l => l.trim()).slice(-15).map(l => '       ' + l).join('\n')); }
}
console.log(failed ? '\n' + failed + ' test file(s) failed' : '\nall tests passed');
process.exit(failed ? 1 : 0);