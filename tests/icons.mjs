import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = f => path.join(HERE, 'fixtures', f);
const dir = path.resolve(HERE, '..') + path.sep;
const R = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ───────────────────── 1. the bridge's setInterval hook ─────────────────────
{
  const src = R(dir + 'gn-image-bridge.user.js');
  const calls = []; let nextId = 100;
  const uw = {
    setInterval(fn, ms, ...a) { calls.push(['set', ms, a]); return ++nextId; },
    clearInterval(id) { calls.push(['clear', id]); },
  };
  new Function('unsafeWindow', 'GM_xmlhttpRequest', src)(uw, () => {});
  check('bridge reports version 1.1.0', uw.__gnImageBridge === '1.1.0');

  const idOther = uw.setInterval(() => 1, 15000);
  const idWrongMs = uw.setInterval(eval('(async()=>{const t=await P.get("state",{silent:!0})})'), 5000);
  check('other 15 s interval is not captured', uw.__gnStatePoll === undefined && idOther === 101);
  check('state-looking interval with another delay is not captured', uw.__gnStatePoll === undefined && idWrongMs === 102);

  const gamePoll = eval('(async()=>{if((["android"].indexOf(1)>=0)&&0)return;const t=await P.get("state",{silent:!0});t.success?1:2})');
  const id = uw.setInterval(gamePoll, 15000, 'extra');
  check('the game\'s state poll (15 s, get("state")) is captured', uw.__gnStatePoll === gamePoll);
  check('interval id and extra args pass straight through', id === 103 && calls.some(c => c[0] === 'set' && c[1] === 15000 && c[2][0] === 'extra'));

  uw.clearInterval(999);
  check('clearing some other interval keeps the poll', uw.__gnStatePoll === gamePoll);
  uw.clearInterval(id);
  check('clearing the game\'s poll forgets it', uw.__gnStatePoll === undefined);
  check('clearInterval still reaches the real one', calls.filter(c => c[0] === 'clear').length === 2);
}

// ───────────────────── 2. main script: refresh + local answer ─────────────────────
{
  const main = R(dir + 'gn-mod-menu.user.js');
  const topUp = (main.match(/function topUpGameTimers\(j\) \{[\s\S]*?\n  \}\n/) || [])[0];
  const fnText = R(FIX('patch-icons-fn.txt'));
  const branchText = R(FIX('patch-icons-branch.txt'));
  check('real topUpGameTimers found in the patched script', !!topUp);
  check('patched script wires the refresh in (3 places)',
    main.includes('scheduleIconRefresh();') && main.includes('function scheduleIconRefresh()') && main.includes('// The poll we triggered ourselves'));

  function env({ dirty = ['crime'], iconSync = true, pollFn = true }) {
    const logs = [];
    const win = {};
    const refStub = id => (id === 'icon-sync' ? { checked: iconSync } : null);
    const code = `
      let _dead = false, _pokeT = null, _pokeWarned = false, _instantFlag = false;
      const _timersDirty = new Set(DIRTY);
      const _timersRaw = { crime: { timestamp: 123, reset_cost: 5 }, bomb: { timestamp: 456 }, safe: { timestamp: 789 } };
      ${topUp}
      ${fnText}
      function patchedFetch(input, init, _mine) {
        const url = typeof input === 'string' ? input : '';
        ${branchText}
        return 'REAL-NETWORK';
      }
      return { scheduleIconRefresh, patchedFetch, flag: () => _instantFlag, setFlag: v => { _instantFlag = v; }, dirty: () => _timersDirty.size, timer: () => _pokeT };`;
    const api = new Function('DIRTY', 'ref', 'log', 'window', 'Response', code)(dirty, refStub, (m, t) => logs.push(t + ': ' + m), win, Response);
    const seen = { polls: 0, replies: [] };
    if (pollFn) win.__gnStatePoll = () => { seen.polls++; seen.replies.push(api.patchedFetch('https://www.gangsternation.net/api/state', {}, false)); return Promise.resolve(); };
    return { api, win, logs, seen };
  }

  // a timer learned from one of our requests -> the game's poll runs once and is answered locally
  let e = env({ dirty: ['crime'] });
  e.api.scheduleIconRefresh();
  await sleep(300);
  const rep = await e.seen.replies[0];
  check('poll ran exactly once', e.seen.polls === 1);
  check('it was answered locally (a Response, not the network)', rep instanceof Response && rep.status === 200);
  const body = await rep.json();
  check('reply is a success carrying state.timers.crime for the game', body.type === 'success' && body.state.timers.crime.timestamp === 123 && body.state.timers.crime.reset_cost === 5, JSON.stringify(body));
  check('dirty list consumed, flag cleared', e.api.dirty() === 0 && e.api.flag() === false);

  // several timers from one reply -> still one poll, all timers in it
  e = env({ dirty: ['crime', 'bomb', 'safe'] });
  e.api.scheduleIconRefresh(); e.api.scheduleIconRefresh(); e.api.scheduleIconRefresh();
  await sleep(300);
  const body2 = await (await e.seen.replies[0]).json();
  check('three requests in a burst -> one poll with all three timers', e.seen.polls === 1 && Object.keys(body2.state.timers).sort().join() === 'bomb,crime,safe');

  // no bridge: warns once, never polls
  e = env({ pollFn: false });
  e.api.scheduleIconRefresh(); e.api.scheduleIconRefresh();
  await sleep(200);
  check('no bridge -> no poll, a single hint in the log', e.seen.polls === 0 && e.logs.filter(l => /GN Image Bridge/.test(l)).length === 1, e.logs.join(' | '));

  // icon sync switched off in the panel
  e = env({ iconSync: false });
  e.api.scheduleIconRefresh();
  await sleep(250);
  check('icon-sync off -> nothing happens', e.seen.polls === 0 && e.api.dirty() === 1);

  // nothing learned -> nothing to do
  e = env({ dirty: [] });
  e.api.scheduleIconRefresh();
  await sleep(250);
  check('nothing dirty -> no poll', e.seen.polls === 0);

  // the fetch branch must leave everything else alone
  e = env({ dirty: ['crime'] });
  e.api.setFlag(true);
  check('our own request to /state is never answered locally', e.api.patchedFetch('https://www.gangsternation.net/api/state', {}, true) === 'REAL-NETWORK' && e.api.flag() === true);
  check('other endpoints are untouched while the flag is set', e.api.patchedFetch('https://www.gangsternation.net/api/crimes', {}, false) === 'REAL-NETWORK' && e.api.flag() === true);
  check('a POST to /state is untouched', e.api.patchedFetch('https://www.gangsternation.net/api/state', { method: 'POST' }, false) === 'REAL-NETWORK');
  e = env({ dirty: [] });
  e.api.setFlag(true);
  check('flag set but nothing to add -> the game\'s poll goes to the network normally', e.api.patchedFetch('https://www.gangsternation.net/api/state', {}, false) === 'REAL-NETWORK' && e.api.flag() === false);

  // the game never asks -> the flag is dropped
  e = env({ dirty: ['crime'], pollFn: false });
  e.win.__gnStatePoll = () => Promise.resolve();      // a poll that never reaches fetch
  e.api.scheduleIconRefresh();
  await sleep(300);
  check('flag raised while waiting for the game\'s request', e.api.flag() === true);
  await sleep(2200);
  check('flag dropped after 2 s if the game never asked', e.api.flag() === false);
}

console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
process.exit(ok ? 0 : 1);
