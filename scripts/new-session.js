#!/usr/bin/env node
// Creates a separate working folder + branch for one session, next to the main clone.
//   node scripts/new-session.js <topic>      e.g.  node scripts/new-session.js armed-robbery
// Result: ..\wt-<topic> on branch claude/<topic>, starting from the latest origin/main.
const path = require('path');
const fs = require('fs');
const { git, tryGit } = require('./lib');

const topic = process.argv[2];
if (!topic || !/^[a-z0-9][a-z0-9-]*$/.test(topic)) {
  console.error('Usage: node scripts/new-session.js <topic>   (lowercase letters, digits and dashes only)');
  process.exit(1);
}
if (tryGit(['fetch', 'origin', '--prune']) === null) console.log('(fetch failed - starting from the last known origin/main)');

const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
const mainClone = path.dirname(commonDir);            // <clone>/.git -> <clone>
const target = path.join(path.dirname(mainClone), 'wt-' + topic);
const branch = 'claude/' + topic;

if (fs.existsSync(target)) { console.error('Folder already exists: ' + target); process.exit(1); }
if (tryGit(['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch]) !== null) {
  console.error('Branch already exists: ' + branch + '  (pick another topic, or `git worktree add` it yourself)'); process.exit(1);
}
git(['worktree', 'add', '-b', branch, target, 'origin/main']);
console.log('Created ' + target + '  on branch ' + branch);
console.log('\nNext:');
console.log('  cd ' + target);
console.log('  node scripts/checkin.js');
console.log('  (add your row to SESSIONS.md, do the work, then)  node scripts/ship.js -m "what changed"');
console.log('When the work is shipped:  git worktree remove ' + target + '  &&  git branch -d ' + branch);