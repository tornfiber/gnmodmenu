// Shared helpers for the session scripts. Plain Node, no dependencies.
const { execFileSync, spawnSync } = require('child_process');

const SCRIPT = 'gn-mod-menu.user.js';

function git(args, opts = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts,
  }).replace(/\r?\n$/, '');
}
function tryGit(args, opts) { try { return git(args, opts); } catch (e) { return null; } }

const VERSION_RE = /(\/\/ @version\s+)(\d+)\.(\d+)\.(\d+)/;
function parseVersion(text) {
  const m = text && text.match(VERSION_RE);
  return m ? [+m[2], +m[3], +m[4]] : null;
}
const cmpVersion = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const fmtVersion = v => v.join('.');
const versionAt = ref => parseVersion(tryGit(['show', `${ref}:${SCRIPT}`]));

const repoRoot = () => git(['rev-parse', '--show-toplevel']);
// true when this folder is a `git worktree add` folder, false for the original clone
const isLinkedWorktree = () =>
  git(['rev-parse', '--path-format=absolute', '--git-dir']) !== git(['rev-parse', '--path-format=absolute', '--git-common-dir']);

module.exports = { SCRIPT, git, tryGit, spawnSync, VERSION_RE, parseVersion, cmpVersion, fmtVersion, versionAt, repoRoot, isLinkedWorktree };