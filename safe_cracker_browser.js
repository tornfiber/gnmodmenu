/**
 * Gangster Nation — Mod Menu v2
 * Paste into DevTools console while on gangsternation.net
 * Press ` (backtick) to show/hide the panel at any time.
 *
 * Tabs:  General | Crime | Prison | Fraud | Loot | Market
 */
(() => {
  if (document.getElementById('gn-mod-host')) {
    document.getElementById('gn-mod-host').remove();
    return;
  }

  const key = localStorage.getItem('gn-session-key');
  const cid = localStorage.getItem('gn-cid');
  if (!key) { alert('GN Mod: not logged in (no gn-session-key).'); return; }

  // ─── API helpers ──────────────────────────────────────────────────────────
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

  // Global request queue — serialises all API calls so features don't pile up 429s.
  const MIN_GAP = 400;
  let _queue = Promise.resolve();
  function apiRequest(url, opts) {
    const p = _queue.then(async () => {
      while (paused) await sleep(200);
      const r = await fetch(url, { credentials: 'include', ...opts });
      await sleep(MIN_GAP);
      return r.json();
    });
    _queue = p.then(() => {}, () => {});
    return p;
  }
  const GET  = p => apiRequest(`${API}/${p}`, { headers: hdrs() });
  const POST = (p, d) => apiRequest(`${API}/${p}`, { method: 'POST', headers: hdrs(true), body: JSON.stringify(d) });
  const isAccountBuffer = (msg = '') => /played on a different device or browser/i.test(msg);
  const parseWait = (msg = '') => {
    const m = msg.match(/(\d+)\s*second/);
    if (!m) return null;
    const ms = parseInt(m[1], 10) * 1000;
    if (isAccountBuffer(msg)) setTimeout(() => showAccountBuffer(ms), 0);
    return ms;
  };
  const isPrisonError = (msg = '') => /prison/i.test(msg);

  // ─── Shadow DOM panel ─────────────────────────────────────────────────────
  const host = document.createElement('div');
  host.id = 'gn-mod-host';
  host.style.cssText = 'position:fixed;top:0;right:16px;z-index:2147483647;font-family:sans-serif;';
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `<style>
  *{box-sizing:border-box;margin:0;padding:0}
  #panel{width:420px;background:#0a0e1a;border:1px solid #1e2d4a;border-bottom-left-radius:8px;border-bottom-right-radius:8px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.75);user-select:none}
  #titlebar{display:flex;align-items:center;justify-content:space-between;padding:7px 12px;background:#0d1526;border-bottom:1px solid #1e2d4a;cursor:grab}
  #titlebar:active{cursor:grabbing}
  #title{font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#4caf6e}
  #tbright{display:flex;gap:6px}
  .tbtn{width:22px;height:22px;border-radius:4px;border:1px solid #1e2d4a;background:#111928;color:#8899aa;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .15s,color .15s}
  .tbtn:hover{background:#1e2d4a;color:#fff}

  /* Tab bar */
  #tabs{display:flex;background:#080c18;border-bottom:1px solid #1e2d4a}
  .tab{flex:1;padding:7px 4px;font-size:10px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:#4a607a;background:none;border:none;cursor:pointer;border-bottom:2px solid transparent;transition:color .15s,border-color .15s}
  .tab:hover{color:#8899aa}
  .tab.active{color:#4caf6e;border-bottom-color:#4caf6e}

  /* Body */
  #body{display:flex;flex-direction:column}
  #body.collapsed{display:none}
  .tab-content{display:none;padding:10px;flex-direction:column;gap:7px}
  .tab-content.active{display:flex}

  /* Feature cards */
  .feature{background:#0d1526;border:1px solid #1e2d4a;border-radius:6px;padding:9px 11px}
  .feat-row{display:flex;align-items:center;justify-content:space-between}
  .feat-name{font-size:12px;font-weight:600;color:#cdd9e5}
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
  .tbtn.paused{background:#3a2d0a;color:#c8962a}
  #acct-buf{display:none;padding:5px 12px;background:#120d00;border-bottom:1px solid #3a2505;align-items:center;gap:8px}
  #acct-buf.visible{display:flex}
  #acct-buf-label{font-size:11px;font-weight:700;color:#c8962a;letter-spacing:.5px;flex:1}
  #acct-buf-cd{font-size:11px;font-family:monospace;font-weight:700;color:#c8962a;min-width:30px;text-align:right}
  /* Mission list cards */
  #miss-list{display:flex;flex-direction:column;gap:5px;margin-top:4px}
  .miss-card{background:#080c18;border:1px solid #1a2840;border-radius:5px;padding:7px 9px}
  .miss-card-row{display:flex;align-items:center;justify-content:space-between;gap:6px}
  .miss-card-name{font-size:11px;font-weight:600;color:#cdd9e5;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .miss-card-badge{font-size:9px;font-weight:700;letter-spacing:.4px;padding:2px 6px;border-radius:8px;white-space:nowrap;flex-shrink:0}
  .miss-badge-ok{background:#1b4d2e;color:#4caf6e}
  .miss-badge-prog{background:#1a2d4d;color:#5b9bd5}
  .miss-badge-wait{background:#3a2d0a;color:#c8962a}
  .miss-badge-lock{background:#1a1a2e;color:#444}
  .miss-stage{font-size:10px;color:#4a7a9b;margin-top:4px;line-height:1.4}
  .miss-stage.done{color:#3a6040;text-decoration:line-through}
  .miss-stage.active-stage{color:#c8962a}
  .miss-refresh-btn{font-size:10px;font-weight:700;padding:3px 9px;background:#0d1526;border:1px solid #1e2d4a;color:#8899aa;border-radius:4px;cursor:pointer;transition:background .15s,color .15s}
  .miss-refresh-btn:hover{background:#1e2d4a;color:#cdd9e5}
  .miss-action-btn{font-size:10px;font-weight:700;padding:3px 8px;border-radius:4px;cursor:pointer;border:1px solid;transition:background .15s,color .15s}
  .miss-action-btn.start{background:#0d2218;border-color:#1b4d2e;color:#4caf6e}
  .miss-action-btn.start:hover{background:#1b4d2e;color:#a0e8b8}
  .miss-action-btn.fulfill{background:#1a2d4d;border-color:#2a4d7a;color:#5b9bd5}
  .miss-action-btn.fulfill:hover{background:#2a4d7a;color:#9aceff}
  .miss-action-btn:disabled{opacity:.45;cursor:default}
  .buy-panel{margin-top:7px;padding-top:7px;border-top:1px solid #1e2d4a}
  .buy-panel-label{font-size:10px;color:#c8962a;margin-bottom:5px}
  .buy-btns{display:flex;gap:5px;flex-wrap:wrap}
  .buy-btn{font-size:10px;font-weight:700;padding:4px 9px;background:#0d1526;border:1px solid #1e2d4a;color:#8899aa;border-radius:4px;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
  .buy-btn:hover{background:#1e2d4a;color:#cdd9e5;border-color:#2a3f5a}
  .buy-btn:disabled{opacity:.45;cursor:default}

  /* Log */
  #log-wrap{background:#060b14;border-top:1px solid #1e2d4a}
  #log-hdr{padding:5px 10px;font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#4a607a;border-bottom:1px solid #0d1526;display:flex;justify-content:space-between;align-items:center}
  #clear-log,#copy-log{cursor:pointer;color:#2a3f5a;font-size:10px;background:none;border:none;padding:0}
  #clear-log:hover,#copy-log:hover{color:#8899aa}
  #log{height:110px;overflow-y:auto;padding:5px 10px;display:flex;flex-direction:column;gap:3px;scrollbar-width:thin;scrollbar-color:#1e2d4a transparent}
  .ll{font-size:11px;line-height:1.4;color:#8899aa;font-family:monospace;white-space:pre-wrap;word-break:break-all}
  .ll.good{color:#4caf6e}.ll.warn{color:#c8962a}.ll.err{color:#c84a4a}.ll.info{color:#4a8fc8}
  </style>
  <div id="panel">
    <div id="titlebar">
      <span id="title">&#9889; GN Mod Menu</span>
      <div id="tbright">
        <button class="tbtn" id="btn-pause">&#9646;&#9646;</button>
        <button class="tbtn" id="btn-min">&#8211;</button>
        <button class="tbtn" id="btn-close">&#x2715;</button>
      </div>
    </div>

    <div id="acct-buf">
      <span id="acct-buf-label">&#9203; Account Buffer</span>
      <span id="acct-buf-cd"></span>
    </div>

    <div id="tabs">
      <button class="tab active" data-tab="general">General</button>
      <button class="tab" data-tab="crime">Crime</button>
      <button class="tab" data-tab="prison">Prison</button>
      <button class="tab" data-tab="fraud">Fraud</button>
      <button class="tab" data-tab="loot">Loot</button>
      <button class="tab" data-tab="missions">Missions</button>
      <button class="tab" data-tab="market">Market</button>
    </div>

    <div id="body">

      <!-- ── GENERAL TAB ── -->
      <div class="tab-content active" id="tab-general">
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
          <div style="margin-top:6px">
            <button class="miss-action-btn fulfill" id="depo-now-btn">&#128176; Deposit Now</button>
          </div>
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
          <div class="feat-desc">Withdraws exact cost from bank, buys all available stock, waits for hourly restock.</div>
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
            <span class="feat-name">&#128142; Jewels Deposit</span>
            <div class="feat-right">
              <span class="timer" id="jewl-timer"></span>
              <span class="status" id="jewl-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="jewl-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Deposits 25 jewels to the bank every 10 minutes.</div>
        </div>
      </div>

      <!-- ── CRIME TAB ── -->
      <div class="tab-content" id="tab-crime">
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
            <span class="feat-name">&#128664; Police Chase</span>
            <div class="feat-right">
              <span class="timer" id="poli-timer"></span>
              <span class="status" id="poli-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="poli-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Completes at first step where escape chance &gt; 40%. Auto-waits cooldowns.</div>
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
            <span class="feat-name">&#128296; Armed Robbery</span>
            <div class="feat-right">
              <span class="timer" id="rob-timer"></span>
              <span class="status" id="rob-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="rob-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Targets the richest victim. Requires shotgun or higher.</div>
          <div id="rob-buy" style="display:none" class="buy-panel">

            <div class="buy-panel-label">&#9888; No qualifying weapon &#8212; buy from black market:</div>
            <div class="buy-btns">
              <button class="buy-btn" data-weapon="submachine_gun">Submachine Gun</button>
              <button class="buy-btn" data-weapon="shotgun">Shotgun</button>
              <button class="buy-btn" data-weapon="assault_rifle">Assault Rifle</button>
            </div>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#128664; Vehicle Theft</span>
            <div class="feat-right">
              <span class="timer" id="vtft-timer"></span>
              <span class="status" id="vtft-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="vtft-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Steals vehicles using smart priority: 750k+ car first, then Sprinter &gt; Nissan NV &gt; Savanna GMC, then best-chance (skips &ge;90%).</div>
        </div>
      </div>

      <!-- ── PRISON TAB ── -->
      <div class="tab-content" id="tab-prison">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#128275; Prison Busting</span>
            <div class="feat-right">
              <span class="timer" id="pris-timer"></span>
              <span class="status" id="pris-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="pris-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Busts the easiest available prisoner (highest success chance). Loops continuously.</div>
        </div>
      </div>

      <!-- ── FRAUD TAB ── -->
      <div class="tab-content" id="tab-fraud">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#129431; Fraud Planner</span>
            <div class="feat-right">
              <span class="timer" id="frau-timer"></span>
              <span class="status" id="frau-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="frau-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Plans the most advanced fraud stage until chance &ge; 70%, then attempts. Loops.</div>
        </div>
      </div>

      <!-- ── LOOT TAB ── -->
      <div class="tab-content" id="tab-loot">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#128220; Auto-Loot</span>
            <div class="feat-right">
              <span class="timer" id="loot-timer"></span>
              <span class="status" id="loot-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="loot-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Selects items greedily (cheapest chance_deduction first) keeping chance &ge; 70%, then attempts. Loops.</div>
        </div>
      </div>

      <!-- ── MARKET TAB ── -->
      <div class="tab-content" id="tab-market">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#128257; BM Exchange</span>
            <div class="feat-right">
              <span class="timer" id="exch-timer"></span>
              <span class="status" id="exch-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="exch-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Takes all available black market exchange deals continuously. Checks every 30 seconds.</div>
        </div>
      </div>

      <!-- ── MISSIONS TAB ── -->
      <div class="tab-content" id="tab-missions">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">&#127981; Missions</span>
            <div class="feat-right">
              <button class="miss-refresh-btn" id="miss-refresh">&#8635; Refresh</button>
            </div>
          </div>
          <div class="feat-desc">Start available missions or fulfill an active one. Press Refresh to load the list.</div>
        </div>
        <div id="miss-list"><div style="font-size:10px;color:#4a607a;padding:4px 2px">Press Refresh to load missions.</div></div>
      </div>

    </div><!-- #body -->

    <div id="log-wrap">
      <div id="log-hdr">
        <span>Activity Log</span>
        <div style="display:flex;gap:8px">
          <button id="copy-log">copy</button>
          <button id="clear-log">clear</button>
        </div>
      </div>
      <div id="log"></div>
    </div>
  </div>`;

  // ─── Element refs ─────────────────────────────────────────────────────────
  const body$     = shadow.getElementById('body');
  const titlebar  = shadow.getElementById('titlebar');
  const logEl     = shadow.getElementById('log');

  function ref(id) { return shadow.getElementById(id); }

  const safeStat  = ref('safe-stat'),  safeTimer = ref('safe-timer'),  safeTog  = ref('safe-tog');
  const horsStat  = ref('hors-stat'),  horsTimer = ref('hors-timer'),  horsTog  = ref('hors-tog');
  const crimStat  = ref('crim-stat'),  crimTimer = ref('crim-timer'),  crimTog  = ref('crim-tog');
  const bullStat  = ref('bull-stat'),  bullTimer = ref('bull-timer'),  bullTog  = ref('bull-tog');
  const bombStat  = ref('bomb-stat'),  bombTimer = ref('bomb-timer'),  bombTog  = ref('bomb-tog');
  const extoStat  = ref('exto-stat'),  extoTimer = ref('exto-timer'),  extoTog  = ref('exto-tog');
  const poliStat  = ref('poli-stat'),  poliTimer = ref('poli-timer'),  poliTog  = ref('poli-tog');
  const depoStat  = ref('depo-stat'),  depoTimer = ref('depo-timer'),  depoTog  = ref('depo-tog');
  const scraStat  = ref('scra-stat'),  scraTimer = ref('scra-timer'),  scraTog  = ref('scra-tog');
  const prisStat  = ref('pris-stat'),  prisTimer = ref('pris-timer'),  prisTog  = ref('pris-tog');
  const frauStat  = ref('frau-stat'),  frauTimer = ref('frau-timer'),  frauTog  = ref('frau-tog');
  const lootStat  = ref('loot-stat'),  lootTimer = ref('loot-timer'),  lootTog  = ref('loot-tog');
  const robStat   = ref('rob-stat'),   robTimer  = ref('rob-timer'),   robTog   = ref('rob-tog');
  const jewlStat  = ref('jewl-stat'),  jewlTimer = ref('jewl-timer'),  jewlTog  = ref('jewl-tog');
  const vtftStat  = ref('vtft-stat'),  vtftTimer = ref('vtft-timer'),  vtftTog  = ref('vtft-tog');
  const exchStat  = ref('exch-stat'),  exchTimer = ref('exch-timer'),  exchTog  = ref('exch-tog');
  const missList  = ref('miss-list');

  // ─── Tab switching ────────────────────────────────────────────────────────
  shadow.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      shadow.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      shadow.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      ref('tab-' + btn.dataset.tab).classList.add('active');
    });
  });

  // ─── Log utils ────────────────────────────────────────────────────────────
  ref('clear-log').onclick = () => { logEl.innerHTML = ''; };
  ref('copy-log').onclick  = () => {
    const text = [...logEl.querySelectorAll('.ll')].map(el => el.textContent).join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const btn = ref('copy-log');
      btn.textContent = 'copied!'; btn.style.color = '#4caf6e';
      setTimeout(() => { btn.textContent = 'copy'; btn.style.color = ''; }, 1500);
    });
  };
  ref('btn-close').onclick = () => host.remove();
  let minimised = false;
  ref('btn-min').onclick = () => {
    minimised = !minimised;
    body$.classList.toggle('collapsed', minimised);
    ref('log-wrap').style.display = minimised ? 'none' : '';
    ref('tabs').style.display = minimised ? 'none' : '';
    ref('btn-min').textContent = minimised ? '+' : '\u2013';
  };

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

  // ─── Account buffer banner ────────────────────────────────────────────────
  let _acctBufCleanup = null;
  function showAccountBuffer(ms) {
    if (_acctBufCleanup) { _acctBufCleanup(); _acctBufCleanup = null; }
    const bar = ref('acct-buf');
    const cdEl = ref('acct-buf-cd');
    bar.classList.add('visible');
    const end = Date.now() + ms;
    function fmtBuf(rem) {
      const s = Math.max(0, Math.ceil(rem / 1000));
      const m = Math.floor(s / 60);
      return m > 0 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${s}s`;
    }
    cdEl.textContent = fmtBuf(ms);
    const iv = setInterval(() => {
      const left = end - Date.now();
      cdEl.textContent = fmtBuf(left);
      if (left <= 0) { clearInterval(iv); bar.classList.remove('visible'); cdEl.textContent = ''; _acctBufCleanup = null; }
    }, 500);
    _acctBufCleanup = () => { clearInterval(iv); bar.classList.remove('visible'); cdEl.textContent = ''; };
  }

  // ─── Pause button ─────────────────────────────────────────────────────────
  ref('btn-pause').onclick = () => {
    paused = !paused;
    const btn = ref('btn-pause');
    btn.innerHTML = paused ? '&#9654;' : '&#9646;&#9646;';
    btn.classList.toggle('paused', paused);
    log(paused ? '\u23f8 Paused — toggles preserved, no server calls until resumed' : '\u25b6 Resumed', 'warn');
  };

  // ─── Drag ─────────────────────────────────────────────────────────────────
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
    host.style.top   = Math.max(0, e.clientY - oy) + 'px';  // clamp to top of viewport
  });
  document.addEventListener('mouseup', () => { drag = false; });
  document.addEventListener('keydown', e => {
    if (e.key === '`') host.style.display = host.style.display === 'none' ? '' : 'none';
  });

  // ─── Stop flags & pause ───────────────────────────────────────────────────
  const stop = {
    safe: false, hors: false, crim: false, bull: false, bomb: false,
    exto: false, poli: false, depo: false, scra: false,
    pris: false, frau: false, loot: false, rob: false,
    jewl: false, vtft: false, exch: false,
  };
  let paused = false;

  // ──────────────────────────────────────────────────────────────────────────
  // MODULES
  // ──────────────────────────────────────────────────────────────────────────

  // ── Auto-Deposit ──────────────────────────────────────────────────────────
  // Probe with an obscene amount; the server replies with "you only have $X",
  // parse X from the error, then deposit that exact amount.
  async function doDeposit() {
    const PROBE = 999999999999;
    const probe = await POST('bank/deposit', { amount: PROBE });
    if (probe.type !== 'error') {
      // Somehow succeeded (balance >= probe, unlikely) — log it
      const deposited = probe.payload?.amount ?? PROBE;
      log(`Deposited $${Number(deposited).toLocaleString()}`, 'good');
      return 'ok';
    }
    const msg = probe.context?.message ?? '';
    // Cooldown / prison checks
    const wait = parseWait(msg);
    if (wait !== null) return { cooldown: Math.max(wait, 2000) };
    if (isPrisonError(msg)) return 'prison';
    // Parse actual balance from error — "you only have $1,234" or similar
    const match = msg.match(/[\d,]+/g);
    const cash = match ? Number(match[match.length - 1].replace(/,/g, '')) : 0;
    if (!cash || cash <= 0) {
      // No numbers found — might genuinely be broke, or unexpected error
      log('Deposit probe: ' + (msg || 'no cash / unexpected error'), 'warn');
      return 'empty';
    }
    log(`Probe says balance $${cash.toLocaleString()} — depositing...`);
    const res = await POST('bank/deposit', { amount: cash });
    if (res.type === 'error') {
      const m2 = res.context?.message ?? '';
      const w2 = parseWait(m2);
      if (w2 !== null) return { cooldown: Math.max(w2, 2000) };
      log('Deposit ERR: ' + (m2 || 'failed'), 'err');
      return 'err';
    }
    const deposited = res.payload?.amount ?? cash;
    log(`Deposited $${Number(deposited).toLocaleString()}`, 'good');
    return 'ok';
  }

  async function runDeposit() {
    log('Auto-Deposit started', 'info');
    while (!stop.depo) {
      setStat(depoStat, 'RUNNING');
      const result = await doDeposit();
      if (result === 'ok' || result === 'empty') {
        setStat(depoStat, 'WAITING');
        const cancel = startCountdown(depoTimer, 600_000);
        await sleep(600_000); cancel();
        if (!stop.depo) setStat(depoStat, 'RUNNING');
      } else if (result === 'prison') {
        setStat(depoStat, 'WAITING');
        const cancel = startCountdown(depoTimer, 60_000); await sleep(60_000); cancel();
      } else if (result?.cooldown) {
        setStat(depoStat, 'WAITING');
        log(`Cooldown ${Math.ceil(result.cooldown / 1000)}s`, 'warn');
        const cancel = startCountdown(depoTimer, result.cooldown); await sleep(result.cooldown); cancel();
      } else {
        // hard error
        depoTog.checked = false; setStat(depoStat, 'ERROR'); return;
      }
    }
    log('Auto-Deposit stopped', 'info');
    setStat(depoStat, 'OFF');
  }

  // ── Safe Cracker ──────────────────────────────────────────────────────────
  // lo/hi are preserved across re-fetches for the same safe_id so range hints
  // expiring on the server never widen our binary search progress.
  async function runSafe() {
    log('Safe Cracker started', 'info');
    let knownId = null, lo = 0, hi = 9999, n = 0;
    const nullGuesses = new Set(); // persists across cooldown re-fetches; cleared only on new safe

    while (!stop.safe) {
      // ── Fetch current safe state ──
      log('Fetching safe...');
      const init = await GET('safe');
      if (init.type === 'error') {
        const initMsg = init.context?.message ?? '';
        if (isPrisonError(initMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(safeStat, 'WAITING'); const cancel = startCountdown(safeTimer, 60_000); await sleep(60_000); cancel(); setStat(safeStat, 'RUNNING'); continue; }
        log('ERR: ' + initMsg, 'err'); break;
      }

      const { safe_id, holding, range, last_attempts = [] } = init.payload;

      if (safe_id !== knownId) {
        // New safe — reset search bounds from server range + history
        knownId = safe_id;
        lo = range?.[0] ?? 0;
        hi = range?.[1] ?? 9999;
        nullGuesses.clear();
        for (const a of last_attempts) {
          const g = Number(a.guess);
          if (a.clue === 'up'   && g + 1 > lo) lo = g + 1;
          if (a.clue === 'down' && g - 1 < hi) hi = g - 1;
        }
        n = 0;
        log(`New safe #${safe_id} | $${holding?.toLocaleString()} | range ${lo}-${hi}`, 'info');
      } else {
        // Same safe — only NARROW our bounds from server range, never widen
        if (range) { lo = Math.max(lo, range[0]); hi = Math.min(hi, range[1]); }
        log(`Same safe #${safe_id} | $${holding?.toLocaleString()} | keeping ${lo}-${hi}`, 'info');
      }

      // ── Binary search ──
      while (lo <= hi && !stop.safe) {
        // Compute midpoint, then step away from any null-clue numbers so we get a real direction
        let guess = Math.floor((lo + hi) / 2);
        if (nullGuesses.has(guess)) {
          let found = false;
          for (let d = 1; d <= hi - lo; d++) {
            if (guess - d >= lo && !nullGuesses.has(guess - d)) { guess = guess - d; found = true; break; }
            if (guess + d <= hi && !nullGuesses.has(guess + d)) { guess = guess + d; found = true; break; }
          }
          if (!found) { log('All guesses in range gave null clue — re-fetching safe', 'warn'); break; }
        }
        n++;
        log(`[${n}] -> ${guess}`);
        const res = await POST('safe', { safe_id, guess: String(guess).padStart(4, '0') });

        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          if (res.context?.code === 'safe_cracked') { log('Someone cracked it — fetching next safe', 'warn'); knownId = null; break; }
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(safeStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s — will re-fetch safe then retry`, 'warn');
            const cancel = startCountdown(safeTimer, ms); await sleep(ms); cancel();
            setStat(safeStat, 'RUNNING');
            // Re-fetch so we get updated holding/state, but preserve lo/hi for same safe_id
            break;
          }
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(safeStat, 'WAITING'); const cancel = startCountdown(safeTimer, 60_000); await sleep(60_000); cancel(); setStat(safeStat, 'RUNNING'); n--; continue; }
          log('ERR: ' + msg, 'err'); safeTog.checked = false; setStat(safeStat, 'ERROR'); return;
        }

        const att = res.payload?.attempt ?? {};
        const rng = res.payload?.range;
        // Only let the server range NARROW our bounds
        if (rng) { lo = Math.max(lo, rng[0]); hi = Math.min(hi, rng[1]); }

        if (att.success) {
          log(`CRACKED! ${guess} | $${holding?.toLocaleString()}`, 'good');
          knownId = null; // force fresh start for next safe
          if (holding > 0) {
            const dRes = await POST('bank/deposit', { amount: holding });
            if (dRes.type === 'error') log(`Deposit failed: ${dRes.context?.message ?? 'unknown'}`, 'warn');
            else log(`Deposited $${holding?.toLocaleString()} to bank`, 'good');
          }
          break;
        }
        if (att.clue === 'up')        { lo = Math.max(lo, guess + 1); log(`  ^ higher (${lo}-${hi})`); }
        else if (att.clue === 'down') { hi = Math.min(hi, guess - 1); log(`  v lower  (${lo}-${hi})`); }
        else {
          // clue:null, success:false — server confirmed this number is wrong but gave no direction.
          // Record it and let the midpoint picker step to an adjacent number for a real clue.
          log(`No clue for ${guess} (raw: ${JSON.stringify(res.payload).slice(0, 160)}) — noted, trying adjacent`, 'warn');
          nullGuesses.add(guess);
        }
        await sleep(400);
      }

      if (!stop.safe) await sleep(1000);
    }
    log('Safe Cracker stopped', 'info');
    setStat(safeStat, 'OFF');
  }

  // ── Horse Auto-Bet ────────────────────────────────────────────────────────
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
        log('No new 3-horse races — retry in 10m');
        setStat(horsStat, 'WAITING');
        const cancel = startCountdown(horsTimer, 600000);
        await sleep(600000); cancel();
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
        if (!rd || !maxBet || rd.state !== 'scheduled') { log('  Skipped — not ready', 'warn'); continue; }
        const picks = [...rd.horses].sort((a, b) => b.odds_decimal - a.odds_decimal).slice(0, 2);
        log(`  $${maxBet.toLocaleString()} on: ${picks.map(h => `${h.name}(${h.odds_decimal}x)`).join(', ')}`);
        for (const horse of picks) {
          if (stop.hors) break;
          if (curBets[horse.number]) { log(`  Already bet on ${horse.name}`, 'warn'); continue; }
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
              const cancel = startCountdown(horsTimer, ms); await sleep(ms); cancel();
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

  // ── Small Crimes ──────────────────────────────────────────────────────────
  async function runCrimes() {
    log('Small Crimes started', 'info');
    while (!stop.crim) {
      const data = await GET('small');
      if (data.type === 'error') {
        const dataMsg = data.context?.message ?? '';
        if (isPrisonError(dataMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(crimStat, 'WAITING'); const cancel = startCountdown(crimTimer, 60_000); await sleep(60_000); cancel(); setStat(crimStat, 'RUNNING'); continue; }
        log('ERR: ' + dataMsg, 'err'); break;
      }
      const tasks = data.payload;
      if (!Array.isArray(tasks)) { log('ERR: unexpected /small response', 'err'); break; }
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
          const cancel = startCountdown(crimTimer, ms); await sleep(ms); cancel();
          setStat(crimStat, 'RUNNING');
        } else {
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(crimStat, 'WAITING'); const cancel = startCountdown(crimTimer, 60_000); await sleep(60_000); cancel(); setStat(crimStat, 'RUNNING'); continue; }
          log('ERR: ' + msg, 'err'); crimTog.checked = false; setStat(crimStat, 'ERROR'); return;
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

  // ── Bullets Auto-Buy ──────────────────────────────────────────────────────
  async function runBullets() {
    log('Bullets Auto-Buy started', 'info');
    function msUntilNextHour() {
      const now = new Date();
      return ((60 - now.getMinutes()) * 60 - now.getSeconds()) * 1000 + 3000;
    }
    while (!stop.bull) {
      const info = await GET('bullets');
      if (info.type === 'error') {
        const bullMsg = info.context?.message ?? '';
        if (isPrisonError(bullMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); continue; }
        log('ERR: ' + (bullMsg || 'failed to load store'), 'err');
        bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
      }
      const { stock, price } = info.payload?.purchase ?? {};
      if (stock == null || price == null) { log('ERR: unexpected bullet store response', 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return; }
      if (stock <= 0) {
        const ms = msUntilNextHour();
        log(`Out of stock — restock in ${Math.ceil(ms / 1000)}s`, 'warn');
        setStat(bullStat, 'WAITING');
        const cancel = startCountdown(bullTimer, ms); await sleep(ms); cancel();
        setStat(bullStat, 'RUNNING'); continue;
      }
      let remaining = stock;
      while (remaining > 0 && !stop.bull) {
        const buyQty   = Math.min(100, remaining);
        const totalCost = buyQty * price;
        log(`Buying ${buyQty} of ${remaining.toLocaleString()} bullets @ $${price.toLocaleString()} = $${totalCost.toLocaleString()}`, 'info');
        const wRes = await POST('bank/withdraw', { amount: totalCost });
        if (wRes.type === 'error') {
          const wMsg = wRes.context?.message ?? 'withdrawal failed';
          if (isPrisonError(wMsg)) { log('In prison — retrying in 60s', 'warn'); remaining = 0; setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); break; }
          log('ERR (withdraw): ' + wMsg, 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }
        log(`Withdrew $${totalCost.toLocaleString()}`, 'good');
        const bRes = await POST('bullets', { amount: buyQty });
        if (bRes.type === 'error' || bRes.success === false) {
          const msg = bRes.context?.message ?? bRes.error?.message ?? 'purchase failed';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait * 1000, 2000);
            setStat(bullStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(bullTimer, ms); await sleep(ms); cancel();
            setStat(bullStat, 'RUNNING'); break;
          }
          if (bRes.context?.code === 'bullets_purchase_stock' || bRes.error?.code === 'bullets_purchase_stock') {
            log('Stock ran out mid-purchase — waiting for restock', 'warn'); remaining = 0; break;
          }
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); remaining = 0; setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 60_000); await sleep(60_000); cancel(); setStat(bullStat, 'RUNNING'); break; }
          log('ERR (buy): ' + msg, 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }
        remaining = bRes.payload?.stock ?? 0;
        log(`Bought ${buyQty} bullets! Store stock left: ${remaining.toLocaleString()}`, 'good');
        if (remaining > 0 && !stop.bull) {
          log('Waiting 60s before next purchase (rate limit)...', 'info');
          setStat(bullStat, 'WAITING');
          const cancel = startCountdown(bullTimer, 60000); await sleep(60000); cancel();
          setStat(bullStat, 'RUNNING');
        }
      }
      if (!stop.bull) {
        const ms = msUntilNextHour();
        log(`Next restock in ${Math.ceil(ms / 1000)}s`, 'info');
        setStat(bullStat, 'WAITING');
        const cancel = startCountdown(bullTimer, ms); await sleep(ms); cancel();
        setStat(bullStat, 'RUNNING');
      }
    }
    log('Bullets Auto-Buy stopped', 'info');
    setStat(bullStat, 'OFF');
  }

  // ── Extortion ─────────────────────────────────────────────────────────────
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
          const cancel = startCountdown(extoTimer, ms); await sleep(ms); cancel();
          setStat(extoStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(extoStat, 'WAITING'); const cancel = startCountdown(extoTimer, 60_000); await sleep(60_000); cancel(); setStat(extoStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load targets'), 'err');
        extoTog.checked = false; setStat(extoStat, 'ERROR'); return;
      }
      const all = data.payload?.targets ?? [];
      if (!all.length) {
        log('No targets available — retry in 10s', 'warn');
        setStat(extoStat, 'WAITING');
        const cancel = startCountdown(extoTimer, 10000); await sleep(10000); cancel();
        setStat(extoStat, 'RUNNING'); continue;
      }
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
        log(`${target.username} refused — waiting for list reset`, 'warn');
      } else {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(extoStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(extoTimer, ms); await sleep(ms); cancel();
          setStat(extoStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(extoStat, 'WAITING'); const cancel = startCountdown(extoTimer, 60_000); await sleep(60_000); cancel(); setStat(extoStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'unknown'), 'err'); extoTog.checked = false; setStat(extoStat, 'ERROR'); return;
      }
      await sleep(500);
    }
    log('Extortion stopped', 'info');
    setStat(extoStat, 'OFF');
  }

  // ── Police Chase ──────────────────────────────────────────────────────────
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
          const cancel = startCountdown(poliTimer, ms); await sleep(ms); cancel();
          setStat(poliStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(poliStat, 'WAITING'); const cancel = startCountdown(poliTimer, 60_000); await sleep(60_000); cancel(); setStat(poliStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load chase'), 'err');
        poliTog.checked = false; setStat(poliStat, 'ERROR'); return;
      }
      const p = data.payload ?? {};
      if (!p.reference) {
        log('No active chase — waiting 15s', 'info');
        setStat(poliStat, 'WAITING');
        const cancel = startCountdown(poliTimer, 15000); await sleep(15000); cancel();
        setStat(poliStat, 'RUNNING'); continue;
      }
      const chances    = p.reference.split(':').map(Number);
      const unitsStart = p.units_start ?? chances.length;
      const validSteps = chances.map((c, i) => ({ c, i })).filter(x => !isNaN(x.c) && x.c > 0);
      let chosen = validSteps.find(x => x.c > 40);
      if (!chosen) chosen = validSteps.reduce((best, x) => x.c > best.c ? x : best, validSteps[0]);
      const step      = chosen ? chosen.i : chances.length - 1;
      const unitsLeft = Math.max(1, unitsStart - step);
      log(`Chase: [${chances.map(c => isNaN(c) ? '-' : c + '%').join(', ')}] — step ${step} (${chances[step]}%, units left ${unitsLeft})`);
      const res = await POST('chase/complete', { units: unitsLeft });
      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(poliStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(poliTimer, ms); await sleep(ms); cancel();
          setStat(poliStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(poliStat, 'WAITING'); const cancel = startCountdown(poliTimer, 60_000); await sleep(60_000); cancel(); setStat(poliStat, 'RUNNING'); continue; }
        log('ERR (complete): ' + (msg || 'unknown'), 'err');
        poliTog.checked = false; setStat(poliStat, 'ERROR'); return;
      }
      const rp = res.payload ?? {};
      if (rp.success) log(`Escaped! +${rp.units ?? '?'} units`, 'good');
      else log('Chase complete — ' + (rp.message ?? 'done'), 'warn');
      await sleep(500);
    }
    log('Police Chase stopped', 'info');
    setStat(poliStat, 'OFF');
  }

  // ── Bomb Defusal ──────────────────────────────────────────────────────────
  const WIRES = ['blue', 'red', 'yellow', 'green'];
  function wirePerms(arr) {
    if (arr.length <= 1) return [arr.slice()];
    return arr.flatMap((v, i) =>
      wirePerms([...arr.slice(0, i), ...arr.slice(i + 1)]).map(p => [v, ...p])
    );
  }
  const ORDINAL_IDX = { '1st':0,'first':0,'2nd':1,'second':1,'3rd':2,'third':2,'4th':3,'fourth':3 };
  function parseClues(clues) {
    const fns = [];
    for (const raw of clues) {
      const c = raw.toLowerCase().replace(/\.$/, '');
      let m;
      if      ((m = c.match(/the (\w+) wire must be cut immediately after the (\w+) wire/)))  { const [,a,b]=m; fns.push(p=>p.indexOf(a)===p.indexOf(b)+1); }
      else if ((m = c.match(/the (\w+) wire must be cut immediately before the (\w+) wire/))) { const [,a,b]=m; fns.push(p=>p.indexOf(b)===p.indexOf(a)+1); }
      else if ((m = c.match(/the (\w+) wire must be cut before the (\w+) wire/)))             { const [,a,b]=m; fns.push(p=>p.indexOf(a)<p.indexOf(b)); }
      else if ((m = c.match(/the (\w+) wire must be cut after the (\w+) wire/)))              { const [,a,b]=m; fns.push(p=>p.indexOf(a)>p.indexOf(b)); }
      else if ((m = c.match(/the (\w+) wire must be cut (1st|2nd|3rd|4th|first|second|third|fourth|last)$/)))     { const [,a,ord]=m; const pos=ord==='last'?WIRES.length-1:ORDINAL_IDX[ord]; if(pos!==undefined) fns.push(p=>p.indexOf(a)===pos); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else if ((m = c.match(/the (\w+) wire must not be cut (1st|2nd|3rd|4th|first|second|third|fourth|last)$/))) { const [,a,ord]=m; const pos=ord==='last'?WIRES.length-1:ORDINAL_IDX[ord]; if(pos!==undefined) fns.push(p=>p.indexOf(a)!==pos); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else if ((m = c.match(/the (1st|2nd|3rd|4th|first|second|third|fourth) wire is never (\w+)$/)))             { const [,ord,a]=m; const pos=ORDINAL_IDX[ord]; if(pos!==undefined) fns.push(p=>p[pos]!==a); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else if ((m = c.match(/the (\w+) wire must be cut first/)))     { const [,a]=m; fns.push(p=>p.indexOf(a)===0); }
      else if ((m = c.match(/the (\w+) wire must be cut last/)))      { const [,a]=m; fns.push(p=>p.indexOf(a)===WIRES.length-1); }
      else if ((m = c.match(/the (\w+) wire must not be cut first/))) { const [,a]=m; fns.push(p=>p.indexOf(a)!==0); }
      else if ((m = c.match(/the (\w+) wire must not be cut last/)))  { const [,a]=m; fns.push(p=>p.indexOf(a)!==WIRES.length-1); }
      else if ((m = c.match(/the (\w+) wire is always (1st|2nd|3rd|4th|first|second|third|fourth) or (1st|2nd|3rd|4th|first|second|third|fourth)$/))) { const [,a,o1,o2]=m; const p1=ORDINAL_IDX[o1],p2=ORDINAL_IDX[o2]; if(p1!==undefined&&p2!==undefined) fns.push(p=>p.indexOf(a)===p1||p.indexOf(a)===p2); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else if ((m = c.match(/the (\w+) wire is never (1st|2nd|3rd|4th|first|second|third|fourth)$/)))   { const [,a,ord]=m; const pos=ORDINAL_IDX[ord]; if(pos!==undefined) fns.push(p=>p.indexOf(a)!==pos); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else if ((m = c.match(/the (\w+) wire is always (1st|2nd|3rd|4th|first|second|third|fourth)$/)))  { const [,a,ord]=m; const pos=ORDINAL_IDX[ord]; if(pos!==undefined) fns.push(p=>p.indexOf(a)===pos); else log(`Unrecognized ordinal: "${raw}"`, 'warn'); }
      else { log(`Unrecognized clue: "${raw}"`, 'warn'); }
    }
    return fns;
  }
  function solveBomb(clues, snipped) {
    const constraints = parseClues(clues);
    return wirePerms(WIRES).filter(p => {
      if (!constraints.every(fn => fn(p))) return false;
      const sp = snipped.map(w => p.indexOf(w));
      const up = WIRES.filter(w => !snipped.includes(w)).map(w => p.indexOf(w));
      return sp.every(s => up.every(u => s < u));
    });
  }
  async function bombCut(wire, snippedRef, cluesRef) {
    while (!stop.bomb) {
      const res = await POST('bomb', { wire });
      if (res.type === 'error') {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(bombStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(bombTimer, ms); await sleep(ms); cancel();
          setStat(bombStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(bombStat, 'WAITING'); const cancel = startCountdown(bombTimer, 60_000); await sleep(60_000); cancel(); setStat(bombStat, 'RUNNING'); continue; }
        log('ERR (wire): ' + (msg || 'unknown'), 'err'); return 'stop';
      }
      const p = res.payload ?? {};
      if (p.success === true)  { log(`DEFUSED! +$${p.money?.toLocaleString() ?? '?'}`, 'good'); return 'defused'; }
      if (p.success === false) { log(`Wrong wire (${wire})! Bomb exploded`, 'warn'); if (p.clues?.length) cluesRef.v=p.clues; if (p.wires_snipped) snippedRef.v=p.wires_snipped; return 'exploded'; }
      log(`Unexpected bomb response for ${wire}`, 'warn'); return 'ok';
    }
    return 'stop';
  }
  async function runBomb() {
    log('Bomb Defusal started', 'info');
    while (!stop.bomb) {
      const init = await GET('bomb');
      if (init.type === 'error') {
        const initMsg = init.context?.message ?? '';
        const initWait = parseWait(initMsg);
        if (initWait !== null) {
          const ms = Math.max(initWait, 2000);
          setStat(bombStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(bombTimer, ms); await sleep(ms); cancel();
          setStat(bombStat, 'RUNNING'); continue;
        }
        if (isPrisonError(initMsg)) { log('In prison — retrying in 60s', 'warn'); setStat(bombStat, 'WAITING'); const cancel = startCountdown(bombTimer, 60_000); await sleep(60_000); cancel(); setStat(bombStat, 'RUNNING'); continue; }
        log('ERR: ' + (initMsg || 'failed to load bomb'), 'err');
        bombTog.checked = false; setStat(bombStat, 'ERROR'); return;
      }
      const cluesRef   = { v: init.payload?.clues ?? [] };
      const snippedRef = { v: init.payload?.wires_snipped ?? [] };
      if (!cluesRef.v.length) { log('No clues returned — cannot solve', 'err'); bombTog.checked = false; setStat(bombStat, 'ERROR'); return; }
      log(`Clues: ${cluesRef.v.map((c, i) => `${i+1}) ${c}`).join(' | ')}`, 'info');
      let outerDone = false;
      while (!stop.bomb && !outerDone) {
        const solutions = solveBomb(cluesRef.v, snippedRef.v);
        if (!solutions.length) { log('No valid wire order found', 'err'); bombTog.checked = false; setStat(bombStat, 'ERROR'); return; }
        if (solutions.length > 1) log(`${solutions.length} possible orders — using first: ${solutions[0].join(' → ')}`, 'warn');
        else log(`Order: ${solutions[0].join(' → ')}`, 'info');
        let exploded = false;
        for (const wire of solutions[0]) {
          if (stop.bomb) { outerDone = true; break; }
          if (snippedRef.v.includes(wire)) continue;
          log(`Cutting ${wire}...`);
          const outcome = await bombCut(wire, snippedRef, cluesRef);
          if (outcome === 'defused') { outerDone = true; break; }
          if (outcome === 'stop')    { bombTog.checked = false; setStat(bombStat, 'ERROR'); return; }
          if (outcome === 'exploded') { exploded = true; break; }
          await sleep(400);
        }
        if (!exploded) outerDone = true;
      }
      if (!stop.bomb) await sleep(1000);
    }
    log('Bomb Defusal stopped', 'info');
    setStat(bombStat, 'OFF');
  }

  // ── Scratch & Win ─────────────────────────────────────────────────────────
  async function runScratch() {
    log('Scratch & Win started', 'info');
    while (!stop.scra) {
      const info = await GET('scratch/create');
      if (info.type === 'error') {
        const msg = info.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait * 1000, 2000);
          setStat(scraStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
          setStat(scraStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(scraStat, 'WAITING'); const cancel = startCountdown(scraTimer, 60_000); await sleep(60_000); cancel(); setStat(scraStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load scratch'), 'err');
        scraTog.checked = false; setStat(scraStat, 'ERROR'); return;
      }
      let { available = 0, available_bonus = 0, card } = info.payload ?? {};
      log(`Cards: ${available} free, ${available_bonus} bonus`, 'info');
      async function claimCard(c) {
        if (!c?.id) { log('No card id to claim', 'warn'); return; }
        const cr = await POST(`scratch/${c.id}/claim`);
        if (cr.type === 'error') log('ERR (claim): ' + (cr.context?.message ?? 'unknown'), 'warn');
        else { const won = cr.payload?.money ?? cr.payload?.credits ?? null; log(won ? `Won $${Number(won).toLocaleString()}!` : 'Scratched (no win)', won ? 'good' : ''); }
      }
      if (card?.id) { log('Claiming existing card...', 'info'); await claimCard(card); await sleep(400); }
      while (available > 0 && !stop.scra) {
        const res = await POST('scratch');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait * 1000, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
            setStat(scraStat, 'RUNNING'); continue;
          }
          log('ERR (scratch): ' + (msg || 'unknown'), 'err'); break;
        }
        available--;
        await claimCard(res.payload);
        await sleep(600);
      }
      while (available_bonus > 0 && !stop.scra) {
        const res = await POST('scratch/bonus');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait * 1000, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
            setStat(scraStat, 'RUNNING'); continue;
          }
          log('ERR (bonus): ' + (msg || 'unknown'), 'err'); break;
        }
        available_bonus--;
        await claimCard(res.payload);
        await sleep(600);
      }
      if (!stop.scra) {
        const now = new Date();
        const midnight = new Date(now); midnight.setHours(24, 0, 5, 0);
        const msUntilMidnight = midnight - now;
        log(`All cards done — next refill in ${Math.round(msUntilMidnight / 60000)}m`, 'info');
        setStat(scraStat, 'WAITING');
        const cancel = startCountdown(scraTimer, msUntilMidnight); await sleep(msUntilMidnight); cancel();
        if (!stop.scra) setStat(scraStat, 'RUNNING');
      }
    }
    log('Scratch & Win stopped', 'info');
    setStat(scraStat, 'OFF');
  }

  // ── Prison Busting ────────────────────────────────────────────────────────
  // GET api/prison → payload.prisoners[] with {chance, npc:{id,name}, character:{id}, left, leaves_at}
  // Sorted by chance descending; we target the highest-chance (easiest) prisoner.
  // POST api/prison with {npc_id} or {character_id}
  async function runPrison() {
    log('Prison Busting started', 'info');
    while (!stop.pris) {
      const data = await GET('prison');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(prisStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(prisTimer, ms); await sleep(ms); cancel();
          setStat(prisStat, 'RUNNING'); continue;
        }
        log('ERR: ' + (msg || 'failed to load prison'), 'err');
        prisTog.checked = false; setStat(prisStat, 'ERROR'); return;
      }

      const prisoners = (data.payload?.prisoners ?? []).filter(p => !p.left);
      if (!prisoners.length) {
        log('No prisoners available — retry in 30s', 'warn');
        setStat(prisStat, 'WAITING');
        const cancel = startCountdown(prisTimer, 30000); await sleep(30000); cancel();
        setStat(prisStat, 'RUNNING'); continue;
      }

      // Pick the prisoner with the highest success chance (easiest / lowest level)
      const target = prisoners.reduce((best, p) => (p.chance ?? 0) > (best.chance ?? 0) ? p : best, prisoners[0]);
      const name   = target.npc?.name ?? target.character?.username ?? 'unknown';
      log(`Busting ${name} (${target.chance ?? '?'}% chance)...`, 'info');

      const body = {};
      if (target.npc)       body.npc_id       = target.npc.id;
      else if (target.character) body.character_id = target.character.id;

      const res = await POST('prison', body);

      if (res.type === 'error') {
        const msg = res.context?.message ?? res.error?.message ?? '';
        // Already left prison before we got to them — just loop for the next one
        if (res.context?.code === 'prison_bust_left' || res.error?.code === 'prison_bust_left') {
          log(`${name} already left`, 'warn'); continue;
        }
        // Player is in prison themselves — wait it out, same as every other module
        if (isPrisonError(msg)) {
          log('You are in prison — retrying in 60s', 'warn');
          setStat(prisStat, 'WAITING');
          const cancel = startCountdown(prisTimer, 60_000); await sleep(60_000); cancel();
          setStat(prisStat, 'RUNNING'); continue;
        }
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(prisStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(prisTimer, ms); await sleep(ms); cancel();
          setStat(prisStat, 'RUNNING'); continue;
        }
        log('ERR: ' + (msg || 'unknown'), 'err');
        prisTog.checked = false; setStat(prisStat, 'ERROR'); return;
      }

      const p = res.payload ?? {};
      if (p.success) log(`Busted ${name}! +XP`, 'good');
      else log(`Failed to bust ${name}`, 'warn');

      await sleep(800);
    }
    log('Prison Busting stopped', 'info');
    setStat(prisStat, 'OFF');
  }

  // ── Fraud Planner ─────────────────────────────────────────────────────────
  // GET api/fraud → array of types; current = the one where chance !== null
  // POST api/fraud {action:"plan", type_id} → {chance}
  // POST api/fraud {action:"attempt"}       → {success, money}
  async function runFraud() {
    log('Fraud Planner started', 'info');
    while (!stop.frau) {
      // 1. Fetch fraud types and find current stage
      const data = await GET('fraud');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(frauStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(frauTimer, ms); await sleep(ms); cancel();
          setStat(frauStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 60_000); await sleep(60_000); cancel(); setStat(frauStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load fraud'), 'err');
        frauTog.checked = false; setStat(frauStat, 'ERROR'); return;
      }

      const types = Array.isArray(data.payload) ? data.payload : (data.payload?.types ?? []);
      // Current stage = the one actively in progress (chance !== null)
      let current = types.find(t => t.chance !== null && t.chance !== undefined);
      if (!current) {
        // No active stage — pick the highest-id (most advanced) unlocked type
        const unlocked = types.filter(t => !t.locked);
        if (!unlocked.length) { log('No unlocked fraud stages', 'warn'); frauTog.checked = false; setStat(frauStat, 'ERROR'); return; }
        current = unlocked[unlocked.length - 1];
        current.chance = 0;
      }
      log(`Fraud stage: ${current.name ?? current.id} | current chance: ${current.chance}%`, 'info');

      // 2. Plan until chance >= 70%
      while ((current.chance ?? 0) < 70 && !stop.frau) {
        log(`Planning ${current.name ?? current.id} (${current.chance}% → need 70%)...`);
        const planRes = await POST('fraud', { action: 'plan', type_id: current.id });
        if (planRes.type === 'error') {
          const msg = planRes.context?.message ?? planRes.error?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(frauStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(frauTimer, ms); await sleep(ms); cancel();
            setStat(frauStat, 'RUNNING'); continue;
          }
          if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 60_000); await sleep(60_000); cancel(); setStat(frauStat, 'RUNNING'); break; }
          log('ERR (plan): ' + (msg || 'unknown'), 'err');
          frauTog.checked = false; setStat(frauStat, 'ERROR'); return;
        }
        current.chance = planRes.payload?.chance ?? planRes.payload?.chance_now ?? current.chance;
        log(`  → chance now ${current.chance}%`, current.chance >= 70 ? 'good' : 'info');
        await sleep(400);
      }
      if (stop.frau) break;

      // 3. Attempt the fraud
      log(`Attempting fraud (chance: ${current.chance}%)...`, 'info');
      const attRes = await POST('fraud', { action: 'attempt' });
      if (attRes.type === 'error') {
        const msg = attRes.context?.message ?? attRes.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(frauStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(frauTimer, ms); await sleep(ms); cancel();
          setStat(frauStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 60_000); await sleep(60_000); cancel(); setStat(frauStat, 'RUNNING'); continue; }
        log('ERR (attempt): ' + (msg || 'unknown'), 'err');
        frauTog.checked = false; setStat(frauStat, 'ERROR'); return;
      }
      const ap = attRes.payload ?? {};
      if (ap.success) {
        const earned = ap.money != null ? `$${Number(ap.money).toLocaleString()}` : 'rewards';
        log(`FRAUD SUCCESS! Earned ${earned}`, 'good');
      } else {
        log('Fraud attempt failed — replanning', 'warn');
      }
      await sleep(800);
    }
    log('Fraud Planner stopped', 'info');
    setStat(frauStat, 'OFF');
  }

  // ── Auto-Loot ─────────────────────────────────────────────────────────────
  // GET api/looting → payload.current = {options:[{id, chance_deduction, name, taken}]}
  // Chance formula: start=100, subtract each taken option's chance_deduction. Floor at 0.
  // Strategy: sort options by chance_deduction ascending (cheapest first),
  //   greedily take items as long as remaining chance stays >= LOOT_CHANCE_FLOOR.
  // POST api/looting {taken:[ids], assured_loot_perk_expected:false} → {payload.next}
  const LOOT_CHANCE_FLOOR = 70;

  async function runLooting() {
    log('Auto-Loot started', 'info');
    while (!stop.loot) {
      const data = await GET('looting');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(lootStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(lootTimer, ms); await sleep(ms); cancel();
          setStat(lootStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(lootStat, 'WAITING'); const cancel = startCountdown(lootTimer, 60_000); await sleep(60_000); cancel(); setStat(lootStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load looting'), 'err');
        lootTog.checked = false; setStat(lootStat, 'ERROR'); return;
      }

      const current = data.payload?.current;
      if (!current) {
        log('No active loot opportunity — retry in 30s', 'warn');
        setStat(lootStat, 'WAITING');
        const cancel = startCountdown(lootTimer, 30000); await sleep(30000); cancel();
        setStat(lootStat, 'RUNNING'); continue;
      }

      const options = current.options ?? [];
      if (!options.length) {
        log('No loot options available — retry in 30s', 'warn');
        setStat(lootStat, 'WAITING');
        const cancel = startCountdown(lootTimer, 30000); await sleep(30000); cancel();
        setStat(lootStat, 'RUNNING'); continue;
      }

      // Greedy selection: sort by chance_deduction ascending, take cheapest first
      const sorted = [...options].sort((a, b) => (a.chance_deduction ?? 0) - (b.chance_deduction ?? 0));
      let remainingChance = 100;
      const selected = [];
      for (const opt of sorted) {
        const deduction = opt.chance_deduction ?? 0;
        if (deduction === 0) {
          // Free item — always take
          selected.push(opt);
        } else if (remainingChance - deduction >= LOOT_CHANCE_FLOOR) {
          selected.push(opt);
          remainingChance -= deduction;
        }
      }

      const takenIds = selected.map(o => o.id);
      const takenNames = selected.map(o => o.name ?? o.id).join(', ') || 'none';
      log(`Looting: [${takenNames}] | chance: ${remainingChance}%`, 'info');

      const res = await POST('looting', { taken: takenIds, assured_loot_perk_expected: false });

      if (res.type === 'error' || (res.success === false && res.error)) {
        const msg = res.context?.message ?? res.error?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(lootStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(lootTimer, ms); await sleep(ms); cancel();
          setStat(lootStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(lootStat, 'WAITING'); const cancel = startCountdown(lootTimer, 60_000); await sleep(60_000); cancel(); setStat(lootStat, 'RUNNING'); continue; }
        // "assured_loot_perk_expired" — non-fatal, just retry without perk
        if (res.error?.code === 'assured_loot_perk_expired') {
          log('Assured Loot perk expired — retrying', 'warn'); await sleep(500); continue;
        }
        log('ERR: ' + (msg || 'unknown'), 'err');
        lootTog.checked = false; setStat(lootStat, 'ERROR'); return;
      }

      if (res.success || res.payload?.next) {
        log(`Loot attempt complete! Items taken: ${takenNames}`, 'good');
      } else {
        log('Loot attempt returned no success — retrying', 'warn');
      }

      await sleep(800);
    }
    log('Auto-Loot stopped', 'info');
    setStat(lootStat, 'OFF');
  }

  // ── Armed Robbery ─────────────────────────────────────────────────────────
  // Weapons that qualify (shotgun tier and above)
  const ROB_QUALIFYING = new Set([
    'shotgun', 'assault_rifle', 'sniper_rifle', 'machine_gun',
    'rocket_launcher', 'grenade_launcher',
  ]);
  // Black market buy options
  const BM_WEAPONS = [
    { slug: 'submachine_gun', label: 'Submachine Gun' },
    { slug: 'shotgun',        label: 'Shotgun' },
    { slug: 'assault_rifle',  label: 'Assault Rifle' },
  ];

  // Wire up buy buttons once (idempotent — only runs when first needed)
  let _buyBtnsWired = false;
  function wireRobBuyButtons() {
    if (_buyBtnsWired) return;
    _buyBtnsWired = true;
    ref('rob-buy').querySelectorAll('.buy-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const slug = btn.dataset.weapon;
        const weapon = BM_WEAPONS.find(w => w.slug === slug);
        if (!weapon || btn.disabled) return;
        ref('rob-buy').querySelectorAll('.buy-btn').forEach(b => { b.disabled = true; });
        btn.textContent = 'Buying…';
        log(`Black market: looking up ${weapon.label}...`, 'info');

        // 1. Find item in black market
        const bm = await GET('blackmarket');
        if (bm.type === 'error') {
          log('ERR (blackmarket): ' + (bm.context?.message ?? 'failed'), 'err');
          ref('rob-buy').querySelectorAll('.buy-btn').forEach((b, i) => { b.disabled = false; b.textContent = BM_WEAPONS[i].label; });
          return;
        }
        const items = [].concat(bm.payload?.items ?? bm.payload ?? []);
        log(`Black market: ${items.length} items — ${items.map(i => i.name ?? i.slug ?? i.type_id ?? i.id).join(', ')}`, 'info');
        const slugWords = slug.split('_');                        // ['submachine','gun'] etc.
        const labelLower = weapon.label.toLowerCase();
        const item = items.find(i => {
          const n = (i.name ?? '').toLowerCase();
          const s = (i.slug ?? i.type ?? i.type_id ?? '').toLowerCase().replace(/-/g, '_');
          // exact slug match
          if (s === slug) return true;
          // slug contains all words of our slug
          if (slugWords.every(w => s.includes(w))) return true;
          // name contains all words of the label
          if (labelLower.split(' ').every(w => n.includes(w))) return true;
          return false;
        });
        if (!item) {
          log(`${weapon.label} not found in black market (slug="${slug}")`, 'warn');
          ref('rob-buy').querySelectorAll('.buy-btn').forEach((b, i) => { b.disabled = false; b.textContent = BM_WEAPONS[i].label; });
          return;
        }
        const price = item.price ?? item.cost ?? 0;
        log(`${weapon.label} found (id=${item.id}, slug=${item.slug ?? item.type_id}) costs $${Number(price).toLocaleString()} — withdrawing...`, 'info');

        // 2. Withdraw funds
        if (price > 0) {
          const wRes = await POST('bank/withdraw', { amount: price });
          if (wRes.type === 'error') {
            log('ERR (withdraw): ' + (wRes.context?.message ?? 'failed'), 'err');
            ref('rob-buy').querySelectorAll('.buy-btn').forEach((b, i) => { b.disabled = false; b.textContent = BM_WEAPONS[i].label; });
            return;
          }
          log(`Withdrew $${Number(price).toLocaleString()}`, 'good');
        }

        // 3. Buy the weapon
        const buyRes = await POST('blackmarket', { item_id: item.id, slug: item.slug ?? slug });
        if (buyRes.type === 'error') {
          log('ERR (buy): ' + (buyRes.context?.message ?? 'failed'), 'err');
          ref('rob-buy').querySelectorAll('.buy-btn').forEach((b, i) => { b.disabled = false; b.textContent = BM_WEAPONS[i].label; });
          return;
        }
        log(`Bought ${weapon.label}!`, 'good');
        ref('rob-buy').style.display = 'none';
        ref('rob-buy').querySelectorAll('.buy-btn').forEach((b, i) => { b.disabled = false; b.textContent = BM_WEAPONS[i].label; });
      });
    });
  }

  async function runRobbery() {
    log('Armed Robbery started', 'info');
    wireRobBuyButtons();

    while (!stop.rob) {
      const data = await GET('robbery');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(robStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(robTimer, ms); await sleep(ms); cancel();
          setStat(robStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(robStat, 'WAITING'); const cancel = startCountdown(robTimer, 60_000); await sleep(60_000); cancel(); setStat(robStat, 'RUNNING'); continue; }
        // Weapon-related rejection — show buy UI and poll until fixed or stopped
        if (/weapon|gun|arm/i.test(msg)) {
          log('No qualifying weapon — enable buy panel and waiting', 'warn');
          ref('rob-buy').style.display = '';
          setStat(robStat, 'WAITING');
          while (!stop.rob) {
            await sleep(5000);
            const rechk = await GET('robbery');
            if (rechk.type !== 'error') { ref('rob-buy').style.display = 'none'; break; }
            if (!/weapon|gun|arm/i.test(rechk.context?.message ?? '')) { ref('rob-buy').style.display = 'none'; break; }
          }
          setStat(robStat, 'RUNNING'); continue;
        }
        log('ERR: ' + (msg || 'failed to load robbery'), 'err');
        robTog.checked = false; setStat(robStat, 'ERROR'); return;
      }

      const p = data.payload ?? {};

      // Check player's equipped weapon
      const equippedSlug = (
        p.weapon?.slug ?? p.weapon?.type ?? p.weapon?.name ??
        p.character?.weapon?.slug ?? p.character?.weapon?.type ??
        p.equipped_weapon?.slug ?? p.equipped_weapon ?? ''
      ).toLowerCase().replace(/[\s-]/g, '_');

      if (!equippedSlug || !ROB_QUALIFYING.has(equippedSlug)) {
        log(`Weapon "${equippedSlug || 'none'}" doesn't qualify — need shotgun or higher`, 'warn');
        ref('rob-buy').style.display = '';
        setStat(robStat, 'WAITING');
        // Poll every 5s until a qualifying weapon appears
        while (!stop.rob) {
          await sleep(5000);
          const rechk = await GET('robbery');
          if (rechk.type === 'error') continue;
          const rp = rechk.payload ?? {};
          const rSlug = (
            rp.weapon?.slug ?? rp.weapon?.type ?? rp.weapon?.name ??
            rp.character?.weapon?.slug ?? rp.character?.weapon?.type ??
            rp.equipped_weapon?.slug ?? rp.equipped_weapon ?? ''
          ).toLowerCase().replace(/[\s-]/g, '_');
          if (ROB_QUALIFYING.has(rSlug)) { log(`Weapon updated to ${rSlug} — resuming`, 'good'); break; }
        }
        ref('rob-buy').style.display = 'none';
        setStat(robStat, 'RUNNING'); continue;
      }

      ref('rob-buy').style.display = 'none';

      // Pick richest available target
      const targets = p.targets ?? p.victims ?? p.characters ?? [];
      if (!targets.length) {
        log('No robbery targets — retry in 15s', 'warn');
        setStat(robStat, 'WAITING');
        const cancel = startCountdown(robTimer, 15000); await sleep(15000); cancel();
        setStat(robStat, 'RUNNING'); continue;
      }

      const withMoney = targets.filter(t => t.money != null && t.money > 0);
      const target = withMoney.length
        ? withMoney.reduce((b, t) => t.money > b.money ? t : b)
        : targets[Math.floor(Math.random() * targets.length)];
      const targetName = target.username ?? target.name ?? `#${target.id}`;
      const targetMoney = target.money != null ? `$${Number(target.money).toLocaleString()}` : '(money hidden)';
      log(`Robbing ${targetName} ${targetMoney}...`);

      const res = await POST('robbery', { character_id: target.id ?? target.character_id });

      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(robStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s — will re-fetch`, 'warn');
          const cancel = startCountdown(robTimer, ms); await sleep(ms); cancel();
          setStat(robStat, 'RUNNING'); break; // re-fetch targets
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(robStat, 'WAITING'); const cancel = startCountdown(robTimer, 60_000); await sleep(60_000); cancel(); setStat(robStat, 'RUNNING'); continue; }
        if (/weapon|gun|arm/i.test(msg)) { log('Weapon not accepted: ' + msg, 'warn'); ref('rob-buy').style.display = ''; continue; }
        log('ERR: ' + (msg || 'unknown'), 'err'); robTog.checked = false; setStat(robStat, 'ERROR'); return;
      }

      const rp = res.payload ?? {};
      if (rp.success) {
        const earned = rp.money != null ? `$${Number(rp.money).toLocaleString()}` : 'cash';
        log(`Robbed ${targetName} for ${earned}!`, 'good');
      } else {
        log(`${targetName} resisted`, 'warn');
      }
      await sleep(600);
    }
    log('Armed Robbery stopped', 'info');
    setStat(robStat, 'OFF');
    ref('rob-buy').style.display = 'none';
  }

  // ── Missions ──────────────────────────────────────────────────────────────
  // Render mission cards with Start / Fulfill buttons (no auto-loop).
  let _cachedMissions = [];

  function renderMissionList(missions) {
    missList.innerHTML = '';
    if (!missions || !missions.length) {
      missList.innerHTML = '<div style="font-size:10px;color:#4a607a;padding:4px 2px">No missions found.</div>';
      return;
    }
    missions.forEach(m => {
      const card = document.createElement('div');
      card.className = 'miss-card';
      let badge, badgeCls;
      if (m.locked_message) {
        badge = 'LOCKED'; badgeCls = 'miss-badge-lock';
      } else if (m.wait_until) {
        badge = 'COOLDOWN'; badgeCls = 'miss-badge-wait';
      } else if (m.attempt_id) {
        badge = 'IN PROGRESS'; badgeCls = 'miss-badge-prog';
      } else {
        badge = 'AVAILABLE'; badgeCls = 'miss-badge-ok';
      }
      card.innerHTML = `<div class="miss-card-row">
        <span class="miss-card-name" title="${m.name}">${m.name}</span>
        <span class="miss-card-badge ${badgeCls}">${badge}</span>
      </div>`;
      // Show stages if mid-fulfill
      if (m._stages && m._stages.length) {
        m._stages.forEach(s => {
          const sd = document.createElement('div');
          sd.className = s.complete ? 'miss-stage done' : s._active ? 'miss-stage active-stage' : 'miss-stage';
          const prog = s.progress ? ` (${s.progress})` : '';
          sd.textContent = (s.complete ? '✓ ' : s._active ? '▶ ' : '· ') + s.title + prog;
          card.appendChild(sd);
        });
      }
      // Action buttons
      if (!m.locked_message && !m.wait_until) {
        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'margin-top:6px;display:flex;gap:5px';
        if (!m.attempt_id) {
          // Available — Start button
          const btn = document.createElement('button');
          btn.className = 'miss-action-btn start';
          btn.textContent = '▶ Start';
          btn.onclick = async () => {
            btn.disabled = true; btn.textContent = 'Starting…';
            await startMission(m);
          };
          btnRow.appendChild(btn);
        } else {
          // In progress — Fulfill button
          const btn = document.createElement('button');
          btn.className = 'miss-action-btn fulfill';
          btn.textContent = '⚡ Fulfill';
          btn.onclick = async () => {
            btn.disabled = true; btn.textContent = 'Working…';
            await fulfillMission(m);
          };
          btnRow.appendChild(btn);
        }
        card.appendChild(btnRow);
      }
      missList.appendChild(card);
    });
  }

  async function loadMissions() {
    missList.innerHTML = '<div style="font-size:10px;color:#4a607a;padding:4px 2px">Loading…</div>';
    const listRes = await GET('missions');
    if (listRes.type === 'error') {
      const msg = listRes.context?.message ?? 'failed';
      missList.innerHTML = `<div style="font-size:10px;color:#c84a4a;padding:4px 2px">ERR: ${msg}</div>`;
      log('Missions load ERR: ' + msg, 'err');
      return;
    }
    _cachedMissions = listRes.payload?.missions ?? [];
    renderMissionList(_cachedMissions);
  }

  async function startMission(m) {
    log(`Starting mission: ${m.name}`);
    const startRes = await POST('missions', { type_id: m.type_id });
    if (startRes.type === 'error') {
      log(`Cannot start ${m.name}: ${startRes.context?.message ?? 'error'}`, 'err');
      await loadMissions(); return;
    }
    const attemptId = startRes.payload?.attempt_id ?? startRes.payload?.mission?.attempt_id;
    if (!attemptId) { log(`No attempt_id returned for ${m.name}`, 'warn'); await loadMissions(); return; }
    log(`Mission started: ${m.name}`, 'good');
    await loadMissions();
  }

  async function fulfillMission(m) {
    const attemptId = m.attempt_id;
    if (!attemptId) { log('No active attempt for ' + m.name, 'warn'); await loadMissions(); return; }
    log(`Fulfilling: ${m.name}`);

    let _items = null, _vehicles = null;
    async function fetchItems() {
      const r = await GET('items');
      _items = r.type === 'error' ? null : (r.payload?.items ?? r.payload ?? []);
      return _items;
    }
    async function fetchGarage() {
      const r = await GET('garage');
      _vehicles = r.type === 'error' ? null : (r.payload?.vehicles ?? r.payload ?? []);
      return _vehicles;
    }

    const attRes = await GET(`missions/${attemptId}`);
    if (attRes.type === 'error') {
      log(`ERR loading ${m.name}: ${attRes.context?.message ?? 'failed'}`, 'err');
      await loadMissions(); return;
    }
    const mission = attRes.payload ?? {};
    const stages = mission.stages ?? [];
    m._stages = stages.map(s => ({ ...s, _active: false }));
    renderMissionList(_cachedMissions);

    for (const stage of stages) {
      if (stage.complete || stage.failed) continue;
      const entry = m._stages.find(s => s.id === stage.id);
      if (entry) { entry._active = true; renderMissionList(_cachedMissions); }

      const act = stage.action;
      if (!act) {
        log(`${m.name} → "${stage.title}" needs manual action${stage.progress ? ` (${stage.progress})` : ''}`, 'warn');
        if (entry) { entry._active = false; }
        continue;
      }

      log(`${m.name} → "${stage.title}" [${act.type}]${stage.progress ? ` (${stage.progress})` : ''}`);

      if (act.type === 'supply') {
        const r = await POST(`missions/${attemptId}/supply`, { stage_id: stage.id });
        if (r.type === 'error') { log(`Supply ERR: ${r.context?.message ?? 'failed'}`, 'warn'); }
        else { log(`Supplied: ${stage.title}`, 'good'); if (r.payload?.mission) Object.assign(mission, r.payload.mission); }

      } else if (act.type === 'item') {
        if (!_items) await fetchItems();
        const validSet = new Set(act.valid_items ?? []);
        const needed = act.quantity ?? act.amount ?? 1;
        let item = _items?.find(i => validSet.size === 0 || (validSet.has(i.type_id) && i.count >= needed));
        if (!item) {
          log(`No matching item for "${stage.title}" (need: ${[...validSet].join(', ') || 'any'} x${needed}) — refreshing`, 'warn');
          await fetchItems();
          item = _items?.find(i => validSet.size === 0 || (validSet.has(i.type_id) && i.count >= needed));
        }
        if (!item) { log(`Still no item — skipping stage`, 'warn'); }
        else {
          log(`Supplying item: ${item.name ?? item.type_id} x${needed}`);
          const r = await POST(`missions/${attemptId}/supply`, { stage_id: stage.id, item_type: item.type_id, quantity: needed });
          if (r.type === 'error') { log(`Item ERR: ${r.context?.message ?? 'failed'}`, 'warn'); _items = null; }
          else { log(`Item supplied: ${item.name ?? item.type_id} x${needed}`, 'good'); _items = null; if (r.payload?.mission) Object.assign(mission, r.payload.mission); }
        }

      } else if (act.type === 'vehicle') {
        if (!_vehicles) await fetchGarage();
        const validNames = act.valid_vehicle_names ?? [];
        const match = _vehicles?.find(v => !v.in_use && (validNames.length === 0 || validNames.includes(v.name)));
        if (!match) { log(`No matching vehicle for "${stage.title}" (need: ${validNames.join(', ') || 'any'})`, 'warn'); }
        else {
          log(`Supplying vehicle: ${match.name}`);
          const r = await POST(`missions/${attemptId}/supply`, { stage_id: stage.id, vehicle_id: match.id });
          if (r.type === 'error') { log(`Vehicle ERR: ${r.context?.message ?? 'failed'}`, 'warn'); }
          else { log(`Vehicle supplied: ${match.name}`, 'good'); _vehicles = null; if (r.payload?.mission) Object.assign(mission, r.payload.mission); }
        }

      } else if (act.type === 'withdraw') {
        const r = await POST(`missions/${attemptId}/remove`, { stage_id: stage.id });
        if (r.type === 'error') { log(`Remove ERR: ${r.context?.message ?? 'failed'}`, 'warn'); }
        else { log(`Removed: ${stage.title}`, 'good'); if (r.payload?.mission) Object.assign(mission, r.payload.mission); }

      } else if (act.type === 'navigate') {
        log(`"${stage.title}" needs manual navigation to ${act.target ?? '?'}`, 'warn');
      }

      if (entry) { entry._active = false; }
      await sleep(400);
    }

    // Try to claim
    const rechk = await GET(`missions/${attemptId}`);
    const fresh = rechk.type === 'error' ? mission : (rechk.payload ?? mission);
    if (fresh.can_claim) {
      log(`Claiming: ${m.name}…`);
      const claimRes = await POST(`missions/${attemptId}/claim`, {});
      if (claimRes.type === 'error') {
        log(`Claim ERR: ${claimRes.context?.message ?? 'failed'}`, 'warn');
      } else {
        log(`Claimed: ${m.name}! Reward: ${fresh.current_reward ?? 'done'}`, 'good');
      }
    } else {
      log(`${m.name} — not yet claimable; some stages may need manual steps`, 'warn');
    }
    await loadMissions();
  }

  // ── Jewels Deposit ────────────────────────────────────────────────────────
  // Always deposits exactly 25 jewels to the bank every 10 minutes.
  async function runJewels() {
    log('Jewels Deposit started', 'info');
    while (!stop.jewl) {
      setStat(jewlStat, 'RUNNING');
      const res = await POST('bank/deposit', { amount: 25, asset: 'jewels' });
      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(jewlStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(jewlTimer, ms); await sleep(ms); cancel();
          setStat(jewlStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(jewlStat, 'WAITING'); const cancel = startCountdown(jewlTimer, 60_000); await sleep(60_000); cancel(); setStat(jewlStat, 'RUNNING'); continue; }
        log('Jewels deposit ERR: ' + (msg || 'failed'), 'err');
        // Not fatal — could just be empty; wait 10 min and retry
        setStat(jewlStat, 'WAITING');
        const cancel = startCountdown(jewlTimer, 600_000); await sleep(600_000); cancel();
        if (!stop.jewl) setStat(jewlStat, 'RUNNING');
      } else {
        const deposited = res.payload?.amount ?? 25;
        log(`Deposited ${deposited} jewels`, 'good');
        setStat(jewlStat, 'WAITING');
        const cancel = startCountdown(jewlTimer, 600_000); await sleep(600_000); cancel();
        if (!stop.jewl) setStat(jewlStat, 'RUNNING');
      }
    }
    log('Jewels Deposit stopped', 'info');
    setStat(jewlStat, 'OFF');
  }

  // ── Vehicle Theft ─────────────────────────────────────────────────────────
  // GET api/vehicletheft → payload.vehicles[{name, value/price, chance, ...}]
  // POST api/vehicletheft {vehicle_name} → result
  //
  // Priority rules:
  //  1. Any car with value >= 750 000 → pick the most expensive one.
  //  2. Named priority vans (Sprinter > Nissan NV > Savanna GMC).
  //  3. Highest-chance car; if that chance >= 90% skip it and try the next,
  //     continuing until below 90%. If all are >= 90%, pick the most expensive.
  //     Tie-break on chance → most expensive wins.
  const VT_PRIORITY_VANS = ['mercedes sprinter', 'nissan nv', 'savanna gmc'];

  function pickVehicle(vehicles) {
    if (!vehicles || !vehicles.length) return null;
    const val = v => v.value ?? v.price ?? v.reward ?? 0;
    const pct = v => v.chance ?? 0;

    // Priority 1: 750k+ car — pick most expensive
    const expensive = vehicles.filter(v => val(v) >= 750000);
    if (expensive.length) {
      return expensive.reduce((best, v) => val(v) > val(best) ? v : best);
    }

    // Priority 2: named priority vans in order
    for (const vanKey of VT_PRIORITY_VANS) {
      const match = vehicles.find(v => v.name?.toLowerCase().includes(vanKey));
      if (match) return match;
    }

    // Priority 3: highest chance, skipping >= 90%; tie-break by value
    const sorted = [...vehicles].sort((a, b) => {
      const dc = pct(b) - pct(a);
      return dc !== 0 ? dc : val(b) - val(a);
    });
    for (const v of sorted) {
      if (pct(v) < 90) return v;
    }
    // All >= 90% — pick most expensive
    return vehicles.reduce((best, v) => val(v) > val(best) ? v : best);
  }

  async function runVehicleTheft() {
    log('Vehicle Theft started', 'info');
    while (!stop.vtft) {
      setStat(vtftStat, 'RUNNING');
      const data = await GET('vehicletheft');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(vtftStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(vtftTimer, ms); await sleep(ms); cancel();
          setStat(vtftStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(vtftStat, 'WAITING'); const cancel = startCountdown(vtftTimer, 60_000); await sleep(60_000); cancel(); setStat(vtftStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load vehicles'), 'err');
        vtftTog.checked = false; setStat(vtftStat, 'ERROR'); return;
      }

      const vehicles = data.payload?.vehicles ?? [];
      if (!vehicles.length) {
        log('No vehicles available — retry in 30s', 'warn');
        setStat(vtftStat, 'WAITING');
        const cancel = startCountdown(vtftTimer, 30000); await sleep(30000); cancel();
        setStat(vtftStat, 'RUNNING'); continue;
      }

      const target = pickVehicle(vehicles);
      if (!target) {
        log('Could not pick a target vehicle — retry in 30s', 'warn');
        setStat(vtftStat, 'WAITING');
        const cancel = startCountdown(vtftTimer, 30000); await sleep(30000); cancel();
        setStat(vtftStat, 'RUNNING'); continue;
      }

      const tVal = target.value ?? target.price ?? target.reward ?? 0;
      const tPct = target.chance ?? '?';
      log(`Stealing ${target.name} (${tPct}% | $${Number(tVal).toLocaleString()})...`, 'info');

      const res = await POST('vehicletheft', { vehicle_name: target.name });
      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(vtftStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(vtftTimer, ms); await sleep(ms); cancel();
          setStat(vtftStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(vtftStat, 'WAITING'); const cancel = startCountdown(vtftTimer, 60_000); await sleep(60_000); cancel(); setStat(vtftStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'unknown'), 'err');
        vtftTog.checked = false; setStat(vtftStat, 'ERROR'); return;
      }

      const p = res.payload ?? {};
      if (p.success) {
        const earned = p.value != null ? `$${Number(p.value).toLocaleString()}` : (p.money != null ? `$${Number(p.money).toLocaleString()}` : 'done');
        log(`Stole ${target.name}! (+${earned})`, 'good');
      } else {
        log(`Theft attempt done (${target.name}) — ${p.message ?? 'no reward info'}`, 'warn');
      }
      await sleep(500);
    }
    log('Vehicle Theft stopped', 'info');
    setStat(vtftStat, 'OFF');
  }

  // ── BM Exchange ───────────────────────────────────────────────────────────
  // GET api/blackmarket/exchange → payload.deals[{id, multiplier, ...}]
  // POST api/blackmarket/exchange {deal_id, multiplier} → take a deal
  // Loops through all available deals, then waits 30 s before rechecking.
  async function runExchange() {
    log('BM Exchange started', 'info');
    while (!stop.exch) {
      setStat(exchStat, 'RUNNING');
      const data = await GET('blackmarket/exchange');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(exchStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(exchTimer, ms); await sleep(ms); cancel();
          setStat(exchStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { log('In prison — retrying in 60s', 'warn'); setStat(exchStat, 'WAITING'); const cancel = startCountdown(exchTimer, 60_000); await sleep(60_000); cancel(); setStat(exchStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load exchange'), 'err');
        exchTog.checked = false; setStat(exchStat, 'ERROR'); return;
      }

      const deals = data.payload?.deals ?? [];
      if (!deals.length) {
        setStat(exchStat, 'WAITING');
        const cancel = startCountdown(exchTimer, 30000); await sleep(30000); cancel();
        setStat(exchStat, 'RUNNING'); continue;
      }

      log(`Exchange: ${deals.length} deal(s) available`, 'info');
      for (const deal of deals) {
        if (stop.exch) break;
        const label = deal.name ?? deal.type ?? `#${deal.id}`;
        log(`Taking deal: ${label} (x${deal.multiplier ?? 1})...`);
        const res = await POST('blackmarket/exchange', { deal_id: deal.id, multiplier: deal.multiplier ?? 1 });
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(exchStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(exchTimer, ms); await sleep(ms); cancel();
            setStat(exchStat, 'RUNNING');
          } else if (isPrisonError(msg)) {
            log('In prison — retrying in 60s', 'warn'); setStat(exchStat, 'WAITING'); const cancel = startCountdown(exchTimer, 60_000); await sleep(60_000); cancel(); setStat(exchStat, 'RUNNING'); break;
          } else {
            log(`Deal ERR (${label}): ` + (msg || 'failed'), 'warn');
          }
        } else {
          const updatedDeals = res.payload?.deals ?? null;
          log(`Deal taken: ${label}`, 'good');
          // If server returned updated deals list, stop iterating stale list
          if (updatedDeals !== null) break;
        }
        await sleep(400);
      }

      if (!stop.exch) {
        setStat(exchStat, 'WAITING');
        const cancel = startCountdown(exchTimer, 30000); await sleep(30000); cancel();
        if (!stop.exch) setStat(exchStat, 'RUNNING');
      }
    }
    log('BM Exchange stopped', 'info');
    setStat(exchStat, 'OFF');
  }

  // ─── Toggle listeners ─────────────────────────────────────────────────────
  function wire(tog, stat, key, fn) {
    tog.addEventListener('change', () => {
      if (tog.checked) {
        stop[key] = false; setStat(stat, 'RUNNING');
        fn().catch(e => { log('ERR: ' + e.message, 'err'); setStat(stat, 'ERROR'); tog.checked = false; });
      } else { stop[key] = true; }
    });
  }

  wire(safeTog, safeStat, 'safe', runSafe);
  wire(horsTog, horsStat, 'hors', runHorses);
  wire(crimTog, crimStat, 'crim', runCrimes);
  wire(bullTog, bullStat, 'bull', runBullets);
  wire(bombTog, bombStat, 'bomb', runBomb);
  wire(extoTog, extoStat, 'exto', runExtortion);
  wire(poliTog, poliStat, 'poli', runPoliceChase);
  wire(depoTog, depoStat, 'depo', runDeposit);
  wire(scraTog, scraStat, 'scra', runScratch);
  wire(prisTog, prisStat, 'pris', runPrison);
  wire(frauTog, frauStat, 'frau', runFraud);
  wire(lootTog, lootStat, 'loot', runLooting);
  wire(robTog,  robStat,  'rob',  runRobbery);
  wire(jewlTog, jewlStat, 'jewl', runJewels);
  wire(vtftTog, vtftStat, 'vtft', runVehicleTheft);
  wire(exchTog, exchStat, 'exch', runExchange);
  ref('miss-refresh').addEventListener('click', loadMissions);
  ref('depo-now-btn').addEventListener('click', async () => {
    const btn = ref('depo-now-btn');
    btn.disabled = true; btn.textContent = 'Depositing…';
    await doDeposit();
    btn.disabled = false; btn.textContent = '💰 Deposit Now';
  });

  log('Ready — press ` to hide/show', 'good');
})();
