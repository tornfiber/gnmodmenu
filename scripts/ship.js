#!/usr/bin/env node
// One command to land your work on main:  fetch -> rebase -> version bump -> tests -> push.
//   node scripts/ship.js [-m "message"] [--minor] [--dry-run] [--no-tests]
//
//  -m "msg"     commit all changes to TRACKED files first (linked worktrees only; new files need `git add`)
//  --minor      if a bump is needed, bump the minor number (2.11.x -> 2.12.0) instead of the patch number
//  --dry-run    do everything except the push
//  --no-tests   skip tests/run-all.js (not recommended)
//
// Version rule: the version is only touched if gn-mod-menu.user.js changed AND its @version is not already
// higher than the one on origin/main. Then it becomes origin/main's version + 1, so two sessions can never
// push the same number. Nothing is ever force-pushed.
const fs = require('fs');
const path = require('path');
const { git, tryGit, spawnSync, VERSION_RE, cmpVersion, fmtVersion, versionAt, repoRoot, isLinkedWorktree, SCRIPT } = require('./lib');

const argv = process.argv.slice(2);
const has = f => argv.includes(f);
if (has('-h') || has('--help')) {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  process.exit(0);
}
const mi = argv.indexOf('-m');
const message = mi >= 0 ? argv[mi + 1] : null;
const dry = has('--dry-run');
const die = msg => { console.error('\nERROR: ' + msg); process.exit(1); };

process.chdir(repoRoot());
console.log('Branch: ' + git(['rev-parse', '--abbrev-ref', 'HEAD']));
if (tryGit(['fetch', 'origin', '--prune']) === null) die('git fetch failed (offline?).');

// 1. commit tracked changes if asked, otherwise insist on a clean tree
const dirty = git(['status', '--porcelain', '--untracked-files=no']);
if (dirty) {
  if (!message) die('Uncommitted changes to tracked files:\n' + dirty + '\nCommit them, or re-run with -m "what changed".');
  if (!isLinkedWorktree()) die('This is the main clone, which other sessions may also be editing, so -m will not commit everything in it.\nUse a worktree (node scripts/new-session.js <topic>) or commit by hand.');
  git(['commit', '-a', '-m', message]);
  console.log('Committed tracked changes.');
}
const untracked = git(['status', '--porcelain']).split('\n').filter(l => l.startsWith('??'));
if (untracked.length) console.log('Note: untracked files are NOT shipped (git add them first if they should be):\n  ' + untracked.join('\n  '));

// 2. anything to ship?
if (+git(['rev-list', '--count', 'origin/main..HEAD']) === 0) { console.log('Nothing to ship: no commits ahead of origin/main.'); process.exit(0); }

// 3. rebase onto the latest main
const behind = +git(['rev-list', '--count', 'HEAD..origin/main']);
if (behind) {
  console.log(`origin/main is ${behind} commit(s) ahead; rebasing...`);
  const r = spawnSync('git', ['rebase', 'origin/main'], { encoding: 'utf8' });
  if (r.status !== 0) {
    const files = tryGit(['diff', '--name-only', '--diff-filter=U']) || '(unknown)';
    spawnSync('git', ['rebase', '--abort']);
    die('Rebase hit conflicts in:\n  ' + files.replace(/\n/g, '\n  ') + '\nRebase aborted, nothing changed. Run `git rebase origin/main`, resolve, then re-run this script.');
  }
}

// 4. version
const originVer = versionAt('origin/main');
let headVer = versionAt('HEAD');
if (!originVer || !headVer) die('Could not read // @version from ' + SCRIPT);
const scriptChanged = !!git(['diff', '--name-only', 'origin/main', 'HEAD', '--', SCRIPT]);
if (!scriptChanged) {
  console.log('Version: ' + SCRIPT + ' unchanged, no bump needed.');
} else if (cmpVersion(headVer, originVer) > 0) {
  console.log(`Version: ${fmtVersion(headVer)} is already above origin/main (${fmtVersion(originVer)}), keeping it.`);
} else {
  const next = has('--minor') ? [originVer[0], originVer[1] + 1, 0] : [originVer[0], originVer[1], originVer[2] + 1];
  const file = path.join(process.cwd(), SCRIPT);
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace(VERSION_RE, (m, pre) => pre + fmtVersion(next)));
  const last = git(['log', '-1', '--format=%B']);
  if (/^v\d+\.\d+\.\d+:/.test(last)) {
    // repo convention: commit subject starts with the version; keep them in step
    git(['commit', '--amend', '-a', '-F', '-'], { input: last.replace(/^v\d+\.\d+\.\d+:/, 'v' + fmtVersion(next) + ':'), stdio: ['pipe', 'pipe', 'pipe'] });
  } else {
    git(['commit', '-a', '-m', `v${fmtVersion(next)}: version bump`]);
  }
  console.log(`Version: ${fmtVersion(headVer)} collided with or trailed origin/main (${fmtVersion(originVer)}) -> now ${fmtVersion(next)}`);
  headVer = next;
}

// 5. tests
if (!has('--no-tests') && fs.existsSync(path.join('tests', 'run-all.js'))) {
  console.log('\nRunning tests...');
  if (spawnSync(process.execPath, [path.join('tests', 'run-all.js')], { stdio: 'inherit' }).status !== 0) die('Tests failed - not pushing. Fix them and re-run (your commits are kept locally).');
}

// 6. push
console.log('\nWill push to origin/main:');
console.log(git(['log', '--format=  %h %s', 'origin/main..HEAD']).split('\n').map(l => l.slice(0, 160)).join('\n'));
console.log(`Version: ${fmtVersion(originVer)} -> ${fmtVersion(headVer)}`);
if (dry) { console.log('\n(dry run: not pushing)'); process.exit(0); }
const p = spawnSync('git', ['push', 'origin', 'HEAD:main'], { encoding: 'utf8' });
process.stdout.write(p.stdout || ''); process.stderr.write(p.stderr || '');
if (p.status !== 0) die('Push rejected (main probably moved while you were shipping). Run this script again; it will rebase and re-number.');
console.log('\nShipped.');