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

  // API helpers
  const API = 'https://www.gangsternation.net/api';
  function hdrs(body = false) {
    const h = { Accept: 'application/json', 'Cache-Control': 'no-cache',
      Authorization: `Bearer ${key}`, 'GN-Version': '2',
      'GN-Interface': 'desktop', 'GN-Platform': 'website' };
    if (cid) h['GN-CID'] = cid;
    if (body) h['Content-Type'] = 'application/json;charset=UTF-8';
    return h;
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // Global request queue — serialises all API calls across every module
  // so simultaneous features don't pile up and trigger 429s.
  const MIN_GAP = 400; // ms between any two requests
  let _queue = Promise.resolve();
  function apiRequest(url, opts) {
    const p = _queue.then(async () => {
      const r = await fetch(url, opts);
      await sleep(MIN_GAP);
      return r.json();
    });
    _queue = p.then(() => {}, () => {}); // advance queue even on error
    return p;
  }
  const GET  = p => apiRequest(`${API}/${p}`, { headers: hdrs() });
  const POST = (p, d) => apiRequest(`${API}/${p}`, { method: 'POST', headers: hdrs(true), body: JSON.stringify(d) });
  const parseWait    = (msg = '') => { const m = msg.match(/(\d+)\s*second/); return m ? parseInt(m[1], 10) * 1000 : null; };
  const isPrisonError = (msg = '') => /prison/i.test(msg);

  // Shadow DOM panel
  const host = document.createElement('div');
  host.id = 'gn-mod-host';
  host.style.cssText = 'position:fixed;top:60px;right:20px;z-index:2147483647;font-family:sans-serif;';
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `<style>
  *{box-sizing:border-box;margin:0;padding:0}
  #panel{width:300px;background:#0a0e1a;border:1px solid #1e2d4a;border-radius:8px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.75);user-select:none}
  #titlebar{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0d1526;border-bottom:1px solid #1e2d4a;cursor:grab}
  #titlebar:active{cursor:grabbing}
  #title{font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#4caf6e}
  #tbright{display:flex;gap:6px}
  .tbtn{width:22px;height:22px;border-radius:4px;border:1px solid #1e2d4a;background:#111928;color:#8899aa;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .15s,color .15s}
  .tbtn:hover{background:#1e2d4a;color:#fff}
  #body{padding:12px;display:flex;flex-direction:column;gap:8px}
  #body.collapsed{display:none}
  .feature{background:#0d1526;border:1px solid #1e2d4a;border-radius:6px;padding:10px 12px}
  .feat-row{display:flex;align-items:center;justify-content:space-between}
  .feat-name{font-size:13px;font-weight:600;color:#cdd9e5}
  .feat-desc{font-size:10px;color:#4a607a;margin-top:4px;line-height:1.4}
  .feat-right{display:flex;align-items:center;gap:6px}
  .timer{font-size:11px;font-weight:700;font-family:monospace;color:#c8962a;min-width:36px;text-align:right;display:none}
  .timer.active{display:block}
  .toggle{position:relative;width:40px;height:22px;flex-shrink:0}
  .toggle input{opacity:0;width:0;height:0}
  .slider{position:absolute;inset:0;background:#1e2d4a;border-radius:22px;cursor:pointer;transition:background .2s}
  .slider::before{content:'';position:absolute;width:16px;height:16px;left:3px;top:3px;background:#4a607a;border-radius:50%;transition:transform .2s,background .2s}
  .toggle input:checked+.slider{background:#1b4d2e}
  .toggle input:checked+.slider::before{transform:translateX(18px);background:#4caf6e}
  .status{font-size:10px;padding:2px 7px;border-radius:10px;font-weight:700;letter-spacing:.5px;background:#1e2d4a;color:#4a607a;transition:background .2s,color .2s}
  .status.running{background:#1b4d2e;color:#4caf6e}
  .status.waiting{background:#3a2d0a;color:#c8962a}
  .status.error{background:#3a0a0a;color:#c84a4a}
  #log-wrap{background:#060b14;border:1px solid #1e2d4a;border-radius:6px;overflow:hidden}
  #log-hdr{padding:6px 10px;font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#4a607a;border-bottom:1px solid #0d1526;display:flex;justify-content:space-between;align-items:center}
  #clear-log,#copy-log{cursor:pointer;color:#2a3f5a;font-size:10px;background:none;border:none;padding:0}
  #clear-log:hover,#copy-log:hover{color:#8899aa}
  #log{height:130px;overflow-y:auto;padding:6px 10px;display:flex;flex-direction:column;gap:3px;scrollbar-width:thin;scrollbar-color:#1e2d4a transparent}
  .ll{font-size:11px;line-height:1.4;color:#8899aa;font-family:monospace;white-space:pre-wrap;word-break:break-all}
  .ll.good{color:#4caf6e}.ll.warn{color:#c8962a}.ll.err{color:#c84a4a}.ll.info{color:#4a8fc8}
  </style>
  <div id="panel">
    <div id="titlebar">
      <span id="title">&#9889; GN Mod Menu</span>
      <div id="tbright">
        <button class="tbtn" id="btn-min">&#8211;</button>
        <button class="tbtn" id="btn-close">&#x2715;</button>
      </div>
    </div>
    <div id="body">
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128274; Safe Cracker</span>
          <div class="feat-right">
            <span class="timer" id="safe-timer"></span>
            <span class="status" id="safe-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="safe-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Binary-searches the safe continuously. Auto-waits on rate limits.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128014; Horse Auto-Bet</span>
          <div class="feat-right">
            <span class="timer" id="hors-timer"></span>
            <span class="status" id="hors-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="hors-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">3-horse races only &#8212; bets max on the 2 highest-odds horses.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128176; Extortion</span>
          <div class="feat-right">
            <span class="timer" id="exto-timer"></span>
            <span class="status" id="exto-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="exto-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Targets the richest available victim continuously.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128163; Bomb Defusal</span>
          <div class="feat-right">
            <span class="timer" id="bomb-timer"></span>
            <span class="status" id="bomb-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="bomb-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Reads clues, solves wire order, defuses continuously.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128299; Bullets Auto-Buy</span>
          <div class="feat-right">
            <span class="timer" id="bull-timer"></span>
            <span class="status" id="bull-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="bull-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Withdraws exact cost from bank, buys all available stock, then waits for hourly restock.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128299; Small Crimes</span>
          <div class="feat-right">
            <span class="timer" id="crim-timer"></span>
            <span class="status" id="crim-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="crim-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Farms the highest unlocked small crime continuously.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#128664; Police Chase</span>
          <div class="feat-right">
            <span class="timer" id="poli-timer"></span>
            <span class="status" id="poli-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="poli-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Keeps driving until escape chance &gt; 50%, then abandons vehicle. Waits out cooldown automatically.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#127921; Scratch &amp; Win</span>
          <div class="feat-right">
            <span class="timer" id="scra-timer"></span>
            <span class="status" id="scra-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="scra-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Claims all free &amp; bonus scratch cards, then waits for midnight refill.</div>
      </div>
      <div class="feature">
        <div class="feat-row">
          <span class="feat-name">&#127970; Auto-Deposit</span>
          <div class="feat-right">
            <span class="timer" id="depo-timer"></span>
            <span class="status" id="depo-stat">OFF</span>
            <label class="toggle"><input type="checkbox" id="depo-tog"><span class="slider"></span></label>
          </div>
        </div>
        <div class="feat-desc">Deposits your full cash balance to the bank every 10 minutes.</div>
      </div>
      <div id="log-wrap">
        <div id="log-hdr"><span>Activity Log</span><div style="display:flex;gap:8px"><button id="copy-log">copy</button><button id="clear-log">clear</button></div></div>
        <div id="log"></div>
      </div>
    </div>
  </div>`;

  const body$     = shadow.getElementById('body');
  const titlebar  = shadow.getElementById('titlebar');
  const logEl     = shadow.getElementById('log');
  const safeStat  = shadow.getElementById('safe-stat');
  const horsStat  = shadow.getElementById('hors-stat');
  const safeTimer = shadow.getElementById('safe-timer');
  const horsTimer = shadow.getElementById('hors-timer');
  const safeTog   = shadow.getElementById('safe-tog');
  const horsTog   = shadow.getElementById('hors-tog');
  const crimTog   = shadow.getElementById('crim-tog');
  const crimStat  = shadow.getElementById('crim-stat');
  const crimTimer = shadow.getElementById('crim-timer');
  const bullTog   = shadow.getElementById('bull-tog');
  const bullStat  = shadow.getElementById('bull-stat');
  const bullTimer = shadow.getElementById('bull-timer');
  const bombTog   = shadow.getElementById('bomb-tog');
  const bombStat  = shadow.getElementById('bomb-stat');
  const bombTimer = shadow.getElementById('bomb-timer');
  const extoTog   = shadow.getElementById('exto-tog');
  const extoStat  = shadow.getElementById('exto-stat');
  const extoTimer = shadow.getElementById('exto-timer');
  const poliTog   = shadow.getElementById('poli-tog');
  const poliStat  = shadow.getElementById('poli-stat');
  const poliTimer = shadow.getElementById('poli-timer');
  const depoTog   = shadow.getElementById('depo-tog');
  const depoStat  = shadow.getElementById('depo-stat');
  const depoTimer = shadow.getElementById('depo-timer');
  const scraTog   = shadow.getElementById('scra-tog');
  const scraStat  = shadow.getElementById('scra-stat');
  const scraTimer = shadow.getElementById('scra-timer');

  shadow.getElementById('clear-log').onclick = () => { logEl.innerHTML = ''; };
  shadow.getElementById('copy-log').onclick = () => {
    const text = [...logEl.querySelectorAll('.ll')].map(el => el.textContent).join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const btn = shadow.getElementById('copy-log');
      btn.textContent = 'copied!'; btn.style.color = '#4caf6e';
      setTimeout(() => { btn.textContent = 'copy'; btn.style.color = ''; }, 1500);
    });
  };
  shadow.getElementById('btn-close').onclick  = () => host.remove();
  let minimised = false;
  shadow.getElementById('btn-min').onclick = () => {
    minimised = !minimised;
    body$.classList.toggle('collapsed', minimised);
    shadow.getElementById('btn-min').textContent = minimised ? '+' : '\u2013';
  };

  // Logging
  function log(msg, cls = '') {
    const t = new Date().toLocaleTimeString('en-GB', { hour12: false });
    const el = document.createElement('div');
    el.className = 'll' + (cls ? ' ' + cls : '');
    el.textContent = `[${t}] ${msg}`;
    logEl.appendChild(el);
    logEl.scrollTop = logEl.scrollHeight;
    while (logEl.children.length > 200) logEl.firstChild.remove();
  }

  function setStat(el, s) {
    el.textContent = s;
    el.className = 'status' + (s === 'RUNNING' ? ' running' : s === 'WAITING' ? ' waiting' : s === 'ERROR' ? ' error' : '');
  }

  // Countdown timer — returns a cancel function
  function startCountdown(timerEl, ms) {
    const end = Date.now() + ms;
    timerEl.classList.add('active');

    function fmt(remaining) {
      const s = Math.max(0, Math.ceil(remaining / 1000));
      const m = Math.floor(s / 60);
      const sec = String(s % 60).padStart(2, '0');
      return m > 0 ? `${m}:${sec}` : `0:${sec}`;
    }

    timerEl.textContent = fmt(ms);
    const iv = setInterval(() => {
      const left = end - Date.now();
      timerEl.textContent = fmt(left);
      if (left <= 0) { clearInterval(iv); timerEl.classList.remove('active'); timerEl.textContent = ''; }
    }, 500);

    return () => { clearInterval(iv); timerEl.classList.remove('active'); timerEl.textContent = ''; };
  }

  // Drag
  let drag = false, ox = 0, oy = 0;
  titlebar.addEventListener('mousedown', e => { drag = true; const r = host.getBoundingClientRect(); ox = e.clientX - r.left; oy = e.clientY - r.top; });
  document.addEventListener('mousemove', e => { if (!drag) return; host.style.right = 'auto'; host.style.left = (e.clientX - ox) + 'px'; host.style.top = (e.clientY - oy) + 'px'; });
  document.addEventListener('mouseup', () => { drag = false; });
  document.addEventListener('keydown', e => { if (e.key === '`') host.style.display = host.style.display === 'none' ? '' : 'none'; });

  const stop = { safe: false, hors: false, crim: false, bull: false, bomb: false, exto: false, poli: false, depo: false, scra: false };

  // Auto-Deposit — deposit full cash balance every 10 minutes.
  // The game stores the cash balance in its Vue store, not in GET /bank, so we
  // deposit a very large amount and let the server clamp it to whatever is on hand.
  async function runDeposit() {
    log('Auto-Deposit started', 'info');
    while (!stop.depo) {
      const res = await POST('bank/deposit', { amount: 1_000_000_000 });
      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait * 1000, 2000);
          setStat(depoStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(depoTimer, ms);
          await sleep(ms);
          cancel();
          setStat(depoStat, 'RUNNING');
          continue;
        }
        // "nothing to deposit" or similar — not an error, just no cash right now
        log('Nothing to deposit — waiting 10m', 'info');
      } else {
        const deposited = res.payload?.amount;
        log(deposited ? `Deposited $${Number(deposited).toLocaleString()}` : 'Deposited cash', 'good');
      }

      setStat(depoStat, 'WAITING');
      const cancel = startCountdown(depoTimer, 600000);
      await sleep(600000);
      cancel();
      if (!stop.depo) setStat(depoStat, 'RUNNING');
    }
    log('Auto-Deposit stopped', 'info');
    setStat(depoStat, 'OFF');
  }

  // Safe Cracker
  async function runSafe() {
    log('Safe Cracker started', 'info');
    while (!stop.safe) {
      log('Fetching safe...');
      const init = await GET('safe');
      if (init.type === 'error') {
        const initMsg = init.context?.message ?? '';
        if (isPrisonError(initMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(safeStat, 'WAITING'); const cancel = startCountdown(safeTimer, 60_000); await sleep(60_000); cancel(); setStat(safeStat, 'RUNNING'); continue; }
        log('ERR: ' + initMsg, 'err'); break;
      }
      let { safe_id, holding, range, last_attempts = [] } = init.payload;
      let lo = range?.[0] ?? 0, hi = range?.[1] ?? 9999;
      for (const a of last_attempts) {
        const g = Number(a.guess);
        if (a.clue === 'up'   && g + 1 > lo) lo = g + 1;
        if (a.clue === 'down' && g - 1 < hi) hi = g - 1;
      }
      log(`Safe #${safe_id} | $${holding?.toLocaleString()} | ${lo}-${hi}`, 'info');
      let n = 0;
      while (lo <= hi && !stop.safe) {
        const guess = Math.floor((lo + hi) / 2);
        n++;
        log(`[${n}] -> ${guess}`);
        const res = await POST('safe', { safe_id, guess: String(guess).padStart(4, '0') });
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          if (res.context?.code === 'safe_cracked') { log('Someone cracked it - next safe', 'warn'); break; }
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(safeStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(safeTimer, ms);
            await sleep(ms);
            cancel();
            setStat(safeStat, 'RUNNING');
            n--; continue;
          }
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(safeStat, 'WAITING'); const cancel = startCountdown(safeTimer, 60_000); await sleep(60_000); cancel(); setStat(safeStat, 'RUNNING'); n--; continue; }
          log('ERR: ' + msg, 'err'); safeTog.checked = false; setStat(safeStat, 'ERROR'); return;
        }
        const att = res.payload?.attempt ?? {}, rng = res.payload?.range;
        // Only let the server range NARROW our bounds, never widen them.
        // Widening would discard progress already made by binary search.
        if (rng) { lo = Math.max(lo, rng[0]); hi = Math.min(hi, rng[1]); }
        if (att.success) {
          log(`CRACKED! ${guess} | $${holding?.toLocaleString()}`, 'good');
          if (holding > 0) {
            const dRes = await POST('bank/deposit', { amount: holding });
            if (dRes.type === 'error') {
              log(`Deposit failed: ${dRes.context?.message ?? 'unknown'}`, 'warn');
            } else {
              log(`Deposited $${holding?.toLocaleString()} to bank`, 'good');
            }
          }
          break;
        }
        if (att.clue === 'up')        { lo = Math.max(lo, guess + 1); log(`  ^ higher (${lo}-${hi})`); }
        else if (att.clue === 'down') { hi = Math.min(hi, guess - 1); log(`  v lower  (${lo}-${hi})`); }
        else { log(`No clue returned - safe may have reset, reloading...`, 'warn'); lo = hi + 1; break; }
        await sleep(400);
      }
      if (!stop.safe) await sleep(1000);
    }
    log('Safe Cracker stopped', 'info');
    setStat(safeStat, 'OFF');
  }

  // Horse Auto-Bet
  async function runHorses() {
    log('Horse Auto-Bet started', 'info');
    const checked = new Set();
    while (!stop.hors) {
      const list = await GET('horseracing');
      if (list.type === 'error') {
        const listMsg = list.context?.message ?? '';
        if (isPrisonError(listMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(horsStat, 'WAITING'); const cancel = startCountdown(horsTimer, 60_000); await sleep(60_000); cancel(); setStat(horsStat, 'RUNNING'); continue; }
        log('ERR: ' + listMsg, 'err'); break;
      }
      const targets = (list.payload?.races?.items ?? []).filter(r => r.state === 'scheduled' && r.horse_count === 3 && !checked.has(r.id));
      if (!targets.length) {
        log('No new 3-horse races - retry in 10m');
        setStat(horsStat, 'WAITING');
        const cancel = startCountdown(horsTimer, 600000);
        await sleep(600000);
        cancel();
        setStat(horsStat, 'RUNNING'); continue;
      }
      for (const race of targets) {
        if (stop.hors) break;
        checked.add(race.id);
        log(`Race #${race.id} (3 horses)...`, 'info');
        const detail = await GET(`horseracing/${race.id}`);
        if (detail.type === 'error') { log('  ! ' + detail.context?.message, 'warn'); continue; }
        const rd = detail.payload?.race, amounts = detail.payload?.bet_amounts?.money ?? [], curBets = detail.payload?.current_bets ?? {};
        const maxBet = amounts[amounts.length - 1];
        if (!rd || !maxBet || rd.state !== 'scheduled') { log(`  Skipped - not ready`, 'warn'); continue; }
        const picks = [...rd.horses].sort((a, b) => b.odds_decimal - a.odds_decimal).slice(0, 2);
        log(`  $${maxBet.toLocaleString()} on: ${picks.map(h => `${h.name}(${h.odds_decimal}x)`).join(', ')}`);
        for (const horse of picks) {
          if (stop.hors) break;
          if (curBets[horse.number]) { log(`  Already bet on ${horse.name}`, 'warn'); continue; }
          // Withdraw the bet amount from the bank before placing
          const wRes = await POST('bank/withdraw', { amount: maxBet });
          if (wRes.type === 'error') { log(`  ERR (withdraw): ${wRes.context?.message ?? 'failed'}`, 'err'); continue; }
          log(`  Withdrew $${maxBet.toLocaleString()} for ${horse.name}`);
          const res = await POST(`horseracing/${race.id}/bet`, { asset: 'money', amount: maxBet, horse_number: horse.number });
          if (res.success) { log(`  OK: ${horse.name}`, 'good'); }
          else {
            const msg = res.error?.message ?? res.context?.message ?? '?';
            const wait = parseWait(msg);
            if (wait !== null) {
              const ms = Math.max(wait, 2000);
              setStat(horsStat, 'WAITING');
              log(`  Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
              const cancel = startCountdown(horsTimer, ms);
              await sleep(ms);
              cancel();
              setStat(horsStat, 'RUNNING');
              const r2 = await POST(`horseracing/${race.id}/bet`, { asset: 'money', amount: maxBet, horse_number: horse.number });
              log(r2.success ? `  OK: ${horse.name}` : `  ERR: ${r2.error?.message ?? r2.context?.message}`, r2.success ? 'good' : 'err');
            } else { log(`  ERR: ${msg}`, 'err'); }
          }
          await sleep(600);
        }
      }
      if (!stop.hors) await sleep(600000);
    }
    log('Horse Auto-Bet stopped', 'info');
    setStat(horsStat, 'OFF');
  }

  // Small Crimes
  async function runCrimes() {
    log('Small Crimes started', 'info');
    while (!stop.crim) {
      // Fetch tasks every loop in case a crime hits 100% and the next unlocks
      const data = await GET('small');
      if (data.type === 'error') {
        const dataMsg = data.context?.message ?? '';
        if (isPrisonError(dataMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(crimStat, 'WAITING'); const cancel = startCountdown(crimTimer, 60_000); await sleep(60_000); cancel(); setStat(crimStat, 'RUNNING'); continue; }
        log('ERR: ' + dataMsg, 'err'); break;
      }

      const tasks = data.payload;
      if (!Array.isArray(tasks)) { log('ERR: unexpected /small response', 'err'); break; }
      // Last task where locked === false
      let idx = -1;
      for (let i = tasks.length - 1; i >= 0; i--) {
        if (!tasks[i].locked) { idx = i; break; }
      }
      if (idx === -1) { log('No unlocked crimes found', 'warn'); break; }

      const task = tasks[idx];
      log(`Attempting: ${task.name} (${task.chance}%)`, 'info');

      const res = await POST('small', { task_index: idx });

      if (res.type === 'error') {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(crimStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(crimTimer, ms);
          await sleep(ms);
          cancel();
          setStat(crimStat, 'RUNNING');
        } else {
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(crimStat, 'WAITING'); const cancel = startCountdown(crimTimer, 60_000); await sleep(60_000); cancel(); setStat(crimStat, 'RUNNING'); continue; }
          log('ERR: ' + msg, 'err');
          crimTog.checked = false; setStat(crimStat, 'ERROR'); return;
        }
      } else {
        const chanceNow = res.payload?.chance_now ?? task.chance;
        log(`${task.name} → ${chanceNow}%`, 'good');
        await sleep(500);
      }
    }
    log('Small Crimes stopped', 'info');
    setStat(crimStat, 'OFF');
  }

  // Bullets Auto-Buy
  // Buys up to 100 bullets per minute until stock runs out, then waits for the
  // hourly restock. Rate limit: 100 bullets/minute max.
  async function runBullets() {
    log('Bullets Auto-Buy started', 'info');
    function msUntilNextHour() {
      const now = new Date();
      return ((60 - now.getMinutes()) * 60 - now.getSeconds()) * 1000 + 3000;
    }
    while (!stop.bull) {
      // 1. Fetch bullet store info
      const info = await GET('bullets');
      if (info.type === 'error') {
        const bullMsg = info.context?.message ?? '';
        if (isPrisonError(bullMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); continue; }
        log('ERR: ' + (bullMsg || 'failed to load store'), 'err');
        bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
      }
      const { stock, price } = info.payload?.purchase ?? {};
      if (stock == null || price == null) {
        log('ERR: unexpected bullet store response', 'err');
        bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
      }

      // 2. No stock — wait until next hourly restock
      if (stock <= 0) {
        const ms = msUntilNextHour();
        log(`Out of stock — restock in ${Math.ceil(ms / 1000)}s`, 'warn');
        setStat(bullStat, 'WAITING');
        const cancel = startCountdown(bullTimer, ms);
        await sleep(ms);
        cancel();
        setStat(bullStat, 'RUNNING');
        continue;
      }

      // 3. Buy loop — 100 bullets per minute until stock is gone
      let remaining = stock;
      while (remaining > 0 && !stop.bull) {
        const buyQty   = Math.min(100, remaining);
        const totalCost = buyQty * price;
        log(`Buying ${buyQty} of ${remaining.toLocaleString()} bullets @ $${price.toLocaleString()} = $${totalCost.toLocaleString()}`, 'info');

        // Withdraw exact cost from bank
        const wRes = await POST('bank/withdraw', { amount: totalCost });
        if (wRes.type === 'error') {
          const wMsg = wRes.context?.message ?? 'withdrawal failed';
          if (isPrisonError(wMsg)) { log('In prison — retrying in 60s', 'warn'); remaining = 0; setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); break; }
          log('ERR (withdraw): ' + wMsg, 'err');
          bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }
        log(`Withdrew $${totalCost.toLocaleString()}`, 'good');

        // Purchase
        const bRes = await POST('bullets', { amount: buyQty });
        if (bRes.type === 'error' || bRes.success === false) {
          const msg = bRes.context?.message ?? bRes.error?.message ?? 'purchase failed';
          const wait = parseWait(msg);
          if (wait !== null) {
            // Rate-limited mid-loop — wait it out and retry
            const ms = Math.max(wait * 1000, 2000);
            setStat(bullStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(bullTimer, ms);
            await sleep(ms);
            cancel();
            setStat(bullStat, 'RUNNING');
            // Re-fetch stock in case it changed during the wait
            break;
          }
          if (bRes.context?.code === 'bullets_purchase_stock' || bRes.error?.code === 'bullets_purchase_stock') {
            log('Stock ran out mid-purchase — waiting for restock', 'warn');
            remaining = 0; break;
          }
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); remaining = 0; setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); break; }
          log('ERR (buy): ' + msg, 'err');
          bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }

        remaining = bRes.payload?.stock ?? 0;
        log(`Bought ${buyQty} bullets! Store stock left: ${remaining.toLocaleString()}`, 'good');

        if (remaining > 0 && !stop.bull) {
          // Rate limit: 100/min — wait 60 seconds before next purchase
          log('Waiting 60s before next purchase (rate limit)...', 'info');
          setStat(bullStat, 'WAITING');
          const cancel = startCountdown(bullTimer, 60000);
          await sleep(60000);
          cancel();
          setStat(bullStat, 'RUNNING');
        }
      }

      // 4. Stock exhausted — wait for hourly restock
      if (!stop.bull) {
        const ms = msUntilNextHour();
        log(`Next restock in ${Math.ceil(ms / 1000)}s`, 'info');
        setStat(bullStat, 'WAITING');
        const cancel = startCountdown(bullTimer, ms);
        await sleep(ms);
        cancel();
        setStat(bullStat, 'RUNNING');
      }
    }
    log('Bullets Auto-Buy stopped', 'info');
    setStat(bullStat, 'OFF');
  }

  // Extortion — target richest victim once per cycle, then wait for list reset
    async function runExtortion() {
    log('Extortion started', 'info');
    while (!stop.exto) {
      const data = await GET('extortion');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(extoStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(extoTimer, ms);
          await sleep(ms);
          cancel();
          setStat(extoStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(extoStat, 'WAITING'); const cancel = startCountdown(extoTimer, 60_000); await sleep(60_000); cancel(); setStat(extoStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load targets'), 'err');
        extoTog.checked = false; setStat(extoStat, 'ERROR'); return;
      }

      const all = data.payload?.targets ?? [];
      if (!all.length) {
        log('No targets available — retry in 10s', 'warn');
        setStat(extoStat, 'WAITING');
        const cancel = startCountdown(extoTimer, 10000);
        await sleep(10000);
        cancel();
        setStat(extoStat, 'RUNNING');
        continue;
      }

      // Pick richest if money is visible, otherwise pick at random
      const withMoney = all.filter(t => t.money != null && t.money > 0);
      let target;
      if (withMoney.length) {
        target = withMoney.reduce((best, t) => t.money > best.money ? t : best);
        log(`Extorting ${target.username} ($${target.money.toLocaleString()})...`);
      } else {
        target = all[Math.floor(Math.random() * all.length)];
        log(`Extorting ${target.username} (money hidden — random pick)...`);
      }

      const res = await POST('extortion', { character_id: target.id });
      const p = res.payload ?? {};

      if (p.success) {
        const earned = p.money != null ? `$${p.money.toLocaleString()}` : 'some cash';
        log(`Got ${earned} from ${target.username}`, 'good');
      } else if (p.target) {
        // Target refused — timer still started, let next GET return the cooldown
        log(`${target.username} refused — waiting for list reset`, 'warn');
      } else {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(extoStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(extoTimer, ms);
          await sleep(ms);
          cancel();
          setStat(extoStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(extoStat, 'WAITING'); const cancel = startCountdown(extoTimer, 60_000); await sleep(60_000); cancel(); setStat(extoStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'unknown'), 'err');
        extoTog.checked = false; setStat(extoStat, 'ERROR'); return;
      }

      await sleep(500);
    }
    log('Extortion stopped', 'info');
    setStat(extoStat, 'OFF');
  }

  // Police Chase
  // The server returns all escape-chance steps upfront in payload.reference
  // (colon-separated, e.g. "20:35:55:70"). Driving is a client-side counter —
  // no API call per step. We find the first step where chance > 50% and
  // POST chase/complete with the remaining units at that point.
  async function runPoliceChase() {
    log('Police Chase started', 'info');
    while (!stop.poli) {
      const data = await GET('chase');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(poliStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(poliTimer, ms);
          await sleep(ms);
          cancel();
          setStat(poliStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(poliStat, 'WAITING'); const cancel = startCountdown(poliTimer, 60_000); await sleep(60_000); cancel(); setStat(poliStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load chase'), 'err');
        poliTog.checked = false; setStat(poliStat, 'ERROR'); return;
      }

      const p = data.payload ?? {};
      if (!p.reference) {
        log('No active chase — waiting 15s', 'info');
        setStat(poliStat, 'WAITING');
        const cancel = startCountdown(poliTimer, 15000);
        await sleep(15000);
        cancel();
        setStat(poliStat, 'RUNNING');
        continue;
      }

      // Parse the chance sequence — some slots may be null/empty and parse as NaN
      const chances    = p.reference.split(':').map(Number);
      const unitsStart = p.units_start ?? chances.length;

      // Build list of valid (non-NaN) steps
      const validSteps = chances
        .map((c, i) => ({ c, i }))
        .filter(x => !isNaN(x.c) && x.c > 0);

      // Prefer first step where escape chance > 40% (preserves more units than 50%
      // which is rarely reached, causing a constant 1-unit fallback).
      // If no step clears 40%, use the step with the highest recorded chance.
      let chosen = validSteps.find(x => x.c > 40);
      if (!chosen) chosen = validSteps.reduce((best, x) => x.c > best.c ? x : best, validSteps[0]);
      const step      = chosen ? chosen.i : chances.length - 1;
      const unitsLeft = Math.max(1, unitsStart - step);

      log(`Chase: steps [${chances.map(c => isNaN(c) ? '-' : c + '%').join(', ')}] — completing at step ${step} (chance ${chances[step]}%, units left ${unitsLeft})`);

      const res = await POST('chase/complete', { units: unitsLeft });
      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(poliStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(poliTimer, ms);
          await sleep(ms);
          cancel();
          setStat(poliStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(poliStat, 'WAITING'); const cancel = startCountdown(poliTimer, 60_000); await sleep(60_000); cancel(); setStat(poliStat, 'RUNNING'); continue; }
        log('ERR (complete): ' + (msg || 'unknown'), 'err');
        poliTog.checked = false; setStat(poliStat, 'ERROR'); return;
      }

      const rp = res.payload ?? {};
      if (rp.success) {
        log(`Escaped! +${rp.units ?? '?'} units`, 'good');
      } else {
        log('Chase complete — ' + (rp.message ?? 'done'), 'warn');
      }

      await sleep(500);
    }
    log('Police Chase stopped', 'info');
    setStat(poliStat, 'OFF');
  }

  // Bomb Defusal — constraint solver
  const WIRES = ['blue', 'red', 'yellow', 'green'];
  function wirePerms(arr) {
    if (arr.length <= 1) return [arr.slice()];
    return arr.flatMap((v, i) =>
      wirePerms([...arr.slice(0, i), ...arr.slice(i + 1)]).map(p => [v, ...p])
    );
  }
  // Converts ordinal words/numbers to 0-based index (1st→0, 2nd→1, …)
  const ORDINAL_IDX = { '1st':0,'first':0,'2nd':1,'second':1,'3rd':2,'third':2,'4th':3,'fourth':3 };
  function parseClues(clues) {
    // Returns array of constraint functions: (perm: string[]) => boolean
    // perm is the full 4-wire order being tested
    const fns = [];
    for (const raw of clues) {
      const c = raw.toLowerCase().replace(/\.$/, ''); // strip trailing period
      let m;
      // "the X wire must be cut immediately after the Y wire"  → pos(X) = pos(Y)+1
      if ((m = c.match(/the (\w+) wire must be cut immediately after the (\w+) wire/))) {
        const [, a, b] = m;
        fns.push(p => p.indexOf(a) === p.indexOf(b) + 1);
      // "the X wire must be cut immediately before the Y wire" → pos(X)+1 = pos(Y)
      } else if ((m = c.match(/the (\w+) wire must be cut immediately before the (\w+) wire/))) {
        const [, a, b] = m;
        fns.push(p => p.indexOf(b) === p.indexOf(a) + 1);
      // "the X wire must be cut before the Y wire"
      } else if ((m = c.match(/the (\w+) wire must be cut before the (\w+) wire/))) {
        const [, a, b] = m;
        fns.push(p => p.indexOf(a) < p.indexOf(b));
      // "the X wire must be cut after the Y wire"
      } else if ((m = c.match(/the (\w+) wire must be cut after the (\w+) wire/))) {
        const [, a, b] = m;
        fns.push(p => p.indexOf(a) > p.indexOf(b));
      // "the X wire must be cut Nth" (ordinal position: 1st/2nd/3rd/4th/first/last/etc.)
      } else if ((m = c.match(/the (\w+) wire must be cut (1st|2nd|3rd|4th|first|second|third|fourth|last)$/))) {
        const [, a, ord] = m;
        const pos = ord === 'last' ? WIRES.length - 1 : ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) === pos);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      // "the X wire must not be cut Nth" (ordinal position)
      } else if ((m = c.match(/the (\w+) wire must not be cut (1st|2nd|3rd|4th|first|second|third|fourth|last)$/))) {
        const [, a, ord] = m;
        const pos = ord === 'last' ? WIRES.length - 1 : ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) !== pos);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      // "the Nth wire is never X" (positional: the wire at position N is not color X)
      } else if ((m = c.match(/the (1st|2nd|3rd|4th|first|second|third|fourth) wire is never (\w+)$/))) {
        const [, ord, a] = m;
        const pos = ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p[pos] !== a);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      // "the X wire must be cut first" (kept for completeness — also covered above)
      } else if ((m = c.match(/the (\w+) wire must be cut first/))) {
        const [, a] = m;
        fns.push(p => p.indexOf(a) === 0);
      // "the X wire must be cut last"
      } else if ((m = c.match(/the (\w+) wire must be cut last/))) {
        const [, a] = m;
        fns.push(p => p.indexOf(a) === WIRES.length - 1);
      // "the X wire must not be cut first"
      } else if ((m = c.match(/the (\w+) wire must not be cut first/))) {
        const [, a] = m;
        fns.push(p => p.indexOf(a) !== 0);
      // "the X wire must not be cut last"
      } else if ((m = c.match(/the (\w+) wire must not be cut last/))) {
        const [, a] = m;
        fns.push(p => p.indexOf(a) !== WIRES.length - 1);
      // "the X wire is always Nth or Mth" — wire must be at one of two positions
      } else if ((m = c.match(/the (\w+) wire is always (1st|2nd|3rd|4th|first|second|third|fourth) or (1st|2nd|3rd|4th|first|second|third|fourth)$/))) {
        const [, a, ord1, ord2] = m;
        const pos1 = ORDINAL_IDX[ord1], pos2 = ORDINAL_IDX[ord2];
        if (pos1 !== undefined && pos2 !== undefined) fns.push(p => p.indexOf(a) === pos1 || p.indexOf(a) === pos2);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      // "the X wire is never Nth" — wire must not be at position N
      } else if ((m = c.match(/the (\w+) wire is never (1st|2nd|3rd|4th|first|second|third|fourth)$/))) {
        const [, a, ord] = m;
        const pos = ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) !== pos);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      // "the X wire is always Nth" — wire must be at position N
      } else if ((m = c.match(/the (\w+) wire is always (1st|2nd|3rd|4th|first|second|third|fourth)$/))) {
        const [, a, ord] = m;
        const pos = ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) === pos);
        else log(`Unrecognized ordinal in clue: "${raw}"`, 'warn');
      } else {
        log(`Unrecognized clue: "${raw}"`, 'warn');
      }
    }
    return fns;
  }
  function solveBomb(clues, snipped) {
    const constraints = parseClues(clues);
    const all = wirePerms(WIRES);
    // Valid full orderings that satisfy all constraints AND have snipped wires appearing before unsnipped ones
    const valid = all.filter(p => {
      if (!constraints.every(fn => fn(p))) return false;
      // Snipped wires must occupy the first N slots in the full ordering
      const snippedPositions = snipped.map(w => p.indexOf(w));
      const unsnippedPositions = WIRES.filter(w => !snipped.includes(w)).map(w => p.indexOf(w));
      return snippedPositions.every(sp => unsnippedPositions.every(up => sp < up));
    });
    return valid;
  }

  // Helper: handle a bomb wire POST response.
  // Returns 'defused' | 'exploded' | 'ok' | 'stop' — never throws.
  async function bombCut(wire, snippedRef, cluesRef) {
    while (!stop.bomb) {
      const res = await POST('bomb', { wire });
      // Rate-limit / cooldown comes back as res.type === 'error' with a wait msg
      if (res.type === 'error') {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(bombStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(bombTimer, ms);
          await sleep(ms);
          cancel();
          setStat(bombStat, 'RUNNING');
          continue; // retry same wire after wait
        }
        log('ERR (wire): ' + (msg || 'unknown'), 'err');
        return 'stop';
      }
      const p = res.payload ?? {};
      if (p.success === true) {
        log(`DEFUSED! +$${p.money?.toLocaleString() ?? '?'}`, 'good');
        return 'defused';
      }
      if (p.success === false) {
        // Bomb exploded — server may return updated state
        log(`Wrong wire (${wire})! Bomb exploded`, 'warn');
        if (p.clues?.length)      cluesRef.v   = p.clues;
        if (p.wires_snipped)      snippedRef.v = p.wires_snipped;
        return 'exploded';
      }
      // Unexpected shape — treat as transient, log and break
      log(`Unexpected bomb response for ${wire}`, 'warn');
      return 'ok';
    }
    return 'stop';
  }

  async function runBomb() {
    log('Bomb Defusal started', 'info');
    while (!stop.bomb) {
      // 1. Fetch current bomb — cooldown after defusal returns a wait message here
      const init = await GET('bomb');
      if (init.type === 'error') {
        const initMsg = init.context?.message ?? '';
        const initWait = parseWait(initMsg);
        if (initWait !== null) {
          const ms = Math.max(initWait, 2000);
          setStat(bombStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(bombTimer, ms);
          await sleep(ms);
          cancel();
          setStat(bombStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(initMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(bombStat, 'WAITING'); const cancel = startCountdown(bombTimer, 60_000); await sleep(60_000); cancel(); setStat(bombStat, 'RUNNING'); continue; }
        log('ERR: ' + (initMsg || 'failed to load bomb'), 'err');
        bombTog.checked = false; setStat(bombStat, 'ERROR'); return;
      }

      const cluesRef   = { v: init.payload?.clues ?? [] };
      const snippedRef = { v: init.payload?.wires_snipped ?? [] };

      if (!cluesRef.v.length) {
        log('No clues returned — cannot solve', 'err');
        bombTog.checked = false; setStat(bombStat, 'ERROR'); return;
      }

      log(`Clues: ${cluesRef.v.map((c, i) => `${i + 1}) ${c}`).join(' | ')}`, 'info');

      // 2. Solve + cut loop — re-solves after every explosion
      let outerDone = false;
      while (!stop.bomb && !outerDone) {
        const solutions = solveBomb(cluesRef.v, snippedRef.v);
        if (!solutions.length) {
          log('No valid wire order found — clue(s) may be unrecognized', 'err');
          bombTog.checked = false; setStat(bombStat, 'ERROR'); return;
        }
        if (solutions.length > 1) {
          log(`${solutions.length} possible orders — using first: ${solutions[0].join(' → ')}`, 'warn');
        } else {
          log(`Order: ${solutions[0].join(' → ')}`, 'info');
        }

        let exploded = false;
        for (const wire of solutions[0]) {
          if (stop.bomb) { outerDone = true; break; }
          if (snippedRef.v.includes(wire)) continue;

          log(`Cutting ${wire}...`);
          const outcome = await bombCut(wire, snippedRef, cluesRef);
          if (outcome === 'defused') { outerDone = true; break; }
          if (outcome === 'stop')    { bombTog.checked = false; setStat(bombStat, 'ERROR'); return; }
          if (outcome === 'exploded') { exploded = true; break; } // re-solve with updated state
          await sleep(400);
        }

        if (!exploded) outerDone = true; // finished wire list without explosion → next bomb
      }

      if (!stop.bomb) await sleep(1000);
    }
    log('Bomb Defusal stopped', 'info');
    setStat(bombStat, 'OFF');
  }

  // Scratch & Win — claim all free + bonus cards, then wait for midnight refill
  async function runScratch() {
    log('Scratch & Win started', 'info');
    while (!stop.scra) {
      // 1. Fetch current state
      const info = await GET('scratch/create');
      if (info.type === 'error') {
        const msg = info.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait * 1000, 2000);
          setStat(scraStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(scraTimer, ms);
          await sleep(ms);
          cancel();
          setStat(scraStat, 'RUNNING');
          continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(scraStat, 'WAITING'); const cancel = startCountdown(scraTimer, 60_000); await sleep(60_000); cancel(); setStat(scraStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load scratch'), 'err');
        scraTog.checked = false; setStat(scraStat, 'ERROR'); return;
      }

      let { available = 0, available_bonus = 0, card } = info.payload ?? {};
      log(`Cards: ${available} free, ${available_bonus} bonus`, 'info');

      // Helper: claim a card that was just returned by POST scratch / scratch/bonus
      async function claimCard(c) {
        if (!c?.id) { log('No card id to claim', 'warn'); return; }
        const cr = await POST(`scratch/${c.id}/claim`);
        if (cr.type === 'error') {
          log('ERR (claim): ' + (cr.context?.message ?? 'unknown'), 'warn');
        } else {
          const won = cr.payload?.money ?? cr.payload?.credits ?? null;
          log(won ? `Won $${Number(won).toLocaleString()}!` : 'Scratched (no win)', won ? 'good' : '');
        }
      }

      // 2. If there's already a card in progress from a previous session, claim it
      if (card?.id) {
        log('Claiming existing card...', 'info');
        await claimCard(card);
        await sleep(400);
      }

      // 3. Scratch all free cards
      while (available > 0 && !stop.scra) {
        const res = await POST('scratch');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait * 1000, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms);
            await sleep(ms);
            cancel();
            setStat(scraStat, 'RUNNING');
            continue;
          }
          log('ERR (scratch): ' + (msg || 'unknown'), 'err'); break;
        }
        available--;
        await claimCard(res.payload);
        await sleep(600);
      }

      // 4. Scratch all bonus cards
      while (available_bonus > 0 && !stop.scra) {
        const res = await POST('scratch/bonus');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait * 1000, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms);
            await sleep(ms);
            cancel();
            setStat(scraStat, 'RUNNING');
            continue;
          }
          log('ERR (bonus): ' + (msg || 'unknown'), 'err'); break;
        }
        available_bonus--;
        await claimCard(res.payload);
        await sleep(600);
      }

      // 5. Wait until midnight (daily refill)
      if (!stop.scra) {
        const now = new Date();
        const midnight = new Date(now);
        midnight.setHours(24, 0, 5, 0); // 5s past midnight for safety
        const msUntilMidnight = midnight - now;
        log(`All cards done — next refill in ${Math.round(msUntilMidnight / 60000)}m`, 'info');
        setStat(scraStat, 'WAITING');
        const cancel = startCountdown(scraTimer, msUntilMidnight);
        await sleep(msUntilMidnight);
        cancel();
        if (!stop.scra) setStat(scraStat, 'RUNNING');
      }
    }
    log('Scratch & Win stopped', 'info');
    setStat(scraStat, 'OFF');
  }

  safeTog.addEventListener('change', () => {
    if (safeTog.checked) { stop.safe = false; setStat(safeStat, 'RUNNING'); runSafe().catch(e => { log('ERR: ' + e.message, 'err'); setStat(safeStat, 'ERROR'); safeTog.checked = false; }); }
    else { stop.safe = true; }
  });
  horsTog.addEventListener('change', () => {
    if (horsTog.checked) { stop.hors = false; setStat(horsStat, 'RUNNING'); runHorses().catch(e => { log('ERR: ' + e.message, 'err'); setStat(horsStat, 'ERROR'); horsTog.checked = false; }); }
    else { stop.hors = true; }
  });
  crimTog.addEventListener('change', () => {
    if (crimTog.checked) { stop.crim = false; setStat(crimStat, 'RUNNING'); runCrimes().catch(e => { log('ERR: ' + e.message, 'err'); setStat(crimStat, 'ERROR'); crimTog.checked = false; }); }
    else { stop.crim = true; }
  });
  bullTog.addEventListener('change', () => {
    if (bullTog.checked) { stop.bull = false; setStat(bullStat, 'RUNNING'); runBullets().catch(e => { log('ERR: ' + e.message, 'err'); setStat(bullStat, 'ERROR'); bullTog.checked = false; }); }
    else { stop.bull = true; }
  });
  bombTog.addEventListener('change', () => {
    if (bombTog.checked) { stop.bomb = false; setStat(bombStat, 'RUNNING'); runBomb().catch(e => { log('ERR: ' + e.message, 'err'); setStat(bombStat, 'ERROR'); bombTog.checked = false; }); }
    else { stop.bomb = true; }
  });
  extoTog.addEventListener('change', () => {
    if (extoTog.checked) { stop.exto = false; setStat(extoStat, 'RUNNING'); runExtortion().catch(e => { log('ERR: ' + e.message, 'err'); setStat(extoStat, 'ERROR'); extoTog.checked = false; }); }
    else { stop.exto = true; }
  });
  depoTog.addEventListener('change', () => {
    if (depoTog.checked) { stop.depo = false; setStat(depoStat, 'RUNNING'); runDeposit().catch(e => { log('ERR: ' + e.message, 'err'); setStat(depoStat, 'ERROR'); depoTog.checked = false; }); }
    else { stop.depo = true; }
  });
  poliTog.addEventListener('change', () => {
    if (poliTog.checked) { stop.poli = false; setStat(poliStat, 'RUNNING'); runPoliceChase().catch(e => { log('ERR: ' + e.message, 'err'); setStat(poliStat, 'ERROR'); poliTog.checked = false; }); }
    else { stop.poli = true; }
  });

  scraTog.addEventListener('change', () => {
    if (scraTog.checked) { stop.scra = false; setStat(scraStat, 'RUNNING'); runScratch().catch(e => { log('ERR: ' + e.message, 'err'); setStat(scraStat, 'ERROR'); scraTog.checked = false; }); }
    else { stop.scra = true; }
  });

  log('Ready - press ` to hide/show', 'good');
})();
