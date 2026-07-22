/**
 * Gangster Nation — Mod Menu
 * Paste into DevTools console while on gangsternation.net
 * Press ` (backtick) to show/hide the panel at any time.
 */
(() => {
  if (document.getElementById('gn-mod-host')) {
    document.getElementById('gn-mod-host').remove();
    return;
  }

  const key = localStorage.getItem('gn-session-key');
  const cid = localStorage.getItem('gn-cid');
  if (!key) { alert('GN Mod: not logged in (no gn-session-key).'); return; }

  // ── API helpers ──────────────────────────────────────────────────────────
  const API = 'https://www.gangsternation.net/api';

  function hdrs(body = false) {
    const h = {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Authorization: `Bearer ${key}`,
      'GN-Version': '2',
      'GN-Interface': 'desktop',
      'GN-Platform': 'website',
    };
    if (cid) h['GN-CID'] = cid;
    if (body) h['Content-Type'] = 'application/json;charset=UTF-8';
    return h;
  }

  const GET  = path => fetch(`${API}/${path}`, { headers: hdrs() }).then(r => r.json());
  const POST = (path, data) => fetch(`${API}/${path}`, {
    method: 'POST', headers: hdrs(true), body: JSON.stringify(data),
  }).then(r => r.json());
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function parseWait(msg = '') {
    const m = msg.match(/(\d+)\s*second/);
    return m ? parseInt(m[1], 10) * 1000 : null;
  }

  // ── Inject panel (Shadow DOM keeps game CSS away) ────────────────────────
  const host = document.createElement('div');
  host.id = 'gn-mod-host';
  host.style.cssText = 'position:fixed;top:60px;right:20px;z-index:2147483647;font-family:sans-serif;';
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }

  #panel {
    width: 300px;
    background: #0a0e1a;
    border: 1px solid #1e2d4a;
    border-radius: 8px;
    overflow: hidden;
    box-shadow: 0 8px 32px rgba(0,0,0,.75);
    user-select: none;
  }

  /* ── Title bar ── */
  #titlebar {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 14px;
    background: #0d1526;
    border-bottom: 1px solid #1e2d4a;
    cursor: grab;
  }
  #titlebar:active { cursor: grabbing; }
  #title { font-size: 11px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; color: #4caf6e; }
  #tbright { display: flex; gap: 6px; }
  .tbtn {
    width: 22px; height: 22px; border-radius: 4px;
    border: 1px solid #1e2d4a; background: #111928;
    color: #8899aa; font-size: 13px; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: background .15s, color .15s;
  }
  .tbtn:hover { background: #1e2d4a; color: #fff; }

  /* ── Body ── */
  #body { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  #body.collapsed { display: none; }

  /* ── Feature cards ── */
  .feature {
    background: #0d1526; border: 1px solid #1e2d4a;
    border-radius: 6px; padding: 10px 12px;
  }
  .feat-row { display: flex; align-items: center; justify-content: space-between; }
  .feat-name { font-size: 13px; font-weight: 600; color: #cdd9e5; }
  .feat-desc { font-size: 10px; color: #4a607a; margin-top: 4px; line-height: 1.4; }

  /* ── Toggle switch ── */
  .toggle { position: relative; width: 40px; height: 22px; flex-shrink: 0; margin-left: 8px; }
  .toggle input { opacity: 0; width: 0; height: 0; }
  .slider {
    position: absolute; inset: 0; background: #1e2d4a;
    border-radius: 22px; cursor: pointer; transition: background .2s;
  }
  .slider::before {
    content: ''; position: absolute;
    width: 16px; height: 16px; left: 3px; top: 3px;
    background: #4a607a; border-radius: 50%;
    transition: transform .2s, background .2s;
  }
  .toggle input:checked + .slider { background: #1b4d2e; }
  .toggle input:checked + .slider::before { transform: translateX(18px); background: #4caf6e; }

  /* ── Status badge ── */
  .status {
    font-size: 10px; padding: 2px 7px; border-radius: 10px;
    font-weight: 700; letter-spacing: .5px;
    background: #1e2d4a; color: #4a607a;
    transition: background .2s, color .2s;
  }
  .status.running { background: #1b4d2e; color: #4caf6e; }
  .status.waiting { background: #3a2d0a; color: #c8962a; }
  .status.error   { background: #3a0a0a; color: #c84a4a; }

  /* ── Log ── */
  #log-wrap { background: #060b14; border: 1px solid #1e2d4a; border-radius: 6px; overflow: hidden; }
  #log-hdr {
    padding: 6px 10px; font-size: 10px; letter-spacing: 1.5px;
    text-transform: uppercase; color: #4a607a;
    border-bottom: 1px solid #0d1526;
    display: flex; justify-content: space-between; align-items: center;
  }
  #clear-log { cursor: pointer; color: #2a3f5a; font-size: 10px; background: none; border: none; padding: 0; }
  #clear-log:hover { color: #8899aa; }
  #log {
    height: 130px; overflow-y: auto; padding: 6px 10px;
    display: flex; flex-direction: column; gap: 3px;
    scrollbar-width: thin; scrollbar-color: #1e2d4a transparent;
  }
  .ll { font-size: 11px; line-height: 1.4; color: #8899aa; font-family: monospace; white-space: pre-wrap; word-break: break-all; }
  .ll.good  { color: #4caf6e; }
  .ll.warn  { color: #c8962a; }
  .ll.err   { color: #c84a4a; }
  .ll.info  { color: #4a8fc8; }
</style>

<div id="panel">
  <div id="titlebar">
    <span id="title">⚡ GN Mod Menu</span>
    <div id="tbright">
      <button class="tbtn" id="btn-min">–</button>
      <button class="tbtn" id="btn-close">✕</button>
    </div>
  </div>
  <div id="body">

    <div class="feature">
      <div class="feat-row">
        <span class="feat-name">🔐 Safe Cracker</span>
        <div style="display:flex;align-items:center">
          <span class="status" id="safe-stat">OFF</span>
          <label class="toggle"><input type="checkbox" id="safe-tog"><span class="slider"></span></label>
        </div>
      </div>
      <div class="feat-desc">Binary-searches the safe continuously. Auto-waits on rate limits.</div>
    </div>

    <div class="feature">
      <div class="feat-row">
        <span class="feat-name">🐎 Horse Auto-Bet</span>
        <div style="display:flex;align-items:center">
          <span class="status" id="hors-stat">OFF</span>
          <label class="toggle"><input type="checkbox" id="hors-tog"><span class="slider"></span></label>
        </div>
      </div>
      <div class="feat-desc">3-horse races only — bets max on the 2 highest-odds horses.</div>
    </div>

    <div id="log-wrap">
      <div id="log-hdr">
        <span>Activity Log</span>
        <button id="clear-log">clear</button>
      </div>
      <div id="log"></div>
    </div>

  </div>
</div>`;

  // ── UI refs ──────────────────────────────────────────────────────────────
  const panel    = shadow.getElementById('panel');
  const body$    = shadow.getElementById('body');
  const titlebar = shadow.getElementById('titlebar');
  const logEl    = shadow.getElementById('log');
  const safeStat = shadow.getElementById('safe-stat');
  const horsStat = shadow.getElementById('hors-stat');
  const safeTog  = shadow.getElementById('safe-tog');
  const horsTog  = shadow.getElementById('hors-tog');

  shadow.getElementById('clear-log').onclick = () => logEl.innerHTML = '';
  shadow.getElementById('btn-close').onclick = () => host.remove();
  let minimised = false;
  shadow.getElementById('btn-min').onclick = () => {
    minimised = !minimised;
    body$.classList.toggle('collapsed', minimised);
    shadow.getElementById('btn-min').textContent = minimised ? '+' : '–';
  };

  // ── Logging ──────────────────────────────────────────────────────────────
  function log(msg, cls = '') {
    const t = new Date().toLocaleTimeString('en-GB', { hour12: false });
    const el = Object.assign(document.createElement('div'), { className: 'll' + (cls ? ' ' + cls : ''), textContent: `[${t}] ${msg}` });
    logEl.appendChild(el);
    logEl.scrollTop = logEl.scrollHeight;
    while (logEl.children.length > 200) logEl.firstChild.remove();
  }

  function setStat(el, s) {
    el.textContent = s;
    el.className = 'status' + (s === 'RUNNING' ? ' running' : s === 'WAITING' ? ' waiting' : s === 'ERROR' ? ' error' : '');
  }

  // ── Drag ─────────────────────────────────────────────────────────────────
  let drag = false, ox = 0, oy = 0;
  titlebar.addEventListener('mousedown', e => {
    drag = true;
    const r = host.getBoundingClientRect();
    ox = e.clientX - r.left; oy = e.clientY - r.top;
  });
  document.addEventListener('mousemove', e => {
    if (!drag) return;
    host.style.right = 'auto';
    host.style.left  = (e.clientX - ox) + 'px';
    host.style.top   = (e.clientY - oy) + 'px';
  });
  document.addEventListener('mouseup', () => drag = false);
  document.addEventListener('keydown', e => {
    if (e.key === '`') host.style.display = host.style.display === 'none' ? '' : 'none';
  });

  // ── Stop flags ───────────────────────────────────────────────────────────
  const stop = { safe: false, hors: false };

  // ── Safe Cracker ─────────────────────────────────────────────────────────
  async function runSafe() {
    log('Safe Cracker started', 'info');
    while (!stop.safe) {
      log('Fetching safe…');
      const init = await GET('safe');
      if (init.type === 'error') { log('❌ ' + init.context?.message, 'err'); break; }

      let { safe_id, holding, range, last_attempts = [] } = init.payload;
      let lo = range?.[0] ?? 1000, hi = range?.[1] ?? 9999;

      for (const a of last_attempts) {
        const g = Number(a.guess);
        if (a.clue === 'up'   && g + 1 > lo) lo = g + 1;
        if (a.clue === 'down' && g - 1 < hi) hi = g - 1;
      }
      log(`Safe #${safe_id} | $${holding?.toLocaleString()} | range ${lo}–${hi}`, 'info');

      let n = 0;
      while (lo <= hi && !stop.safe) {
        const guess = Math.floor((lo + hi) / 2);
        n++;
        log(`[${n}] guess ${guess}`);
        const res = await POST('safe', { safe_id, guess: String(guess) });

        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          if (res.context?.code === 'safe_cracked') { log('💀 Someone cracked it — next safe', 'warn'); break; }
          const wait = parseWait(msg);
          if (wait) {
            setStat(safeStat, 'WAITING');
            log(`⏳ ${wait / 1000}s wait…`, 'warn');
            await sleep(wait);
            setStat(safeStat, 'RUNNING');
            n--; continue;
          }
          log('❌ ' + msg, 'err');
          safeTog.checked = false; setStat(safeStat, 'ERROR'); return;
        }

        const att = res.payload?.attempt ?? {};
        const rng = res.payload?.range;
        if (rng) { lo = rng[0]; hi = rng[1]; }

        if (att.success) { log(`🏆 Cracked! ${guess} | $${att.holding?.toLocaleString()}`, 'good'); break; }
        if (att.clue === 'up')   { lo = guess + 1; log(`  ↑ higher (${lo}–${hi})`); }
        else if (att.clue === 'down') { hi = guess - 1; log(`  ↓ lower (${lo}–${hi})`); }
        else { log(`? clue=${att.clue}`, 'warn'); break; }
        await sleep(400);
      }
      if (!stop.safe) await sleep(1000);
    }
    log('Safe Cracker stopped', 'info');
    setStat(safeStat, 'OFF');
  }

  // ── Horse Auto-Bet ───────────────────────────────────────────────────────
  async function runHorses() {
    log('Horse Auto-Bet started', 'info');
    const checked = new Set();

    while (!stop.hors) {
      const list = await GET('horseracing');
      if (list.type === 'error') { log('❌ ' + list.context?.message, 'err'); break; }

      const targets = (list.payload?.races?.items ?? []).filter(r =>
        r.state === 'scheduled' && r.horse_count === 3 && !checked.has(r.id)
      );

      if (!targets.length) {
        log('No new 3-horse races — retry in 30s');
        setStat(horsStat, 'WAITING');
        await sleep(30_000);
        setStat(horsStat, 'RUNNING');
        continue;
      }

      for (const race of targets) {
        if (stop.hors) break;
        checked.add(race.id);
        log(`Race #${race.id} (3🐎)…`, 'info');

        const detail = await GET(`horseracing/${race.id}`);
        if (detail.type === 'error') { log('  ⚠ ' + detail.context?.message, 'warn'); continue; }

        const rd      = detail.payload?.race;
        const amounts = detail.payload?.bet_amounts?.money ?? [];
        const curBets = detail.payload?.current_bets ?? {};
        const maxBet  = amounts[amounts.length - 1];

        if (!rd || !maxBet || rd.state !== 'scheduled') {
          log(`  Skipped (#${race.id} not ready)`, 'warn'); continue;
        }

        const picks = [...rd.horses].sort((a, b) => b.odds_decimal - a.odds_decimal).slice(0, 2);
        log(`  Betting $${maxBet.toLocaleString()} on: ${picks.map(h => `${h.name}(${h.odds_decimal}x)`).join(', ')}`);

        for (const horse of picks) {
          if (stop.hors) break;
          if (curBets[horse.number]) { log(`  Already bet on ${horse.name}`, 'warn'); continue; }

          const res = await POST(`horseracing/${race.id}/bet`, { asset: 'money', amount: maxBet, horse_number: horse.number });

          if (res.success) {
            log(`  ✅ ${horse.name}`, 'good');
          } else {
            const msg  = res.error?.message ?? res.context?.message ?? '?';
            const wait = parseWait(msg);
            if (wait) {
              setStat(horsStat, 'WAITING');
              log(`  ⏳ ${wait / 1000}s wait…`, 'warn');
              await sleep(wait);
              setStat(horsStat, 'RUNNING');
              const r2 = await POST(`horseracing/${race.id}/bet`, { asset: 'money', amount: maxBet, horse_number: horse.number });
              log(r2.success ? `  ✅ ${horse.name}` : `  ❌ ${r2.error?.message ?? r2.context?.message}`, r2.success ? 'good' : 'err');
            } else {
              log(`  ❌ ${msg}`, 'err');
            }
          }
          await sleep(600);
        }
      }
      if (!stop.hors) await sleep(30_000);
    }
    log('Horse Auto-Bet stopped', 'info');
    setStat(horsStat, 'OFF');
  }

  // ── Toggle wiring ────────────────────────────────────────────────────────
  safeTog.addEventListener('change', () => {
    if (safeTog.checked) {
      stop.safe = false; setStat(safeStat, 'RUNNING');
      runSafe().catch(e => { log('💥 ' + e.message, 'err'); setStat(safeStat, 'ERROR'); safeTog.checked = false; });
    } else {
      stop.safe = true;
    }
  });

  horsTog.addEventListener('change', () => {
    if (horsTog.checked) {
      stop.hors = false; setStat(horsStat, 'RUNNING');
      runHorses().catch(e => { log('💥 ' + e.message, 'err'); setStat(horsStat, 'ERROR'); horsTog.checked = false; });
    } else {
      stop.hors = true;
    }
  });

  log('Ready  ·  press ` to hide/show', 'good');
})();
