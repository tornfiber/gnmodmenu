/**
 * Gangster Nation — Mod Menu
 * Paste into DevTools console while on gangsternation.net
 * Press  `  (backtick) to show/hide the panel.
 */
(() => {
  if (document.getElementById('gn-mod-host')) {
    document.getElementById('gn-mod-host').remove();
    return; // toggle off if already injected
  }

  // ── Credentials ────────────────────────────────────────────────────────
  const key = localStorage.getItem('gn-session-key');
  const cid = localStorage.getItem('gn-cid');
  if (!key) { alert('GN Mod: not logged in (no gn-session-key).'); return; }

  // ── API ────────────────────────────────────────────────────────────────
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

  async function GET(path) {
    const r = await fetch(`${API}/${path}`, { headers: hdrs() });
    return r.json();
  }
  async function POST(path, data) {
    const r = await fetch(`${API}/${path}`, {
      method: 'POST', headers: hdrs(true), body: JSON.stringify(data),
    });
    return r.json();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function parseWait(msg = '') {
    const m = msg.match(/(\d+)\s*second/);
    return m ? parseInt(m[1], 10) * 1000 : null;
  }

  // ── UI shell (Shadow DOM) ───────────────────────────────────────────────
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
      box-shadow: 0 8px 32px rgba(0,0,0,.7);
      user-select: none;
    }

    #titlebar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 14px;
      background: #0d1526;
      border-bottom: 1px solid #1e2d4a;
      cursor: grab;
    }
    #titlebar:active { cursor: grabbing; }
    #title {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 2px;
      text-transform: uppercase;
      color: #4caf6e;
    }
    #tbright { display: flex; gap: 6px; }
    .tbtn {
      width: 20px; height: 20px;
      border-radius: 4px;
      border: 1px solid #1e2d4a;
      background: #111928;
      color: #8899aa;
      font-size: 12px;
      cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      transition: background .15s, color .15s;
    }
    .tbtn:hover { background: #1e2d4a; color: #fff; }

    #body { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    #body.collapsed { display: none; }

    .feature {
      background: #0d1526;
      border: 1px solid #1e2d4a;
      border-radius: 6px;
      padding: 10px 12px;
    }
    .feat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .feat-name {
      font-size: 13px;
      font-weight: 600;
      color: #cdd9e5;
    }
    .feat-icon { margin-right: 6px; }
    .feat-desc {
      font-size: 10px;
      color: #4a607a;
      margin-top: 4px;
      line-height: 1.4;
    }

    /* Toggle switch */
    .toggle { position: relative; width: 40px; height: 22px; flex-shrink: 0; }
    .toggle input { opacity: 0; width: 0; height: 0; }
    .slider {
      position: absolute; inset: 0;
      background: #1e2d4a;
      border-radius: 22px;
      cursor: pointer;
      transition: background .2s;
    }
    .slider::before {
      content: '';
      position: absolute;
      width: 16px; height: 16px;
      left: 3px; top: 3px;
      background: #4a607a;
      border-radius: 50%;
      transition: transform .2s, background .2s;
    }
    .toggle input:checked + .slider { background: #1b4d2e; }
    .toggle input:checked + .slider::before {
      transform: translateX(18px);
      background: #4caf6e;
    }

    /* Status badge */
    .status {
      font-size: 10px;
      padding: 2px 7px;
      border-radius: 10px;
      margin-left: 8px;
      font-weight: 600;
      letter-spacing: .5px;
      background: #1e2d4a;
      color: #4a607a;
    }
    .status.running { background: #1b4d2e; color: #4caf6e; }
    .status.waiting { background: #3a2d0a; color: #c8962a; }

    /* Log */
    #log-wrap {
      background: #060b14;
      border: 1px solid #1e2d4a;
      border-radius: 6px;
      overflow: hidden;
    }
    #log-hdr {
      padding: 6px 10px;
      font-size: 10px;
      letter-spacing: 1.5px;
      text-transform: uppercase;
      color: #4a607a;
      border-bottom: 1px solid #0d1526;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    #clear-log {
      cursor: pointer; color: #2a3f5a; font-size: 10px;
      background: none; border: none; padding: 0;
    }
    #clear-log:hover { color: #8899aa; }
    #log {
      height: 120px;
      overflow-y: auto;
      padding: 6px 10px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      scrollbar-width: thin;
      scrollbar-color: #1e2d4a transparent;
    }
    .log-line {
      font-size: 11px;
      line-height: 1.4;
      color: #8899aa;
      font-family: 'Courier New', monospace;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .log-line.good  { color: #4caf6e; }
    .log-line.warn  { color: #c8962a; }
    .log-line.error { color: #c84a4a; }
    .log-line.info  { color: #4a8fc8; }
  </style>

  <div id="panel">
    <div id="titlebar">
      <span id="title">⚡ GN Mod Menu</span>
      <div id="tbright">
        <button class="tbtn" id="btn-min" title="Minimise">–</button>
        <button class="tbtn" id="btn-close" title="Close">✕</button>
      </div>
    </div>
    <div id="body">
      <!-- Safe Cracker -->
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name"><span class="feat-icon">🔐</span>Safe Cracker</span>
          <div style="display:flex;align-items:center;">
            <span class="status" id="safe-status">OFF</span>
            <label class="toggle" style="margin-left:8px;">
              <input type="checkbox" id="safe-toggle">
              <span class="slider"></span>
            </label>
          </div>
        </div>
        <div class="feat-desc">Binary-searches safes continuously. Auto-waits on rate limits.</div>
      </div>

      <!-- Horse Auto-Bet -->
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name"><span class="feat-icon">🐎</span>Horse Auto-Bet</span>
          <div style="display:flex;align-items:center;">
            <span class="status" id="horse-status">OFF</span>
            <label class="toggle" style="margin-left:8px;">
              <input type="checkbox" id="horse-toggle">
              <span class="slider"></span>
            </label>
          </div>
        </div>
        <div class="feat-desc">3-horse races only. Bets max on the 2 highest-odds horses.</div>
      </div>

      <!-- Log -->
      <div id="log-wrap">
        <div id="log-hdr">
          <span>Activity Log</span>
          <button id="clear-log">clear</button>
        </div>
        <div id="log"></div>
      </div>
    </div>
  </div>`;

  // ── References ─────────────────────────────────────────────────────────
  const panel      = shadow.getElementById('panel');
  const body       = shadow.getElementById('body');
  const titlebar   = shadow.getElementById('titlebar');
  const btnMin     = shadow.getElementById('btn-min');
  const btnClose   = shadow.getElementById('btn-close');
  const logEl      = shadow.getElementById('log');
  const safeToggle = shadow.getElementById('safe-toggle');
  const horsToggle = shadow.getElementById('horse-toggle');
  const safeStat   = shadow.getElementById('safe-status');
  const horsStat   = shadow.getElementById('horse-status');
  shadow.getElementById('clear-log').onclick = () => { logEl.innerHTML = ''; };

  // ── Logging ────────────────────────────────────────────────────────────
  function log(msg, type = '') {
    const line = document.createElement('div');
    line.className = 'log-line' + (type ? ' ' + type : '');
    const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
    line.textContent = `[${time}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
    // keep at most 200 lines
    while (logEl.children.length > 200) logEl.firstChild.remove();
  }

  function setStatus(el, state) {
    el.textContent = state;
    el.className = 'status' + (state === 'RUNNING' ? ' running' : state === 'WAITING' ? ' waiting' : '');
  }

  // ── Drag ───────────────────────────────────────────────────────────────
  let dragging = false, ox = 0, oy = 0;
  titlebar.addEventListener('mousedown', e => {
    dragging = true;
    const rect = host.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    host.style.left  = (e.clientX - ox) + 'px';
    host.style.top   = (e.clientY - oy) + 'px';
    host.style.right = 'auto';
  });
  document.addEventListener('mouseup', () => { dragging = false; });

  // ── Minimise / Close ───────────────────────────────────────────────────
  let minimised = false;
  btnMin.onclick = () => {
    minimised = !minimised;
    body.classList.toggle('collapsed', minimised);
    btnMin.textContent = minimised ? '+' : '–';
  };
  btnClose.onclick = () => { host.remove(); };

  // ── Backtick toggle ────────────────────────────────────────────────────
  document.addEventListener('keydown', e => {
    if (e.key === '`') host.style.display = host.style.display === 'none' ? '' : 'none';
  });

  // ── Feature stop flags ─────────────────────────────────────────────────
  const flags = { safe: false, horse: false };

  // ── Feature: Safe Cracker ──────────────────────────────────────────────
  async function runSafe() {
    log('Safe Cracker started', 'info');
    while (!flags.safe) {
      log('Fetching safe…');
      const init = await GET('safe');
      if (init.type === 'error') {
        log('❌ ' + init.context?.message, 'error');
        break;
      }
      let p = init.payload;
      let safeId = p.safe_id;
      let lo = p.range?.[0] ?? 1000;
      let hi = p.range?.[1] ?? 9999;

      for (const a of (p.last_attempts || [])) {
        const g = Number(a.guess);
        if (a.clue === 'up'   && g + 1 > lo) lo = g + 1;
        if (a.clue === 'down' && g - 1 < hi) hi = g - 1;
      }

      log(`Safe #${safeId} | $${p.holding?.toLocaleString()} | ${lo}–${hi}`, 'info');
      let guesses = 0;
      let done = false;

      while (lo <= hi && !flags.safe) {
        const guess = Math.floor((lo + hi) / 2);
        guesses++;
        log(`[${guesses}] → ${guess}`);

        const res = await POST('safe', { safe_id: safeId, guess: String(guess) });

        if (res.type === 'error') {
          const code = res.context?.code;
          const msg  = res.context?.message ?? '';
          if (code === 'safe_cracked') {
            log('💀 Cracked by someone else — next safe', 'warn');
            done = true; break;
          }
          const wait = parseWait(msg);
          if (wait) {
            setStatus(safeStat, 'WAITING');
            log(`⏳ Wait ${wait/1000}s…`, 'warn');
            await sleep(wait);
            setStatus(safeStat, 'RUNNING');
            guesses--; continue;
          }
          log('❌ ' + msg, 'error');
          safeToggle.checked = false; toggleSafe(); return;
        }

        const attempt = res.payload?.attempt ?? {};
        const range   = res.payload?.range;
        if (range) { lo = range[0]; hi = range[1]; }

        if (attempt.success) {
          log(`🏆 Cracked! Code ${guess} | $${attempt.holding?.toLocaleString()}`, 'good');
          done = true; break;
        }

        if (attempt.clue === 'up')   { lo = guess + 1; log(`  ↑ higher (${lo}–${hi})`); }
        else if (attempt.clue === 'down') { hi = guess - 1; log(`  ↓ lower (${lo}–${hi})`); }
        else { log(`  ? clue=${attempt.clue}`, 'warn'); done = true; break; }

        await sleep(400);
      }
      if (!done && lo > hi) log('Range exhausted — refreshing', 'warn');
      if (!flags.safe) await sleep(1000);
    }
    log('Safe Cracker stopped', 'info');
    setStatus(safeStat, 'OFF');
  }

  // ── Feature: Horse Auto-Bet ────────────────────────────────────────────
  async function runHorses() {
    log('Horse Auto-Bet started', 'info');
    const betAsset = 'money';
    const checked  = new Set();

    while (!flags.horse) {
      const listData = await GET('horseracing');
      if (listData.type === 'error') {
        log('❌ ' + listData.context?.message, 'error');
        break;
      }

      const races   = listData.payload?.races?.items ?? [];
      const targets = races.filter(r =>
        r.state === 'scheduled' && r.horse_count === 3 && !checked.has(r.id)
      );

      if (!targets.length) {
        log('No new 3-horse races — checking in 30s…');
        setStatus(horsStat, 'WAITING');
        await sleep(30_000);
        setStatus(horsStat, 'RUNNING');
        continue;
      }

      for (const race of targets) {
        if (flags.horse) break;
        checked.add(race.id);
        log(`Race #${race.id} (${race.horse_count}🐎) …`, 'info');

        const detail = await GET(`horseracing/${race.id}`);
        if (detail.type === 'error') {
          log(`  ⚠ ${detail.context?.message}`, 'warn'); continue;
        }

        const rd       = detail.payload?.race;
        const amounts  = detail.payload?.bet_amounts?.[betAsset] ?? [];
        const curBets  = detail.payload?.current_bets ?? {};
        const maxBet   = amounts[amounts.length - 1];

        if (!rd || !maxBet) { log('  ⚠ Missing data', 'warn'); continue; }
        if (rd.state !== 'scheduled') { log(`  Skipping — ${rd.state}`); continue; }

        const sorted = [...rd.horses].sort((a, b) => b.odds_decimal - a.odds_decimal);
        const picks  = sorted.slice(0, 2);

        log(`  Max bet $${maxBet.toLocaleString()} on: ${picks.map(h => h.name).join(', ')}`);

        for (const horse of picks) {
          if (flags.horse) break;
          if (curBets[horse.number]) {
            log(`  Already bet on ${horse.name}`, 'warn'); continue;
          }

          log(`  Betting $${maxBet.toLocaleString()} → ${horse.name} (${horse.odds_decimal}x)`);
          const res = await POST(`horseracing/${race.id}/bet`, {
            asset: betAsset, amount: maxBet, horse_number: horse.number,
          });

          if (res.success) {
            log(`  ✅ Placed on ${horse.name}!`, 'good');
          } else {
            const msg  = res.error?.message ?? res.context?.message ?? '?';
            const wait = parseWait(msg);
            if (wait) {
              log(`  ⏳ Wait ${wait/1000}s…`, 'warn');
              setStatus(horsStat, 'WAITING');
              await sleep(wait);
              setStatus(horsStat, 'RUNNING');
              const retry = await POST(`horseracing/${race.id}/bet`, {
                asset: betAsset, amount: maxBet, horse_number: horse.number,
              });
              log(retry.success ? `  ✅ Placed on ${horse.name}!` : `  ❌ ${retry.error?.message}`,
                  retry.success ? 'good' : 'error');
            } else {
              log(`  ❌ ${msg}`, 'error');
            }
          }
          await sleep(600);
        }
      }
      if (!flags.horse) await sleep(30_000);
    }

    log('Horse Auto-Bet stopped', 'info');
    setStatus(horsStat, 'OFF');
  }

  // ── Toggle handlers ────────────────────────────────────────────────────
  function toggleSafe() {
    if (safeToggle.checked) {
      flags.safe = false;
      setStatus(safeStat, 'RUNNING');
      runSafe().catch(e => { log('💥 ' + e.message, 'error'); setStatus(safeStat, 'OFF'); safeToggle.checked = false; });
    } else {
      flags.safe = true;
      setStatus(safeStat, 'OFF');
    }
  }

  function toggleHorse() {
    if (horsToggle.checked) {
      flags.horse = false;
      setStatus(horsStat, 'RUNNING');
      runHorses().catch(e => { log('💥 ' + e.message, 'error'); setStatus(horsStat, 'OFF'); horsToggle.checked = false; });
    } else {
      flags.horse = true;
      setStatus(horsStat, 'OFF');
    }
  }

  safeToggle.addEventListener('change', toggleSafe);
  horsToggle.addEventListener('change', toggleHorse);

  log('Mod menu ready ✓ Press ` to hide/show', 'good');
})();
