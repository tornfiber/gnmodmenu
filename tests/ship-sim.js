// Simulates several sessions shipping to one remote, to prove scripts/ship.js keeps versions unique and loses
// nothing. Runs entirely in a temp folder with a throwaway bare repo; touches nothing real.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const SHIP = path.join(__dirname, '..', 'scripts', 'ship.js');
const S = 'gn-mod-menu.user.js';
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'sim', GIT_AUTHOR_EMAIL: 'sim@example.com', GIT_COMMITTER_NAME: 'sim', GIT_COMMITTER_EMAIL: 'sim@example.com',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false',
};
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ship = (cwd, ...args) => { const r = spawnSync(process.execPath, [SHIP, ...args], { cwd, env, encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }; };
const ver = (cwd) => (git(cwd, 'show', 'origin/main:' + S).match(/@version\s+(\S+)/) || [])[1];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ship-sim-'));
try {
  const remote = path.join(tmp, 'remote.git');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  const clone = n => { const d = path.join(tmp, n); git(tmp, 'clone', '-q', remote, d); return d; };
  const commit = (d, msg) => { git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', msg); };
  const edit = (d, from, to, v) => {
    const f = path.join(d, S); let t = fs.readFileSync(f, 'utf8').replace(from, to);
    if (v) t = t.replace(/(@version\s+)\S+/, (m, p) => p + v);
    fs.writeFileSync(f, t);
  };

  const seed = clone('seed');
  const lines = ['// ==UserScript==', '// @name  sim', '// @version      2.11.1', '// ==/UserScript==', ...Array.from({ length: 40 }, (_, i) => 'line ' + (i + 1))];
  fs.writeFileSync(path.join(seed, S), lines.join('\n') + '\n');
  fs.writeFileSync(path.join(seed, 'README.md'), 'hello\n');
  commit(seed, 'v2.11.1: base'); git(seed, 'push', '-q', 'origin', 'HEAD:main');

  const A = clone('A'), B = clone('B'), C = clone('C'), D = clone('D');
  edit(A, 'line 12', 'line 12 A', '2.11.2'); commit(A, 'v2.11.2: A change');
  edit(B, 'line 25', 'line 25 B', '2.11.2'); commit(B, 'v2.11.2: B change');   // same number as A: collision
  edit(C, 'line 38', 'line 38 C');           commit(C, 'v2.11.1: C change');   // forgot to bump
  fs.appendFileSync(path.join(D, 'README.md'), 'more\n'); commit(D, 'docs only');

  let r = ship(A);
  check('A ships and keeps its 2.11.2', r.code === 0 && ver(A) === '2.11.2', r.code ? r.out.slice(-300) : '');
  r = ship(B);
  check('B (also 2.11.2) is renumbered to 2.11.3', r.code === 0 && ver(B) === '2.11.3', r.code ? r.out.slice(-300) : '');
  r = ship(C);
  check('C (forgot to bump) becomes 2.11.4', r.code === 0 && ver(C) === '2.11.4', r.code ? r.out.slice(-300) : '');
  r = ship(D);
  check('docs-only change leaves the version at 2.11.4', r.code === 0 && ver(D) === '2.11.4', r.code ? r.out.slice(-300) : '');

  git(A, 'fetch', '-q', 'origin');
  const body = git(A, 'show', 'origin/main:' + S);
  check('every session\'s change survived', body.includes('line 12 A') && body.includes('line 25 B') && body.includes('line 38 C'));
  const subjects = git(A, 'log', '--format=%s', 'origin/main').split('\n');
  check('commit subjects carry the final versions',
    subjects.includes('v2.11.2: A change') && subjects.includes('v2.11.3: B change') && subjects.includes('v2.11.4: C change'), subjects.join(' | '));

  fs.appendFileSync(path.join(D, S), '// stray\n');
  r = ship(D);
  check('dirty tree without -m is refused', r.code !== 0 && /Uncommitted/.test(r.out));
  r = ship(D, '-m', 'x');
  check('-m is refused in the main clone', r.code !== 0 && /main clone/.test(r.out));
  git(D, 'checkout', '--', S);

  const E = path.join(tmp, 'wtE');
  git(D, 'fetch', '-q', 'origin');
  git(D, 'worktree', 'add', '-q', '-b', 'claude/e', E, 'origin/main');
  edit(E, 'line 5\n', 'line 5 E\n');
  r = ship(E, '-m', 'E change');
  check('worktree: -m commits, bumps to 2.11.5 and pushes', r.code === 0 && ver(E) === '2.11.5', r.code ? r.out.slice(-300) : '');
  r = ship(E);
  check('shipping again with nothing new is a no-op', r.code === 0 && /Nothing to ship/.test(r.out));
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* Windows may hold pack files briefly; harmless in %TEMP% */ }
}
process.exit(ok ? 0 : 1);