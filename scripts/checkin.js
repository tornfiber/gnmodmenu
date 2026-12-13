#!/usr/bin/env node
// Run at the START of every session. Read-only: fetches, then shows where things stand.
//   node scripts/checkin.js
const { git, tryGit, versionAt, fmtVersion, SCRIPT, repoRoot, isLinkedWorktree } = require('./lib');

console.log('Fetching origin...');
if (tryGit(['fetch', '--all', '--prune']) === null) console.log('  (fetch failed - offline? the numbers below may be stale)');

const root = repoRoot();
const linked = isLinkedWorktree();
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
const ahead = +git(['rev-list', '--count', 'origin/main..HEAD']);
const behind = +git(['rev-list', '--count', 'HEAD..origin/main']);
const lv = versionAt('HEAD'), ov = versionAt('origin/main');

console.log('\n== Where you are');
console.log('Folder : ' + root + (linked ? '  (own worktree)' : '  (MAIN CLONE - other sessions may be editing here; prefer a worktree)'));
console.log('Branch : ' + branch + `   (${ahead} ahead / ${behind} behind origin/main)`);
console.log('Version: ' + (lv ? fmtVersion(lv) : '?') + ' here, ' + (ov ? fmtVersion(ov) : '?') + ' on origin/main  (' + SCRIPT + ')');

const status = git(['status', '--short']);
console.log('\n== Uncommitted in this folder');
console.log(status || '(clean)');

console.log('\n== origin/main, latest 5');
console.log(git(['log', '--oneline', '-5', '--format=%h %s', 'origin/main']).split('\n').map(l => l.slice(0, 150)).join('\n'));

console.log('\n== Worktrees (one per session)');
console.log(git(['worktree', 'list']));

const sessions = tryGit(['show', 'origin/main:SESSIONS.md']);
console.log('\n== SESSIONS.md on origin/main');
console.log(sessions || '(no SESSIONS.md yet)');

console.log('\n== Before you start');
if (behind) console.log('- You are behind origin/main. `node scripts/ship.js` rebases for you; or `git rebase origin/main` now.');
if (!linked) console.log('- You are in the main clone. For a new topic: node scripts/new-session.js <topic>');
console.log('- Add a row to SESSIONS.md for what you are about to edit, and read HANDOFF.md.');