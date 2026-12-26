// ==UserScript==
// @name         GN Mod Menu
// @namespace    https://github.com/tornfiber/gnmodmenu
// @version      2.11.66
// @description  Floating automation panel for gangsternation.net (safe, crimes, bank, market, prison, fraud, loot).
// @match        https://www.gangsternation.net/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/tornfiber/gnmodmenu/main/gn-mod-menu.user.js
// @downloadURL  https://raw.githubusercontent.com/tornfiber/gnmodmenu/main/gn-mod-menu.user.js
// ==/UserScript==

/**
 * Gangster Nation — Mod Menu v2.1f
 * Install via Tampermonkey (preferred) or paste into DevTools on gangsternation.net.
 * Press ` (backtick) to show/hide the panel. All modules start OFF.
 *
 * Tabs:  General | Crime | Prison | Fraud | Loot | Market
 */
const __gnBoot = () => {
  // A copy is already running. Two copies that auto-load together (the installed userscript AND the Vercel loader, or two
  // installed copies) must not fight, so a load within 30 s of the running copy starting is a duplicate and is ignored.
  // A later re-run (pasting the script into the console) still switches the running copy off, as before.
  const _gnRunning = typeof window.__gnModTeardown === 'function';
  const _gnHost = document.getElementById('gn-mod-host');
  if (_gnRunning || _gnHost) {
    const started = Number(window.__gnModStartedAt || (_gnHost && _gnHost.dataset.startedAt) || 0);
    if (Date.now() - started < 30000) { console.info('GN Mod: already running - ignoring the duplicate load'); return; }
    if (_gnRunning) {
      try { window.__gnModTeardown(); } catch (e) { /* ignore */ }
      window.__gnModTeardown = null;
    } else {
      // The panel is on the page but this script cannot see its handle: another copy lives in a different JavaScript context
      // (for example Tampermonkey's sandbox versus the page). Do not start a second panel on top of it.
      console.info('GN Mod: a copy in another context is already running - not starting a second one (use its X button to stop it)');
    }
    return;
  }

  const key = localStorage.getItem('gn-session-key');
  const cid = localStorage.getItem('gn-client-id');
  if (!key) { console.warn('GN Mod: not logged in (no gn-session-key).'); return; }

  const API = 'https://www.gangsternation.net/api';
  function hdrs(body = false) {
    const h = { Accept: 'application/json', 'Cache-Control': 'no-cache',
      Authorization: `Bearer ${localStorage.getItem('gn-session-key') || key}`, 'GN-Version': '2',
      'GN-Interface': 'desktop', 'GN-Platform': 'website' };
    const liveCid = localStorage.getItem('gn-client-id');
    if (liveCid) h['GN-CID'] = liveCid;
    if (body) h['Content-Type'] = 'application/json;charset=UTF-8';
    return h;
  }
  // ── Lifecycle ─────────────────────────────────────────────────────────────
  // After teardown() every sleep/API call returns a promise that never settles, so
  // any loop that is mid-flight simply freezes and gets garbage-collected.
  let _dead = false;
  const _never = () => new Promise(() => {});
  const _sleepers = new Set();
  const _intervals = new Set();
  const _docListeners = [];
  let _restoreFetch = null;
  const setIv = (fn, ms) => { const id = window.setInterval(fn, ms); _intervals.add(id); return id; };
  const docOn = (type, fn) => { document.addEventListener(type, fn); _docListeners.push([type, fn]); };
  // Request/wait spacing: ±25% jitter on short waits; long cooldowns only ever stretch
  // upward (never shorter than the server's stated wait) and by at most 3 s.
  const jit = ms => ms < 2000 ? Math.round(ms * (0.75 + Math.random() * 0.5))
                              : Math.round(ms + Math.min(ms * 0.12, 3000) * Math.random());
  const sleep = ms => {
    if (_dead) return _never();
    return new Promise(r => {
      const rec = { r };
      rec.t = setTimeout(() => { _sleepers.delete(rec); r(); }, jit(ms));
      _sleepers.add(rec);
    });
  };
  // ── Server state, read passively ──────────────────────────────────────────
  // Every API response carries a top-level `state` ({ character, timers }) — the game's own
  // client reads cash and cooldown expiries from it. We do the same, so we never have to fire a
  // request just to make the server tell us the balance or how long a cooldown has left.
  // The game draws its green "ready" icons from its own timer store, which it fills ONLY from replies to ITS requests.
  // Ours bypass it, so after the script acts the icon would stay green until you click. We remember the timers our own
  // replies carried (raw, as the server sent them) and add them to the next reply the game reads (see topUpGameTimers).
  const _timersRaw = {};          // name -> { timestamp, reset_cost, resets_max, resets_remaining }
  const _timersDirty = new Set(); // names learned from OUR requests that the game has not seen yet
  let _instantFlag = false, _pokeT = null, _pokeWarned = false;   // instant green-icon refresh (see scheduleIconRefresh)
  let _ownDepth = 0;              // > 0 while one of our own requests is being started (tells the fetch hook whose it is)
  const _timers = {};          // name -> expiry (epoch ms)
  // state.unread_alerts — the game's own alert counter. Mini events (drug surge, bullet restock, safe deposit) arrive
  // as alerts, so a rise here is our cue to read them. The notifs section installs _onUnreadAlerts once it exists.
  let _unreadAlerts = null, _onUnreadAlerts = null;
  let _cash = null, _cashAt = 0, _skew = 0, _timersLogged = false;
  let _scratchAvail = null; // free + bonus Scratch & Win cards the account holds right now (state.available_scratch)
  function toMs(v) {           // tolerant: epoch seconds, epoch ms, or ISO string
    if (v == null) return null;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    const s = String(v).trim();
    const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return Number.isNaN(t) ? null : t;
  }
  function noteServerDate(h) { const t = h ? Date.parse(h) : NaN; if (!Number.isNaN(t)) _skew = t - Date.now(); }
  function ingestState(res, own = false) {
    const st = res && res.state;
    if (!st || typeof st !== 'object') return;
    const money = st.character && Number(st.character.money);
    if (Number.isFinite(money)) { _cash = money; _cashAt = Date.now(); }
    // Rides on every reply, like unread_alerts: lets Scratch & Win notice cards gained mid-day (level-ups etc.)
    if (st.available_scratch != null && Number.isFinite(Number(st.available_scratch))) _scratchAvail = Number(st.available_scratch);
    if (st.unread_alerts != null && Number.isFinite(Number(st.unread_alerts))) {
      const n = Number(st.unread_alerts), prev = _unreadAlerts;
      _unreadAlerts = n;
      if (_onUnreadAlerts && n !== prev) { try { _onUnreadAlerts(n, prev); } catch (e) { /* never break a reply */ } }
    }
    if (st.timers && typeof st.timers === 'object') {
      for (const [name, t] of Object.entries(st.timers)) {
        const ms = toMs(t && t.timestamp);
        if (ms !== null) _timers[name] = ms;
        if (t && typeof t === 'object' && t.timestamp != null) {
          _timersRaw[name] = t;
          if (own) _timersDirty.add(name); else _timersDirty.delete(name);   // the game's own replies reach the game, ours do not
        }
      }
      if (own && _timersDirty.size) scheduleIconRefresh();
      if (!_timersLogged && Object.keys(_timers).length) {
        _timersLogged = true;
        const sample = Object.entries(st.timers).slice(0, 2).map(([k, v]) => `${k}=${JSON.stringify(v && v.timestamp)}`).join(' ');
        log('[state] reading cooldown timers from server replies — raw sample: ' + sample, 'info');
      }
    }
  }
  const timerLeft = name => (name in _timers) ? Math.max(0, _timers[name] - (Date.now() + _skew)) : 0;
  window.__gnTimers = () => Object.fromEntries(Object.keys(_timers).map(k => [k, Math.round(timerLeft(k) / 1000) + 's'])); // debug helper
  const PREFLIGHT_MAX = 30 * 60_000; // don't trust a timer further out than this (stale/odd data)
  // Wait out a known cooldown BEFORE sending the action, instead of sending it and being told "wait N seconds".
  async function preflight(name, stat, timerEl, stopKey) {
    const left = timerLeft(name);
    if (left <= 0 || left > PREFLIGHT_MAX) return;
    const ms = left + 500;
    setStat(stat, 'WAITING');
    log(`${name}: cooldown ${Math.ceil(left / 1000)}s (from server state — no request sent)`, 'info');
    const cancel = startCountdown(timerEl, ms);
    await sleep(ms); cancel();
    if (!stop[stopKey]) setStat(stat, 'RUNNING');
  }
  const esc = s => String(s ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── Interruptible sleep ───────────────────────────────────────────────────
  // makeWakeToken() → { promise, wake }
  //   Await the promise in a Promise.race([sleep(ms), token.promise]) so that
  //   the background state poller can resolve it early when the wait condition
  //   clears — without touching any of the loop logic in each run* function.
  function makeWakeToken() {
    let _resolve;
    const promise = new Promise(r => { _resolve = r; });
    return { promise, wake: _resolve };
  }
  function sleepOrWake(ms, token) {
    return token ? Promise.race([sleep(ms), token.promise]) : sleep(ms);
  }
  // Registry of currently-active wake signals, keyed by condition name.
  // Each key maps to a Set of wake callbacks — multiple modules can be waiting
  // on the same condition simultaneously (e.g., several modules in prison at
  // once) and ALL of them must be woken when the condition clears.
  const _wakeMap = {}; // { [key: string]: Set<() => void> }
  function addWake(key, fn) {
    if (!_wakeMap[key]) _wakeMap[key] = new Set();
    _wakeMap[key].add(fn);
  }
  function removeWake(key, fn) {
    _wakeMap[key]?.delete(fn);
    if (_wakeMap[key]?.size === 0) delete _wakeMap[key];
  }
  function fireWake(key) {
    _wakeMap[key]?.forEach(fn => fn());
    delete _wakeMap[key];
  }

  // Global request queue — serialises all API calls so features don't pile up 429s.
  const MIN_GAP = 400;
  let _queue = Promise.resolve();
  let _netDown = false;
  function _ownFetch(url, opts) {              // marks the call as ours so the fetch hook can tell it from the game's
    _ownDepth++;
    try { return fetch(url, { credentials: 'include', ...opts }); }
    finally { _ownDepth--; }
  }
  async function _doFetch(url, opts) {
    let r;
    for (;;) {
      try { r = await _ownFetch(url, opts); break; }
      catch {
        if (_dead) return _never();
        if (!_netDown) { _netDown = true; log('Network down — retrying every 5s until it is back', 'warn'); }
        await sleep(5000);
      }
    }
    if (_netDown) { _netDown = false; log('Network back — resuming', 'good'); }
    try {
      const txt = await r.text();
      let out;
      try { out = JSON.parse(txt); }
      catch { out = { type: 'error', context: { code: 'bad_response', message: `HTTP ${r.status} (non-JSON response)` } }; }
      if (r.status === 429) await sleep(5000); // server asked us to slow down
      noteServerDate(r.headers && r.headers.get ? r.headers.get('date') : null);
      ingestState(out, true);
      return out;
    } catch {
      return { type: 'error', context: { code: 'network', message: 'network error' } };
    }
  }
  function apiRequest(url, opts) {
    if (_dead) return _never();
    const p = _queue.then(async () => {
      while ((paused || _inPrisonHold) && !_dead) await sleep(200);
      if (_dead) return _never();
      const out = await _doFetch(url, opts);
      await sleep(MIN_GAP);
      return out;
    });
    _queue = p.then(() => {}, () => {});
    return p;
  }
  const GET  = p => apiRequest(`${API}/${p}`, { headers: hdrs() });
  // POST triggers the state poller immediately after each action so timers update without
  // waiting for the 30-second interval (e.g. prison release / bullet restock / cooldown end).
  let _pollNow = null; // assigned by startStatePoll once it's initialised
  const POST = (p, d) => {
    const req = apiRequest(`${API}/${p}`, { method: 'POST', headers: hdrs(true), body: JSON.stringify(d) });
    req.then(() => { if (_pollNow) setTimeout(_pollNow, 200); }, () => {});
    return req;
  };
  const PATCH = (p, d) => {
    const req = apiRequest(`${API}/${p}`, { method: 'PATCH', headers: hdrs(true), body: JSON.stringify(d) });
    req.then(() => { if (_pollNow) setTimeout(_pollNow, 200); }, () => {});
    return req;
  };
  // Direct fetch that bypasses the rate-limit queue and prison hold.
  // Used by the state poller and waitOutPrison so those critical checks can
  // still fire while all other requests are frozen.
  async function rawGet(path) {
    if (_dead) return _never();
    return _doFetch(`${API}/${path}`, { headers: hdrs() });
  }
  async function rawPost(path, data = {}) {
    if (_dead) return _never();
    return _doFetch(`${API}/${path}`, { method: 'POST', headers: hdrs(true), body: JSON.stringify(data) });
  }
  const isAccountBuffer = (msg = '') => /played on a different device or browser/i.test(msg);
  const parseWait = (msg = '') => {
    const m = msg.match(/(\d+)\s*second/);
    if (!m) return null;
    const ms = parseInt(m[1], 10) * 1000;
    if (isAccountBuffer(msg)) setTimeout(() => showAccountBuffer(ms), 0);
    return ms;
  };
  let _lastPrisonMsg = '';
  const isPrisonError = (msg = '') => { const hit = /prison/i.test(msg); if (hit) _lastPrisonMsg = msg; return hit; };
  const isMoneyError      = (msg = '') => /insufficient|not enough|(don.t|do not|doesn.t|does not) have enough|no funds|balance|you need \$[\d,.]+[^.]*currently have/i.test(msg);
  const isRetryableError  = (msg = '') => /too many simultaneous|already been snipped|try again later/i.test(msg);

  // Shared prison handler: tries a bribe first; falls back to 60 s wait if none left.
  // When the bribe fails this function sets _inPrisonHold = true, which freezes
  // the shared request queue so no other module fires API calls while we serve
  // the sentence.  A secondary module that hits a prison error while the hold is
  // active skips the bribe attempt and just waits for the wake signal instead.
  // The game's own source of truth for "am I in prison" is state.character.prison_until (a UTC timestamp; empty when free).
  // Error text alone is not reliable: any message containing the word "prison" used to freeze every module.
  async function prisonStatus() {
    const r = await rawGet('state');
    const ch = r && r.type !== 'error' && ((r.payload && r.payload.character) || (r.state && r.state.character));
    if (!ch) return { known: false };
    const until = ch.prison_until ? toMs(ch.prison_until) : null;
    const left = until ? until - (Date.now() + _skew) : 0;
    return { known: true, inPrison: left > 0, until, left };
  }
  let _prisonFalseUntil = 0;
  let _prisonCheck = null;   // one status check shared by modules that trip at the same moment
  let _prisonFreeUntil = 0;
  let _noBribesUntil = 0;
  async function waitOutPrison(stat, timer) {
    // The server just told us we already left prison: that "prison" error was a false alarm. Do not bribe or freeze again.
    if (Date.now() < _prisonFreeUntil) { await sleep(2000); return; }
    if (_inPrisonHold) {
      // Another module is already the primary prison handler — piggyback on its wake.
      log('In prison (waiting for release)...', 'warn');
      setStat(stat, 'WAITING');
      const _secTok = makeWakeToken();
      addWake('prison', _secTok.wake);
      try { await sleepOrWake(120_000, _secTok); }
      finally { removeWake('prison', _secTok.wake); }
      setStat(stat, 'RUNNING');
      return;
    }
    // Ask the server before freezing everything. Only a future prison_until means we are really jailed.
    if (Date.now() < _prisonFalseUntil) { await sleep(5000); return; }
    const ps = await (_prisonCheck || (_prisonCheck = prisonStatus().finally(() => { _prisonCheck = null; })));
    const _why = String(_lastPrisonMsg || '').slice(0, 140);
    if (ps.known && !ps.inPrison) {
      _prisonFalseUntil = Date.now() + 20_000;
      log(`[prison] not in prison (prison_until: ${ps.until ? new Date(ps.until).toLocaleTimeString('en-GB', { hour12: false }) : 'none'}) - ignoring: "${_why}"`, 'warn');
      setStat(stat, 'RUNNING');
      return;
    }
    if (ps.known) log(`[prison] confirmed - ${Math.ceil(ps.left / 1000)}s left (triggered by: "${_why}")`, 'warn');
    // We are the primary handler — attempt a bribe via rawPost so the hold
    // does not block its own escape hatch.
    if (Date.now() < _noBribesUntil) {
      log('In prison, no bribes left - waiting it out (60s)', 'warn');
      setStat(stat, 'WAITING');
      _inPrisonHold = true;
      const _tk0 = makeWakeToken(); addWake('prison', _tk0.wake);
      const _cd0 = startCountdown(timer, 60_000);
      try { await sleepOrWake(60_000, _tk0); }
      finally { _cd0(); _inPrisonHold = false; removeWake('prison', _tk0.wake); fireWake('prison'); }
      setStat(stat, 'RUNNING');
      return;
    }
    log('In prison — trying bribe...', 'warn');
    const res = await rawPost('prison/bribe');
    if (res.type !== 'error') {
      log('Bribe used — back in action!', 'good');
      setStat(stat, 'RUNNING');
      return;
    }
    const why = res.context?.message ?? res.payload?.message ?? ('unexpected reply: ' + JSON.stringify(res).slice(0, 140));
    if (/already left prison/i.test(why)) {
      _prisonFreeUntil = Date.now() + 10_000;
      log('Prison error, but the server says you already left prison - carrying on', 'info');
      setStat(stat, 'RUNNING');
      return;
    }
    if (/need 1 prison bribe|currently have 0/i.test(why)) _noBribesUntil = Date.now() + 10 * 60_000;
    log(`Bribe failed (${why}) — freezing all requests until released`, 'warn');
    setStat(stat, 'WAITING');
    _inPrisonHold = true;        // block the shared request queue
    const _prisTok = makeWakeToken();
    addWake('prison', _prisTok.wake);
    const cancel = startCountdown(timer, 60_000);
    try {
      // End the hold as soon as the server says we are free (manual bribe, sentence over...),
      // and never sit out longer than the real release time.
      const _holdMs = (ps.known && ps.left > 0) ? Math.min(ps.left + 1500, 10 * 60_000) : 60_000;
      const _watch = setInterval(async () => {
        try { const s2 = await prisonStatus(); if (s2.known && !s2.inPrison) fireWake('prison'); } catch (e) { /* ignore */ }
      }, 5000);
      try { await sleepOrWake(_holdMs, _prisTok); } finally { clearInterval(_watch); }
    } finally {
      cancel();
      _inPrisonHold = false;     // unfreeze queue before waking secondary waiters
      removeWake('prison', _prisTok.wake);
      fireWake('prison');        // wake any secondary modules that piled up
    }
    setStat(stat, 'RUNNING');
  }
  // Embedded Plus Jakarta Sans (variable, latin). Loaded from bytes via the FontFace API so the
  // site's CSP can't block it (no network request), and registered on the document because
  // @font-face rules inside a shadow root are ignored by browsers.
  if (!window.__gnModFontLoaded) {
    try {
      const bin = atob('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');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      new FontFace('Plus Jakarta Sans', bytes.buffer, { weight: '200 800', style: 'normal' })
        .load()
        .then(f => { document.fonts.add(f); window.__gnModFontLoaded = true; })
        .catch(e => console.warn('GN Mod: font load failed', e));
    } catch (e) { console.warn('GN Mod: font load failed', e); }
  }
  const host = document.createElement('div');
  host.id = 'gn-mod-host';
  host.dataset.startedAt = String(Date.now());   // lets another copy (even in another JS context) tell this one just started
  host.style.cssText = 'position:fixed;top:0;right:16px;z-index:2147483647;font-family:sans-serif;';
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `<style>
*{box-sizing:border-box;margin:0;padding:0}

/* ===== Madium glass theme ===== */
#panel{
  --bg:#121212;--elev:#1A1A1A;--active:#232323;--text:#F2F2F2;--text2:#BDBDBD;--muted:#7C7C7C;
  --border:#262626;--border-s:#1E1E1E;--accent:#E6E6E6;
  --blue:#569CD6;--str:#CE9178;--num:#B5CEA8;--com:#6A9955;--fn:#DCDCAA;--var:#9CDCFE;
  --red:#F48771;--purple:#C586C0;
  --mono:'JetBrains Mono','SF Mono',ui-monospace,Menlo,Consolas,monospace;
  position:relative;width:440px;overflow:hidden;user-select:none;color:var(--text);
  font-family:'Plus Jakarta Sans','Inter','SF Pro Display','Segoe UI Variable Display','Segoe UI',system-ui,-apple-system,sans-serif;
  font-size:12px;letter-spacing:-.011em;font-feature-settings:'tnum';-webkit-font-smoothing:antialiased;
  background:
    radial-gradient(110% 55% at 50% -12%,rgba(255,255,255,.075),rgba(255,255,255,0) 62%),
    linear-gradient(180deg,rgba(26,26,26,.80),rgba(13,13,13,.90));
  -webkit-backdrop-filter:blur(22px) saturate(125%);backdrop-filter:blur(22px) saturate(125%);
  border:1px solid rgba(255,255,255,.08);border-top:none;
  border-bottom-left-radius:16px;border-bottom-right-radius:16px;
  box-shadow:0 26px 70px rgba(0,0,0,.65),0 1px 0 rgba(255,255,255,.07) inset;
}
#panel::before{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;
  background:radial-gradient(60% 40% at 85% 105%,rgba(255,255,255,.04),rgba(255,255,255,0) 70%);
}
#panel>*{position:relative;z-index:1}
button,input,select{font-family:inherit}

/* Title bar */
#titlebar{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;
  border-bottom:1px solid var(--border-s);cursor:grab}
#titlebar:active{cursor:grabbing}
#title{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:var(--text)}
#title::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--accent);box-shadow:0 0 10px rgba(230,230,230,.7)}
#tbright{display:flex;gap:4px}
.tbtn{width:24px;height:24px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--muted);
  font-size:12px;cursor:pointer;display:flex;align-items:center;justify-content:center;
  transition:background .15s,color .15s,border-color .15s}
.tbtn:hover{background:var(--active);color:var(--text);border-color:var(--border)}
.tbtn.paused{background:rgba(220,220,170,.12);color:var(--fn);border-color:rgba(220,220,170,.3)}
.ico-pause{display:inline-block;width:8px;height:10px;border-radius:1px;
  background:linear-gradient(90deg,currentColor 0,currentColor 2px,transparent 2px,transparent 6px,currentColor 6px,currentColor 8px)}
.ico-play{display:inline-block;width:0;height:0;margin-left:2px;border-left:8px solid currentColor;border-top:5px solid transparent;border-bottom:5px solid transparent}

/* Tabs: pills that wrap onto two rows */
#tabs{display:flex;flex-wrap:wrap;gap:4px;padding:8px 10px;border-bottom:1px solid var(--border-s);background:rgba(0,0,0,.2)}
.tab{position:relative;display:inline-flex;align-items:center;padding:5px 11px;font-size:11px;font-weight:500;
  text-transform:capitalize;color:var(--muted);background:transparent;border:1px solid transparent;border-radius:8px;
  cursor:pointer;transition:color .15s,background .15s,border-color .15s}
.tab:hover{color:var(--text);background:rgba(255,255,255,.04)}
.tab.active{color:var(--text);background:var(--active);border-color:var(--border)}
.tab .badge{display:inline-flex;align-items:center;justify-content:center;min-width:15px;height:15px;padding:0 4px;margin-left:6px;
  border-radius:8px;background:var(--accent);color:#121212;font-size:9px;font-weight:700}
.tab .badge.hide{display:none}

/* Body */
#body{display:flex;flex-direction:column;max-height:calc(100vh - 330px);min-height:140px;overflow-y:auto;
  scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent}
#body::-webkit-scrollbar{width:6px}
#body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);border-radius:6px}
#body.collapsed{display:none}
.tab-content{display:none;padding:10px 12px;flex-direction:column;gap:7px}
.tab-content.active{display:flex}

/* Cards */
.feature{background:var(--elev);border:1px solid var(--border);border-radius:12px;padding:9px 12px;
  box-shadow:0 1px 0 rgba(255,255,255,.03) inset;transition:border-color .2s}
.feature:hover{border-color:#383838}
.feat-row{display:flex;align-items:center;justify-content:space-between}
.feat-name{font-size:12.5px;font-weight:600;color:var(--text)}
.feat-desc{font-size:10.5px;color:var(--muted);margin-top:4px;line-height:1.45}
.feat-right{display:flex;align-items:center;gap:8px}
.timer{font-size:11px;font-weight:600;font-family:var(--mono);color:var(--fn);min-width:36px;text-align:right;display:none}
.timer.active{display:block}

/* Toggle */
.toggle{position:relative;width:34px;height:19px;flex-shrink:0}
.toggle input{opacity:0;width:0;height:0}
.slider{position:absolute;inset:0;background:var(--active);border:1px solid #333;border-radius:19px;cursor:pointer;
  transition:background .2s,border-color .2s}
.slider::before{content:'';position:absolute;width:13px;height:13px;left:2px;top:2px;background:var(--muted);border-radius:50%;
  transition:transform .2s,background .2s}
.toggle input:checked+.slider{background:var(--accent);border-color:var(--accent)}
.toggle input:checked+.slider::before{transform:translateX(15px);background:#121212}

/* Status pills */
.status{display:inline-flex;align-items:center;gap:5px;font-size:9.5px;padding:3px 8px;border-radius:999px;font-weight:600;
  letter-spacing:.08em;background:rgba(255,255,255,.04);color:var(--muted);border:1px solid var(--border);
  transition:background .2s,color .2s,border-color .2s}
.status::before{content:'';width:5px;height:5px;border-radius:50%;background:currentColor}
.status.running{background:rgba(181,206,168,.1);color:var(--num);border-color:rgba(181,206,168,.28)}
.status.waiting{background:rgba(220,220,170,.1);color:var(--fn);border-color:rgba(220,220,170,.28)}
.status.error{background:rgba(244,135,113,.1);color:var(--red);border-color:rgba(244,135,113,.28)}

/* Account buffer banner */
#acct-buf{display:none;padding:7px 14px;background:rgba(220,220,170,.07);border-bottom:1px solid rgba(220,220,170,.18);align-items:center;gap:8px}
#acct-buf.visible{display:flex}
#acct-buf-label{font-size:11px;font-weight:600;color:var(--fn);flex:1}
#acct-buf-cd{font-size:11px;font-family:var(--mono);font-weight:600;color:var(--fn);min-width:30px;text-align:right}

/* Missions */
#miss-list{display:flex;flex-direction:column;gap:6px;margin-top:2px}
.miss-card{background:var(--elev);border:1px solid var(--border);border-radius:10px;padding:8px 10px}
.miss-card-row{display:flex;align-items:center;justify-content:space-between;gap:6px}
.miss-card-name{font-size:11.5px;font-weight:600;color:var(--text);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.miss-card-badge{font-size:9.5px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap;flex-shrink:0}
.miss-badge-ok{background:rgba(181,206,168,.12);color:var(--num)}
.miss-badge-prog{background:rgba(86,156,214,.14);color:var(--blue)}
.miss-badge-wait{background:rgba(220,220,170,.12);color:var(--fn)}
.miss-badge-lock{background:rgba(255,255,255,.05);color:var(--muted)}
.miss-stage{font-size:10.5px;color:var(--text2);margin-top:4px;line-height:1.4}
.miss-stage.done{color:var(--com);text-decoration:line-through}
.miss-stage.active-stage{color:var(--fn)}

/* Buttons */
.miss-refresh-btn,.buy-btn{font-size:10.5px;font-weight:600;padding:4px 11px;background:transparent;border:1px solid #333;
  color:var(--text2);border-radius:8px;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.miss-refresh-btn:hover,.buy-btn:hover{background:var(--active);color:var(--text);border-color:#4a4a4a}
.miss-action-btn{font-size:10.5px;font-weight:600;padding:4px 11px;border-radius:8px;cursor:pointer;border:1px solid;
  transition:background .15s,color .15s}
.miss-action-btn.start{background:transparent;border-color:#3a3a3a;color:var(--text)}
.miss-action-btn.start:hover{background:var(--active)}
.miss-action-btn.fulfill{background:var(--accent);border-color:var(--accent);color:#121212}
.miss-action-btn.fulfill:hover{background:#fff}
.miss-action-btn:disabled,.buy-btn:disabled{opacity:.4;cursor:default}
.buy-panel{margin-top:8px;padding-top:8px;border-top:1px solid var(--border-s)}
.buy-panel-label{font-size:10.5px;color:var(--fn);margin-bottom:5px}
.buy-btns{display:flex;gap:5px;flex-wrap:wrap}

/* Segmented control */
.seg-ctrl{display:flex;gap:3px;margin-top:8px;padding:3px;background:var(--bg);border:1px solid var(--border);border-radius:10px}
.seg-btn{flex:1;font-size:10.5px;font-weight:500;padding:5px 0;background:transparent;border:1px solid transparent;color:var(--muted);
  border-radius:7px;cursor:pointer;transition:background .15s,color .15s,border-color .15s;text-align:center}
.seg-btn:hover{color:var(--text)}
.seg-btn.seg-active{background:var(--active);color:var(--text);border-color:#333}

/* Loot chips */
.loot-cat-lbl{display:flex;align-items:center;gap:5px;font-size:10.5px;color:var(--text2);cursor:pointer;padding:4px 9px;
  border:1px solid var(--border);border-radius:999px;background:var(--bg);user-select:none;transition:border-color .15s,background .15s,color .15s}
.loot-cat-lbl input{appearance:none;-webkit-appearance:none;position:relative;flex-shrink:0;width:24px;height:14px;margin:0;
  border-radius:14px;background:var(--active);border:1px solid #333;cursor:pointer;outline:none;transition:background .2s,border-color .2s}
.loot-cat-lbl input::before{content:'';position:absolute;top:2px;left:2px;width:8px;height:8px;border-radius:50%;background:var(--muted);transition:transform .2s,background .2s}
.loot-cat-lbl input:checked{background:var(--accent);border-color:var(--accent)}
.loot-cat-lbl input:checked::before{transform:translateX(10px);background:#121212}
.loot-cat-lbl:has(input:checked){border-color:#4a4a4a;background:var(--active);color:var(--text)}

/* Inputs and selects (override the inline colors in the markup) */
input[type=text],input[type=number],select{background:var(--bg)!important;border:1px solid #2a2a2a!important;color:var(--text)!important;
  border-radius:8px!important;transition:border-color .15s,box-shadow .15s}
input[type=text]:focus,input[type=number]:focus,select:focus{border-color:#5a5a5a!important;box-shadow:0 0 0 3px rgba(230,230,230,.07)}
input::placeholder{color:#5c5c5c}
select option{background:#161616;color:var(--text)}
[style*="060b14"]{background:var(--bg)!important;border-color:#2a2a2a!important}
[style*="1e2d4a"]{border-color:#2a2a2a!important}
[style*="4a607a"]{color:var(--muted)!important}
[style*="8899aa"]{color:var(--text2)!important}
[style*="cdd9e5"]{color:var(--text)!important}
[style*="4a8fc8"]{color:var(--var)!important}
[style*="c84a4a"]{color:var(--red)!important}
#gview-list div[style*="background"]{border-radius:6px!important}

/* Notifications tab */
.nt-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.nt-stat{background:var(--elev);border:1px solid var(--border);border-radius:11px;padding:8px 10px;min-width:0}
.nt-k{font-size:9px;color:var(--muted);text-transform:uppercase;letter-spacing:.12em}
.nt-v{font-size:13px;font-weight:600;font-family:var(--mono);margin-top:4px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nt-v.ok{color:var(--num)}
.nt-v.bad{color:var(--red)}
.nt-sec{font-size:9.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);margin:5px 2px 0}
#cd-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:5px}
.cd-item{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:6px 10px;background:var(--elev);
  border:1px solid var(--border-s);border-radius:9px;font-size:11px}
.cd-name{color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cd-val{font-family:var(--mono);font-weight:600;font-size:11px}
.cd-val.ready{color:var(--num)}
.cd-val.wait{color:var(--fn)}
#ebox{display:flex;flex-direction:column;gap:6px}
.nt-empty{grid-column:1/-1;font-size:11px;color:var(--muted);padding:12px;text-align:center;border:1px dashed var(--border);border-radius:10px}
.ec{background:var(--elev);border:1px solid var(--border);border-left:3px solid #444;border-radius:10px;padding:8px 11px}
.ec.bull{border-left-color:var(--num)}
.ec.drug{border-left-color:var(--purple)}
.ec.safe{border-left-color:var(--fn)}
.ec-head{display:flex;align-items:center;gap:6px}
.ec-icon{font-size:13px;line-height:1}
.ec-name{font-size:12px;font-weight:600;color:var(--text)}
.ec-city{font-size:10.5px;color:var(--var);margin-top:4px}
.ec-when{font-size:9.5px;color:var(--muted);margin-top:3px}
.ec-cd{font-size:11px;font-weight:600;font-family:var(--mono);color:var(--fn);margin-top:4px}
.ec-cd.done{color:var(--muted);font-size:10px}

/* Log */
#log-wrap{background:rgba(0,0,0,.35);border-top:1px solid var(--border-s)}
#log-hdr{padding:7px 14px;font-size:9.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);
  border-bottom:1px solid var(--border-s);display:flex;justify-content:space-between;align-items:center}
#clear-log,#copy-log{cursor:pointer;color:var(--muted);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;background:none;border:none;padding:0;transition:color .15s}
#clear-log:hover,#copy-log:hover{color:var(--text)}
#log{height:90px;overflow-y:auto;padding:6px 14px;display:flex;flex-direction:column;gap:3px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.14) transparent}
.ll{font-size:10.5px;line-height:1.5;color:var(--text2);font-family:var(--mono);white-space:pre-wrap;word-break:break-all}
.ll.good{color:var(--num)}.ll.warn{color:var(--fn)}.ll.err{color:var(--red)}.ll.info{color:var(--blue)}
  </style>
  <div id="panel">
    <div id="titlebar">
      <span id="title">gn mod</span>
      <div id="tbright">
        <button class="tbtn" id="btn-pause"><span class="ico-pause"></span></button>
        <button class="tbtn" id="btn-min">&#8211;</button>
        <button class="tbtn" id="btn-close">&#x2715;</button>
      </div>
    </div>

    <div id="acct-buf">
      <span id="acct-buf-label">account buffer</span>
      <span id="acct-buf-cd"></span>
    </div>

    <div id="tabs">
      <button class="tab active" data-tab="general">general</button>
      <button class="tab" data-tab="crime">crime</button>
      <button class="tab" data-tab="prison">prison</button>
      <button class="tab" data-tab="fraud">fraud</button>
      <button class="tab" data-tab="loot">loot</button>
      <button class="tab" data-tab="missions">missions</button>
      <button class="tab" data-tab="market">market</button>
      <button class="tab" data-tab="trading">trading</button>
      <button class="tab" data-tab="casino">casino</button>
      <button class="tab" data-tab="notifs">notifs</button>
    </div>

    <div id="body">

      <!-- ── GENERAL TAB ── -->
      <div class="tab-content active" id="tab-general">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Icon sync</span>
            <div class="feat-right">
              <label class="toggle"><input type="checkbox" id="icon-sync" checked><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">keeps the game's green "ready" icons in step with what the script has already done</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Auto-Deposit</span>
            <div class="feat-right">
              <span class="timer" id="depo-timer"></span>
              <span class="status" id="depo-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="depo-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">dumps cash to bank every 10m</div>
          <div style="margin-top:6px">
            <button class="miss-action-btn fulfill" id="depo-now-btn">deposit now</button>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Bullets</span>
            <div class="feat-right">
              <span class="timer" id="bull-timer"></span>
              <span class="status" id="bull-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="bull-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">buys all stock, waits for hourly restock</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🎰 Scratch &amp; Win</span>
            <div class="feat-right">
              <span class="timer" id="scra-timer"></span>
              <span class="status" id="scra-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="scra-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">claims all cards, waits for midnight refill</div>
        </div>
      </div>

      <!-- ── CRIME TAB ── -->
      <div class="tab-content" id="tab-crime">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Small Crimes</span>
            <div class="feat-right">
              <span class="timer" id="crim-timer"></span>
              <span class="status" id="crim-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="crim-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">highest unlocked crime, loops</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🔐 Safe Cracker</span>
            <div class="feat-right">
              <span class="timer" id="safe-timer"></span>
              <span class="status" id="safe-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="safe-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">binary search, handles cooldowns</div>
          <div class="feat-row" style="margin-top:6px">
            <span class="feat-name" style="font-size:10px;color:#4a607a">🔗 Sync</span>
            <div class="feat-right">
              <span class="status" id="sync-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="sync-tog"><span class="slider"></span></label>
            </div>
          </div>
          <input id="sync-url" type="text" placeholder="https://your-replit-url.replit.dev" style="margin-top:5px;width:100%;box-sizing:border-box;background:#060b14;border:1px solid #1e2d4a;border-radius:4px;color:#8899aa;font-size:10px;padding:4px 7px;outline:none" />
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🐎 Horses</span>
            <div class="feat-right">
              <span class="timer" id="hors-timer"></span>
              <span class="status" id="hors-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="hors-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">3-horse races, max bet on top 2 odds</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Extortion</span>
            <div class="feat-right">
              <span class="timer" id="exto-timer"></span>
              <span class="status" id="exto-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="exto-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">richest target, loops</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🚔 Police Chase</span>
            <div class="feat-right">
              <span class="timer" id="poli-timer"></span>
              <span class="status" id="poli-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="poli-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">escapes at first step &gt;40%</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">💣 Bomb</span>
            <div class="feat-right">
              <span class="timer" id="bomb-timer"></span>
              <span class="status" id="bomb-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="bomb-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">solves wire order from clues, loops</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Armed Robbery</span>
            <div class="feat-right">
              <span class="timer" id="rob-timer"></span>
              <span class="status" id="rob-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="rob-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">pick target &amp; weapon below (mask picked automatically)</div>
          <div style="display:flex;align-items:center;gap:6px;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;white-space:nowrap">target:</span>
            <select id="rob-tier" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
              <option value="__auto">Auto (highest)</option>
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:6px;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;white-space:nowrap">weapon:</span>
            <select id="rob-weapon" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
              <option value="__auto">Auto (up to Hammer)</option>
            </select>
          </div>
          <div id="rob-buy" style="display:none" class="buy-panel">

            <div class="buy-panel-label" id="rob-buy-label">buy from BM:</div>
            <div class="buy-btns">
              <button class="buy-btn" id="rob-buy-btn">Weapon</button>
            </div>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🚗 Vehicle Theft</span>
            <div class="feat-right">
              <span class="timer" id="vtft-timer"></span>
              <span class="status" id="vtft-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="vtft-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">750k+ &gt; vinny car &gt; vans &gt; viper &gt; best chance</div>
          <div class="seg-ctrl" id="vtft-disposal">
            <button class="seg-btn seg-active" data-mode="sell">sell</button>
            <button class="seg-btn" data-mode="repair-scrap">repair &amp; scrap</button>
            <button class="seg-btn" data-mode="keep">keep</button>
          </div>
          <div style="display:flex;align-items:center;gap:7px;margin-top:5px">
            <label class="toggle"><input type="checkbox" id="vtft-dups"><span class="slider"></span></label>
            <span style="font-size:10px;color:#4a607a">dispose duplicate cars (keeps 1, skips Millis/Heist)</span>
          </div>
          <div style="display:flex;align-items:center;gap:7px;margin-top:5px">
            <label class="toggle"><input type="checkbox" id="vtft-filter" checked><span class="slider"></span></label>
            <span style="font-size:10px;color:#4a607a" id="vtft-filter-label">filter on — only dispose junk</span>
          </div>
        </div>
      </div>

      <!-- ── PRISON TAB ── -->
      <div class="tab-content" id="tab-prison">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🔓 Prison Busting</span>
            <div class="feat-right">
              <span class="timer" id="pris-timer"></span>
              <span class="status" id="pris-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="pris-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">highest-chance prisoner, loops</div>
        </div>
      </div>

      <!-- ── FRAUD TAB ── -->
      <div class="tab-content" id="tab-fraud">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Fraud</span>
            <div class="feat-right">
              <span class="timer" id="frau-timer"></span>
              <span class="status" id="frau-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="frau-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">plans to 70% then attempts, loops</div>
        </div>
      </div>

      <!-- ── LOOT TAB ── -->
      <div class="tab-content" id="tab-loot">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Auto-Loot</span>
            <div class="feat-right">
              <span class="timer" id="loot-timer"></span>
              <span class="status" id="loot-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="loot-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">greedy pick, keeps chance &ge;70%</div>
          <div style="margin-top:7px;font-size:10px;color:#4a607a;margin-bottom:3px">Priority categories:</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px">
            <label class="loot-cat-lbl"><input type="checkbox" id="lcat-heist"> 🚛 Heist</label>
            <label class="loot-cat-lbl"><input type="checkbox" id="lcat-vehicle"> 🚗 Vehicle Mod</label>
            <label class="loot-cat-lbl"><input type="checkbox" id="lcat-exchange"> 🔧 Exchange</label>
            <label class="loot-cat-lbl"><input type="checkbox" id="lcat-weapon"> 🔫 Weapon</label>
            <label class="loot-cat-lbl"><input type="checkbox" id="lcat-valuable"> 💎 Valuable</label>
          </div>
          <div style="display:flex;align-items:center;gap:7px;margin-top:6px">
            <label class="toggle"><input type="checkbox" id="loot-search-tog"><span class="slider"></span></label>
            <span style="font-size:10px;color:#cdd9e5" id="loot-search-lbl">search mode: off</span>
          </div>
          <div style="font-size:10px;color:#4a607a;margin-top:3px" id="loot-search-desc">when on: only steal priority items if available; otherwise act normal</div>
        </div>
      </div>

      <!-- ── TRADING TAB ── -->
      <div class="tab-content" id="tab-trading">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🔍 Garage Viewer</span>
            <button class="miss-refresh-btn" id="gview-refresh">&#8635; Refresh</button>
          </div>
          <div class="feat-desc">browse &amp; search cars in your garage</div>
          <input type="text" id="gview-search" placeholder="search vehicles…" style="margin-top:6px;width:100%;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:11px;padding:4px 7px;border-radius:4px;outline:none;" />
          <div id="gview-list" style="margin-top:5px;max-height:140px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:#1e2d4a transparent;display:flex;flex-direction:column;gap:2px">
            <div style="font-size:10px;color:#4a607a;padding:2px">press refresh to load</div>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🚗 Garage Tracker</span>
            <div class="feat-right">
              <span class="timer" id="gtrk-timer"></span>
              <span class="status" id="gtrk-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="gtrk-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">updates profile with garage car counts when cars are gained or lost; turning it off removes the section</div>
          <div style="display:flex;align-items:center;gap:7px;margin-top:5px">
            <label class="toggle"><input type="checkbox" id="gtrk-img" checked><span class="slider"></span></label>
            <span style="font-size:10px;color:#4a607a">picture grid on profile (needs GN Image Bridge)</span>
            <button class="miss-refresh-btn" id="gtrk-prev" style="margin-left:auto">Preview</button>
            <button class="miss-refresh-btn" id="gtrk-qt">Quick Trade</button>
          </div>
          <div style="display:flex;align-items:center;gap:7px;margin-top:5px">
            <label class="toggle"><input type="checkbox" id="gtrk-fam"><span class="slider"></span></label>
            <span style="font-size:10px;color:#4a607a">include family garage</span>
          </div>
          <div class="feat-row" style="margin-top:6px;gap:6px">
            <span class="feat-desc" style="margin:0">Banner</span>
            <input type="text" id="gtrk-banner" placeholder="uploaded image reference" style="flex:1;min-width:0;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
            <button class="miss-refresh-btn" id="gtrk-banner-btn">Upload banner</button>
          </div>
          <img id="gtrk-prev-img" alt="garage preview" title="click to open full size" style="display:none;width:100%;margin-top:6px;border-radius:6px;cursor:zoom-in;background:#060b14" />
          <div style="margin-top:7px;padding-top:7px;border-top:1px solid #1e2d4a;display:flex;flex-direction:column;gap:4px">
            <span style="font-size:10px;color:#4a607a">prices shown on the profile (per section)</span>
            <div style="display:flex;flex-wrap:wrap;gap:5px">
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Sprinter
                <input type="text" id="gtrk-price-sprinter" value="$500k" style="width:52px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Nissan NV
                <input type="text" id="gtrk-price-nissannv" value="$450k" style="width:52px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Savanna GMC
                <input type="text" id="gtrk-price-savanna" value="$425k" style="width:52px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Viper
                <input type="text" id="gtrk-price-viper" value="$100k" style="width:52px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Vinny
                <input type="text" id="gtrk-price-vinny" value="$500k" style="width:52px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">Millis &#215;
                <input type="number" id="gtrk-millis-mult" value="40" min="1" step="1" style="width:40px;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:2px 5px;border-radius:4px;outline:none" />
              </label>
            </div>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Chat car colours</span>
            <div class="feat-right">
              <label class="toggle"><input type="checkbox" id="cveh-on" checked><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">colours car names in chat (local, global, trade, family) and in direct messages by whether that car is in your garage right now</div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:6px">
            <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">you own it
              <input id="cveh-color-owned" type="color" value="#2ecc71" title="colour for cars you own" style="width:26px;height:24px;padding:0;border:1px solid #1e2d4a;background:#060b14;border-radius:4px;cursor:pointer" />
            </label>
            <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5">you don't
              <input id="cveh-color-notowned" type="color" value="#e74c3c" title="colour for cars you don't own" style="width:26px;height:24px;padding:0;border:1px solid #1e2d4a;background:#060b14;border-radius:4px;cursor:pointer" />
            </label>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
            <span id="cveh-info" style="flex:1;min-width:0;font-size:9.5px;color:#4a607a"></span>
            <button class="miss-action-btn" id="cveh-refresh" title="fetch the game's car list again">refresh</button>
          </div>
          <details style="margin-top:4px">
            <summary style="font-size:9.5px;color:#4a607a;cursor:pointer">extra names (<span id="cveh-extra-n">0</span>)</summary>
            <div style="display:flex;align-items:center;gap:5px;margin-top:6px">
            <input id="cveh-name" type="text" placeholder="add a car name, e.g. veneno" style="flex:1;min-width:0;box-sizing:border-box;background:#060b14;border:1px solid #1e2d4a;border-radius:4px;color:#cdd9e5;font-size:11px;padding:4px 7px;outline:none" />
            <button class="miss-action-btn fulfill" id="cveh-add">add</button>
          </div>
            <div style="font-size:9.5px;color:#4a607a;margin-top:4px">only for cars missing from the game's own list, e.g. one that isn't out yet</div>
            <div id="cveh-list"></div>
          </details>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Black Background</span>
            <div class="feat-right">
              <label class="toggle"><input type="checkbox" id="bw-bg-tog" checked><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">turns the blue torn-paper site background and sidebar black</div>
        </div>
      </div>

      <!-- ── MARKET TAB ── -->
      <div class="tab-content" id="tab-market">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">BM Exchange</span>
            <div class="feat-right">
              <span class="timer" id="exch-timer"></span>
              <span class="status" id="exch-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="exch-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">all exchange deals, checks every 30s</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Auction all cars</span>
            <div class="feat-right">
              <span class="timer" id="auct-timer"></span>
              <span class="status" id="auct-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="auct-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">lists every unlocked car at its set price (heist / Vinny / Millis, from the Garage Tracker), one pass</div>
          <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Length</span>
            <select id="auct-period" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
              <option value="">loading.</option>
            </select>
          </div>
          <div style="display:flex;gap:10px;align-items:center;margin-top:6px">
            <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="auct-repeat"> repeat every 10 min</label>
            <button class="miss-action-btn" id="auct-preview" title="show what would be listed, without listing anything">preview</button>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Auto crush</span>
            <div class="feat-right">
              <span class="timer" id="crsh-timer"></span>
              <span class="status" id="crsh-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="crsh-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">repairs, then crushes your most valuable cars for bullets, only as many as the game allows each hour, then waits for the hour to turn. Locked cars are never touched (lock the ones you want to keep). Crushing can't be undone: press preview first</div>
          <div style="display:flex;gap:10px;align-items:center;margin-top:6px">
            <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="crsh-heist" checked> keep heist cars</label>
            <button class="miss-action-btn" id="crsh-preview" title="show what would be repaired and crushed, without doing anything">preview</button>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Auto-buy mods</span>
            <div class="feat-right">
              <span class="timer" id="mods-timer"></span>
              <span class="status" id="mods-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="mods-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">Tick what to buy. Mod Coin store: one of each ticked mod (none ticked = every mod, never the Exhaust Flamethrower), cheapest first, again until the coins run out. Hustle Coin and Money stores: only ticked items, once per check. Checks every 10 min</div>
          <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Own up to</span>
            <input type="number" id="mods-cap" min="0" placeholder="0 = no limit" style="flex:1;min-width:0;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
          </div>
          <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Keep coins</span>
            <input type="number" id="mods-keep" min="0" placeholder="0" style="flex:1;min-width:0;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
            <button class="miss-action-btn" id="mods-preview" title="show what would be bought, without buying anything">preview</button>
          </div>
          <details style="margin-top:6px">
            <summary style="font-size:10px;color:#8a9bb5;cursor:pointer">Mod Coin store <span style="color:#4a607a">(none ticked = every mod)</span></summary>
            <div style="display:flex;gap:6px;margin:4px 0"><button class="miss-action-btn" data-mods-set="mod_coin:all">all</button><button class="miss-action-btn" data-mods-set="mod_coin:none">none</button></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-body_kit_item_mod_coin" data-mods-store="mod_coin" data-pid="body_kit-item:mod_coin"> Body Kit</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-bucket_seats_item_mod_coin" data-mods-store="mod_coin" data-pid="bucket_seats-item:mod_coin"> Bucket Seats</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-cargo_box_item_mod_coin" data-mods-store="mod_coin" data-pid="cargo_box-item:mod_coin"> Cargo Box</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-ceramic_brakes_item_mod_coin" data-mods-store="mod_coin" data-pid="ceramic_brakes-item:mod_coin"> Ceramic Brakes</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-chrome_spinners_item_mod_coin" data-mods-store="mod_coin" data-pid="chrome_spinners-item:mod_coin"> Chrome Spinners</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-ecu_chip_item_mod_coin" data-mods-store="mod_coin" data-pid="ecu_chip-item:mod_coin"> ECU Chip</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-neon_underglow_item_mod_coin" data-mods-store="mod_coin" data-pid="neon_underglow-item:mod_coin"> Neon Underglow</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-racing_decals_item_mod_coin" data-mods-store="mod_coin" data-pid="racing_decals-item:mod_coin"> Racing Decals</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-racing_gearbox_item_mod_coin" data-mods-store="mod_coin" data-pid="racing_gearbox-item:mod_coin"> Racing Gearbox</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-roll_cage_item_mod_coin" data-mods-store="mod_coin" data-pid="roll_cage-item:mod_coin"> Roll Cage</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-spoiler_item_mod_coin" data-mods-store="mod_coin" data-pid="spoiler-item:mod_coin"> Spoiler</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-sports_exhaust_item_mod_coin" data-mods-store="mod_coin" data-pid="sports_exhaust-item:mod_coin"> Sports Exhaust</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-sports_suspension_item_mod_coin" data-mods-store="mod_coin" data-pid="sports_suspension-item:mod_coin"> Sports Suspension</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-sports_tyres_item_mod_coin" data-mods-store="mod_coin" data-pid="sports_tyres-item:mod_coin"> Sports Tyres</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-subwoofer_item_mod_coin" data-mods-store="mod_coin" data-pid="subwoofer-item:mod_coin"> Subwoofer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-supercharger_item_mod_coin" data-mods-store="mod_coin" data-pid="supercharger-item:mod_coin"> Supercharger</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-turbocharger_item_mod_coin" data-mods-store="mod_coin" data-pid="turbocharger-item:mod_coin"> Turbocharger</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-vanity_plates_item_mod_coin" data-mods-store="mod_coin" data-pid="vanity_plates-item:mod_coin"> Vanity Plates</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-window_tints_item_mod_coin" data-mods-store="mod_coin" data-pid="window_tints-item:mod_coin"> Window Tints</label>
            </div>
          </details>
          <details style="margin-top:6px">
            <summary style="font-size:10px;color:#8a9bb5;cursor:pointer">Hustle Coin store <span style="color:#4a607a">(none ticked = buy nothing)</span></summary>
            <div style="display:flex;gap:6px;margin:4px 0"><button class="miss-action-btn" data-mods-set="hustle_coin:all">all</button><button class="miss-action-btn" data-mods-set="hustle_coin:none">none</button></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-xp_boost_item_hustle_coin" data-mods-store="hustle_coin" data-pid="xp_boost-item:hustle_coin"> XP Boost</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-respect_refill_item_hustle_coin" data-mods-store="hustle_coin" data-pid="respect_refill-item:hustle_coin"> Respect Refill</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-scratch_card_item_hustle_coin" data-mods-store="hustle_coin" data-pid="scratch_card-item:hustle_coin"> 10 Scratch Cards</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-bomb_technician_item_hustle_coin" data-mods-store="hustle_coin" data-pid="bomb_technician-item:hustle_coin"> 1h Bomb Technician</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-small_crimes_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="small_crimes_half_timer-item:hustle_coin"> 30m Small Crimes Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-police_chase_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="police_chase_half_timer-item:hustle_coin"> 30m Police Chase Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-looting_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="looting_half_timer-item:hustle_coin"> 30m Looting Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-bomb_defusal_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="bomb_defusal_half_timer-item:hustle_coin"> 30m Bomb Defusal Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-prison_busting_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="prison_busting_half_timer-item:hustle_coin"> 30m Prison Busting Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-vehicle_theft_half_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="vehicle_theft_half_timer-item:hustle_coin"> 30m Vehicle Theft Half Timer</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-double_xp_item_hustle_coin" data-mods-store="hustle_coin" data-pid="double_xp-item:hustle_coin"> 1h Double XP</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-half_crimes_timer_item_hustle_coin" data-mods-store="hustle_coin" data-pid="half_crimes_timer-item:hustle_coin"> 1h Half Crimes Timer</label>
            </div>
          </details>
          <details style="margin-top:6px">
            <summary style="font-size:10px;color:#8a9bb5;cursor:pointer">Money store <span style="color:#4a607a">(none ticked = buy nothing)</span></summary>
            <div style="display:flex;gap:6px;margin:4px 0"><button class="miss-action-btn" data-mods-set="money:all">all</button><button class="miss-action-btn" data-mods-set="money:none">none</button></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-prison_bribe_money" data-mods-store="money" data-pid="prison_bribe-money"> 10 Prison Bribes</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-garage_crusher_limit" data-mods-store="money" data-pid="garage_crusher_limit"> 2 Vehicle Crusher</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-safe_assist_money" data-mods-store="money" data-pid="safe_assist-money"> 1h Safe Assist</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-petrol_bomb_money" data-mods-store="money" data-pid="petrol_bomb-money"> 30 Petrol Bombs</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-melee_pack" data-mods-store="money" data-pid="melee_pack"> Melee Pack</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-revolver_money" data-mods-store="money" data-pid="revolver-money"> Revolver</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-pistol_money" data-mods-store="money" data-pid="pistol-money"> Pistol</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-shotgun_money" data-mods-store="money" data-pid="shotgun-money"> Shotgun</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-submachine_gun_money" data-mods-store="money" data-pid="submachine_gun-money"> Submachine Gun</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:#8a9bb5"><input type="checkbox" id="mods-pick-assault_rifle_money" data-mods-store="money" data-pid="assault_rifle-money"> Assault Rifle</label>
            </div>
          </details>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🏢 Property Takeover</span>
            <div class="feat-right">
              <span class="timer" id="take-timer"></span>
              <span class="status" id="take-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="take-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">watches property strength; when it hits 0 (takeover phase), checks every 15s and takes over immediately when available</div>
          <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
            <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Property</span>
            <select id="take-prop" style="flex:1;min-width:0;background:#060b14;border:1px solid #1e2d4a;color:#cdd9e5;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
              <option value="__auto">Any (0 strength / pending)</option>
            </select>
          </div>
        </div>
      </div>

      <!-- ── CASINO TAB ── -->
      <div class="tab-content" id="tab-casino">
        <div class="feature" id="adv-card">
          <div class="feat-row">
            <span class="feat-name">Casino Advisor</span>
            <span class="feat-desc" style="margin:0">advice only</span>
          </div>
          <div class="feat-desc">Play in the game as usual - the best move for the cards on screen shows here. It sends no requests.</div>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
            <div>
              <div style="font-size:10px;color:#4a607a;letter-spacing:.06em">BLACKJACK (hit / stand / double)</div>
              <div id="adv-bj" style="font-size:12px;color:#cdd9e5;font-family:var(--mono);white-space:pre-line;min-height:16px;margin-top:2px">waiting for a hand...</div>
            </div>
            <div>
              <div style="font-size:10px;color:#4a607a;letter-spacing:.06em">VIDEO POKER (9/6 Jacks or Better)</div>
              <div id="adv-vp" style="font-size:12px;color:#cdd9e5;font-family:var(--mono);white-space:pre-line;min-height:16px;margin-top:2px">waiting for a deal...</div>
            </div>
            <label style="font-size:10px;color:#8899aa;display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" id="adv-mark" checked> outline the cards to hold on the page</label>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🎰 Slots Bot</span>
            <div class="feat-right">
              <span class="timer" id="slot-timer"></span>
              <span class="status" id="slot-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="slot-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">random delays to avoid detection</div>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:5px">
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Bet $</span>
              <select id="slot-amount" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
                <option value="">loading…</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Delay (s)</span>
              <input id="slot-min" type="number" min="1" step="1" value="2" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 6px;border-radius:4px;outline:none" />
              <span style="font-size:10px;color:#4a607a">–</span>
              <input id="slot-max" type="number" min="1" step="1" value="6" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 6px;border-radius:4px;outline:none" />
            </div>
            <div id="slot-info" style="font-size:10px;color:#4a607a;font-family:var(--mono);padding-top:2px;min-height:14px"></div>
          </div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">🎲 Roulette Bot</span>
            <div class="feat-right">
              <span class="timer" id="roul-timer"></span>
              <span class="status" id="roul-stat">OFF</span>
              <label class="toggle"><input type="checkbox" id="roul-tog"><span class="slider"></span></label>
            </div>
          </div>
          <div class="feat-desc">auto-bets with configurable strategy; withdraws from bank as needed</div>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:5px">
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Strategy</span>
              <select id="roul-strategy" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
                <option value="flat">Flat (same bet)</option>
                <option value="martingale">Martingale (double loss)</option>
                <option value="dalembert">D'Alembert (+1/-1 unit)</option>
                <option value="trio">Trio Spread (3×⅓ rotating numbers)</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Bet on</span>
              <select id="roul-target" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 5px;border-radius:4px;outline:none">
                <option value="red">Red</option>
                <option value="black">Black</option>
                <option value="odd">Odd</option>
                <option value="even">Even</option>
                <option value="low">Low (1–18)</option>
                <option value="high">High (19–36)</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Base bet $</span>
              <input id="roul-base" type="number" min="100" step="100" value="1000" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 6px;border-radius:4px;outline:none" />
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Stop profit</span>
              <input id="roul-stop-profit" type="number" min="0" step="1000" value="50000" placeholder="0 = off" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 6px;border-radius:4px;outline:none" />
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <span style="font-size:10px;color:#4a607a;width:66px;flex-shrink:0">Stop loss</span>
              <input id="roul-stop-loss" type="number" min="0" step="1000" value="20000" placeholder="0 = off" style="flex:1;background:#060b14;border:1px solid #1e2d4a;color:#8899aa;font-size:10px;padding:3px 6px;border-radius:4px;outline:none" />
            </div>
            <div id="roul-info" style="font-size:10px;color:#4a607a;font-family:var(--mono);padding-top:2px;min-height:14px"></div>
          </div>
        </div>
      </div>

      <!-- ── NOTIFS TAB ── -->
      <div class="tab-content" id="tab-notifs">
        <div class="nt-stats">
          <div class="nt-stat"><div class="nt-k">Cash on hand</div><div class="nt-v" id="nt-cash">--</div></div>
          <div class="nt-stat"><div class="nt-k">Status</div><div class="nt-v ok" id="nt-prison">Free</div></div>
          <div class="nt-stat"><div class="nt-k">Event window</div><div class="nt-v" id="evt-cd">--:--:--</div></div>
        </div>
        <div class="nt-sec">Cooldowns</div>
        <div id="cd-grid"><div class="nt-empty">waiting for server timers…</div></div>
        <div class="nt-sec">Events</div>
        <div id="ebox"><div class="nt-empty">no events yet — they show up here as they happen</div></div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Desktop alerts</span>
            <div class="feat-right"><label class="toggle"><input type="checkbox" id="nt-desk"><span class="slider"></span></label></div>
          </div>
          <div class="feat-desc">browser notification when an event fires</div>
        </div>
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Alert popups</span>
            <div class="feat-right"><label class="toggle"><input type="checkbox" id="ap-on" checked><span class="slider"></span></label></div>
          </div>
          <div class="feat-desc">every new game alert pops up in the top-left corner and stays there until you dismiss it</div>
        </div>
      </div>

      <!-- ── MISSIONS TAB ── -->
      <div class="tab-content" id="tab-missions">
        <div class="feature">
          <div class="feat-row">
            <span class="feat-name">Missions</span>
            <div class="feat-right">
              <button class="miss-refresh-btn" id="miss-refresh">&#8635; Refresh</button>
            </div>
          </div>
          <div class="feat-desc">start or fulfill missions</div>
        </div>
        <div id="miss-list"><div style="font-size:10px;color:#4a607a;padding:4px 2px">press refresh to load</div></div>
      </div>

    </div><!-- #body -->

    <div id="log-wrap">
      <div id="log-hdr">
        <span>log</span>
        <div style="display:flex;gap:8px">
          <button id="copy-log">copy</button>
          <button id="clear-log">clear</button>
        </div>
      </div>
      <div id="log"></div>
    </div>
  </div>`;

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
  const robTierSel = ref('rob-tier');
  let _robTiersPopulated = false;
  robTierSel.addEventListener('change', () => { _robTiersPopulated && (robTierSel._userPicked = true); });
  const robWeaponSel = ref('rob-weapon');
  let _robWeaponsPopulated = false;
  const vtftStat  = ref('vtft-stat'),  vtftTimer = ref('vtft-timer'),  vtftTog  = ref('vtft-tog');
  // Disposal mode for low-value stolen cars: 'sell' | 'repair-scrap' | 'keep'
  let vtftMode = 'sell';
  ref('vtft-disposal').querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      vtftMode = btn.dataset.mode;
      ref('vtft-disposal').querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('seg-active', b === btn));
    });
  });
  // When filter is ON (default): only dispose junk cars (< 750k, not van/Viper/Vinny).
  // When filter is OFF: apply the disposal mode to every stolen car.
  let vtftFilter = true;
  ref('vtft-filter').addEventListener('change', e => {
    vtftFilter = e.target.checked;
    ref('vtft-filter-label').textContent = vtftFilter
      ? 'filter on — only dispose junk'
      : 'filter off — dispose all stolen';
  });
  // Loot search mode label
  ref('loot-search-tog').addEventListener('change', e => {
    ref('loot-search-lbl').textContent = e.target.checked ? 'search mode: on' : 'search mode: off';
  });

  const exchStat  = ref('exch-stat'),  exchTimer = ref('exch-timer'),  exchTog  = ref('exch-tog');
  const auctStat  = ref('auct-stat'),  auctTimer = ref('auct-timer'),  auctTog  = ref('auct-tog');
  const auctPeriod = ref('auct-period'), auctRepeat = ref('auct-repeat'), auctPreview = ref('auct-preview');
  const crshStat = ref('crsh-stat'), crshTimer = ref('crsh-timer'), crshTog = ref('crsh-tog'), crshHeist = ref('crsh-heist'), crshPreview = ref('crsh-preview');
  const modsStat = ref('mods-stat'), modsTimer = ref('mods-timer'), modsTog = ref('mods-tog');
  const modsCap = ref('mods-cap'), modsKeep = ref('mods-keep'), modsPreview = ref('mods-preview');
  const takeStat = ref('take-stat'), takeTimer = ref('take-timer'), takeTog = ref('take-tog'), takeProp = ref('take-prop');
  const roulStat  = ref('roul-stat'),  roulTimer = ref('roul-timer'),  roulTog  = ref('roul-tog');
  const slotStat  = ref('slot-stat'),  slotTimer = ref('slot-timer'),  slotTog  = ref('slot-tog');
  const missList  = ref('miss-list');
  const syncStat  = ref('sync-stat'),  syncTog  = ref('sync-tog'),  syncUrl = ref('sync-url');
  const gtrkStat  = ref('gtrk-stat'),  gtrkTimer = ref('gtrk-timer'),  gtrkTog  = ref('gtrk-tog');
  const gtrkImg = ref('gtrk-img'), gtrkFam = ref('gtrk-fam'), gtrkPrev = ref('gtrk-prev'), gtrkPrevImg = ref('gtrk-prev-img');
  const gtrkBanner = ref('gtrk-banner'), gtrkBannerBtn = ref('gtrk-banner-btn');

  // ── Garage Viewer ──────────────────────────────────────────────────────────
  let _gviewVehicles = [];
  function renderGview() {
    const list = ref('gview-list');
    const q = (ref('gview-search')?.value ?? '').trim().toLowerCase();
    const filtered = q ? _gviewVehicles.filter(v => v.name.toLowerCase().includes(q)) : _gviewVehicles;
    if (!filtered.length) {
      list.innerHTML = '<div style="font-size:10px;color:#4a607a;padding:2px">' + (q ? 'no match' : 'garage is empty') + '</div>';
      return;
    }
    const counts = {};
    for (const v of filtered) counts[v.name] = (counts[v.name] ?? 0) + 1;
    list.innerHTML = Object.entries(counts)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, n]) =>
        `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-family:var(--mono);color:#cdd9e5;padding:2px 5px;background:#060b14;border-radius:3px;">` +
        `<span>${esc(name)}</span>` +
        (n > 1 ? `<span style="color:#4a8fc8;font-weight:600">×${n}</span>` : '') +
        `</div>`)
      .join('');
  }
  ref('gview-search').addEventListener('input', renderGview);
  ref('gview-refresh').addEventListener('click', async () => {
    const btn  = ref('gview-refresh');
    const list = ref('gview-list');
    btn.disabled = true; btn.textContent = '⟳ Loading…';
    list.innerHTML = '<div style="font-size:10px;color:#4a607a;padding:2px">loading…</div>';
    const r = await GET('garage');
    btn.disabled = false; btn.textContent = '⟳ Refresh';
    if (r.type === 'error') {
      list.innerHTML = `<div style="font-size:10px;color:#c84a4a;padding:2px">ERR: ${esc(r.context?.message ?? 'failed')}</div>`;
      return;
    }
    _gviewVehicles = (r.payload?.vehicles ?? r.payload ?? []).map(v => ({
      name: (v.name ?? v.vehicle_name ?? v.model ?? '(unknown)').trim(),
      value: v.value ?? v.price ?? 0,
    }));
    log(`Garage Viewer: ${_gviewVehicles.length} vehicle(s) loaded`, 'info');
    renderGview();
  });

  shadow.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      shadow.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      shadow.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      ref('tab-' + btn.dataset.tab).classList.add('active');
    });
  });

  ref('clear-log').onclick = () => { logEl.innerHTML = ''; };
  ref('copy-log').onclick  = () => {
    const text = [...logEl.querySelectorAll('.ll')].map(el => el.textContent).join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const btn = ref('copy-log');
      btn.textContent = 'copied!'; btn.style.color = '#4caf6e';
      setTimeout(() => { btn.textContent = 'copy'; btn.style.color = ''; }, 1500);
    });
  };
  ref('btn-close').onclick = () => teardown();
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

  // Track active countdown per element so starting a new one always cancels the old one.
  const _cdCleanups = new WeakMap();
  const _cdEnds     = new WeakMap(); // tracks end timestamp for lowest-timer-wins logic
  const _cdEndById = new Map(); // timer element id -> end timestamp; saved with the settings so waits survive a reload
  function startCountdown(timerEl, ms) {
    const now = Date.now();
    const newEnd = now + ms;
    // Lowest-timer-wins: if there is already a shorter countdown running, keep it
    const existingEnd = _cdEnds.get(timerEl);
    if (existingEnd && existingEnd > now && existingEnd < newEnd) {
      return _cdCleanups.get(timerEl) ?? (() => {});
    }

    // Cancel any existing countdown and start the new (shorter) one
    const prev = _cdCleanups.get(timerEl);
    if (prev) prev();

    const end = newEnd;
    timerEl.classList.add('active');
    function fmt(remaining) {
      const s = Math.max(0, Math.ceil(remaining / 1000));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = String(s % 60).padStart(2, '0');
      if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${sec}`;
      return `${m}:${sec}`;
    }
    timerEl.textContent = fmt(ms);
    const iv = setIv(() => {
      const left = end - Date.now();
      timerEl.textContent = fmt(left);
      if (left <= 0) { clearInterval(iv); timerEl.classList.remove('active'); timerEl.textContent = ''; _cdCleanups.delete(timerEl); _cdEnds.delete(timerEl); _cdEndById.delete(timerEl.id); }
    }, 500);
    const cancel = () => { clearInterval(iv); timerEl.classList.remove('active'); timerEl.textContent = ''; _cdCleanups.delete(timerEl); _cdEnds.delete(timerEl); _cdEndById.delete(timerEl.id); };
    _cdCleanups.set(timerEl, cancel);
    _cdEnds.set(timerEl, end); if (timerEl.id) _cdEndById.set(timerEl.id, end);
    return cancel;
  }

  let _acctBufCleanup = null;
  function showAccountBuffer(ms) {
    if (_acctBufCleanup) { _acctBufCleanup(); _acctBufCleanup = null; }
    const bar = ref('acct-buf');
    const cdEl = ref('acct-buf-cd');
    bar.classList.add('visible');
    const end = Date.now() + ms;
    function fmtBuf(rem) {
      const s = Math.max(0, Math.ceil(rem / 1000));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      return m > 0 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${s}s`;
    }
    cdEl.textContent = fmtBuf(ms);
    const iv = setIv(() => {
      const left = end - Date.now();
      cdEl.textContent = fmtBuf(left);
      if (left <= 0) { clearInterval(iv); bar.classList.remove('visible'); cdEl.textContent = ''; _acctBufCleanup = null; }
    }, 500);
    _acctBufCleanup = () => { clearInterval(iv); bar.classList.remove('visible'); cdEl.textContent = ''; };
  }

  ref('btn-pause').onclick = () => {
    paused = !paused;
    const btn = ref('btn-pause');
    btn.innerHTML = paused ? '<span class="ico-play"></span>' : '<span class="ico-pause"></span>';
    btn.classList.toggle('paused', paused);
    log(paused ? '\u23f8 Paused — toggles preserved, no server calls until resumed' : '\u25b6 Resumed', 'warn');
  };

  let drag = false, ox = 0, oy = 0;
  titlebar.addEventListener('mousedown', e => {
    drag = true;
    const r = host.getBoundingClientRect();
    ox = e.clientX - r.left; oy = e.clientY - r.top;
  });
  docOn('mousemove', e => {
    if (!drag) return;
    host.style.right = 'auto';
    host.style.left  = (e.clientX - ox) + 'px';
    host.style.top   = Math.max(0, e.clientY - oy) + 'px';  // clamp to top of viewport
  });
  docOn('mouseup', () => { drag = false; });
  docOn('keydown', e => {
    const t = e.composedPath()[0];
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t?.isContentEditable) return; // don't hijack typing
    if (e.key === '`') host.style.display = host.style.display === 'none' ? '' : 'none';
  });

  const stop = {
    safe: false, hors: false, crim: false, bull: false, bomb: false,
    exto: false, poli: false, depo: false, scra: false,
    pris: false, frau: false, loot: false, rob: false,
    vtft: false, exch: false, roul: false, slot: false, auct: false, mods: false, take: false, crsh: false,
  };
  let paused = false;
  const _running = {}; // per-module: true while its run*() promise is still alive

  function teardown() {
    if (_dead) return;
    _dead = true;
    Object.keys(stop).forEach(k => { stop[k] = true; });
    _intervals.forEach(id => clearInterval(id)); _intervals.clear();
    _sleepers.forEach(s => clearTimeout(s.t)); _sleepers.clear();
    _docListeners.forEach(([t, f]) => document.removeEventListener(t, f)); _docListeners.length = 0;
    try { if (_syncWs) _syncWs.close(); } catch (e) { /* ignore */ }
    try { if (_restoreFetch) _restoreFetch(); } catch (e) { /* ignore */ }
    if (_acctBufCleanup) { try { _acctBufCleanup(); } catch (e) { /* ignore */ } }
    if (_chatVehCleanup) { try { _chatVehCleanup(); } catch (e) { /* ignore */ } }
    if (_alertPopupsCleanup) { try { _alertPopupsCleanup(); } catch (e) { /* ignore */ } }
    try { advTeardown(); } catch (e) { /* ignore */ }
    document.getElementById('gn-bw-site-style')?.remove();
    document.getElementById('gn-hide-logo-style')?.remove();
    document.getElementById('gn-mention-ac')?.remove();
    document.getElementById('gn-gif-pool-pop')?.remove();
    document.querySelectorAll('.gn-gif-btn').forEach(b => b.remove());
    host.remove();
    if (window.__gnModTeardown === teardown) window.__gnModTeardown = null;
    console.info('GN Mod: stopped and removed.');
  }
  window.__gnModTeardown = teardown;
  window.__gnModStartedAt = Number(host.dataset.startedAt) || Date.now();

  // ── Client-side black site background & logo removal ─────────────────────────
  const _logoStyle = document.createElement('style');
  _logoStyle.id = 'gn-hide-logo-style';
  _logoStyle.textContent = 'img.logo, .logo, img[src*="logo"] { display: none !important; }';
  document.head.appendChild(_logoStyle);

  const bwBgTog = ref('bw-bg-tog');
  const _bwStyle = document.createElement('style');
  _bwStyle.id = 'gn-bw-site-style';
  _bwStyle.textContent = [
    '.game-container, .actionbar, .no-focus-character { background-color: #000 !important; background-blend-mode: luminosity !important; }',
    '.desktop-menu--root { background: #262626 !important; background-image: none !important; }',
  ].join('\n');
  function applyBwBg() {
    if (bwBgTog?.checked) {
      if (!_bwStyle.parentNode) document.head.appendChild(_bwStyle);
    } else {
      _bwStyle.remove();
    }
  }
  bwBgTog?.addEventListener('change', applyBwBg);
  applyBwBg();

  // ── @mention autocomplete (online gangsters) ────────────────────────────────
  // <mention-ac-pure>
  function findMentionQuery(text, cursorPos) {
    if (typeof text !== 'string' || cursorPos == null) return null;
    const before = text.slice(0, cursorPos);
    const m = before.match(/(^|\s)@([a-z0-9_.-]*)$/i);
    if (!m) return null;
    return { start: before.length - m[2].length - 1, end: cursorPos, query: m[2] };
  }

  function filterOnlineMentions(names, query, limit = 8) {
    const q = String(query || '').toLowerCase();
    const list = (names ?? []).filter(Boolean);
    if (!q) return list.slice(0, limit);
    const starts = [], contains = [];
    for (const n of list) {
      const nl = n.toLowerCase();
      if (nl.startsWith(q)) starts.push(n);
      else if (nl.includes(q)) contains.push(n);
    }
    return [...starts, ...contains].slice(0, limit);
  }

  function applyMentionCompletion(text, match, username) {
    const before = text.slice(0, match.start);
    const after = text.slice(match.end);
    const insert = `@${username}` + (after.startsWith(' ') ? '' : ' ');
    return { value: before + insert + after, cursor: before.length + insert.length };
  }
  // </mention-ac-pure>

  let _onlineUsers = [];
  let _onlineFetchedAt = 0;
  let _onlineBusy = false;
  async function refreshOnlineUsers(force = false) {
    if (_dead || _onlineBusy) return;
    if (!force && Date.now() - _onlineFetchedAt < 45_000 && _onlineUsers.length) return;
    _onlineBusy = true;
    try {
      const r = await GET('characters?round_id=current&active_now=true&dead=false');
      if (r.type !== 'error' && Array.isArray(r.payload)) {
        _onlineUsers = [...new Set(r.payload.map(c => c?.username).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        _onlineFetchedAt = Date.now();
      }
    } finally { _onlineBusy = false; }
  }
  setIv(() => refreshOnlineUsers(), 60_000);
  refreshOnlineUsers();

  const _acBox = document.createElement('div');
  _acBox.id = 'gn-mention-ac';
  _acBox.style.cssText = 'position:fixed;z-index:2147483646;display:none;min-width:170px;max-width:260px;max-height:200px;overflow-y:auto;background:rgba(16,16,18,0.96);border:1px solid rgba(255,255,255,0.16);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.6);padding:4px;font-family:inherit;font-size:12px;color:#eee;';
  document.body.appendChild(_acBox);

  let _acTarget = null, _acMatch = null, _acItems = [], _acIdx = 0;
  function hideMentionAc() { _acBox.style.display = 'none'; _acTarget = null; _acMatch = null; _acItems = []; }
  function renderMentionAc() {
    if (!_acItems.length || !_acTarget) { hideMentionAc(); return; }
    _acBox.innerHTML = '';
    _acItems.forEach((name, i) => {
      const row = document.createElement('div');
      row.textContent = '@' + name;
      row.style.cssText = 'padding:5px 8px;border-radius:5px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
        (i === _acIdx ? 'background:rgba(255,255,255,0.16);color:#fff;font-weight:600;' : 'color:#ccc;');
      row.addEventListener('mousedown', e => {
        e.preventDefault();
        commitMentionAc(name);
      });
      _acBox.appendChild(row);
    });
    const rect = _acTarget.getBoundingClientRect();
    _acBox.style.left = Math.max(6, Math.min(window.innerWidth - 220, rect.left)) + 'px';
    const above = rect.top > 220;
    _acBox.style.top = above ? 'auto' : (rect.bottom + 4) + 'px';
    _acBox.style.bottom = above ? (window.innerHeight - rect.top + 4) + 'px' : 'auto';
    _acBox.style.display = 'block';
  }
  function commitMentionAc(name) {
    if (!_acTarget || !_acMatch || !name) return;
    const res = applyMentionCompletion(_acTarget.value, _acMatch, name);
    _acTarget.value = res.value;
    _acTarget.setSelectionRange(res.cursor, res.cursor);
    _acTarget.dispatchEvent(new Event('input', { bubbles: true }));
    hideMentionAc();
  }
  function isMentionInput(el) {
    if (!el || el.closest?.('#gn-mod-host')) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return t === 'text' || t === 'search' || t === '';
    }
    return false;
  }
  document.addEventListener('input', e => {
    const el = e.target;
    if (!isMentionInput(el)) return;
    const match = findMentionQuery(el.value, el.selectionStart);
    if (!match) { hideMentionAc(); return; }
    refreshOnlineUsers();
    const items = filterOnlineMentions(_onlineUsers, match.query);
    if (!items.length) { hideMentionAc(); return; }
    _acTarget = el; _acMatch = match; _acItems = items; _acIdx = 0;
    renderMentionAc();
  }, true);
  document.addEventListener('keydown', e => {
    if (_acBox.style.display === 'none' || !_acItems.length) return;
    if (e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation();
      commitMentionAc(_acItems[_acIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault(); _acIdx = (_acIdx + 1) % _acItems.length; renderMentionAc();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); _acIdx = (_acIdx - 1 + _acItems.length) % _acItems.length; renderMentionAc();
    } else if (e.key === 'Escape') {
      hideMentionAc();
    }
  }, true);
  ref('gtrk-qt')?.addEventListener('click', openQuickTradePop);
  document.addEventListener('click', e => {
    if (e.target !== _acTarget && !_acBox.contains(e.target)) hideMentionAc();
  }, true);

  // ── Click chat timestamp to @mention sender ─────────────────────────────────
  if (!document.getElementById('gn-ts-mention-css')) {
    const tsStyle = document.createElement('style');
    tsStyle.id = 'gn-ts-mention-css';
    tsStyle.textContent = '.gn-ts-link { color: #60a5fa !important; cursor: pointer !important; }';
    document.head.appendChild(tsStyle);
  }
  function tagChatTimestamps() {
    if (_dead) return;
    document.querySelectorAll('.chat, .conversation, .messages, .desktop-chat, [class*="chat"], [class*="message"], [class*="conversation"]').forEach(box => {
      if (box.closest('#gn-mod-host')) return;
      box.querySelectorAll('span, small, time, a').forEach(el => {
        if (el.classList.contains('gn-ts-link') || el.children.length > 0) return;
        const txt = (el.textContent || '').trim();
        if (/^\d{1,2}:\d{2}(:\d{2})?(\s*(AM|PM))?$/i.test(txt)) el.classList.add('gn-ts-link');
      });
    });
  }
  setIv(tagChatTimestamps, 1500);
  tagChatTimestamps();
  ref('gtrk-qt')?.addEventListener('click', openQuickTradePop);
  document.addEventListener('click', e => {
    if (_dead) return;
    const t = e.target?.nodeType === 1 ? e.target : e.target?.parentElement;
    if (!t || t.closest('#gn-mod-host')) return;
    const chatScope = t.closest('.chat, .conversation, .messages, .desktop-chat, [class*="chat"], [class*="message"], [class*="conversation"]');
    if (!chatScope) return;
    const tsEl = t.closest('time, [class*="time" i], span, small, a, div');
    if (!tsEl) return;
    const tsText = (tsEl.textContent || '').trim();
    if (!/^\d{1,2}:\d{2}(:\d{2})?(\s*(AM|PM))?$/i.test(tsText) && !tsEl.matches('time, [class*="time" i]')) return;
    const msgRow = tsEl.parentElement?.closest('[class*="message" i], [class*="msg" i], li, .row, .item') || tsEl.parentElement;
    if (!msgRow) return;
    let user = '';
    const charLink = msgRow.querySelector('a[href*="/character/"]');
    if (charLink) {
      user = (charLink.textContent || '').trim();
    } else {
      const nameEl = msgRow.querySelector('[class*="user" i], [class*="author" i], [class*="sender" i], [class*="name" i], strong, b');
      if (nameEl && nameEl !== tsEl && !nameEl.contains(tsEl)) {
        user = (nameEl.textContent || '').trim().replace(/:$/, '');
      }
    }
    if (!user || user.length > 40) return;
    const input = chatScope.querySelector('input[type="text"], input:not([type]), textarea')
      || document.querySelector('.desktop-chat input, .chat input, .conversation textarea, .conversation input, input[placeholder*="message" i], input[placeholder*="chat" i]');
    if (!input) return;
    e.preventDefault();
    const mention = '@' + user + ' ';
    const cur = input.value || '';
    input.value = cur ? (cur.endsWith(' ') ? cur + mention : cur + ' ' + mention) : mention;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const form = input.closest('form');
    if (form) {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.querySelector('button[type="submit"], button:not([type])')?.click();
    } else {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
  }, true);

  // ── Quick Trade Popup (click profile garage image → pick car + user) ─────
  let _qtPop = null;
  function closeQuickTradePop() {
    if (_qtPop) { _qtPop.remove(); _qtPop = null; }
  }
  async function openQuickTradePop() {
    closeQuickTradePop();
    refreshOnlineUsers();
    const pop = document.createElement('div');
    pop.id = 'gn-quick-trade-pop';
    pop.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;width:320px;max-width:92vw;background:#141418;color:#eee;border:1px solid rgba(255,255,255,0.2);border-radius:10px;padding:12px;box-shadow:0 12px 36px rgba(0,0,0,0.7);font:12px/1.4 system-ui,sans-serif;';
    pop.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-weight:700;"><span>Quick Trade Car</span><button type="button" id="gn-qt-close" style="background:none;border:none;color:#aaa;font-size:16px;cursor:pointer;padding:0 4px;">✕</button></div>'
      + '<input id="gn-qt-user" type="text" placeholder="Target username..." autocomplete="off" style="width:100%;box-sizing:border-box;background:#1e1e24;color:#eee;border:1px solid rgba(255,255,255,0.18);border-radius:6px;padding:6px 8px;margin-bottom:6px;font-size:12px;outline:none;">'
      + '<div id="gn-qt-user-ac" style="display:none;max-height:110px;overflow-y:auto;background:#1b1b20;border:1px solid rgba(255,255,255,0.15);border-radius:6px;margin-bottom:6px;"></div>'
      + '<input id="gn-qt-search" type="text" placeholder="Filter your cars..." style="width:100%;box-sizing:border-box;background:#1e1e24;color:#eee;border:1px solid rgba(255,255,255,0.18);border-radius:6px;padding:6px 8px;margin-bottom:6px;font-size:12px;outline:none;">'
      + '<div id="gn-qt-cars" style="max-height:180px;overflow-y:auto;border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:4px;margin-bottom:8px;background:#0f0f13;">Loading garage...</div>'
      + '<button id="gn-qt-go" type="button" disabled style="width:100%;padding:7px;background:#2563eb;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer;opacity:0.5;">Open Trade & Add Car</button>';
    document.body.appendChild(pop);
    _qtPop = pop;

    const closeBtn = pop.querySelector('#gn-qt-close');
    const userIn = pop.querySelector('#gn-qt-user');
    const userAc = pop.querySelector('#gn-qt-user-ac');
    const searchIn = pop.querySelector('#gn-qt-search');
    const carsBox = pop.querySelector('#gn-qt-cars');
    const goBtn = pop.querySelector('#gn-qt-go');
    let selectedCar = null;
    let cars = [];

    closeBtn.onclick = closeQuickTradePop;
    const updateGo = () => {
      const ok = !!(userIn.value.trim() && selectedCar);
      goBtn.disabled = !ok;
      goBtn.style.opacity = ok ? '1' : '0.5';
    };

    userIn.addEventListener('input', () => {
      updateGo();
      const q = userIn.value.trim().toLowerCase();
      if (!q) { userAc.style.display = 'none'; return; }
      const matches = (_onlineUsers || []).filter(u => u.toLowerCase().includes(q)).slice(0, 8);
      if (!matches.length) { userAc.style.display = 'none'; return; }
      userAc.innerHTML = '';
      matches.forEach(u => {
        const row = document.createElement('div');
        row.textContent = u;
        row.style.cssText = 'padding:5px 8px;cursor:pointer;font-size:12px;';
        row.onmouseenter = () => row.style.background = '#2a2a32';
        row.onmouseleave = () => row.style.background = 'none';
        row.onclick = () => { userIn.value = u; userAc.style.display = 'none'; updateGo(); };
        userAc.appendChild(row);
      });
      userAc.style.display = 'block';
    });

    function renderCars() {
      const q = searchIn.value.trim().toLowerCase();
      const list = q ? cars.filter(c => (c.name || '').toLowerCase().includes(q)) : cars;
      carsBox.innerHTML = '';
      if (!list.length) { carsBox.textContent = 'No matching cars'; return; }
      list.slice(0, 80).forEach(c => {
        const row = document.createElement('div');
        const active = selectedCar && selectedCar.id === c.id;
        row.textContent = `${c.name} ($${Number(c.value || 0).toLocaleString()}, ${c.damage ?? 0}% dmg)`;
        row.style.cssText = `padding:5px 7px;border-radius:4px;cursor:pointer;font-size:11px;${active ? 'background:#2563eb;color:#fff;' : ''}`;
        row.onclick = () => { selectedCar = c; renderCars(); updateGo(); };
        carsBox.appendChild(row);
      });
    }
    searchIn.addEventListener('input', renderCars);

    goBtn.onclick = async () => {
      const username = userIn.value.trim();
      if (!username || !selectedCar) return;
      goBtn.disabled = true;
      goBtn.textContent = 'Opening trade...';
      try {
        const tRes = await apiRequest('POST', 'trade', { username });
        const tradeId = tRes?.payload?.id;
        if (!tradeId) throw new Error(tRes?.context?.message || 'Failed to create trade');
        goBtn.textContent = 'Adding car...';
        await apiRequest('POST', `trade/${tradeId}/assets`, { type: 'vehicle', vehicle_id: selectedCar.id });
        log(`Quick Trade: opened #${tradeId} with ${username} + ${selectedCar.name}`, 'ok');
        closeQuickTradePop();
        location.hash = `#/main/trade/${tradeId}`;
      } catch (err) {
        log('Quick Trade failed: ' + (err?.message || err), 'err');
        goBtn.textContent = 'Open Trade & Add Car';
        updateGo();
      }
    };

    try {
      const gRes = await apiRequest('GET', 'garage');
      cars = (gRes?.payload || gRes?.vehicles || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      renderCars();
    } catch (err) {
      carsBox.textContent = 'Failed to load garage: ' + (err?.message || err);
    }
  }

  ref('gtrk-qt')?.addEventListener('click', openQuickTradePop);
  document.addEventListener('click', e => {
    if (_dead) return;
    if (!location.hash.includes('/character/')) return;
    const img = e.target?.closest?.('img');
    if (!img || img.closest('#gn-mod-host') || img.closest('#gn-quick-trade-pop')) return;
    if (!img.closest('.page-content')) return;
    if (!String(img.src || '').includes('imagedelivery.net')) return;
    e.preventDefault();
    e.stopPropagation();
    openQuickTradePop();
  }, true);

  // ── Chat car colours ────────────────────────────────────────────────────────
  // Colours car names in chat (local / global / trade / family) by whether that car is CURRENTLY in your garage -
  // one colour for "you own it", one for "you don't" - so a car someone's trading or bragging about stands out
  // differently from one you're hunting for. Only PAINTS the text (CSS Custom Highlight API); chat itself is untouched.
  //
  // The known-name list comes from vehicletheft/log, which lists every car model the game has ever offered as a theft
  // target: names only, kept in their own storage key (see cvCatalog below). Cars your garage holds that are missing
  // from it, plus anything you add by hand (e.g. a Veneno), are kept as "extras" in the editable list.
  let _chatVehCleanup = null;
  const CV_KEY = 'gn-chat-veh-rules';
  const cvOn = ref('cveh-on'), cvName = ref('cveh-name'), cvAdd = ref('cveh-add'), cvList = ref('cveh-list');
  const cvColorOwned = ref('cveh-color-owned'), cvColorNotOwned = ref('cveh-color-notowned');
  const cvInfo = ref('cveh-info'), cvExtraN = ref('cveh-extra-n'), cvRefreshBtn = ref('cveh-refresh');
  let cvNamesKnown = [];
  const cvColors = { owned: '#2ecc71', notOwned: '#e74c3c' };
  try {
    const raw = JSON.parse(localStorage.getItem(CV_KEY) || 'null');
    if (raw && Array.isArray(raw.names)) {                           // current format: { names, colors }
      cvNamesKnown = raw.names;
      if (raw.colors?.owned) cvColors.owned = raw.colors.owned;
      if (raw.colors?.notOwned) cvColors.notOwned = raw.colors.notOwned;
    } else if (Array.isArray(raw)) {                                 // older format: [{ name, color }] - keep just the names
      cvNamesKnown = raw.map(r => r && r.name).filter(Boolean);
    }
  } catch (e) { /* ignore */ }
  if (!cvNamesKnown.length) cvNamesKnown = ['dodge viper', 'veneno'];   // first run: the two examples
  cvNamesKnown = [...new Set(cvNamesKnown.map(n => String(n ?? '').trim().replace(/\s+/g, ' ')).filter(n => n.length >= 2))].slice(0, 300);
  cvColorOwned.value = cvColors.owned; cvColorNotOwned.value = cvColors.notOwned;
  const cvSave = () => { try { localStorage.setItem(CV_KEY, JSON.stringify({ v: 2, names: cvNamesKnown, colors: cvColors })); } catch (e) { /* storage blocked */ } };

  // Names-only catalogue of every car in the game, read from vehicletheft/log (every other field is dropped).
  // Kept apart from the list above: it is a few hundred names, refreshed rarely, and never listed in the panel.
  const CV_CAT_KEY = 'gn-chat-veh-catalog';
  const CV_CAT_MAX_AGE = 7 * 24 * 3600 * 1000;       // new cars are rare, so refetch about weekly
  let cvCatalog = [];                                // ['Carrington XTS', 'Chevrolet Avalanche', ...]
  let cvCatalogAt = 0;                               // when it was fetched (ms)
  try {
    const raw = JSON.parse(localStorage.getItem(CV_CAT_KEY) || 'null');
    if (raw && Array.isArray(raw.names)) { cvCatalog = raw.names.filter(n => typeof n === 'string' && n.trim()); cvCatalogAt = Number(raw.at) || 0; }
  } catch (e) { /* ignore */ }
  const cvCatalogSave = () => { try { localStorage.setItem(CV_CAT_KEY, JSON.stringify({ v: 1, at: cvCatalogAt, names: cvCatalog })); } catch (e) { /* storage blocked */ } };
  const cvNorm = n => String(n ?? '').trim().replace(/\s+/g, ' ');
  const cvKey = n => cvNorm(n).toLowerCase();
  let _cvMatcher = null, _cvCatSet = null;
  const cvInvalidate = () => { _cvMatcher = null; _cvCatSet = null; };   // call whenever any name list changes
  const cvInCatalog = n => (_cvCatSet || (_cvCatSet = new Set(cvCatalog.map(cvKey)))).has(cvKey(n));
  const cvAllNames = () => {                          // catalogue + your own extras, one entry per name
    const seen = new Map();
    for (const n of [...cvCatalog, ...cvNamesKnown]) { const k = cvKey(n); if (k.length >= 2 && !seen.has(k)) seen.set(k, cvNorm(n)); }
    return [...seen.values()];
  };

  const cvSupported = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const cvStyle = document.createElement('style');
  cvStyle.id = 'gn-chat-veh-style';
  document.head.appendChild(cvStyle);
  const cvHlNames = new Set();      // highlight names we registered, so we only ever remove our own

  // Current garage, refreshed on its own slow timer (independent of Garage Tracker/Viewer) so ownership
  // colouring works even with every other garage-reading feature switched off.
  let _cvOwned = new Set();         // lowercased vehicle names currently in the garage
  function cvOwns(name) { return _cvOwned.has(name.toLowerCase()); }
  function cvLearn(names) {        // garage names the catalogue doesn't have (yet) go into your own extras
    let added = false;
    for (const raw of names) {
      const n = cvNorm(raw);
      if (n.length < 2 || cvInCatalog(n)) continue;
      if (!cvNamesKnown.some(k => k.toLowerCase() === n.toLowerCase())) { cvNamesKnown.push(n); added = true; }
    }
    if (added) { cvNamesKnown = cvNamesKnown.slice(0, 300); cvInvalidate(); cvSave(); cvRender(); }
  }
  function cvUpdateOwnedFromVehicles(vehicles) {
    if (!cvOn.checked || _dead) return;
    const names = (vehicles ?? []).map(v => (v.name ?? v.vehicle_name ?? v.model ?? '').trim()).filter(Boolean);
    _cvOwned = new Set(names.map(n => n.toLowerCase()));
    cvLearn(names);
    cvApply();
  }
  async function cvRefreshGarage() {
    if (!cvOn.checked || _dead) return;
    const fetched = await fetchTrackerVehicles(gtrkFam.checked);
    if (fetched.error) return;                      // keep whatever we last knew; this poll is best-effort
    cvUpdateOwnedFromVehicles(fetched.vehicles);
  }
  setIv(cvRefreshGarage, 60_000);
  cvRefreshGarage();

  // vehicletheft/log lists every model the game has ever offered as a theft target, with stats we don't need.
  // Pull out just the names: the biggest list of objects that have a "name", wherever the payload keeps it.
  function cvExtractNames(payload) {
    const lists = [];
    const walk = (v, depth) => {
      if (Array.isArray(v)) { if (v.some(x => x && typeof x === 'object' && typeof x.name === 'string')) lists.push(v); return; }
      if (v && typeof v === 'object' && depth < 3) for (const x of Object.values(v)) walk(x, depth + 1);
    };
    walk(payload, 0);
    lists.sort((a, b) => b.length - a.length);
    const out = new Map();
    for (const v of lists[0] || []) {
      const n = cvNorm(v && v.name);
      if (n.length >= 2 && /[a-z]/i.test(n) && !out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);   // first spelling wins
    }
    return [...out.values()].sort((a, b) => a.localeCompare(b));
  }
  let _cvCatalogBusy = false, _cvCatalogErr = '';
  async function cvRefreshCatalog(force = false) {
    if (!cvOn.checked || _dead || _cvCatalogBusy) return;
    if (!force && cvCatalog.length && Date.now() - cvCatalogAt < CV_CAT_MAX_AGE) return;
    _cvCatalogBusy = true;
    try {
      const r = await GET('vehicletheft/log');
      const names = r.type === 'error' ? [] : cvExtractNames(r.payload);
      if (!names.length) { _cvCatalogErr = 'car list unavailable right now — will retry'; cvRender(); return; }
      _cvCatalogErr = '';
      cvCatalog = names; cvCatalogAt = Date.now(); cvCatalogSave();
      cvInvalidate();
      cvNamesKnown = cvNamesKnown.filter(n => !cvInCatalog(n));   // the catalogue now covers these; keep only true extras
      cvSave(); cvRender(); cvApply();
    } finally { _cvCatalogBusy = false; }
  }
  setIv(() => cvRefreshCatalog(), 10 * 60_000);   // does nothing while the list is fresh; retries after a failed fetch
  cvRefreshCatalog();

  // One name as a regex source: "dodge viper" matches "Dodge Viper", "dodge  viper" and "dodge vipers"; whole words only.
  function cvPattern(name) {
    const t = name.trim();
    const words = t.split(/\s+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!words.length) return null;
    return (/^\w/.test(t) ? '\\b' : '') + words.join('\\s+') + (/\w$/.test(t) ? '(?:s|es)?\\b' : '');
  }
  // Every name in ONE regex, longest first (so "dodge viper srt" wins over "dodge viper"): a single pass over each
  // piece of chat text however many names there are. byKey maps a matched text back to its stored name.
  function cvMatcher() {
    if (_cvMatcher) return _cvMatcher;
    const names = cvAllNames().sort((a, b) => b.length - a.length);
    const src = names.map(cvPattern).filter(Boolean);
    _cvMatcher = { re: src.length ? new RegExp(src.join('|'), 'gi') : null, byKey: new Map(names.map(n => [cvKey(n), n])) };
    return _cvMatcher;
  }
  function cvNameOf(matched, byKey) {          // case, spacing and a plural s/es can differ from the stored name
    const k = cvKey(matched);
    return byKey.get(k) ?? byKey.get(k.replace(/es$/, '')) ?? byKey.get(k.replace(/s$/, '')) ?? matched;
  }

  // Message text containers: public chat, and direct messages (a .message-group, also shown in the "Conversation" popup).
  const CV_BODY_SEL = '.chat--root .messages .message .body, .message-group .messages .message .body';
  function cvApply() {
    if (!cvSupported || _dead) return;
    for (const n of cvHlNames) CSS.highlights.delete(n);
    cvHlNames.clear();
    cvStyle.textContent = '';
    if (!cvOn.checked) return;

    const { re, byKey } = cvMatcher();
    if (!re) return;
    // Just two highlight groups (owned / not owned) - every known name only ever needs one of the two colours.
    const ownedRanges = [], notOwnedRanges = [];
    // only the message text, not the author name: .body is the message text container
    for (const body of document.querySelectorAll(CV_BODY_SEL)) {
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()); ) {
        const text = node.nodeValue;
        if (!text || text.length < 2) continue;
        re.lastIndex = 0;
        for (let m; (m = re.exec(text)); ) {
          if (!m[0].length) { re.lastIndex++; continue; }
          const r = new Range();
          r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length);
          (cvOwns(cvNameOf(m[0], byKey)) ? ownedRanges : notOwnedRanges).push(r);
        }
      }
    }
    let css = '';
    if (ownedRanges.length) {
      CSS.highlights.set('gn-veh-owned', new Highlight(...ownedRanges)); cvHlNames.add('gn-veh-owned');
      css += `::highlight(gn-veh-owned){color:${cvColors.owned};background-color:${cvColors.owned}33;}\n`;
    }
    if (notOwnedRanges.length) {
      CSS.highlights.set('gn-veh-notowned', new Highlight(...notOwnedRanges)); cvHlNames.add('gn-veh-notowned');
      css += `::highlight(gn-veh-notowned){color:${cvColors.notOwned};background-color:${cvColors.notOwned}33;}\n`;
    }
    cvStyle.textContent = css;
  }

  // Re-paint whenever something inside the chat changes (new message, switching room, ...).
  let cvTimer = null;
  const cvSchedule = () => { if (cvTimer || _dead) return; cvTimer = setTimeout(() => { cvTimer = null; cvApply(); }, 120); };
  const CV_ROOTS = '.chat--root, .message-group, .messages-root';
  const cvObs = new MutationObserver(muts => {
    for (const m of muts) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (el && el.closest && el.closest(CV_ROOTS)) { cvSchedule(); return; }
      for (const n of m.addedNodes) {      // a conversation being opened: its root is itself the new node
        if (n.nodeType === 1 && ((n.matches && n.matches(CV_ROOTS)) || (n.querySelector && n.querySelector('.message-group')))) { cvSchedule(); return; }
      }
    }
  });
  cvObs.observe(document.body, { childList: true, subtree: true, characterData: true });
  _chatVehCleanup = () => {
    cvObs.disconnect(); clearTimeout(cvTimer);
    if (cvSupported) for (const n of cvHlNames) CSS.highlights.delete(n);
    cvStyle.remove();
  };

  // The panel shows just the colour config and a one-line status. Names you added by hand (cars missing from the
  // game's own list) sit in a folded section; the full car list is never drawn.
  function cvAgo(ms) {
    const d = Math.floor((Date.now() - ms) / 86400000);
    return d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }
  function cvRender() {
    cvList.innerHTML = '';
    if (!cvSupported) {
      cvInfo.innerHTML = '<span style="color:#c0392b">this browser can\'t paint chat text (needs the CSS Custom Highlight API: Chrome/Edge 105+, Firefox 140+)</span>';
      return;
    }
    cvInfo.textContent = cvCatalog.length
      ? `${cvCatalog.length} cars known · list updated ${cvAgo(cvCatalogAt)}`
      : (_cvCatalogErr || 'loading the game\'s car list…');
    const extras = cvNamesKnown.map((name, i) => ({ name, i })).filter(x => !cvInCatalog(x.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    cvExtraN.textContent = String(extras.length);
    for (const { name, i } of extras) {
      const owned = cvOwns(name);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:4px';
      const nm = document.createElement('span');
      nm.textContent = name;
      nm.style.cssText = 'flex:1;min-width:0;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:' + (owned ? cvColors.owned : cvColors.notOwned);
      const del = document.createElement('button');
      del.className = 'miss-action-btn'; del.textContent = '×'; del.title = 'remove';
      del.addEventListener('click', () => { cvNamesKnown.splice(i, 1); cvInvalidate(); cvSave(); cvRender(); cvApply(); });
      row.append(nm, del);
      cvList.appendChild(row);
    }
  }

  function cvAddRule() {
    const name = cvName.value.trim().replace(/\s+/g, ' ');
    if (name.length < 2) return;
    if (!cvNamesKnown.some(n => n.toLowerCase() === name.toLowerCase())) cvNamesKnown.push(name);
    cvNamesKnown = cvNamesKnown.slice(0, 300);
    cvName.value = '';
    cvInvalidate(); cvSave(); cvRender(); cvApply();
  }
  cvAdd.addEventListener('click', cvAddRule);
  cvName.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); cvAddRule(); } });
  cvOn.addEventListener('change', () => { if (cvOn.checked) { cvRefreshGarage(); cvRefreshCatalog(); } else cvApply(); });
  cvColorOwned.addEventListener('input', () => { cvColors.owned = cvColorOwned.value; cvSave(); cvRender(); cvApply(); });
  cvColorNotOwned.addEventListener('input', () => { cvColors.notOwned = cvColorNotOwned.value; cvSave(); cvRender(); cvApply(); });
  cvRefreshBtn.addEventListener('click', () => { _cvCatalogErr = ''; cvInfo.textContent = 'loading the game\'s car list…'; cvRefreshCatalog(true); });
  cvRender();
  cvSchedule();
  let _inPrisonHold = false; // true while serving a prison sentence — freezes the request queue

  // Shared safe search bounds — written by runSafe(), read/written by the sync module
  const safeRange = { id: null, lo: 0, hi: 9999 };
  let _syncWs = null, _syncFails = 0;
  function syncBroadcast(msg) {
    if (_syncWs && _syncWs.readyState === WebSocket.OPEN) {
      try { _syncWs.send(JSON.stringify(msg)); } catch (e) {}
    }
  }

  // Read cash from the server's state (the same GET the game polls every 15 s) and deposit exactly
  // that — one valid request, no impossible-amount probe.
  async function doDeposit() {
    const st = await GET('state');
    if (st.type === 'error') {
      const msg = st.context?.message ?? '';
      const wait = parseWait(msg);
      if (wait !== null) return { cooldown: Math.max(wait, 2000) };
      if (isPrisonError(msg)) return 'prison';
      log('Deposit: could not read balance — ' + (msg || 'unknown error'), 'err');
      return 'err';
    }
    const raw = st.payload?.character?.money ?? st.state?.character?.money;
    const cash = Math.floor(Number(raw));
    if (!Number.isFinite(cash)) { log('Deposit: balance missing from state response', 'err'); return 'err'; }
    if (cash <= 0) return 'empty';
    log(`Balance $${cash.toLocaleString()} — depositing...`);
    let res = await POST('bank/deposit', { amount: cash });
    if (res.type === 'error') {
      const m2 = res.context?.message ?? '';
      const w2 = parseWait(m2);
      if (w2 !== null) return { cooldown: Math.max(w2, 2000) };
      if (isPrisonError(m2)) return 'prison';
      // Balance changed between the read and the deposit (e.g. money spent): retry once with the figure in the error.
      const nums = m2.match(/[\d,]+/g);
      const fixed = nums ? Number(nums[nums.length - 1].replace(/,/g, '')) : 0;
      if (isMoneyError(m2) && fixed > 0 && fixed < cash) {
        res = await POST('bank/deposit', { amount: fixed });
        if (res.type !== 'error') { log(`Deposited $${fixed.toLocaleString()}`, 'good'); return 'ok'; }
      }
      log('Deposit ERR: ' + (m2 || 'failed'), 'err');
      return 'err';
    }
    log(`Deposited $${Number(res.payload?.amount ?? cash).toLocaleString()}`, 'good');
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
        await waitOutPrison(depoStat, depoTimer);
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

  // safeRange is a shared object so the sync module can read/write bounds in real time.
  // lo/hi survive re-fetches for the same safe_id — server range expiry never widens our progress.
  async function runSafe() {
    log('Safe Cracker started', 'info');
    safeRange.id = null; safeRange.lo = 0; safeRange.hi = 9999;
    let n = 0, use70 = true;
    const nullGuesses = new Set(); // persists across cooldown re-fetches; cleared only on new safe

    while (!stop.safe) {
      log('Fetching safe...');
      const init = await GET('safe');
      if (init.type === 'error') {
        const initMsg = init.context?.message ?? '';
        if (isPrisonError(initMsg)) { await waitOutPrison(safeStat, safeTimer); continue; }
        log('ERR: ' + initMsg, 'err'); break;
      }

      const { safe_id, holding, range, last_attempts = [] } = init.payload;

      if (safe_id !== safeRange.id) {
        // New safe — reset search bounds from server range + history
        safeRange.id = safe_id;
        safeRange.lo = Number(range?.[0] ?? 0);
        safeRange.hi = Number(range?.[1] ?? 9999);
        nullGuesses.clear();
        for (const a of last_attempts) {
          const g = Number(a.guess);
          if (a.clue === 'up'   && g + 1 > safeRange.lo) safeRange.lo = g + 1;
          if (a.clue === 'down' && g - 1 < safeRange.hi) safeRange.hi = g - 1;
        }
        n = 0;
        use70 = true;
        syncBroadcast({ type: 'safe_range', safe_id, lo: safeRange.lo, hi: safeRange.hi });
        log(`New safe #${safe_id} | $${holding?.toLocaleString()} | range ${safeRange.lo}-${safeRange.hi}`, 'info');
      } else {
        // Same safe — only NARROW our bounds from server range, never widen
        if (range) { safeRange.lo = Math.max(safeRange.lo, Number(range[0])); safeRange.hi = Math.min(safeRange.hi, Number(range[1])); }
        log(`Same safe #${safe_id} | $${holding?.toLocaleString()} | keeping ${safeRange.lo}-${safeRange.hi}`, 'info');
      }

      while (safeRange.lo <= safeRange.hi && !stop.safe) {
        // In final ranges (≤500), use 70/30 split for a riskier but potentially faster finish.
        // use70 toggles to 50/50 on a null clue, then back to 70/30 — resets to 70/30 on any real clue.
        const rangeSize = safeRange.hi - safeRange.lo + 1;
        let guess;
        if (rangeSize <= 500) {
          guess = safeRange.lo + Math.floor((safeRange.hi - safeRange.lo) * (use70 ? 0.7 : 0.5));
          log(`  [${use70 ? '70/30' : '50/50'}] range=${rangeSize}`);
        } else {
          guess = Math.floor((safeRange.lo + safeRange.hi) / 2);
        }
        if (nullGuesses.has(guess)) {
          let found = false;
          for (let d = 1; d <= safeRange.hi - safeRange.lo; d++) {
            if (guess - d >= safeRange.lo && !nullGuesses.has(guess - d)) { guess = guess - d; found = true; break; }
            if (guess + d <= safeRange.hi && !nullGuesses.has(guess + d)) { guess = guess + d; found = true; break; }
          }
          if (!found) { log('All guesses in range gave null clue — re-fetching safe', 'warn'); break; }
        }
        await preflight('safe', safeStat, safeTimer, 'safe'); if (stop.safe) break;
        n++;
        log(`[${n}] -> ${guess}`);
        const res = await POST('safe', { safe_id, guess: String(guess).padStart(4, '0') });

        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          if (res.context?.code === 'safe_cracked') { log('Someone cracked it — fetching next safe', 'warn'); safeRange.id = null; break; }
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
          if (isPrisonError(msg)) { await waitOutPrison(safeStat, safeTimer); n--; continue; }
          if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(safeStat, 'WAITING'); const cancel = startCountdown(safeTimer, 10000); await sleep(10000); cancel(); setStat(safeStat, 'RUNNING'); continue; }
          log('ERR: ' + msg, 'err'); safeTog.checked = false; setStat(safeStat, 'ERROR'); return;
        }

        const att = res.payload?.attempt ?? {};
        const rng = res.payload?.range;
        // Only let the server range NARROW our bounds
        if (rng) { safeRange.lo = Math.max(safeRange.lo, rng[0]); safeRange.hi = Math.min(safeRange.hi, rng[1]); }

        if (att.success) {
          log(`CRACKED! ${guess} | $${holding?.toLocaleString()}`, 'good');
          safeRange.id = null; // force fresh start for next safe
          syncBroadcast({ type: 'safe_range', safe_id, lo: safeRange.lo, hi: safeRange.hi });
          if (holding > 0) {
            const dRes = await POST('bank/deposit', { amount: holding });
            if (dRes.type === 'error') log(`Deposit failed: ${dRes.context?.message ?? 'unknown'}`, 'warn');
            else log(`Deposited $${holding?.toLocaleString()} to bank`, 'good');
          }
          break;
        }
        if (att.clue === 'up') {
          safeRange.lo = Math.max(safeRange.lo, guess + 1);
          syncBroadcast({ type: 'safe_range', safe_id, lo: safeRange.lo, hi: safeRange.hi });
          log(`  ^ higher (${safeRange.lo}-${safeRange.hi})`); use70 = true;
        } else if (att.clue === 'down') {
          safeRange.hi = Math.min(safeRange.hi, guess - 1);
          syncBroadcast({ type: 'safe_range', safe_id, lo: safeRange.lo, hi: safeRange.hi });
          log(`  v lower  (${safeRange.lo}-${safeRange.hi})`); use70 = true;
        } else {
          // clue:null, success:false — toggle 70↔50 so we go 70/30 → 50/50 → 70/30 on repeated nulls.
          // Any real directional clue resets back to 70/30.
          log(`No clue for ${guess} (raw: ${String(JSON.stringify(res.payload ?? {})).slice(0, 160)}) — noted, trying adjacent`, 'warn');
          nullGuesses.add(guess);
          use70 = !use70;
        }
        await sleep(400);
      }

      if (!stop.safe) await sleep(1000);
    }
    log('Safe Cracker stopped', 'info');
    setStat(safeStat, 'OFF');
  }

  async function runHorses() {
    log('Horse Auto-Bet started', 'info');
    const checked = new Set();

    // Winnings: remember every race we bet on. When one is complete and our horse finished 1st, bank the cash.
    // Kept in localStorage so races bet on before a reload are still settled the next time Horses runs.
    const _PEND_KEY = 'gn-hors-pending';
    let pending = {};
    try { pending = JSON.parse(localStorage.getItem(_PEND_KEY) || '{}') || {}; } catch (e) { pending = {}; }
    const savePending = () => { try { localStorage.setItem(_PEND_KEY, JSON.stringify(pending)); } catch (e) { /* storage unavailable */ } };
    function horsNoteBet(raceId, horse, amount) {
      const p = pending[raceId] ?? (pending[raceId] = { at: Date.now(), bets: [] });
      if (!p.bets.some(b => b.number === horse.number)) p.bets.push({ number: horse.number, name: horse.name, odds: horse.odds_decimal, amount });
      savePending();
    }
    let depositDue = false;
    async function horsBank() {
      for (let attempt = 0; attempt < 3 && !stop.hors && !_dead; attempt++) {
        const r = await doDeposit();
        if (r === 'ok') { depositDue = false; return; }
        // Empty wallet right after a win: the payout may land a moment after the race is marked complete, so look once more.
        if (r === 'empty') { if (attempt === 0) { await sleep(8000); continue; } depositDue = false; return; }
        if (r === 'prison') { await waitOutPrison(horsStat, horsTimer); continue; }
        if (r && r.cooldown) { await sleep(r.cooldown); continue; }
        await sleep(3000);
      }
    }
    async function horsSettle() {
      for (const id of Object.keys(pending)) {
        if (stop.hors || _dead) return;
        const info = pending[id];
        if (Date.now() - info.at > 6 * 3600 * 1000) { delete pending[id]; savePending(); continue; }
        const d = await GET(`horseracing/${id}`);
        if (d.type === 'error') {
          if (isPrisonError(d.context?.message ?? '')) await waitOutPrison(horsStat, horsTimer);
          continue;   // try again at the next check
        }
        const race = d.payload?.race;
        if (!race || race.state !== 'complete') continue;
        const winner = (race.horses ?? []).find(h => h.position === 1);
        const won = winner ? info.bets.find(b => b.number === winner.number) : null;
        delete pending[id]; savePending();
        if (won) {
          log(`Race #${id}: ${winner.name} won! (our $${Number(won.amount).toLocaleString()} bet) — banking the winnings`, 'good');
          depositDue = true;
        } else {
          log(`Race #${id}: ${winner?.name ?? 'unknown'} won — our bets lost`, 'info');
        }
      }
      if (depositDue && !stop.hors && !_dead) await horsBank();
    }
    // Sleeps like before, but looks at finished races every ~30s so winnings are banked promptly.
    async function horsWait(ms) {
      const end = Date.now() + ms;
      setStat(horsStat, 'WAITING');
      const cancel = startCountdown(horsTimer, ms);
      try {
        while (!stop.hors && !_dead && Date.now() < end) {
          await sleep(Math.min(30000, Math.max(500, end - Date.now())));
          if (Object.keys(pending).length || depositDue) await horsSettle();
        }
      } finally { cancel(); }
      if (!stop.hors && !_dead) setStat(horsStat, 'RUNNING');
    }
    await horsSettle();   // races we bet on before a reload
    while (!stop.hors) {
      const list = await GET('horseracing');
      if (list.type === 'error') {
        const listMsg = list.context?.message ?? '';
        if (isPrisonError(listMsg)) { await waitOutPrison(horsStat, horsTimer); continue; }
        log('ERR: ' + listMsg, 'err'); break;
      }
      const targets = (list.payload?.races?.items ?? []).filter(r => r.state === 'scheduled' && r.horse_count === 3 && !checked.has(r.id));
      if (!targets.length) {
        log('No new 3-horse races — retry in 10m');
        await horsWait(600000);
        continue;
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
          if (curBets[horse.number]) { log(`  Already bet on ${horse.name}`, 'warn'); horsNoteBet(race.id, horse, curBets[horse.number]?.amount ?? maxBet); continue; }
          const wRes = await POST('bank/withdraw', { amount: maxBet });
          if (wRes.type === 'error') { log(`  ERR (withdraw): ${wRes.context?.message ?? 'failed'}`, 'err'); continue; }
          log(`  Withdrew $${maxBet.toLocaleString()} for ${horse.name}`);
          const res = await POST(`horseracing/${race.id}/bet`, { asset: 'money', amount: maxBet, horse_number: horse.number });
          if (res.success) { log(`  OK: ${horse.name}`, 'good'); horsNoteBet(race.id, horse, maxBet); }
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
              if (r2.success) horsNoteBet(race.id, horse, maxBet);
            } else { log(`  ERR: ${msg}`, 'err'); }
          }
          await sleep(600);
        }
      }
      if (!stop.hors) await horsWait(600000);
    }
    log('Horse Auto-Bet stopped', 'info');
    setStat(horsStat, 'OFF');
  }

  // <small-crimes-pure>
  // If any unlocked crime is below 100%, pick the lowest (first) one below 100%; once all are 100%, pick the highest (last).
  function pickSmallCrime(tasks) {
    if (!Array.isArray(tasks)) return -1;
    let firstBelow100 = -1, last = -1;
    for (let i = 0; i < tasks.length; i++) {
      if (tasks[i]?.locked) continue;
      last = i;
      if (firstBelow100 === -1 && Number(tasks[i].chance) < 100) firstBelow100 = i;
    }
    return firstBelow100 !== -1 ? firstBelow100 : last;
  }
  // </small-crimes-pure>

  async function runCrimes() {
    log('Small Crimes started', 'info');
    while (!stop.crim) {
      await preflight('small', crimStat, crimTimer, 'crim'); if (stop.crim) break;
      const data = await GET('small');
      if (data.type === 'error') {
        const dataMsg = data.context?.message ?? '';
        if (isPrisonError(dataMsg)) { await waitOutPrison(crimStat, crimTimer); continue; }
        log('ERR: ' + dataMsg, 'err'); break;
      }
      const tasks = data.payload;
      if (!Array.isArray(tasks)) { log('ERR: unexpected /small response', 'err'); break; }
      const idx = pickSmallCrime(tasks);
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
          if (isPrisonError(msg)) { await waitOutPrison(crimStat, crimTimer); continue; }
          if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(crimStat, 'WAITING'); const cancel = startCountdown(crimTimer, 10000); await sleep(10000); cancel(); setStat(crimStat, 'RUNNING'); continue; }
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
        if (isPrisonError(bullMsg)) { await waitOutPrison(bullStat, bullTimer); continue; }
        if (isRetryableError(bullMsg)) { log('ERR: ' + bullMsg + ' — retry in 10s', 'warn'); setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 10000); await sleep(10000); cancel(); setStat(bullStat, 'RUNNING'); continue; }
        log('ERR: ' + (bullMsg || 'failed to load store'), 'err');
        bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
      }
      const { stock, price, max: lim } = info.payload?.purchase ?? {};
      if (stock == null || price == null) { log('ERR: unexpected bullet store response', 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return; }
      // bulks = how many "bulk purchase" charges the player owns (Credit Store item). The game reads it from
      // payload.purchase.bulks; the old code read payload.bulks (always undefined), so a bulk was never used.
      // Batch sizes come from the server too (purchase.max.standard / .bulk) instead of being hardcoded.
      const maxStd  = Number(lim?.standard) || 100;
      const maxBulk = Number(lim?.bulk) || 300;
      let bulksLeft = info.payload?.purchase?.bulks ?? info.payload?.bulks ?? 0;
      if (bulksLeft > 0) log(`Bulk purchases available: ${bulksLeft} - buying ${maxBulk} at a time`, 'info');
      if (stock <= 0) {
        const ms = msUntilNextHour();
        log(`Out of stock — restock in ${Math.ceil(ms / 1000)}s (poll checks every 30s)`, 'warn');
        setStat(bullStat, 'WAITING');
        const _bullTok = makeWakeToken();
        addWake('bull', _bullTok.wake);
        const cancel = startCountdown(bullTimer, ms);
        try { await sleepOrWake(ms, _bullTok); } finally { cancel(); removeWake('bull', _bullTok.wake); }
        setStat(bullStat, 'RUNNING'); continue;
      }
      let remaining = stock;
      let moneyRetries = 0;
      let _cashReady = 0; // cash already withdrawn for the pending batch
      const MONEY_RETRY_MAX = 2;
      const MONEY_RETRY_WAIT = 2 * 60 * 1000; // 2 min backoff if still broke after deposit
      while (remaining > 0 && !stop.bull) {
        // Spend a bulk charge only on a FULL bulk batch (the game's own UI avoids burning one on a partial buy);
        // otherwise buy the normal maximum.
        const useBulk  = bulksLeft > 0 && remaining >= maxBulk;
        const batchMax = useBulk ? maxBulk : maxStd;
        const buyQty   = Math.min(batchMax, remaining);
        const totalCost = buyQty * price;
        log(`Buying ${buyQty} of ${remaining.toLocaleString()} bullets @ $${price.toLocaleString()} = $${totalCost.toLocaleString()}`, 'info');
        const wRes = _cashReady >= totalCost ? { type: 'ok' } : await POST('bank/withdraw', { amount: totalCost });
        if (wRes.type === 'error') {
          const wMsg = wRes.context?.message ?? 'withdrawal failed';
          if (isPrisonError(wMsg)) { remaining = 0; await waitOutPrison(bullStat, bullTimer); break; }
          if (isMoneyError(wMsg)) {
            if (moneyRetries >= MONEY_RETRY_MAX) {
              log(`Still not enough funds after ${MONEY_RETRY_MAX} deposit attempts — waiting 2m`, 'warn');
              setStat(bullStat, 'WAITING');
              const cancel = startCountdown(bullTimer, MONEY_RETRY_WAIT); await sleep(MONEY_RETRY_WAIT); cancel();
              setStat(bullStat, 'RUNNING'); moneyRetries = 0; break;
            }
            log('Not enough cash — depositing to bank then retrying...', 'warn');
            await doDeposit(); moneyRetries++;
            continue; // retry this batch: withdraw → buy
          }
          if (isRetryableError(wMsg)) { log('ERR (withdraw): ' + wMsg + ' — retry in 10s', 'warn'); setStat(bullStat, 'WAITING'); const cancel = startCountdown(bullTimer, 10000); await sleep(10000); cancel(); setStat(bullStat, 'RUNNING'); continue; }
          log('ERR (withdraw): ' + wMsg, 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }
        moneyRetries = 0; // successful withdraw resets the counter
        if (_cashReady < totalCost) log(`Withdrew $${totalCost.toLocaleString()}`, 'good');
        _cashReady = totalCost;
        const bRes = await POST('bullets', { amount: buyQty });
        if (bRes.type === 'error' || bRes.success === false) {
          const msg = bRes.context?.message ?? bRes.error?.message ?? 'purchase failed';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(bullStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(bullTimer, ms); await sleep(ms); cancel();
            setStat(bullStat, 'RUNNING'); continue; // retry the purchase after the cooldown
          }
          if (bRes.context?.code === 'bullets_purchase_stock' || bRes.error?.code === 'bullets_purchase_stock') {
            log('Stock ran out mid-purchase — waiting for restock', 'warn'); remaining = 0; break;
          }
          if (isPrisonError(msg)) { remaining = 0; await waitOutPrison(bullStat, bullTimer); break; }
          if (isMoneyError(msg)) {
            if (moneyRetries >= MONEY_RETRY_MAX) {
              log(`Still not enough funds after ${MONEY_RETRY_MAX} deposit attempts — waiting 2m`, 'warn');
              setStat(bullStat, 'WAITING');
              const cancel = startCountdown(bullTimer, MONEY_RETRY_WAIT); await sleep(MONEY_RETRY_WAIT); cancel();
              setStat(bullStat, 'RUNNING'); moneyRetries = 0; break;
            }
            log('Not enough cash to buy bullets — depositing then retrying...', 'warn');
            await doDeposit(); moneyRetries++;
            continue; // retry: withdraw → buy
          }
          log('ERR (buy): ' + msg, 'err'); bullTog.checked = false; setStat(bullStat, 'ERROR'); return;
        }
        moneyRetries = 0;
        remaining = bRes.payload?.stock ?? 0;
        _cashReady = 0;
        // If a bulk-perk charge was consumed, reflect that locally so the next
        // iteration knows whether another 300-batch is still allowed.
        if (bRes.payload?.bulk_used) bulksLeft = Math.max(0, bulksLeft - 1);
        const batchLabel = buyQty > maxStd ? ` (bulk, ${bulksLeft} left)` : '';
        log(`Bought ${buyQty} bullets${batchLabel}! Store stock left: ${remaining.toLocaleString()}`, 'good');
        if (remaining > 0 && !stop.bull) {
          log('Waiting 60s before next purchase (rate limit)...', 'info');
          setStat(bullStat, 'WAITING');
          const cancel = startCountdown(bullTimer, 60000); await sleep(60000); cancel();
          setStat(bullStat, 'RUNNING');
        }
      }
      if (!stop.bull) {
        const ms = msUntilNextHour();
        log(`Next restock in ${Math.ceil(ms / 1000)}s (poll checks every 30s)`, 'info');
        setStat(bullStat, 'WAITING');
        const _bullTok2 = makeWakeToken();
        addWake('bull', _bullTok2.wake);
        const cancel = startCountdown(bullTimer, ms);
        try { await sleepOrWake(ms, _bullTok2); } finally { cancel(); removeWake('bull', _bullTok2.wake); }
        setStat(bullStat, 'RUNNING');
      }
    }
    log('Bullets Auto-Buy stopped', 'info');
    setStat(bullStat, 'OFF');
  }

  async function runExtortion() {
    log('Extortion started', 'info');
    while (!stop.exto) {
      await preflight('extortion', extoStat, extoTimer, 'exto'); if (stop.exto) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(extoStat, extoTimer); continue; }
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
        if (isPrisonError(msg)) { await waitOutPrison(extoStat, extoTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(extoStat, 'WAITING'); const cancel = startCountdown(extoTimer, 10000); await sleep(10000); cancel(); setStat(extoStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'unknown'), 'err'); extoTog.checked = false; setStat(extoStat, 'ERROR'); return;
      }
      await sleep(500);
    }
    log('Extortion stopped', 'info');
    setStat(extoStat, 'OFF');
  }

  async function runPoliceChase() {
    log('Police Chase started', 'info');
    while (!stop.poli) {
      await preflight('chase', poliStat, poliTimer, 'poli'); if (stop.poli) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(poliStat, poliTimer); continue; }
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
        if (isPrisonError(msg)) { await waitOutPrison(poliStat, poliTimer); continue; }
        if (isRetryableError(msg)) { log('ERR (complete): ' + msg + ' — retry in 10s', 'warn'); setStat(poliStat, 'WAITING'); const cancel = startCountdown(poliTimer, 10000); await sleep(10000); cancel(); setStat(poliStat, 'RUNNING'); continue; }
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

  // <bomb-pure>
  const WIRES = ['blue', 'red', 'yellow', 'green'];
  function wirePerms(arr) {
    if (arr.length <= 1) return [arr.slice()];
    return arr.flatMap((v, i) =>
      wirePerms([...arr.slice(0, i), ...arr.slice(i + 1)]).map(p => [v, ...p])
    );
  }
  const ORDINAL_IDX = { '1st':0,'first':0,'2nd':1,'second':1,'3rd':2,'third':2,'4th':3,'fourth':3,'last':3 };
  const ORD_RE = '(1st|2nd|3rd|4th|first|second|third|fourth|last)';
  function parseClues(clues) {
    const fns = [];
    const warn = msg => { if (typeof log === 'function') log(msg, 'warn'); };
    for (const raw of clues) {
      const c = raw.toLowerCase().trim().replace(/\.$/, '');
      let m;
      if      ((m = c.match(/the (\w+) wire must be cut immediately after the (\w+) wire/)))  { const [,a,b]=m; fns.push(p=>p.indexOf(a)===p.indexOf(b)+1); }
      else if ((m = c.match(/the (\w+) wire must be cut immediately before the (\w+) wire/))) { const [,a,b]=m; fns.push(p=>p.indexOf(b)===p.indexOf(a)+1); }
      else if ((m = c.match(/the (\w+) wire must be cut before the (\w+) wire/)))             { const [,a,b]=m; fns.push(p=>p.indexOf(a)<p.indexOf(b)); }
      else if ((m = c.match(/the (\w+) wire must be cut after the (\w+) wire/)))              { const [,a,b]=m; fns.push(p=>p.indexOf(a)>p.indexOf(b)); }
      else if ((m = c.match(new RegExp(`the (\\w+) wire (?:is (?:always|either)|must be cut) ${ORD_RE} or ${ORD_RE}$`)))) {
        const [,a,o1,o2]=m; const p1=ORDINAL_IDX[o1], p2=ORDINAL_IDX[o2];
        if (p1 !== undefined && p2 !== undefined) fns.push(p => p.indexOf(a) === p1 || p.indexOf(a) === p2);
        else warn(`Unrecognized ordinal: "${raw}"`);
      }
      else if ((m = c.match(new RegExp(`the (\\w+) wire (?:must be cut|is always) ${ORD_RE}$`)))) {
        const [,a,ord]=m; const pos=ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) === pos);
        else warn(`Unrecognized ordinal: "${raw}"`);
      }
      else if ((m = c.match(new RegExp(`the (\\w+) wire (?:must not be cut|is never|is not|isn't|cannot be|can't be) ${ORD_RE}$`)))) {
        const [,a,ord]=m; const pos=ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p.indexOf(a) !== pos);
        else warn(`Unrecognized ordinal: "${raw}"`);
      }
      else if ((m = c.match(new RegExp(`the ${ORD_RE} wire is (?:never|not) (\\w+)$`)))) {
        const [,ord,a]=m; const pos=ORDINAL_IDX[ord];
        if (pos !== undefined) fns.push(p => p[pos] !== a);
        else warn(`Unrecognized ordinal: "${raw}"`);
      }
      else { warn(`Unrecognized clue: "${raw}"`); }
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
  function pickNextBombWire(solutions, snipped) {
    const idx = snipped.length;
    const counts = new Map();
    for (const p of solutions) {
      const w = p[idx];
      if (w && !snipped.includes(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    let best = null, bestN = -1;
    for (const [w, n] of counts) {
      if (n > bestN) { best = w; bestN = n; }
    }
    return best ?? WIRES.find(w => !snipped.includes(w)) ?? null;
  }
  // </bomb-pure>
  async function bombCut(wire, snippedRef, cluesRef) {
    while (!stop.bomb) {
      await preflight('bomb', bombStat, bombTimer, 'bomb'); if (stop.bomb) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(bombStat, bombTimer); continue; }
        if (/already been snipped/i.test(msg)) {
          log(`Wire ${wire} already snipped — skipping`, 'warn');
          if (!snippedRef.v.includes(wire)) snippedRef.v = [...snippedRef.v, wire];
          return 'ok';
        }
        if (isRetryableError(msg)) {
          log(`ERR (wire): ${msg} — retry in 10s`, 'warn');
          setStat(bombStat, 'WAITING');
          const cancel = startCountdown(bombTimer, 10000); await sleep(10000); cancel();
          setStat(bombStat, 'RUNNING'); continue;
        }
        log('ERR (wire): ' + (msg || 'unknown'), 'err'); return 'stop';
      }
      const p = res.payload ?? {};
      if (p.success === true)  { log(`DEFUSED! +$${p.money?.toLocaleString() ?? '?'}`, 'good'); return 'defused'; }
      if (p.success === false) { log(`Wrong wire (${wire})! Bomb exploded`, 'warn'); if (p.clues?.length) { cluesRef.v = p.clues; log(`Clues: ${cluesRef.v.map((c, i) => `${i+1}) ${c}`).join(' | ')}`, 'info'); } if (p.wires_snipped) snippedRef.v=p.wires_snipped; return 'exploded'; }
      log(`Unexpected bomb response for ${wire}`, 'warn'); return 'ok';
    }
    return 'stop';
  
  }
  async function runBomb() {
    log('Bomb Defusal started', 'info');
    while (!stop.bomb) {
      await preflight('bomb', bombStat, bombTimer, 'bomb'); if (stop.bomb) break;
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
        if (isPrisonError(initMsg)) { await waitOutPrison(bombStat, bombTimer); continue; }
        if (isRetryableError(initMsg)) { log('ERR: ' + initMsg + ' — retry in 10s', 'warn'); setStat(bombStat, 'WAITING'); const cancel = startCountdown(bombTimer, 10000); await sleep(10000); cancel(); setStat(bombStat, 'RUNNING'); continue; }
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
        if (!solutions.length) {
          const allPerms = wirePerms(WIRES.filter(w => !snippedRef.v.includes(w)));
          const fallback = allPerms[Math.floor(Math.random() * allPerms.length)];
          log('No valid wire order found — falling back to random: ' + fallback.join(' → '), 'warn');
          solutions.push(fallback);
        }
        if (solutions.length > 1) log(`${solutions.length} possible orders — picking best next wire`, 'warn');
        else log(`Order: ${solutions[0].join(' → ')}`, 'info');
        const wire = pickNextBombWire(solutions, snippedRef.v);
        if (!wire) { outerDone = true; break; }
        log(`Cutting ${wire}...`);
        const outcome = await bombCut(wire, snippedRef, cluesRef);
        if (outcome === 'defused') { outerDone = true; break; }
        if (outcome === 'stop')    { bombTog.checked = false; setStat(bombStat, 'ERROR'); return; }
        if (outcome === 'ok' && !snippedRef.v.includes(wire)) snippedRef.v = [...snippedRef.v, wire];
        await sleep(400);
      }
      if (!stop.bomb) await sleep(1000);
    }
    log('Bomb Defusal stopped', 'info');
    setStat(bombStat, 'OFF');
  }

   async function scratchClaimCard(c) {
    if (!c?.id) { log('No card id to claim', 'warn'); return; }
    const cr = await POST(`scratch/${c.id}/claim`);
    if (cr.type === 'error') { log('ERR (claim): ' + (cr.context?.message ?? 'unknown'), 'warn'); return; }
    const p = cr.payload ?? {};
        const name = p.prize_name ?? (p.prize_type ? `${p.prize_type} ${p.prize_spec ?? ''}`.trim() : null);
    const ab = p.vehicle_abandoned;
    if (ab) log(`⚠ ABANDONED: ${name ?? 'vehicle'} was NOT added to your garage (${JSON.stringify(ab).slice(0, 80)})`, 'err');
    else if (name) log(`Won ${name}!`, 'good');
    else log('Scratched (no prize?) raw: ' + JSON.stringify(p).slice(0, 160), 'warn');
  }

 
  // Waits up to `ms`, but ends early as soon as the game reports MORE cards than when the wait began. Cards also
  // arrive mid-day (level-ups, rewards), so sleeping blindly until midnight missed them. The count comes from
  // state.available_scratch, which rides on every reply, so this costs no extra requests.
  async function waitForScratchCards(ms) {
    if (_pollNow) { try { _pollNow(); } catch (e) { /* ignore */ } await sleep(1500); } // fresh baseline
    let base = _scratchAvail ?? 0;
    const end = Date.now() + ms;
    setStat(scraStat, 'WAITING');
    const cancel = startCountdown(scraTimer, ms);
    try {
      while (!stop.scra && !_dead && Date.now() < end) {
        await sleep(Math.min(5000, Math.max(250, end - Date.now())));
        if (_scratchAvail == null) continue;
        if (_scratchAvail < base) base = _scratchAvail;            // cards used elsewhere: lower the bar
        else if (_scratchAvail > base) { log(`New Scratch & Win cards detected (${_scratchAvail} available)`, 'good'); return; }
      }
    } finally {
      cancel();
      if (!stop.scra && !_dead) setStat(scraStat, 'RUNNING');
    }
  }

  async function runScratch() {
    log('Scratch & Win started', 'info');
    while (!stop.scra) {
      const info = await GET('scratch/create');
      if (info.type === 'error') {
        const msg = info.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(scraStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
          setStat(scraStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { await waitOutPrison(scraStat, scraTimer); continue; }
        // "buy for $X" error — no free cards but we can purchase one
        const priceMatch = msg.match(/\$([\d,]+)/);
        if (priceMatch && /buy|purchase/i.test(msg)) {
          const priceAmt = Number(priceMatch[1].replace(/,/g, ''));
          log(`No free cards — buying paid card for $${priceAmt.toLocaleString()}...`, 'info');
          const wRes = await POST('bank/withdraw', { amount: priceAmt });
          if (wRes.type === 'error') {
            const wMsg = wRes.context?.message ?? '';
            if (isMoneyError(wMsg)) { log('Not enough funds for paid scratch card — waiting for midnight', 'warn'); }
            else { log('ERR (withdraw for scratch): ' + wMsg, 'err'); scraTog.checked = false; setStat(scraStat, 'ERROR'); return; }
          } else {
            const buyRes = await POST('scratch', { paid: true });
            if (buyRes.type === 'error') {
              const bMsg = buyRes.context?.message ?? '';
              log('ERR (buy paid scratch): ' + (bMsg || 'unknown'), 'err');
              await POST('bank/deposit', { amount: priceAmt }); // refund
            } else {
              await scratchClaimCard(buyRes.payload);
              await sleep(500);
              continue; // loop back to check for more cards
            }
          }
          // Fall through to midnight wait below
          const now = new Date(); const midnight = new Date(now); midnight.setHours(24, 0, 5, 0);
          const msUntilMidnight = midnight - now;
          log(`Waiting for midnight refill (${Math.round(msUntilMidnight / 60000)}m) — or until new cards show up`, 'info');
          await waitForScratchCards(msUntilMidnight);
          continue;
        }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(scraStat, 'WAITING'); const cancel = startCountdown(scraTimer, 10000); await sleep(10000); cancel(); setStat(scraStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load scratch'), 'err');
        scraTog.checked = false; setStat(scraStat, 'ERROR'); return;
      }
      let { available = 0, available_bonus = 0, card, price: scraPaidPrice = 0 } = info.payload ?? {};
      log(`Cards: ${available} free, ${available_bonus} bonus`, 'info');
      if (card?.id) { log('Claiming existing card...', 'info'); await scratchClaimCard(card); await sleep(400); }
      let _scraWithdrew = false;
      while (available > 0 && !stop.scra) {
        const res = await POST('scratch');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
            setStat(scraStat, 'RUNNING'); continue;
          }
               if (isRetryableError(msg)) {
            log('ERR (scratch): ' + msg + ' — retry in 10s', 'warn');
            setStat(scraStat, 'WAITING');
            const cancel = startCountdown(scraTimer, 10000); await sleep(10000); cancel();
            setStat(scraStat, 'RUNNING'); continue;
          }
          // Needs cash on hand: pull it from the bank once, then retry the same card
          const need = Number((msg.match(/need \$([\d,]+)/i)?.[1] ?? '').replace(/,/g, ''));
          if (need > 0 && !_scraWithdrew) {
            const w = await POST('bank/withdraw', { amount: need });
            if (w.type !== 'error') { _scraWithdrew = true; log(`Withdrew $${need.toLocaleString()} for scratch`, 'info'); continue; }
            log('ERR (withdraw for scratch): ' + (w.context?.message ?? 'failed'), 'err'); break;
          }
          log('ERR (scratch): ' + (msg || 'unknown'), 'err'); break;
        }
        _scraWithdrew = false;
        available--;
        await scratchClaimCard(res.payload);
        await sleep(600);
      }
      if (available_bonus > 0) log(`Scratching ${available_bonus} bonus card(s)...`, 'info');
      while (available_bonus > 0 && !stop.scra) {
        const res = await POST('scratch/bonus');
        if (res.type === 'error') {
          const msg = res.context?.message ?? '';
          const wait = parseWait(msg);
          if (wait !== null) {
            const ms = Math.max(wait, 2000);
            setStat(scraStat, 'WAITING');
            log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
            const cancel = startCountdown(scraTimer, ms); await sleep(ms); cancel();
            setStat(scraStat, 'RUNNING'); continue;
          }
          log('ERR (bonus): ' + (msg || 'unknown'), 'err'); break;
        }
        available_bonus--;
        await scratchClaimCard(res.payload);
        await sleep(600);
      }
      // Buy paid scratch cards if the API exposes a price for them
      if (!stop.scra && scraPaidPrice > 0) {
        log(`Buying paid scratch cards at $${scraPaidPrice.toLocaleString()} each...`, 'info');
        let paidBought = 0;
        while (!stop.scra) {
          const wRes = await POST('bank/withdraw', { amount: scraPaidPrice });
          if (wRes.type === 'error') {
            const wMsg = wRes.context?.message ?? '';
            if (isMoneyError(wMsg)) { log(`No funds for more paid scratch cards (bought ${paidBought})`, paidBought > 0 ? 'info' : 'warn'); break; }
            log('ERR (withdraw for paid scratch): ' + wMsg, 'err'); break;
          }
          const buyRes = await POST('scratch', { paid: true });
          if (buyRes.type === 'error') {
            const bMsg = buyRes.context?.message ?? '';
            log('ERR (buy paid scratch): ' + (bMsg || 'unknown'), 'err');
            await POST('bank/deposit', { amount: scraPaidPrice }); // refund
            break;
          }
          paidBought++;
          await scratchClaimCard(buyRes.payload);
          await sleep(600);
        }
      }
      if (!stop.scra) {
        const now = new Date();
        const midnight = new Date(now); midnight.setHours(24, 0, 5, 0);
        const msUntilMidnight = midnight - now;
        log(`All cards done — next refill in ${Math.round(msUntilMidnight / 60000)}m (or sooner if new cards show up)`, 'info');
        await waitForScratchCards(msUntilMidnight);
      }
    }
    log('Scratch & Win stopped', 'info');
    setStat(scraStat, 'OFF');
  }

    async function runPrison() {
    log('Prison Busting started', 'info');
    while (!stop.pris) {
      await preflight('prison', prisStat, prisTimer, 'pris'); if (stop.pris) break;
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
        // Player is in prison themselves — try bribe, then wait
        if (isPrisonError(msg)) { await waitOutPrison(prisStat, prisTimer); continue; }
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

  async function runFraud() {
    log('Fraud Planner started', 'info');
    while (!stop.frau) {
      await preflight('fraud', frauStat, frauTimer, 'frau'); if (stop.frau) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(frauStat, frauTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 10000); await sleep(10000); cancel(); setStat(frauStat, 'RUNNING'); continue; }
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
          if (isPrisonError(msg)) { await waitOutPrison(frauStat, frauTimer); break; }
          if (isRetryableError(msg)) { log('ERR (plan): ' + msg + ' — retry in 10s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 10000); await sleep(10000); cancel(); setStat(frauStat, 'RUNNING'); continue; }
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
        if (isPrisonError(msg)) { await waitOutPrison(frauStat, frauTimer); continue; }
        if (isRetryableError(msg)) { log('ERR (attempt): ' + msg + ' — retry in 10s', 'warn'); setStat(frauStat, 'WAITING'); const cancel = startCountdown(frauTimer, 10000); await sleep(10000); cancel(); setStat(frauStat, 'RUNNING'); continue; }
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

  const LOOT_CHANCE_FLOOR = 70;

  // Maps API type_label values → display icon + canonical key
  // The game reports "heist equipment", "vehicle mod", "weapon", "valuable",
  // "exchange item" (and possibly minor variations — lowercase, spaces).
  const LOOT_CAT_MAP = [
    { keys: ['heist equipment', 'heist_equipment'],              icon: '🚛', id: 'heist'    },
    { keys: ['vehicle mod', 'vehicle_mod', 'vehicle,mod'],       icon: '🚗', id: 'vehicle'  },
    { keys: ['exchange item', 'exchange_item', 'exchange'],      icon: '🔧', id: 'exchange' },
    { keys: ['weapon'],                                          icon: '🔫', id: 'weapon'   },
    { keys: ['valuable', 'valuables'],                           icon: '💎', id: 'valuable' },
  ];

  // One-shot debug: log all category fields on the first loot attempt so we can
  // see exact category.id / category.name values from the live API.
  let _lootCatDebugged = false;
  function lootCatOf(opt) {
    if (!_lootCatDebugged) {
      _lootCatDebugged = true;
      log(`[Loot debug] category fields: id=${JSON.stringify(opt.category?.id)} name=${JSON.stringify(opt.category?.name)} type_label=${JSON.stringify(opt.type_label)}`, 'info');
    }
    // The API returns opt.category as {id, name}; also fall back to flat fields.
    const catId   = String(opt.category?.id   ?? '').toLowerCase().trim();
    const catName = String(opt.category?.name ?? opt.type_label ?? opt.item_type ?? '').toLowerCase().trim();
    const raw = catName || catId;
    return LOOT_CAT_MAP.find(c => c.keys.some(k => raw.includes(k))) ?? null;
  }

  function lootItemLabel(opt) {
    const cat = lootCatOf(opt);
    const name = opt.name ?? opt.id;
    return cat ? `${cat.icon}${name}` : name;
  }

  // Returns the set of checked priority category IDs (e.g. {'heist','weapon'})
  function activeLootCats() {
    const active = new Set();
    if (ref('lcat-heist')?.checked)    active.add('heist');
    if (ref('lcat-vehicle')?.checked)  active.add('vehicle');
    if (ref('lcat-exchange')?.checked) active.add('exchange');
    if (ref('lcat-weapon')?.checked)   active.add('weapon');
    if (ref('lcat-valuable')?.checked) active.add('valuable');
    return active;
  }

  // Greedy selection respecting the LOOT_CHANCE_FLOOR.
  // pool: array of options to choose from (already sorted by chance_deduction asc)
  function greedySelect(pool) {
    let remainingChance = 100;
    const selected = [];
    for (const opt of pool) {
      const deduction = opt.chance_deduction ?? 0;
      if (deduction === 0) {
        selected.push(opt);
      } else if (remainingChance - deduction >= LOOT_CHANCE_FLOOR) {
        selected.push(opt);
        remainingChance -= deduction;
      }
    }
    return { selected, remainingChance };
  }

  async function runLooting() {
    log('Auto-Loot started', 'info');
    while (!stop.loot) {
      await preflight('looting', lootStat, lootTimer, 'loot'); if (stop.loot) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(lootStat, lootTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(lootStat, 'WAITING'); const cancel = startCountdown(lootTimer, 10000); await sleep(10000); cancel(); setStat(lootStat, 'RUNNING'); continue; }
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

      // Sort by chance_deduction ascending (cheapest first) for greedy selection
      const sorted = [...options].sort((a, b) => (a.chance_deduction ?? 0) - (b.chance_deduction ?? 0));

      const cats   = activeLootCats();
      const search = ref('loot-search-tog')?.checked ?? false;

      let selected, remainingChance, searchModeActive = false;

      if (search && cats.size > 0) {
        // Search mode: restrict to priority-category items only (if any exist)
        const priorityPool = sorted.filter(o => {
          const cat = lootCatOf(o);
          return cat && cats.has(cat.id);
        });
        if (priorityPool.length > 0) {
          ({ selected, remainingChance } = greedySelect(priorityPool));
          searchModeActive = true;
        } else {
          // No priority items available this round — fall through to normal algo
          ({ selected, remainingChance } = greedySelect(sorted));
        }
      } else {
        ({ selected, remainingChance } = greedySelect(sorted));
      }

      const takenIds   = selected.map(o => o.id);
      if (!takenIds.length) {
        const _cost = o => lootItemLabel(o) + " (-" + (o.chance_deduction ?? 0) + "%)";
        const _pri = (search && cats.size > 0) ? sorted.filter(o => { const c = lootCatOf(o); return c && cats.has(c.id); }) : [];
        log("Loot: nothing fits above the " + LOOT_CHANCE_FLOOR + "% chance floor. " + (_pri.length
          ? "Priority items skipped: " + _pri.map(_cost).join(", ")
          : "Options: " + sorted.slice(0, 6).map(_cost).join(", ")) + " - waiting 60s", "warn");
        setStat(lootStat, "WAITING");
        const cancel = startCountdown(lootTimer, 60000); await sleep(60000); cancel();
        setStat(lootStat, "RUNNING"); continue;
      }
      const takenNames = selected.map(lootItemLabel).join(', ') || 'none';
      const modeTag    = searchModeActive ? ' [search]' : '';
      log(`Looting${modeTag}: [${takenNames}] | chance: ${remainingChance}%`, 'info');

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
        if (isPrisonError(msg)) { await waitOutPrison(lootStat, lootTimer); continue; }
        // "assured_loot_perk_expired" — non-fatal, just retry without perk
        if (res.error?.code === 'assured_loot_perk_expired') {
          log('Assured Loot perk expired — retrying', 'warn'); await sleep(500); continue;
        }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(lootStat, 'WAITING'); const cancel = startCountdown(lootTimer, 10000); await sleep(10000); cancel(); setStat(lootStat, 'RUNNING'); continue; }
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

  // <armed-mask-pure>
  function isWeaponOwned(w) { return !!w && (w.count === null || Number(w.count) > 0); }

  // Auto mode never reaches past this weapon (matched by name, case-insensitive) even if a stronger one is owned —
  // anything past it has to be picked by hand from the dropdown. If it's missing from a reply, Auto considers everything.
  const ROB_AUTO_CAP = 'hammer';

  // Picks the weapon chosen in the dropdown (even if unowned, so the caller can trigger a buy flow for it), or
  // in Auto mode the player's preselected (or first) owned weapon at or before the ROB_AUTO_CAP tier.
  // Returns null only when nothing matches at all.
  function pickRobWeapon(weapons, selectedId) {
    const list = weapons ?? [];
    if (selectedId && selectedId !== '__auto') {
      const chosen = list.find(w => String(w.id) === selectedId);
      if (chosen) return chosen;
    }
    const capIdx = list.findIndex(w => w.name?.toLowerCase().includes(ROB_AUTO_CAP));
    const autoList = capIdx === -1 ? list : list.slice(0, capIdx + 1);
    const owned = autoList.filter(isWeaponOwned);
    if (!owned.length) return null;
    // The list runs weakest to strongest, so the last owned one at/under the cap is the "best" pick.
    return owned.find(w => w.preselected) ?? owned[owned.length - 1];
  }

  // Locate any array property whose name contains "mask" at top level or one level down.
  function findRobMaskList(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    for (const k of Object.keys(payload)) {
      if (k.toLowerCase().includes('mask') && Array.isArray(payload[k])) {
        return { list: payload[k], field: k };
      }
    }
    for (const k of Object.keys(payload)) {
      const sub = payload[k];
      if (!sub || typeof sub !== 'object' || Array.isArray(sub)) continue;
      for (const sk of Object.keys(sub)) {
        if (sk.toLowerCase().includes('mask') && Array.isArray(sub[sk])) {
          return { list: sub[sk], field: `${k}.${sk}` };
        }
      }
    }
    return null;
  }

  function isRobMaskOwned(m) {
    if (!m || m.id == null) return false;
    if (m.locked === true || m.unlocked === false) return false;
    if (m.owned !== undefined && !m.owned) return false;
    if (m.available !== undefined && !m.available) return false;
    if (m.count !== undefined && m.count !== null) return Number(m.count) > 0;
    if (m.quantity !== undefined && m.quantity !== null) return Number(m.quantity) > 0;
    return true;
  }

  function pickRobMask(masks) {
    const available = (masks ?? []).filter(isRobMaskOwned);
    if (!available.length) return null;
    return available.find(m => m.preselected) ?? available[0];
  }
  // </armed-mask-pure>

  // Shows the buy panel for a specific weapon name (called from runRobbery when the wanted weapon is out of stock).
  function showRobBuyPanel(label) {
    ref('rob-buy-label').textContent = `no ${label.toLowerCase()} — buy from BM:`;
    const btn = ref('rob-buy-btn');
    btn.textContent = label; btn.dataset.weaponLabel = label; btn.disabled = false;
    ref('rob-buy').style.display = '';
  }

  // Wire the buy button once (idempotent — only runs when first needed). Buys whatever weapon name
  // showRobBuyPanel() last set, fuzzy-matched against the black market's deal names (any weapon, not just knife).
  let _buyBtnsWired = false;
  function wireRobBuyButtons() {
    if (_buyBtnsWired) return;
    _buyBtnsWired = true;
    const btn = ref('rob-buy-btn');
    btn.addEventListener('click', async () => {
      const label = btn.dataset.weaponLabel;
      if (!label || btn.disabled) return;
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = 'Buying…';
      log(`Black market: looking up ${label}...`, 'info');

      // 1. Find deal in black market (GET returns payload.stores[].deals[])
      const bm = await GET('blackmarket');
      if (bm.type === 'error') {
        log('ERR (blackmarket): ' + (bm.context?.message ?? 'failed'), 'err');
        btn.disabled = false; btn.textContent = origText;
        return;
      }
      const stores = bm.payload?.stores ?? [];
      const labelLower = label.toLowerCase();
      let foundStore = null, foundDeal = null;
      for (const st of stores) {
        for (const deal of (st.deals ?? [])) {
          const dname = (deal.name ?? '').toLowerCase();
          if (labelLower.split(' ').every(w => dname.includes(w))) { foundStore = st; foundDeal = deal; break; }
        }
        if (foundDeal) break;
      }
      log(`Black market: ${stores.length} stores — ${stores.map(s => s.id).join(', ')}`, 'info');
      if (!foundDeal) {
        log(`${label} not found in black market`, 'warn');
        btn.disabled = false; btn.textContent = origText;
        return;
      }
      const price = foundDeal.price ?? foundDeal.cost ?? 0;
      log(`${label} found — store="${foundStore.id}" deal="${foundDeal.id}" costs $${Number(price).toLocaleString()} — withdrawing...`, 'info');

      // 2. Withdraw funds
      if (price > 0) {
        const wRes = await POST('bank/withdraw', { amount: price });
        if (wRes.type === 'error') {
          const wMsg = wRes.context?.message ?? 'failed';
          if (isMoneyError(wMsg)) {
            log('Not enough in bank — trying anyway with cash on hand...', 'warn');
          } else {
            log('ERR (withdraw): ' + wMsg, 'err');
            btn.disabled = false; btn.textContent = origText;
            return;
          }
        } else {
          log(`Withdrew $${Number(price).toLocaleString()}`, 'good');
        }
      }

      // 3. Buy the weapon — real API: {store_id, deal_id, hash}
      const buyRes = await POST('blackmarket', { store_id: foundStore.id, deal_id: foundDeal.id, hash: foundDeal.hash });
      if (buyRes.type === 'error') {
        const buyMsg = buyRes.context?.message ?? 'failed';
        if (isMoneyError(buyMsg)) {
          log('Not enough money to buy — withdraw more funds and try again', 'warn');
        } else {
          log('ERR (buy): ' + buyMsg, 'err');
        }
        btn.disabled = false; btn.textContent = origText;
        return;
      }
      log(`Bought ${label}!`, 'good');
      ref('rob-buy').style.display = 'none';
      btn.disabled = false; btn.textContent = origText;
    });
  }

  async function runRobbery() {
    log('Armed Robbery started', 'info');
    wireRobBuyButtons();

    const robBlocklist = new Set(); // target ids confirmed locked this session
    while (!stop.rob) {
      await preflight('armed', robStat, robTimer, 'rob'); if (stop.rob) break;
      setStat(robStat, 'RUNNING');
      const data = await GET('armed');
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
        if (isPrisonError(msg)) { await waitOutPrison(robStat, robTimer); continue; }
        log('ERR: ' + (msg || 'failed to load robbery'), 'err');
        robTog.checked = false; setStat(robStat, 'ERROR'); return;
      }

      const p = data.payload ?? {};
      const weapons = p.weapons ?? [];
      const targets = p.targets ?? p.victims ?? p.characters ?? [];

      // Populate the weapon dropdown once with every weapon returned, owned or not (mirrors the target dropdown below).
      if (!_robWeaponsPopulated && weapons.length) {
        _robWeaponsPopulated = true;
        const prevW = robWeaponSel.value;
        while (robWeaponSel.options.length > 1) robWeaponSel.remove(1);
        weapons.forEach((w, i) => {
          const tag = isWeaponOwned(w) ? '' : ' (not owned)';
          const opt = document.createElement('option');
          opt.value = String(w.id ?? i);
          opt.textContent = `${w.name ?? ('#' + w.id)}${tag}`;
          robWeaponSel.appendChild(opt);
        });
        if ([...robWeaponSel.options].some(o => o.value === prevW)) robWeaponSel.value = prevW;
      }

      // Pick the selected weapon (or, in Auto, the best owned one); buy it from the black market if it's out of stock.
      const weapon = pickRobWeapon(weapons, robWeaponSel.value);
      if (!weapon || !isWeaponOwned(weapon)) {
        const label = weapon?.name ?? 'a weapon';
        log(`No ${label} available — check buy panel`, 'warn');
        showRobBuyPanel(label);
        setStat(robStat, 'WAITING');
        while (!stop.rob) {
          await sleep(5000);
          const rechk = await GET('armed');
          if (rechk.type !== 'error') {
            const w = pickRobWeapon(rechk.payload?.weapons ?? [], robWeaponSel.value);
            if (w && isWeaponOwned(w)) { log(`Found ${w.name} — resuming`, 'good'); ref('rob-buy').style.display = 'none'; break; }
          }
        }
        setStat(robStat, 'RUNNING'); continue;
      }
      ref('rob-buy').style.display = 'none';

      const maskFound = findRobMaskList(p);
      if (!maskFound) {
        const keys = Object.keys(p).join(', ') || '(none)';
        log(`Armed Robbery: no mask list in reply (fields: ${keys}) — retry in 15s`, 'warn');
        setStat(robStat, 'WAITING');
        const cancel = startCountdown(robTimer, 15000); await sleep(15000); cancel();
        setStat(robStat, 'RUNNING'); continue;
      }
      const mask = pickRobMask(maskFound.list);
      if (!mask) {
        log('No mask owned — retry in 15s', 'warn');
        setStat(robStat, 'WAITING');
        const cancel = startCountdown(robTimer, 15000); await sleep(15000); cancel();
        setStat(robStat, 'RUNNING'); continue;
      }

      // Populate the tier dropdown once with all targets (locked or not) so the user
      // can see and pick them. Preserve any existing user selection.
      if (!_robTiersPopulated && targets.length) {
        _robTiersPopulated = true;
        const prev = robTierSel.value;
        // Remove all options except the first placeholder
        while (robTierSel.options.length > 1) robTierSel.remove(1);
        targets.forEach((t, i) => {
          const name = t.username ?? t.name ?? `#${t.id}`;
          const money = t.money != null ? ` ($${Number(t.money).toLocaleString()})` : '';
          const locked = t.locked ? ' 🔒' : '';
          const opt = document.createElement('option');
          opt.value = String(t.id ?? i);
          opt.textContent = `${name}${money}${locked}`;
          robTierSel.appendChild(opt);
        });
        // Restore previous selection if it still exists, otherwise stay on __auto
        if ([...robTierSel.options].some(o => o.value === prev)) robTierSel.value = prev;
      }

      // Pick target according to dropdown selection
      const tierPref = robTierSel.value;
      let available;
      if (tierPref === '__auto') {
        // Default: highest unlocked tier (last in list), skipping blocklist
        available = targets.filter(t => !t.locked && !robBlocklist.has(t.id));
      } else {
        // User picked a specific tier — try it first; fall back to auto if locked/missing
        const picked = targets.find(t => String(t.id) === tierPref);
        if (picked && !picked.locked && !robBlocklist.has(picked.id)) {
          available = [picked];
        } else {
          if (picked?.locked) log(`Selected target is locked — falling back to highest`, 'warn');
          available = targets.filter(t => !t.locked && !robBlocklist.has(t.id));
        }
      }
      if (!available.length) {
        log('No available robbery targets — retry in 15s', 'warn');
        setStat(robStat, 'WAITING');
        const cancel = startCountdown(robTimer, 15000); await sleep(15000); cancel();
        setStat(robStat, 'RUNNING'); continue;
      }
      const target = tierPref === '__auto' ? available[available.length - 1] : available[0];
      const targetName = target.username ?? target.name ?? `#${target.id}`;
      const targetMoney = target.money != null ? `$${Number(target.money).toLocaleString()}` : '(money hidden)';
      const maskLabel = mask.name ?? mask.title ?? `#${mask.id}`;
      log(`Robbing ${targetName} ${targetMoney} with ${weapon.name} (${maskLabel})...`);

      const res = await POST('armed', { target_id: target.id ?? target.character_id, weapon_id: weapon.id, mask_id: mask.id });

      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(robStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s — will re-fetch`, 'warn');
          const cancel = startCountdown(robTimer, ms); await sleep(ms); cancel();
          setStat(robStat, 'RUNNING'); continue; // re-fetch
        }
        if (isPrisonError(msg)) { await waitOutPrison(robStat, robTimer); continue; }
        if (msg.toLowerCase().includes("haven't unlocked") || msg.toLowerCase().includes('not unlocked')) {
          log(`${targetName} is locked — skipping permanently this session`, 'warn');
          robBlocklist.add(target.id); continue;
        }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(robStat, 'WAITING'); const cancel = startCountdown(robTimer, 10000); await sleep(10000); cancel(); setStat(robStat, 'RUNNING'); continue; }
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
        <span class="miss-card-name" title="${esc(m.name)}">${esc(m.name)}</span>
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
        } else if (m._canClaim) {
          // Jewelry mission — items supplied, waiting for manual claim
          const btn = document.createElement('button');
          btn.className = 'miss-action-btn start';
          btn.textContent = '🎯 Claim Mission';
          btn.onclick = async () => {
            btn.disabled = true; btn.textContent = 'Claiming…';
            await claimMission(m);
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
      missList.innerHTML = `<div style="font-size:10px;color:#c84a4a;padding:4px 2px">ERR: ${esc(msg)}</div>`;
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

    // Try to claim — Jewelry missions stop here and hand off to the user
    const rechk = await GET(`missions/${attemptId}`);
    const fresh = rechk.type === 'error' ? mission : (rechk.payload ?? mission);
    const isJewelry = /jewel/i.test(m.name);
    if (fresh.can_claim && isJewelry) {
      log(`${m.name} — items supplied. Click "Claim Mission" when ready.`, 'info');
      m._canClaim = true;
      renderMissionList(_cachedMissions);
    } else if (fresh.can_claim) {
      log(`Claiming: ${m.name}…`);
      const claimRes = await POST(`missions/${attemptId}/claim`, {});
      if (claimRes.type === 'error') {
        log(`Claim ERR: ${claimRes.context?.message ?? 'failed'}`, 'warn');
      } else {
        log(`Claimed: ${m.name}! Reward: ${fresh.current_reward ?? 'done'}`, 'good');
      }
      await loadMissions();
    } else {
      log(`${m.name} — not yet claimable; some stages may need manual steps`, 'warn');
      await loadMissions();
    }
  }

  async function claimMission(m) {
    const attemptId = m.attempt_id;
    if (!attemptId) { log('No attempt ID to claim', 'warn'); await loadMissions(); return; }
    log(`Claiming: ${m.name}…`);
    const claimRes = await POST(`missions/${attemptId}/claim`, {});
    if (claimRes.type === 'error') {
      log(`Claim ERR: ${claimRes.context?.message ?? 'failed'}`, 'warn');
    } else {
      log(`Claimed: ${m.name}!`, 'good');
    }
    m._canClaim = false;
    await loadMissions();
  }

  // theft priority: 750k+ (most expensive) → Vinny mission car → named vans → Viper → best chance (skip ≥90%)
  // stolen car auto-sold unless it's 750k+, a van, viper, or vinny target
  const VT_PRIORITY_VANS = ['mercedes sprinter', 'nissan nv', 'savanna gmc'];
  const VT_VIPER = 'dodge viper srt';

  // Returns vehicle names currently needed by the active My Cousin Vinny mission.
  // Returns [] if the mission is not active or has no pending vehicle stage.
  async function getVinnyVehicleNames() {
    try {
      const ms = await GET('missions');
      if (ms.type === 'error') return [];
      const missions = ms.payload?.missions ?? ms.payload ?? [];
      const vinny = missions.find(m => m.name?.toLowerCase().includes('vinny'));
      if (!vinny || !vinny.attempt_id) return [];
      const att = await GET(`missions/${vinny.attempt_id}`);
      if (att.type === 'error') return [];
      const stages = att.payload?.stages ?? [];
      const names = [];
      for (const stage of stages) {
        if (stage.complete || stage.failed) continue;
        if (stage.action?.type === 'vehicle') {
          names.push(...(stage.action.valid_vehicle_names ?? []));
        }
      }
      return names;
    } catch (e) { /* non-critical */ }
    return [];
  }

  function pickVehicle(vehicles, vinnyNames = []) {
    if (!vehicles || !vehicles.length) return null;
    const val = v => v.value ?? v.price ?? v.reward ?? 0;
    const pct = v => v.chance ?? 0;
    const vinnySet = new Set(vinnyNames.map(n => n.toLowerCase()));

    // Priority 1: 750k+ car — pick most expensive
    const expensive = vehicles.filter(v => val(v) >= 750000);
    if (expensive.length) {
      return expensive.reduce((best, v) => val(v) > val(best) ? v : best);
    }

    // Priority 2: My Cousin Vinny mission car
    if (vinnySet.size) {
      const vinnyMatch = vehicles.find(v => vinnySet.has(v.name?.toLowerCase()));
      if (vinnyMatch) return vinnyMatch;
    }

    // Priority 3: named priority vans in order
    for (const vanKey of VT_PRIORITY_VANS) {
      const match = vehicles.find(v => v.name?.toLowerCase().includes(vanKey));
      if (match) return match;
    }

    // Priority 4: Dodge Viper SRT
    const viper = vehicles.find(v => v.name?.toLowerCase().includes(VT_VIPER));
    if (viper) return viper;

    // Priority 5: highest chance, skipping >= 90%; tie-break by value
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

  // <vtft-dups-pure>
  // Returns duplicate non-Millis, non-Heist vehicle objects to dispose (keeps 1 copy of each model).
  function findVtftDuplicates(vehicles, millisNames, isHeistFn) {
    const groups = new Map();
    for (const v of (vehicles ?? [])) {
      if (!v || v.id == null || v.locked || v.in_use || v.auction_id) continue;
      const name = (v.name ?? v.vehicle_name ?? v.model ?? '').trim();
      if (!name) continue;
      const nl = name.toLowerCase();
      if (millisNames?.has(nl) || isHeistFn?.(nl)) continue;
      if (!groups.has(nl)) groups.set(nl, []);
      groups.get(nl).push(v);
    }
    const dups = [];
    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      // Keep the highest-value copy, dispose the rest
      list.sort((a, b) => (Number(b.value ?? b.price ?? 0) - Number(a.value ?? a.price ?? 0)));
      dups.push(...list.slice(1));
    }
    return dups;
  }
  // </vtft-dups-pure>

  const vtftDups = ref('vtft-dups');
  let _vtftDupsBusy = false;
  async function disposeVtftDuplicates() {
    if (!vtftDups?.checked || _vtftDupsBusy || _dead) return;
    _vtftDupsBusy = true;
    try {
      const r = await GET('garage');
      if (r.type === 'error') return;
      const vehicles = r.payload?.vehicles ?? r.payload ?? [];
      const dups = findVtftDuplicates(vehicles, garageMillisNames(vehicles), isHeist);
      if (!dups.length) return;
      const mode = vtftMode === 'repair-scrap' ? 'scrap' : 'sell';
      const ids = dups.map(v => v.id);
      log(`Vehicle Theft: disposing ${ids.length} duplicate car(s) (${mode})...`, 'info');
      if (vtftMode === 'repair-scrap') {
        await POST('garage/action', { action: 'repair', vehicle_ids: ids });
      }
      const res = await POST('garage/action', { action: mode, vehicle_ids: ids });
      if (res.type === 'error') {
        log(`Duplicate ${mode} ERR: ${res.context?.message ?? 'failed'}`, 'warn');
      } else {
        log(`Disposed ${ids.length} duplicate car(s) (${mode})`, 'good');
      }
    } finally { _vtftDupsBusy = false; }
  }
  vtftDups?.addEventListener('change', () => { if (vtftDups.checked) disposeVtftDuplicates(); });

  async function runVehicleTheft() {
    log('Vehicle Theft started', 'info');
    while (!stop.vtft) {
      await preflight('vehicletheft', vtftStat, vtftTimer, 'vtft'); if (stop.vtft) break;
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
        if (isPrisonError(msg)) { await waitOutPrison(vtftStat, vtftTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(vtftStat, 'WAITING'); const cancel = startCountdown(vtftTimer, 10000); await sleep(10000); cancel(); setStat(vtftStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'failed to load vehicles'), 'err');
        vtftTog.checked = false; setStat(vtftStat, 'ERROR'); return;
      }

      const vehicles = data.payload?.vehicles ?? [];
      cvLearn(vehicles.map(v => v.name ?? v.vehicle_name ?? v.model).filter(Boolean));   // bonus: these aren't ours - good chat-colour "don't own" entries
      if (!vehicles.length) {
        log('No vehicles available — retry in 30s', 'warn');
        setStat(vtftStat, 'WAITING');
        const cancel = startCountdown(vtftTimer, 30000); await sleep(30000); cancel();
        setStat(vtftStat, 'RUNNING'); continue;
      }

      const vinnyNames = await getVinnyVehicleNames();
      if (vinnyNames.length) log(`Vinny needs: ${vinnyNames.join(', ')}`, 'info');
      const target = pickVehicle(vehicles, vinnyNames);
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
        if (isPrisonError(msg)) { await waitOutPrison(vtftStat, vtftTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(vtftStat, 'WAITING'); const cancel = startCountdown(vtftTimer, 10000); await sleep(10000); cancel(); setStat(vtftStat, 'RUNNING'); continue; }
        log('ERR: ' + (msg || 'unknown'), 'err');
        vtftTog.checked = false; setStat(vtftStat, 'ERROR'); return;
      }

      const p = res.payload ?? {};
      // Real success indicator: payload.attempt.success (confirmed from API response).
      // payload.vehicle is also present on success and contains id + value.
      const attempt = p.attempt ?? {};
      if (!attempt.success) {
        log(`${target.name} — attempt failed`, 'warn');
      } else if (attempt.vehicle_abandoned) {
        log(`Stole ${target.name} but garage is full — vehicle abandoned`, 'warn');
      } else {
        const stolenVehicle = p.vehicle ?? {};
        const earned = stolenVehicle.value != null
          ? `$${Number(stolenVehicle.value).toLocaleString()}` : '';
        log(`Stole ${target.name}!${earned ? ` (value ${earned})` : ''}`, 'good');

        // Dispose of stolen cars according to the disposal mode.
        // When filter is ON: only dispose junk (< 750k, not a van / Viper / Vinny target).
        // When filter is OFF: dispose every stolen car regardless of type.
        const isVan   = VT_PRIORITY_VANS.some(k => target.name?.toLowerCase().includes(k));
        const isViper = target.name?.toLowerCase().includes(VT_VIPER);
        const isVinny = vinnyNames.some(n => n.toLowerCase() === target.name?.toLowerCase());
        const isJunk  = tVal < 750000 && !isVan && !isViper && !isVinny;
        if (!vtftFilter || isJunk) {
          const garageId = stolenVehicle.id ?? null;
          if (!garageId) {
            log(`No garage ID in response for ${target.name} — skipping disposal`, 'warn');
          } else if (vtftMode === 'sell') {
            log(`${target.name} — selling...`, 'info');
            const sellRes = await POST('garage/action', { action: 'sell', vehicle_ids: [garageId] });
            if (sellRes.type === 'error') {
              log(`Sell ERR: ${sellRes.context?.message ?? 'failed'}`, 'warn');
            } else {
              const sellAmt = sellRes.payload?.amount ?? sellRes.payload?.vehicles?.[0]?.value;
              log(`Sold ${target.name} for $${Number(sellAmt ?? tVal).toLocaleString()}`, 'good');
            }
          } else if (vtftMode === 'repair-scrap') {
            log(`${target.name} — repairing then scrapping...`, 'info');
            const repairRes = await POST('garage/action', { action: 'repair', vehicle_ids: [garageId] });
            if (repairRes.type === 'error') {
              log(`Repair ERR: ${repairRes.context?.message ?? 'failed'} — scrapping anyway`, 'warn');
            } else {
              log(`Repaired ${target.name}`, 'good');
            }
            const scrapRes = await POST('garage/action', { action: 'scrap', vehicle_ids: [garageId] });
            if (scrapRes.type === 'error') {
              log(`Scrap ERR: ${scrapRes.context?.message ?? 'failed'}`, 'warn');
            } else {
              const scrapAmt = scrapRes.payload?.amount ?? scrapRes.payload?.vehicles?.[0]?.value;
              log(`Scrapped ${target.name}${scrapAmt ? ` for $${Number(scrapAmt).toLocaleString()}` : ''}`, 'good');
            }
          } else {
            // vtftMode === 'keep' — do nothing, leave it in the garage
            log(`${target.name} — keeping`, 'info');
          }
        }
      }
      await disposeVtftDuplicates();
      await sleep(500);
    }
    log('Vehicle Theft stopped', 'info');
    setStat(vtftStat, 'OFF');
  }

  // Per-vehicle prices for heist cars (keyed by lowercased substring match). The labels are editable in the
  // Garage Tracker card (ids below); the strings here are only the fallback defaults shown there.
  const HEIST_PRICE_KEYS = [
    { key: 'mercedes sprinter', id: 'gtrk-price-sprinter', fallback: '$500k' },
    { key: 'nissan nv',         id: 'gtrk-price-nissannv', fallback: '$450k' },
    { key: 'savanna gmc',       id: 'gtrk-price-savanna',  fallback: '$425k' },
    { key: VT_VIPER,            id: 'gtrk-price-viper',    fallback: '$100k' },
  ];

  // Reads a price field from the Garage Tracker card, falling back to the default if it's empty/missing.
  function gtrkPriceText(id, fallback) {
    return ref(id)?.value?.trim() || fallback;
  }

  function heistPrices() {
    return HEIST_PRICE_KEYS.map(h => ({ key: h.key, label: gtrkPriceText(h.id, h.fallback) }));
  }

  function heistPrice(nameLower) {
    return (heistPrices().find(h => nameLower.includes(h.key)) ?? {}).label ?? null;
  }

  function isHeist(nameLower) {
    return HEIST_PRICE_KEYS.some(h => nameLower.includes(h.key));
  }

  function vinnyPriceLabel() {
    return gtrkPriceText('gtrk-price-vinny', '$500k');
  }

  function millisMultiplier() {
    const n = Number(ref('gtrk-millis-mult')?.value);
    return Number.isFinite(n) && n > 0 ? n : 40;
  }

  // Millis = a car worth $1M or more. The garage payload's `value` FALLS with damage (about base x (1 - damage/100): a
  // Dodge Viper SRT shows $73.9k at 15% damage and $26k at 70%), so judging the damaged value let a Millis car that took
  // damage slip under $1M and get filed under Vinny (and priced as a Vinny car in the auction). The test therefore uses
  // the car's UNDAMAGED value, and a model counts as Millis if ANY car of that model qualifies, so copies of one model
  // always land in the same section.
  const MILLIS_MIN = 1_000_000;
  const _millisNoted = new Set();
  function garageBaseValue(v) {
    const value = Number(v?.value ?? v?.price ?? 0);
    if (!Number.isFinite(value) || value <= 0) return 0;
    const dmg = Number(v?.damage);
    return Number.isFinite(dmg) && dmg > 0 && dmg < 100 ? value / (1 - dmg / 100) : value;
  }
  function garageMillisNames(vehicles) {   // Set of lower-case model names that count as Millis
    const names = new Set();
    for (const v of vehicles) {
      const name = String(v?.name ?? v?.vehicle_name ?? v?.model ?? '').trim();
      if (!name) continue;
      const base = garageBaseValue(v);
      if (base < MILLIS_MIN) continue;
      const key = name.toLowerCase();
      names.add(key);
      const value = Number(v.value ?? v.price ?? 0);
      if (value < MILLIS_MIN && !_millisNoted.has(key)) {   // only worth a log line when damage is what made the difference
        _millisNoted.add(key);
        log(`${name}: worth $${Math.round(value).toLocaleString()} at ${v.damage}% damage (undamaged about $${Math.round(base).toLocaleString()}) — filed under Millis`, 'info');
      }
    }
    return names;
  }

  function formatMilliPrice(apiValue) {
    const total = apiValue * millisMultiplier();
    if (total >= 1_000_000) {
      const m = total / 1_000_000;
      return `$${Number.isInteger(m) ? m : m.toFixed(1)}M`;
    }
    return `$${Math.round(total / 1000)}k`;
  }

  // ── Auction all cars ─────────────────────────────────────────────────────────
  // Puts every car the game lets you auction up at its "set price": the Garage Tracker's price fields (a heist car its
  // own price, a Millis car value x the Millis multiplier, every other car the Vinny price). Locked cars, cars in use
  // and cars already listed are skipped, the same rule the game's own Auction button follows.
  // Uses the garage's own bulk action: POST garage/action { action: 'auction', vehicle_ids, minimum_bids, period }.
  // The game's auto-relist is NOT used (it needs a certain account status). A car nobody bids on comes back to the
  // garage, so run this again (or tick "repeat") to list it once more.
  const AUCT_BATCH = 10;

  function parseMoneyText(t) {          // "$500k" -> 500000, "$1.2m" -> 1200000, "450,000" -> 450000, junk -> null
    const m = String(t ?? '').trim().toLowerCase().replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?)([kmb]?)$/);
    if (!m) return null;
    const n = Math.round(Number(m[1]) * ({ '': 1, k: 1e3, m: 1e6, b: 1e9 })[m[2]]);
    return n > 0 ? n : null;
  }

  function auctionPriceFor(v, millisNames) {   // -> { price, kind } or null when there is no usable price
    const nl = String(v.name ?? '').trim().toLowerCase();
    const value = Number(v.value ?? 0);
    const isMillis = millisNames ? millisNames.has(nl) : garageBaseValue(v) >= MILLIS_MIN;   // judged on undamaged value
    if (isMillis) { const p = Math.round(value * millisMultiplier()); return p > 0 ? { price: p, kind: 'Millis' } : null; }
    if (isHeist(nl)) { const p = parseMoneyText(heistPrice(nl)); return p ? { price: p, kind: 'heist' } : null; }
    const p = parseMoneyText(vinnyPriceLabel());
    return p ? { price: p, kind: 'Vinny' } : null;
  }

  async function auctionPlan() {
    const r = await GET('garage');
    if (r.type === 'error') return { error: r.context?.message ?? 'could not load the garage' };
    const vehicles = r.payload?.vehicles ?? (Array.isArray(r.payload) ? r.payload : []);
    const plan = { items: [], locked: 0, inUse: 0, noPrice: [] };
    const millisNames = garageMillisNames(vehicles);
    for (const v of vehicles) {
      if (!v || v.id == null || v.discarded_at) continue;
      if (v.locked) { plan.locked++; continue; }
      if (v.in_use || /auction/i.test(String(v.status_text ?? ''))) { plan.inUse++; continue; }
      const p = auctionPriceFor(v, millisNames);
      if (!p) { plan.noPrice.push(String(v.name ?? v.id)); continue; }
      plan.items.push({ v, price: p.price, kind: p.kind });
    }
    return plan;
  }

  const fmtPeriod = s => s >= 86400 ? `${+(s / 86400).toFixed(1)} day${s >= 172800 ? 's' : ''}`
    : s >= 3600 ? `${+(s / 3600).toFixed(1)} h` : `${Math.round(s / 60)} min`;

  async function loadAuctionPeriods() {   // the lengths the game offers, from the same call its auction form makes
    const r = await GET('auctions/create');
    let secs = r.type === 'error' ? [] : (r.payload?.periods ?? [])
      .map(p => Number(typeof p === 'object' && p !== null ? (p.seconds ?? p.period ?? p.value ?? p.id) : p))
      .filter(n => Number.isFinite(n) && n > 0);
    if (!secs.length) secs = [600];       // the game's own default
    const prev = auctPeriod.value;
    auctPeriod.innerHTML = secs.map(s => `<option value="${s}">${fmtPeriod(s)}</option>`).join('');
    auctPeriod.value = prev && secs.includes(Number(prev)) ? prev : (secs.includes(600) ? '600' : String(secs[0]));
  }

  // Sends one batch. If the batch is refused it is retried car by car, so one bad car cannot block the rest.
  async function auctionSend(batch, period) {
    const body = { action: 'auction', vehicle_ids: batch.map(b => b.v.id),
      minimum_bids: Object.fromEntries(batch.map(b => [b.v.id, b.price])), period };
    for (let attempt = 0; attempt < 3 && !stop.auct && !_dead; attempt++) {
      const r = await POST('garage/action', body);
      if (r.type !== 'error') return { listed: batch.length, failed: [] };
      const msg = r.context?.message ?? r.error?.message ?? '';
      if (isPrisonError(msg)) { await waitOutPrison(auctStat, auctTimer); continue; }
      // The game says how many auction slots are left ("you can open 0"): stop hammering when it is full,
      // and when only a few slots remain list just that many.
      const lim = msg.match(/you can open (\d+)/i);
      if (lim) {
        const open = Number(lim[1]);
        if (open <= 0) return { listed: 0, failed: [], full: true };
        if (batch.length > open) { const r1 = await auctionSend(batch.slice(0, open), period); return { listed: r1.listed, failed: r1.failed, full: true }; }
      }
      const wait = parseWait(msg);
      if (wait !== null) { const ms = Math.max(wait, 2000); const cancel = startCountdown(auctTimer, ms); await sleep(ms); cancel(); continue; }
      if (isRetryableError(msg)) { await sleep(10_000); continue; }
      if (batch.length > 1) {
        let listed = 0; const failed = [];
        for (const b of batch) {
          if (stop.auct || _dead) break;
          const one = await auctionSend([b], period);
          listed += one.listed; failed.push(...one.failed);
        }
        return { listed, failed };
      }
      return { listed: 0, failed: [{ name: batch[0].v.name, msg: msg || 'refused' }] };
    }
    return { listed: 0, failed: batch.map(b => ({ name: b.v.name, msg: 'gave up after retries' })) };
  }

  function auctionSummaryLine(batch) {
    const s = batch.map(b => `${b.v.name} $${b.price.toLocaleString()}`).join(', ');
    return s.length > 150 ? s.slice(0, 147) + '...' : s;
  }

  async function runAuctionAll() {
    log('Auction all cars: started', 'info');
    try { await loadAuctionPeriods(); } catch (e) { /* keep whatever the list shows */ }
    while (!stop.auct && !_dead) {
      const plan = await auctionPlan();
      if (plan.error) { log('Auction all cars: ' + plan.error, 'err'); auctTog.checked = false; setStat(auctStat, 'ERROR'); return; }
      const period = parseInt(auctPeriod.value, 10) || 600;
      log(`Auction all cars: ${plan.items.length} to list for ${fmtPeriod(period)} each; skipping ${plan.locked} locked, ${plan.inUse} in use or already listed`, 'info');
      if (plan.noPrice.length) log(`  no usable price for ${plan.noPrice.length} car(s) (check the Garage Tracker price fields): ${plan.noPrice.slice(0, 5).join(', ')}${plan.noPrice.length > 5 ? '...' : ''}`, 'warn');

      let listed = 0, failedCount = 0, streak = 0, streakMsg = '';
      for (let i = 0; i < plan.items.length && !stop.auct && !_dead; i += AUCT_BATCH) {
        const batch = plan.items.slice(i, i + AUCT_BATCH);
        const res = await auctionSend(batch, period);
        listed += res.listed; failedCount += res.failed.length;
        if (res.listed) log(`Listed ${res.listed}: ${auctionSummaryLine(batch)}`, 'good');
        for (const f of res.failed) log(`Could not list ${f.name}: ${f.msg}`, 'err');
        if (res.full) { log('Auction all cars: you are at the game\'s limit of running auctions, stopping until some end', 'warn'); break; }
        // The same refusal three times in a row means something general (a limit, say): stop instead of hammering.
        if (res.failed.length && !res.listed) {
          const m = res.failed[0].msg;
          streak = m === streakMsg ? streak + 1 : 1; streakMsg = m;
          if (streak >= 3) { log('Auction all cars: stopping, the game keeps refusing with the same message', 'warn'); break; }
        } else { streak = 0; streakMsg = ''; }
      }
      log(`Auction all cars: done, ${listed} listed${failedCount ? `, ${failedCount} failed` : ''}`, listed ? 'good' : 'info');

      if (!auctRepeat.checked || stop.auct || _dead) break;
      setStat(auctStat, 'WAITING');
      const cancel = startCountdown(auctTimer, 600000);
      try { for (let t = 0; t < 600 && !stop.auct && !_dead; t += 5) await sleep(5000); } finally { cancel(); }
      if (!stop.auct && !_dead) setStat(auctStat, 'RUNNING');
    }
    auctTog.checked = false;
    setStat(auctStat, 'OFF');
  }

  // "Preview" shows exactly what a run would do, without listing anything.
  auctPreview.addEventListener('click', async () => {
    auctPreview.disabled = true;
    try {
      if (!auctPeriod.value) await loadAuctionPeriods();
      const plan = await auctionPlan();
      if (plan.error) { log('Auction preview: ' + plan.error, 'warn'); return; }
      const period = parseInt(auctPeriod.value, 10) || 600;
      log(`Auction preview: ${plan.items.length} car(s) would be listed for ${fmtPeriod(period)} each; ${plan.locked} locked and ${plan.inUse} in use or already listed would be skipped`, 'info');
      const groups = new Map();
      for (const it of plan.items) { const k = `${it.kind} $${it.price.toLocaleString()}`; groups.set(k, (groups.get(k) ?? 0) + 1); }
      for (const [k, n] of [...groups].slice(0, 12)) log(`  ${n} x ${k}`, 'info');
      if (groups.size > 12) log(`  ...and ${groups.size - 12} more price groups`, 'info');
      if (plan.noPrice.length) log(`  no usable price for: ${plan.noPrice.slice(0, 5).join(', ')}${plan.noPrice.length > 5 ? '...' : ''}`, 'warn');
    } catch (e) {
      log('Auction preview failed: ' + ((e && e.message) || e), 'err');
    } finally { auctPreview.disabled = false; }
  });


  // ── Auto-buy mods ───────────────────────────────────────────────────────────
  // Spends Mod Coins, Hustle Coins or money in the Black Market's stores (blackmarket/store?id=mod_coin / hustle_coin / money).
  //  list:  GET blackmarket/store?id=mod_coin -> payload { detail: "3,599" (the coin balance), products: [{ id: "body_kit-item:mod_coin",
  //         hash, title: "Body Kit", cost_string: "40 Mod Coins", owned_count, is_affordable, wait_until, locked_message,
  //         daily_limit, daily_limit_used }] }
  //  buy:   the Black Market's own buy call, the same one the weapon deals use: POST blackmarket { store_id, deal_id, hash },
  //         answered with "You paid 40 Mod Coins for Body Kit."
  // A pass buys ONE of every wanted mod that fits, cheapest first, then looks at the store again and repeats, so the coins
  // are spread over the mods instead of all going on the cheapest one. It stops when nothing more fits, and looks again
  // every 10 minutes (more coins may have come in).
  // <mods-pure>
  const MODS_NEVER = ['exhaust_flamethrower'];   // mods that are never bought (the product id starts with one of these)
  const modsNum = t => { const n = Number(String(t ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && String(t ?? '').match(/\d/) ? n : null; };   // "1,000 Mod Coins" -> 1000
  function modsParseStore(payload) {        // -> { coins, items: [{ id, hash, title, cost, owned, blocked }] } or { error }
    const products = Array.isArray(payload?.products) ? payload.products : null;
    if (!products) return { error: 'the Mod Coin store did not list any products' };
    const coins = modsNum(payload?.detail);
    if (coins === null) return { error: 'the store did not say how many Mod Coins you have' };
    const items = [];
    for (const p of products) {
      const cost = modsNum(p?.cost_string);
      if (!p || !p.id || !p.hash || !cost || cost <= 0) continue;
      if (MODS_NEVER.some(k => String(p.id).startsWith(k + '-'))) continue;
      const limited = p.daily_limit != null && Number(p.daily_limit_used) >= Number(p.daily_limit);
      items.push({ id: String(p.id), hash: String(p.hash), title: String(p.title ?? p.id), cost, owned: Number(p.owned_count) || 0,
        blocked: !!(p.locked_message || p.wait_until || p.is_affordable === false || limited) });
    }
    return { coins, items };
  }
  // Which products a store run may buy. picked = the product ids ticked in the panel. Nothing ticked means every product
  // in the Mod Coin store (blankMeansAll) and nothing in the others.
  function modsChosen(id, picked, blankMeansAll = true) {
    return picked && picked.size ? picked.has(id) : !!blankMeansAll;
  }
    // One pass: the mods to buy (one of each), cheapest first. cap = own at most this many of a mod (0 = no limit),
  // keep = leave at least this many coins unspent.
  function modsRound(items, coins, cap, keep) {
    const buy = []; let left = coins;
    for (const it of [...items].sort((a, b) => a.cost - b.cost || a.title.localeCompare(b.title))) {
      if (it.blocked) continue;
      if (cap > 0 && it.owned >= cap) continue;
      if (left - it.cost < keep) continue;
      buy.push(it); left -= it.cost;
    }
    return { buy, left };
  }
  // Everything a run would buy from this store state (what "preview" shows): passes repeated until nothing fits.
  function modsPlan(items, coins, cap, keep, maxPasses = 500) {
    const counts = new Map(); let left = coins, spent = 0, n = 0;
    let cur = items.map(it => ({ ...it }));
    for (let pass = 0; pass < maxPasses; pass++) {
      const r = modsRound(cur, left, cap, keep);
      if (!r.buy.length) break;
      for (const it of r.buy) { it.owned++; counts.set(it.title, (counts.get(it.title) ?? 0) + 1); spent += it.cost; n++; }
      left = r.left;
    }
    return { counts, spent, bought: n, left };
  }
  // </mods-pure>

  // The stores it can shop in.
  //  Mod Coin store: with no mod ticked every mod is bought, and passes repeat until the coins are spent ("Own up to" and
  //  "Keep coins" apply here).
  //  Hustle Coin store and Money store: ONLY the items ticked in the panel are bought (none ticked = nothing), and each ticked item is
  //  bought at most once per check, so nothing can be bought over and over; the game's own cooldowns still apply.
  const modsStores = () => [
    { id: 'mod_coin',    label: 'Mod Coin store',    all: true,  repeat: true,  cur: n => n.toLocaleString() + ' Mod Coins' },
    { id: 'hustle_coin', label: 'Hustle Coin store', all: false, repeat: false, cur: n => n.toLocaleString() + ' Hustle Coins' },
    { id: 'money',       label: 'Money store',       all: false, repeat: false, cur: n => '$' + n.toLocaleString() },
  ];
  const modsPicked = storeId => new Set([...shadow.querySelectorAll('input[data-mods-store="' + storeId + '"]:checked')].map(c => c.dataset.pid));
  const modsActive = s => s.all || modsPicked(s.id).size > 0;          // a store with nothing ticked (and not "all") is skipped
  const modsOpts = () => ({ cap: Math.max(0, parseInt(modsCap.value, 10) || 0), keep: Math.max(0, parseInt(modsKeep.value, 10) || 0) });

  async function modsLoad(storeId) {
    const r = await GET('blackmarket/store?id=' + storeId);
    if (r.type === 'error') return { error: r.context?.message ?? 'could not load the store' };
    const p = r.payload;
    if (p && Array.isArray(p.products) && modsNum(p.detail) === null) {
      const bm = await GET('blackmarket');
      const st = bm.type !== 'error' ? (bm.payload?.stores ?? []).find(s => s.id === storeId) : null;
      if (st?.detail != null) return modsParseStore({ ...p, detail: st.detail });
    }
    return modsParseStore(p);
  }

  // One purchase. Waits out prison and "try again in N seconds" replies and retries a few times; anything else is a refusal.
  async function modsBuy(it, storeId) {
    for (let attempt = 0; attempt < 3 && !stop.mods && !_dead; attempt++) {
      const r = await POST('blackmarket', { store_id: storeId, deal_id: it.id, hash: it.hash });
      if (r.type !== 'error') return { ok: true, msg: r.context?.message ?? '' };
      const msg = r.context?.message ?? r.error?.message ?? '';
      if (isPrisonError(msg)) { await waitOutPrison(modsStat, modsTimer); continue; }
      const wait = parseWait(msg);
      if (wait !== null) { const ms = Math.max(wait, 2000); const cancel = startCountdown(modsTimer, ms); await sleep(ms); cancel(); continue; }
      if (isRetryableError(msg)) { await sleep(10_000); continue; }
      return { ok: false, msg: msg || 'refused' };
    }
    return { ok: false, msg: 'gave up after retries' };
  }

  // Shops one store. Returns { bought: Map(title -> count), spent, error?, gaveUp? }.
  async function modsRunStore(store) {
    const bought = new Map(); let spent = 0, streak = 0, lastFail = '', gaveUp = false;
    const o = modsOpts();
    for (let pass = 0; pass < (store.repeat ? 100 : 1) && !stop.mods && !_dead && !gaveUp; pass++) {
      const st = await modsLoad(store.id);
      if (st.error) return { bought, spent, error: st.error };
      const picked = modsPicked(store.id), items = st.items.filter(it => modsChosen(it.id, picked, store.all));
      const { buy } = modsRound(items, st.coins, store.repeat ? o.cap : 0, store.repeat ? o.keep : 0);
      if (!buy.length) break;
      for (const it of buy) {
        if (stop.mods || _dead) break;
        const res = await modsBuy(it, store.id);
        if (res.ok) { bought.set(it.title, (bought.get(it.title) ?? 0) + 1); spent += it.cost; streak = 0; lastFail = ''; }
        else {
          log(`Could not buy ${it.title} (${store.label}): ${res.msg}`, 'err');
          streak = res.msg === lastFail ? streak + 1 : 1; lastFail = res.msg;
          if (streak >= 3) { log('Auto-buy mods: stopping, the game keeps refusing with the same message', 'warn'); gaveUp = true; break; }
        }
        await sleep(400);
      }
    }
    return { bought, spent, gaveUp };
  }

  async function runMods() {
    log('Auto-buy mods: started', 'info');
    while (!stop.mods && !_dead) {
      for (const store of modsStores()) {
        if (stop.mods || _dead) break;
        if (!modsActive(store)) continue;
        const res = await modsRunStore(store);
        const n = [...res.bought.values()].reduce((a, b) => a + b, 0);
        if (n) log(`Auto-buy (${store.label}): bought ${n} for ${store.cur(res.spent)}: ` + [...res.bought].map(([t, c]) => `${c} x ${t}`).join(', '), 'good');
        else if (!res.error && !res.gaveUp) log(`Auto-buy (${store.label}): nothing to buy right now`, 'info');
        if (res.error) { log(`Auto-buy (${store.label}): ${res.error}`, 'err'); modsTog.checked = false; setStat(modsStat, 'ERROR'); return; }
        if (res.gaveUp) { modsTog.checked = false; setStat(modsStat, 'ERROR'); return; }
      }
      if (stop.mods || _dead) break;
      setStat(modsStat, 'WAITING');
      const cancel = startCountdown(modsTimer, 600000);
      try { for (let t = 0; t < 600 && !stop.mods && !_dead; t += 5) await sleep(5000); } finally { cancel(); }
      if (!stop.mods && !_dead) setStat(modsStat, 'RUNNING');
    }
    modsTog.checked = false;
    setStat(modsStat, 'OFF');
  }

  // "Preview" shows what a run would buy with what you have now, store by store, without buying anything.
  modsPreview.addEventListener('click', async () => {
    modsPreview.disabled = true;
    try {
      const o = modsOpts();
      for (const store of modsStores()) {
        if (!modsActive(store)) { log(`Preview (${store.label}): nothing ticked, so nothing would be bought`, 'info'); continue; }
        const st = await modsLoad(store.id);
        if (st.error) { log(`Preview (${store.label}): ${st.error}`, 'warn'); continue; }
        const picked = modsPicked(store.id), items = st.items.filter(it => modsChosen(it.id, picked, store.all));
        const p = store.repeat ? modsPlan(items, st.coins, o.cap, o.keep) : modsPlan(items, st.coins, 0, 0, 1);
        log(`Preview (${store.label}): you have ${store.cur(st.coins)}; a run would buy ${p.bought} item(s) for ${store.cur(p.spent)}, leaving ${store.cur(p.left)}` +
            (items.length ? '' : ' (nothing ticked is on sale in this store)'), 'info');
        for (const [t, c] of [...p.counts].sort((a, b) => b[1] - a[1]).slice(0, 12)) log(`  ${c} x ${t}`, 'info');
        if (p.counts.size > 12) log(`  ...and ${p.counts.size - 12} more`, 'info');
      }
    } catch (e) {
      log('Preview failed: ' + ((e && e.message) || e), 'err');
    } finally { modsPreview.disabled = false; }
  });

  // "all" / "none" buttons of the three lists
  for (const b of shadow.querySelectorAll('[data-mods-set]')) {
    b.addEventListener('click', () => {
      const [store, what] = b.dataset.modsSet.split(':');
      for (const c of shadow.querySelectorAll('input[data-mods-store="' + store + '"]')) {
        if (c.checked !== (what === 'all')) { c.checked = what === 'all'; c.dispatchEvent(new Event('change', { bubbles: true })); }
      }
    });
  }

  // ── Garage picture grid ─────────────────────────────────────────────────────
  // Draws the garage as ONE picture (car photo + name + quantity per card, like the game's own garage cards) on a
  // canvas, uploads it the same way the profile editor's "Add image" button does (POST images), and the tracker then
  // puts it in the profile as [imgupload]reference[/imgupload].
  // The car photos live on vehicle-images.gangsternation.net, which sends no CORS headers, so they are read through the
  // separate "GN Image Bridge" userscript (window.__gnFetchImage). Without it no photos can be drawn and the tracker
  // keeps writing the text list instead.
  const GT_GRID = {
    COLS: 3,         // cards per row
    CARD_W: 250,     // card width in px (before SCALE)
    CARD_H: 70,      // card height in px
    IMG_W: 96,       // width of the car photo inside the card (smaller = more room for the name)
    GAP: 4,          // space between cards
    PAD: 6,          // margin round the whole picture
    SCALE: 2,        // pixel density: 2 keeps text sharp when the profile shows the picture smaller
    MAX_CARDS: 120,  // safety cap on how many different cars are drawn (if exceeded, Vinny cars are dropped first, Millis last)
    HEADERS: true,   // draw the Heist Vehicles / Vinny / Millis headings
    NEON: true,      // gold glowing text + gold outlines on the cards, same card font (false = the plain grey look)
    FLICKER: true,   // neon look only: make the picture an animated GIF that flickers like a neon sign (false = still PNG picture)
    NEON_PAD: 14,    // neon look: margin round the picture (the glow needs room)
    NEON_GAP: 8,     // neon look: space between cards
    // flicker: this many randomly chosen cards blink, FLICKER_GROUP of them at the same moment (a group is picked from
    // FLICKER_REACH cards that sit next to each other, so the blink frame stays small). Few frames and small frames keep the
    // file light: the whole-picture blink lagged the browser, and a version with ~100 frames made the server answer HTTP 500.
    FLICKER_CARDS: 10,
    FLICKER_GROUP: [2, 3],
    FLICKER_REACH: 6,
    FLICKER_GAP: [800, 2400],   // ms the picture rests before the next group blinks (a random time in this range)
    FLICKER_START: 1500,        // ms the steady lit picture is shown at the start of every loop
    // paged picture: when a category has more cars than PAGE_COLS x PAGE_ROWS, the picture slides to the next page of cards every
    // PAGE_HOLD ms, all categories at the same moment (PAGED: false = one long picture with every card, as before).
    // PAGE_SLIDE = the ms of each in-between frame of a slide (more entries = smoother but a bigger file).
    // PAGE_MAX = most pages drawn per category (more cars than that are left off, to keep the file small).
    PAGED: true,
    PAGE_COLS: 3,
    PAGE_ROWS: 6,
    PAGE_MAX: 6,
    PAGE_HOLD: 4000,
    PAGE_SLIDE: [40, 40, 40, 40],
    FONT: "Bahnschrift, 'Segoe UI', Arial, sans-serif",   // card font: any font installed on THIS PC (the picture is uploaded, so viewers need nothing)
  };

  // Same grouping as the text block: Millis (value >= $1M), then Heist vehicles, everything else is Vinny.
  function garageSections(vehicles) {
    const buckets = { heist: new Map(), vinny: new Map(), millis: new Map() };
    const millisNames = garageMillisNames(vehicles);   // judged on undamaged value, see garageBaseValue
    for (const v of vehicles) {
      const name  = (v.name ?? v.vehicle_name ?? v.model ?? '(unknown)').trim();
      const nl    = name.toLowerCase();
      const value = v.value ?? v.price ?? 0;
      const kind  = millisNames.has(nl) ? 'millis' : isHeist(nl) ? 'heist' : 'vinny';
      const m = buckets[kind];
      let e = m.get(name);
      if (!e) {
        e = { name, count: 0, imageUrl: v.image_url || null,
              price: kind === 'millis' ? formatMilliPrice(value) : kind === 'heist' ? heistPrice(nl) : null };
        m.set(name, e);
      }
      e.count++;
      if (!e.imageUrl && v.image_url) e.imageUrl = v.image_url;
    }
    const sorted = m => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
    return [
      { title: 'Heist Vehicles', note: '',              cars: sorted(buckets.heist)  },
      { title: 'Vinny',          note: `Vinny: ${vinnyPriceLabel()}`,  cars: sorted(buckets.vinny)  },
      { title: 'Millis',         note: '',              cars: sorted(buckets.millis) },
    ].filter(s => s.cars.length);
  }

  // Keeps at most `max` different cars. The rarest/most valuable are kept first (Millis, then Heist, then Vinny) so a
  // long garage never loses its Millis cars; the sections themselves stay in their normal display order.
  function gtLimitCards(sections, max) {
    const order = ['Millis', 'Heist Vehicles', 'Vinny'];
    let budget = max; const keep = new Map();
    for (const title of order) {
      const s = sections.find(x => x.title === title);
      if (!s) continue;
      const n = Math.min(s.cars.length, Math.max(0, budget));
      keep.set(title, n); budget -= n;
    }
    return sections.map(s => ({ ...s, cars: s.cars.slice(0, keep.get(s.title) || 0) })).filter(s => s.cars.length);
  }

  const _gtImgCache = new Map();   // url -> decoded <img>. Failures are not cached, so a retry can succeed.
  async function gtLoadImage(url, errs) {
    if (!url) return null;
    if (_gtImgCache.has(url)) return _gtImgCache.get(url);
    if (typeof window.__gnFetchImage !== 'function') { errs.add('GN Image Bridge is not installed'); return null; }
    try {
      const dataUrl = await window.__gnFetchImage(url);
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej('could not decode picture');
        i.src = dataUrl;
      });
      _gtImgCache.set(url, img);
      return img;
    } catch (e) { errs.add(String((e && e.message) || e)); return null; }
  }

  // Break a name into at most maxLines lines that fit maxW; the last line gets an ellipsis if text was cut.
  function gtWrap(ctx, text, maxW, maxLines) {
    const lines = []; let cur = '';
    for (const w of text.split(/\s+/).filter(Boolean)) {
      const t = cur ? cur + ' ' + w : w;
      if (cur && ctx.measureText(t).width > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    const cut = lines.length > maxLines;
    if (cut) lines.length = maxLines;
    const fit = (s, force) => {
      if (!force && ctx.measureText(s).width <= maxW) return s;
      while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
      return s.trimEnd() + '…';
    };
    return lines.map((l, i) => fit(l, cut && i === lines.length - 1));
  }

  // ---- Neon look: glowing gold text + gold outlines on the cards (the cards keep their own font), optionally flickering ----
  // <gt-gif>
  // The flicker is an animated GIF (browsers and image hosts keep a GIF moving; a PNG's animation can get lost). Frame 0
  // is the normal lit picture. Every dip is a small overlay frame drawn over it and then undone again (GIF disposal
  // method 3), so the file stays only a little bigger than the still picture; the waits in between are 1x1 clear frames.
  // A GIF frame has at most 256 colours, so each frame gets its own palette made from the pixels it shows.

  // The encoder works in small slices so the page never freezes: every heavy function is a generator that hands control back
  // now and then (gtTick is true once ~10 ms of work have passed). gtDrain runs one to the end at once (tests, tiny jobs);
  // gtDrainAsync lets the browser draw and answer clicks between the slices.
  let _gtSlice = 0;
  const gtTick = () => { const t = performance.now(); if (t - _gtSlice > 10) { _gtSlice = t; return true; } return false; };
  function gtDrain(g) { let r; _gtSlice = performance.now(); while (!(r = g.next()).done); return r.value; }
  let _gtChan = null;
  const gtLater = () => new Promise(res => { if (!_gtChan) _gtChan = new MessageChannel(); _gtChan.port1.onmessage = () => res(); _gtChan.port2.postMessage(0); });
  async function gtDrainAsync(g) { let r; _gtSlice = performance.now(); while (!(r = g.next()).done) { await gtLater(); _gtSlice = performance.now(); } return r.value; }

  // Palette of up to maxColors made from the pixels listed in `pick` (pixel numbers; null = every pixel). A 5-bit
  // histogram is cut into boxes of about equal weight (median cut), then a few rounds of k-means polish it: every
  // histogram colour joins its nearest palette colour and each palette colour moves to the real average of its members.
  function* gtGifPaletteG(rgba, pick, maxColors) {
    const n = pick ? pick.length : rgba.length >> 2;
    const cnt = new Uint32Array(32768), sr = new Uint32Array(32768), sg = new Uint32Array(32768), sb = new Uint32Array(32768);
    for (let k = 0; k < n; k++) {
      const p = (pick ? pick[k] : k) * 4, r = rgba[p], g = rgba[p + 1], b = rgba[p + 2], key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      cnt[key]++; sr[key] += r; sg[key] += g; sb[key] += b;
      if ((k & 16383) === 0 && gtTick()) yield;
    }
    const bins = []; for (let i = 0; i < 32768; i++) if (cnt[i]) bins.push(i);
    const boxes = [bins], weight = box => { let t = 0; for (const i of box) t += cnt[i]; return t; };
    while (boxes.length < maxColors) {
      if (gtTick()) yield;
      let bi = -1, best = 0;
      boxes.forEach((b, i) => { if (b.length > 1) { const t = weight(b); if (t > best) { best = t; bi = i; } } });
      if (bi < 0) break;                                           // every box is a single colour already
      const box = boxes[bi];
      let r0 = 31, r1 = 0, g0 = 31, g1 = 0, b0 = 31, b1 = 0;
      for (const i of box) { const r = i >> 10, g = (i >> 5) & 31, b = i & 31; if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (b < b0) b0 = b; if (b > b1) b1 = b; }
      const ax = (r1 - r0) >= (g1 - g0) && (r1 - r0) >= (b1 - b0) ? 10 : (g1 - g0) >= (b1 - b0) ? 5 : 0;
      box.sort((x, y) => ((x >> ax) & 31) - ((y >> ax) & 31) || x - y);
      let acc = 0, cut = 1;
      for (let j = 0; j < box.length - 1; j++) { acc += cnt[box[j]]; cut = j + 1; if (acc * 2 >= best) break; }
      boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
    }
    const pal = boxes.map(box => { let c = 0, r = 0, g = 0, b = 0; for (const i of box) { c += cnt[i]; r += sr[i]; g += sg[i]; b += sb[i]; } return [Math.round(r / c), Math.round(g / c), Math.round(b / c)]; });
    const m = bins.length, P = pal.length;
    if (P > 1 && m > P) {
      const mr = new Float64Array(m), mg = new Float64Array(m), mb = new Float64Array(m), mw = new Float64Array(m);
      bins.forEach((i, k) => { mw[k] = cnt[i]; mr[k] = sr[i] / cnt[i]; mg[k] = sg[i] / cnt[i]; mb[k] = sb[i] / cnt[i]; });
      for (let round = 0; round < 5; round++) {
        const wr = new Float64Array(P), wg = new Float64Array(P), wb = new Float64Array(P), ww = new Float64Array(P);
        for (let k = 0; k < m; k++) {
          if ((k & 63) === 0 && gtTick()) yield;
          let bd = Infinity, bj = 0;
          for (let j = 0; j < P; j++) { const q = pal[j], dr = q[0] - mr[k], dg = q[1] - mg[k], db = q[2] - mb[k], d = dr * dr + dg * dg + db * db; if (d < bd) { bd = d; bj = j; } }
          wr[bj] += mr[k] * mw[k]; wg[bj] += mg[k] * mw[k]; wb[bj] += mb[k] * mw[k]; ww[bj] += mw[k];
        }
        for (let j = 0; j < P; j++) if (ww[j] > 0) pal[j] = [Math.round(wr[j] / ww[j]), Math.round(wg[j] / ww[j]), Math.round(wb[j] / ww[j])];
      }
    }
    return pal;
  }
  function gtGifPalette(...a) { return gtDrain(gtGifPaletteG(...a)); }
  // colour -> nearest palette index. A colour that is in the palette gets its own index; any other is answered from a
  // table with 6 bits per channel that fills in as colours come up, so a picture with millions of different colours
  // still needs only a few thousand real searches (and no big cache).
  function gtGifIndexer(pal) {
    const n = pal.length, lut = new Int16Array(262144).fill(-1), exact = new Map();
    pal.forEach((q, i) => { const k = (q[0] << 16) | (q[1] << 8) | q[2]; if (!exact.has(k)) exact.set(k, i); });
    const search = (r, g, b) => {
      let bd = Infinity, v = 0;
      for (let i = 0; i < n; i++) { const q = pal[i], d = (q[0] - r) * (q[0] - r) + (q[1] - g) * (q[1] - g) + (q[2] - b) * (q[2] - b); if (d < bd) { bd = d; v = i; } }
      return v;
    };
    return (r, g, b) => {
      const hit = exact.get((r << 16) | (g << 8) | b);
      if (hit !== undefined) return hit;
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let v = lut[key];
      if (v < 0) { v = search((r & 252) + 2, (g & 252) + 2, (b & 252) + 2); lut[key] = v; }
      return v;
    };
  }
  // GIF's LZW. px = colour indices, minCode = bits per index (8 for 256 colours). Returns the image data as GIF wants it:
  // the minimum-code-size byte, the data in blocks of up to 255 bytes, and the closing 0 byte. The dictionary is a flat
  // table (prefix code * 256 + next index); an entry only counts if it carries the current "generation", so a clear code
  // empties it instantly.
  function* gtGifLzwG(px, minCode) {
    const clear = 1 << minCode, eoi = clear + 1;
    let buf = new Uint8Array(1 << 16), len = 0;
    const put = b => { if (len === buf.length) { const o = new Uint8Array(len * 2); o.set(buf); buf = o; } buf[len++] = b; };
    let codeSize = minCode + 1, next = eoi + 1, acc = 0, nb = 0, gen = 1;
    const val = new Int32Array(4096 * 256), stamp = new Uint32Array(4096 * 256);
    const emit = c => { acc |= c << nb; nb += codeSize; while (nb >= 8) { put(acc & 255); acc >>>= 8; nb -= 8; } };
    const grow = () => { if (next > (1 << codeSize) - 1 && codeSize < 12) codeSize++; };
    emit(clear);
    let prefix = px[0];
    for (let i = 1; i < px.length; i++) {
      if ((i & 32767) === 0 && gtTick()) yield;
      const s = px[i], key = prefix * 256 + s;
      if (stamp[key] === gen) { prefix = val[key]; continue; }
      emit(prefix);
      grow();
      if (next < 4096) { stamp[key] = gen; val[key] = next++; }
      else { emit(clear); gen++; next = eoi + 1; codeSize = minCode + 1; }
      prefix = s;
    }
    emit(prefix);
    grow();
    emit(eoi);
    if (nb > 0) put(acc & 255);
    const blocks = Math.ceil(len / 255), out = new Uint8Array(1 + len + blocks + 1);
    out[0] = minCode;
    let o = 1;
    for (let p = 0; p < len; p += 255) { const k = Math.min(255, len - p); out[o++] = k; out.set(buf.subarray(p, p + k), o); o += k; }
    return out;
  }
  function gtGifLzw(...a) { return gtDrain(gtGifLzwG(...a)); }
  // Maps pixels to palette indices with error diffusion (Floyd-Steinberg, alternating direction), so a smooth glow becomes
  // fine grain instead of visible bands. Only the box x0,y0,w,h is used, and with `mask` only the pixels it marks (the
  // others get index `skip`). A flat colour that is in the palette has no error, so flat areas stay clean.
  function* gtGifDitherG(rgba, W, x0, y0, w, h, mask, pal, skip) {
    const out = new Uint8Array(w * h), nearest = gtGifIndexer(pal), cl = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
    const DAMP = 0.8;   // only 80% of each pixel's error is passed on: noticeably less grain and a smaller file, the glow still has no visible bands
    let cur = new Float32Array((w + 2) * 3), nxt = new Float32Array((w + 2) * 3);
    for (let y = 0; y < h; y++) {
      if (gtTick()) yield;
      const dir = (y & 1) === 0 ? 1 : -1;
      nxt.fill(0);
      for (let k = 0; k < w; k++) {
        const x = dir > 0 ? k : w - 1 - k, i = (y0 + y) * W + x0 + x, e = (x + 1) * 3;
        if (mask && !mask[i]) { out[y * w + x] = skip; continue; }
        const p = i * 4, r = cl(rgba[p] + cur[e]), g = cl(rgba[p + 1] + cur[e + 1]), b = cl(rgba[p + 2] + cur[e + 2]);
        const v = nearest(r, g, b), q = pal[v], d = dir * 3;
        out[y * w + x] = v;
        const e0 = (r - q[0]) * DAMP, e1 = (g - q[1]) * DAMP, e2 = (b - q[2]) * DAMP;
        cur[e + d] += e0 * 7 / 16; cur[e + d + 1] += e1 * 7 / 16; cur[e + d + 2] += e2 * 7 / 16;
        nxt[e - d] += e0 * 3 / 16; nxt[e - d + 1] += e1 * 3 / 16; nxt[e - d + 2] += e2 * 3 / 16;
        nxt[e] += e0 * 5 / 16; nxt[e + 1] += e1 * 5 / 16; nxt[e + 2] += e2 * 5 / 16;
        nxt[e + d] += e0 / 16; nxt[e + d + 1] += e1 / 16; nxt[e + d + 2] += e2 / 16;
      }
      const tmp = cur; cur = nxt; nxt = tmp;
    }
    return out;
  }
  function gtGifDither(...a) { return gtDrain(gtGifDitherG(...a)); }
  // Who blinks, and when. n random cards (out of total) blink at the same moment in groups of cfg.group cards (a number, or [fewest, most]); the cards of a group
  // are picked from cards that sit close together (cards are numbered in picture order, cfg.reach is how many nearby cards a
  // group is picked from), so the blink frame stays small. Each group gets one quick stutter of 2 or 3 dips (light or deep)
  // and the lit picture rests in between. Returns { baseMs, steps: [{ cards, level, ms }] }; cards [] is a wait, level 'd1' a
  // light dip, 'd2' a deep one. The steps always start and end with a wait and never have two waits in a row.
  function gtFlickerPlan(total, n, cfg, rnd) {
    const gl = Array.isArray(cfg.group) ? cfg.group : [cfg.group || 1, cfg.group || 1];
    const lo = Math.max(1, gl[0]), hi = Math.max(lo, gl[1]), reach = Math.max(hi, cfg.reach || hi);
    n = Math.max(0, Math.min(n, total));
    const free = Array.from({ length: total }, (_, i) => i), groups = [];
    for (let got = 0; got < n;) {
      let want = Math.min(lo + Math.floor(rnd() * (hi - lo + 1)), n - got);
      if (n - got - want === 1) want = want < hi ? want + 1 : want - 1;      // never leave one lonely card for the last group
      want = Math.max(1, Math.min(want, n - got));
      const a = free[Math.floor(rnd() * free.length)];
      const near = free.slice().sort((x, y) => Math.abs(x - a) - Math.abs(y - a) || x - y).slice(0, Math.max(want, reach));
      for (let i = near.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = near[i]; near[i] = near[j]; near[j] = t; }
      const pick = near.slice(0, want).sort((x, y) => x - y);
      for (const c of pick) free.splice(free.indexOf(c), 1);
      groups.push(pick); got += want;
    }
    const between = (lo, hi) => Math.round(lo + rnd() * (hi - lo)), steps = [];
    for (const cards of groups) {
      steps.push({ cards: [], level: '', ms: between(cfg.gap[0], cfg.gap[1]) });
      const dips = 2 + Math.floor(rnd() * 2);
      for (let k = 0; k < dips; k++) {
        if (k) steps.push({ cards: [], level: '', ms: between(50, 110) });
        steps.push({ cards, level: rnd() < 0.5 ? 'd1' : 'd2', ms: between(45, 80) });
      }
    }
    if (steps.length) steps.push({ cards: [], level: '', ms: between(cfg.gap[0], cfg.gap[1]) });
    return { baseMs: cfg.start, steps };
  }
  // base: RGBA pixels (W*H*4) of the lit picture, baseMs: how long it is shown first. frames: [{ rgba, ms }] where rgba
  // is the whole picture as it looks during that frame (same size), or null for "just the lit picture" (a wait). A frame
  // may instead cover only a rectangle: { x, y, w, h, rgba, ms }, where rgba holds just that rectangle (a small frame is
  // much lighter for a browser to play). The same rgba array may be used again and again, it is encoded once. Returns the
  // GIF bytes; it loops forever.
  function* gtGifG(W, H, base, baseMs, frames) {
    const parts = [], u16 = v => [v & 255, (v >> 8) & 255], cs = ms => Math.max(2, Math.round(ms / 10));
    const add = a => parts.push(a instanceof Uint8Array ? a : Uint8Array.from(a));
    const table = (pal, size) => { const t = new Uint8Array(size * 3); pal.forEach((c, i) => t.set(c, i * 3)); return t; };
    add([71, 73, 70, 56, 57, 97, ...u16(W), ...u16(H), 0x70, 0, 0]);                                   // GIF89a, screen, no global table
    add([0x21, 0xFF, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0]);                  // NETSCAPE2.0: loop forever
    // the lit picture: whole frame, its own 256 colours
    const pal0 = yield* gtGifPaletteG(base, null, 256), px0 = yield* gtGifDitherG(base, W, 0, 0, W, H, null, pal0, 0);
    add([0x21, 0xF9, 4, 0x04, ...u16(cs(baseMs)), 0, 0]);
    add([0x2C, 0, 0, 0, 0, ...u16(W), ...u16(H), 0x87]); add(table(pal0, 256)); add(yield* gtGifLzwG(px0, 8));
    // an overlay: only the pixels that differ from the lit picture (in their bounding box), the rest transparent
    const layers = new Map();
    const layer = function* (f) {
      const rgba = f.rgba;
      if (layers.has(rgba)) return layers.get(rgba);
      const rx = f.w ? f.x : 0, ry = f.w ? f.y : 0, rw = f.w || W, rh = f.w ? f.h : H;   // the rectangle rgba covers
      const pick = []; let x0 = rw, x1 = -1, y0 = rh, y1 = -1;
      for (let y = 0; y < rh; y++) {
        if (gtTick()) yield;
        for (let x = 0, p = y * rw * 4, q = ((ry + y) * W + rx) * 4; x < rw; x++, p += 4, q += 4) {
          if (rgba[p] !== base[q] || rgba[p + 1] !== base[q + 1] || rgba[p + 2] !== base[q + 2]) {
            pick.push(y * rw + x);
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      let res = null;
      if (pick.length) {
        const pal = yield* gtGifPaletteG(rgba, pick, 255), w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(rw * rh);
        for (const i of pick) mask[i] = 1;
        res = { x: rx + x0, y: ry + y0, w, h, pal, lzw: yield* gtGifLzwG(yield* gtGifDitherG(rgba, rw, x0, y0, w, h, mask, pal, 255), 8) };
      }
      layers.set(rgba, res); return res;
    };
    for (const f of frames) {
      const L = f.rgba ? yield* layer(f) : null;
      if (L) {
        add([0x21, 0xF9, 4, 0x0D, ...u16(cs(f.ms)), 255, 0]);                                            // restore afterwards, colour 255 = clear
        add([0x2C, ...u16(L.x), ...u16(L.y), ...u16(L.w), ...u16(L.h), 0x87]); add(table(L.pal, 256)); add(L.lzw);
      } else {
        add([0x21, 0xF9, 4, 0x05, ...u16(cs(f.ms)), 0, 0]);                                              // a wait: one clear pixel
        add([0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x80]); add(new Uint8Array(6)); add(gtGifLzw(Uint8Array.of(0), 2));
      }
    }
    add([0x3B]);
    let n = 0; for (const p of parts) n += p.length;
    const out = new Uint8Array(n); n = 0; for (const p of parts) { out.set(p, n); n += p.length; }
    return out;
  }
  function gtGif(...a) { return gtDrain(gtGifG(...a)); }
  // A GIF of whole pictures shown one after another. count = number of frames, get(i) = { rgba, ms } for frame i (asked for in
  // order; only the previous picture is kept, so a long slide never holds every picture in memory). Frame 0 is encoded whole.
  // Every later frame holds only the pixels that differ from the picture before it (their bounding box, everything else
  // transparent, the previous frame left in place), so the parts that do not move cost nothing. Same palette, dithering and
  // LZW as gtGif.
  function* gtGifSeqG(W, H, count, get) {
    const parts = [], u16 = v => [v & 255, (v >> 8) & 255], cs = ms => Math.max(2, Math.round(ms / 10));
    const add = a => parts.push(a instanceof Uint8Array ? a : Uint8Array.from(a));
    const table = (pal, size) => { const t = new Uint8Array(size * 3); pal.forEach((c, i) => t.set(c, i * 3)); return t; };
    add([71, 73, 70, 56, 57, 97, ...u16(W), ...u16(H), 0x70, 0, 0]);
    add([0x21, 0xFF, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0]);
    let prev = null;
    for (let n = 0; n < count; n++) {
      yield;   // let the page breathe between frames
      const f = get(n), rgba = f.rgba;
      if (!prev) {
        const pal = yield* gtGifPaletteG(rgba, null, 256), px = yield* gtGifDitherG(rgba, W, 0, 0, W, H, null, pal, 0);
        add([0x21, 0xF9, 4, 0x04, ...u16(cs(f.ms)), 0, 0]);
        add([0x2C, 0, 0, 0, 0, ...u16(W), ...u16(H), 0x87]); add(table(pal, 256)); add(yield* gtGifLzwG(px, 8));
      } else {
        const pickBuf = new Int32Array(W * H); let np = 0, x0 = W, x1 = -1, y0 = H, y1 = -1;
        for (let i = 0, total = W * H; i < total; i++) {
          if ((i & 65535) === 0 && gtTick()) yield;
          const p = i * 4;
          if (rgba[p] !== prev[p] || rgba[p + 1] !== prev[p + 1] || rgba[p + 2] !== prev[p + 2]) {
            pickBuf[np++] = i; const x = i % W, y = (i / W) | 0;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
        const pick = pickBuf.subarray(0, np);
        if (!pick.length) {
          add([0x21, 0xF9, 4, 0x05, ...u16(cs(f.ms)), 0, 0]);                                  // nothing changed: one clear pixel, just time
          add([0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x80]); add(new Uint8Array(6)); add(gtGifLzw(Uint8Array.of(0), 2));
        } else {
          const pal = yield* gtGifPaletteG(rgba, pick, 255), w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(W * H);
          for (const i of pick) mask[i] = 1;
          add([0x21, 0xF9, 4, 0x05, ...u16(cs(f.ms)), 255, 0]);                                // leave in place, colour 255 = clear
          add([0x2C, ...u16(x0), ...u16(y0), ...u16(w), ...u16(h), 0x87]); add(table(pal, 256));
          add(yield* gtGifLzwG(yield* gtGifDitherG(rgba, W, x0, y0, w, h, mask, pal, 255), 8));
        }
      }
      prev = rgba;
    }
    add([0x3B]);
    let total = 0; for (const p of parts) total += p.length;
    const out = new Uint8Array(total); total = 0; for (const p of parts) { out.set(p, total); total += p.length; }
    return out;
  }
  function gtGifSeq(...a) { return gtDrain(gtGifSeqG(...a)); }
  // </gt-gif>
  // <gt-pages>
  // Paging. gtPagePlan cuts every category into pages of perPage cars (at most maxPages). gtPageSteps lists the frames of the
  // whole loop: the first page held, then for each page a slide (a few quick in-between frames, eased) to the next one and that
  // page held, ending with the slide back to page 0. A category with fewer pages than the others keeps its last page until the
  // loop wraps (move[i] says whether category i moves in that slide, so one that stays put is not dragged along).
  function gtPagePlan(sections, perPage, maxPages) {
    const pages = sections.map(s => { const out = []; for (let i = 0; i < s.cars.length && out.length < maxPages; i += perPage) out.push(s.cars.slice(i, i + perPage)); return out; });
    return { pages, total: Math.max(1, ...pages.map(p => p.length)) };
  }
  function gtPageSteps(per, hold, slide) {
    const L = Math.max(1, ...per), N = slide.length + 1, at = (si, p) => Math.min(p, per[si] - 1);
    const steps = [{ page: 0, ms: hold }];
    if (L < 2) return steps;
    for (let p = 0; p < L; p++) {
      const q = (p + 1) % L, move = per.map((_, si) => at(si, p) !== at(si, q));
      for (let k = 1; k < N; k++) {
        const t = k / N;
        steps.push({ from: p, to: q, t: t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t), move, ms: slide[k - 1] });
      }
      if (q !== 0) steps.push({ page: q, ms: hold });
    }
    return steps;
  }
  // </gt-pages>


  // Draws every neon item (card outlines) with glow strength k (1 = normal lit tube, above 1 = a surge). Card text
  // (names, quantities, prices, headers) is always drawn plain (see put() below) and never glows.
  // Items hold logical coordinates; the context is already scaled by S, but shadow blur is in real pixels.
  function gtDrawNeon(ctx, items, S, k) {
    ctx.save();
    ctx.lineJoin = 'round';
    const a = Math.min(1, 0.9 * k), glow = `rgba(255,179,0,${a})`;
    const GOLD = '#ffd25a', CORE = '#fff8e0';   // the same gold as the banner text
    for (const it of items) {
      if (it.t === 'rect') {
        ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(it.x, it.y, it.w, it.h, it.r); else ctx.rect(it.x, it.y, it.w, it.h);
        ctx.shadowColor = glow; ctx.shadowBlur = 9 * k * S;
        ctx.lineWidth = 2.2; ctx.strokeStyle = GOLD; ctx.stroke();
        ctx.shadowBlur = 0; ctx.lineWidth = 1; ctx.strokeStyle = CORE; ctx.stroke();
      }
    }
    ctx.restore();
  }
  // A dip in the tube: paints the card's text area and outline back toward the card colour at strength a.
  function gtDrawDim(ctx, items, S, a) {
    ctx.save(); ctx.lineJoin = 'round';
    for (const it of items) {
      if (it.t !== 'zone') continue;
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(it.x, it.y, it.w, it.h, it.r); else ctx.rect(it.x, it.y, it.w, it.h);
      ctx.fillStyle = `rgba(${it.c},${a})`; ctx.fill();
    }
    // the outline and the glow round it: three solid bands, wide and faint to narrow and strong (no blur = a tiny file)
    for (const [lw, k] of [[14, 0.3], [8, 0.55], [4, 0.9]]) {
      ctx.strokeStyle = `rgba(30,30,30,${a * k})`; ctx.lineWidth = lw;
      for (const it of items) {
        if (it.t !== 'rect') continue;
        ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(it.x, it.y, it.w, it.h, it.r); else ctx.rect(it.x, it.y, it.w, it.h);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // opt.animate === false draws the still picture only (no flicker).
  async function renderGarageImage(vehicles, opt = {}) {
    const G = GT_GRID, S = G.SCALE;
    const allSecs = garageSections(vehicles);
    const baseSecs = opt.maxCards > 0 ? gtLimitCards(allSecs, opt.maxCards) : allSecs;
    const perPage = G.PAGE_COLS * G.PAGE_ROWS;
    // paged picture: only for the animated version, and only when some category needs more than one page
    const paged = !!(G.PAGED && G.NEON && G.FLICKER && opt.animate !== false && baseSecs.some(s => s.cars.length > perPage));
    const pp = paged ? gtPagePlan(baseSecs, perPage, G.PAGE_MAX) : null;
    const secs = paged ? baseSecs.map((s, i) => ({ ...s, cars: pp.pages[i].flat() })) : gtLimitCards(baseSecs, G.MAX_CARDS);
    const drawn = secs.reduce((n, s) => n + s.cars.length, 0);
    const dropped = allSecs.reduce((n, s) => n + s.cars.length, 0) - drawn;
    if (dropped) log(paged ? `Garage picture: ${dropped} car(s) did not fit${opt.maxCards > 0 ? ` the ${opt.maxCards}-card size limit` : ` the ${G.PAGE_MAX} pages per category`} and are left off the picture`
                           : `Garage picture: ${dropped} car(s) did not fit the ${opt.maxCards > 0 ? opt.maxCards : G.MAX_CARDS}-card cap and are left off the picture (Vinny cars are dropped first)`, 'warn');
    if (!secs.length) return null;

    // Car photos first, a few at a time; make sure the card fonts are ready.
    const errs = new Set();
    const urls = [...new Set(secs.flatMap(s => s.cars.map(c => c.imageUrl)).filter(Boolean))];
    for (let i = 0; i < urls.length; i += 5) await Promise.all(urls.slice(i, i + 5).map(u => gtLoadImage(u, errs)));
    const FONT = G.FONT;
    try {
      await Promise.all([document.fonts.load('700 13px ' + FONT), document.fonts.load('500 11px ' + FONT)]);
    } catch { /* falls back to the next font in the list */ }
    const neon = !!G.NEON;
    const F = (w, px) => `${w} ${px}px ${FONT}`;

    // Layout. Paged: PAGE_COLS wide, and every page of a category is as tall as its first (fullest) page, so all pages match.
    const COLS = paged ? G.PAGE_COLS : G.COLS;
    const PAD = neon ? G.NEON_PAD : G.PAD, GAP = neon ? G.NEON_GAP : G.GAP, IMG_W = G.IMG_W;
    const HEAD_H = G.HEADERS ? (neon ? 32 : 28) : 0, SEC_GAP = 10;
    const fullW = COLS * G.CARD_W + (COLS - 1) * GAP;
    const W = PAD * 2 + fullW;
    const secRows = secs.map((s, i) => Math.ceil((paged ? pp.pages[i][0].length : s.cars.length) / COLS));
    let H = PAD * 2;
    secs.forEach((s, i) => { H += HEAD_H + secRows[i] * G.CARD_H + (secRows[i] - 1) * GAP + (i < secs.length - 1 ? SEC_GAP : 0); });

    // Draws the whole picture. `page` is the page shown in every category (paged mode); returns the canvas, the neon items,
    // and where each category's cards sit (the part that slides).
    const drawState = page => {
      const cv = document.createElement('canvas');
      cv.width = Math.round(W * S); cv.height = Math.round(H * S);
      const ctx = cv.getContext('2d');
      ctx.scale(S, S);
      ctx.textBaseline = 'middle';
      if (neon) { ctx.fillStyle = '#1e1e1e'; ctx.fillRect(0, 0, W, H); }   // solid, so a "dip" can be painted back to it
      const path = (x, y, w, h, r) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); };

      const items = [];    // neon layer: card outlines, and the areas a dip dims. Text is drawn plain below, never through here.
      const regions = [];  // per category: the y range of its cards, in picture pixels
      const put = (s, x, cy, font, align, color) => {
        ctx.font = font; ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(s, x, cy);
      };

      let y = PAD, cards = 0, loaded = 0;
      for (let si = 0; si < secs.length; si++) {
        const sec = secs[si];
        const cars = paged ? pp.pages[si][Math.min(page, pp.pages[si].length - 1)] : sec.cars;
        if (G.HEADERS) {
          const t2 = sec.note ? '  (' + sec.note + ')' : '';
          const f1 = F(700, 15), f2 = F(500, 12);
          ctx.textAlign = 'left';
          ctx.font = f1; const w1 = ctx.measureText(sec.title).width;
          ctx.font = f2; const w2 = t2 ? ctx.measureText(t2).width : 0;
          const hx = (W - (w1 + w2)) / 2;
          put(sec.title, hx, y + HEAD_H / 2 - 1, f1, 'left', '#f4f4f4');
          if (t2) put(t2, hx + w1, y + HEAD_H / 2, f2, 'left', '#b0b0b0');
          if (neon) items.push({ t: 'zone', x: hx - 8, y: y + 2, w: w1 + w2 + 16, h: HEAD_H - 4, r: 6, c: '30,30,30' });
          y += HEAD_H;
        }
        const rowsTop = y;
        for (let r = 0; r * COLS < cars.length; r++) {
          const row  = cars.slice(r * COLS, (r + 1) * COLS);
          const rowW = row.length * G.CARD_W + (row.length - 1) * GAP;
          let x = PAD + (fullW - rowW) / 2;                 // a short last row is centred
          for (const car of row) {
            // card
            path(x, y, G.CARD_W, G.CARD_H, 9); ctx.fillStyle = '#3a3a3a'; ctx.fill();
            // photo, cropped to fill its box
            const img = car.imageUrl ? _gtImgCache.get(car.imageUrl) : null;
            ctx.save();
            path(x, y, IMG_W, G.CARD_H, [9, 0, 0, 9]); ctx.clip();
            if (img) {
              const k = Math.max(IMG_W / img.width, G.CARD_H / img.height);
              const dw = img.width * k, dh = img.height * k;
              ctx.drawImage(img, x + (IMG_W - dw) / 2, y + (G.CARD_H - dh) / 2, dw, dh);
              loaded++;
            } else {
              ctx.fillStyle = '#4a4a4a'; ctx.fillRect(x, y, IMG_W, G.CARD_H);
              ctx.fillStyle = '#a0a0a0'; ctx.textAlign = 'center'; ctx.font = `600 22px ${FONT}`;
              ctx.fillText('?', x + IMG_W / 2, y + G.CARD_H / 2);
            }
            ctx.restore();
            // quantity on the right, name (and price) in the middle
            const pad = 10, label = 'x' + car.count;
            const fq = F(700, 15), fn = F(700, 13), fs = F(500, 11);
            ctx.textAlign = 'right'; ctx.font = fq;
            const lw = ctx.measureText(label).width;
            put(label, x + G.CARD_W - pad, y + G.CARD_H / 2, fq, 'right', '#d0d0d0');
            const tx = x + IMG_W + pad, maxW = G.CARD_W - IMG_W - pad * 2 - lw - 6;
            ctx.textAlign = 'left'; ctx.font = fn;
            const lines = gtWrap(ctx, car.name, maxW, car.price ? 2 : 3);
            const LH = 16, SUB = car.price ? 15 : 0;
            let ty = y + (G.CARD_H - (lines.length * LH + SUB)) / 2 + LH / 2;
            for (const ln of lines) { put(ln, tx, ty, fn, 'left', '#f4f4f4'); ty += LH; }
            if (car.price) put(car.price + ' each', tx, ty - LH / 2 + SUB / 2, fs, 'left', '#b0b0b0');
            if (neon) {
              items.push({ t: 'rect', card: cards, x: x + 1, y: y + 1, w: G.CARD_W - 2, h: G.CARD_H - 2, r: 8 });
              items.push({ t: 'zone', card: cards, x: x + IMG_W, y: y + 1, w: G.CARD_W - IMG_W - 1, h: G.CARD_H - 2, r: 8, c: '58,58,58' });
            }
            x += G.CARD_W + GAP; cards++;
          }
          y += G.CARD_H + GAP;
        }
        // the whole card area of this category, with room for the glow round the outer cards
        const fullH = secRows[si] * G.CARD_H + (secRows[si] - 1) * GAP;
        regions.push({ y0: Math.max(0, Math.floor((rowsTop - 8) * S)), y1: Math.min(Math.round(H * S), Math.ceil((rowsTop + fullH + 8) * S)) });
        y = rowsTop + fullH;
        y += SEC_GAP;
      }
      if (neon) gtDrawNeon(ctx, items, S, 1);
      return { cv, items, regions, cards, loaded };
    };
    const first = drawState(0);
    const cv = first.cv, items = first.items;
    let cards = first.cards, loaded = first.loaded;

    // Paged picture: every page is drawn once, then the GIF shows page 0, slides to page 1 (every category's cards move left at the
    // same moment, headings stay put), holds, and so on, and slides back to page 0. Only the pixels that change are stored.
    // If anything fails the plain long picture is made instead.
    if (paged) {
      try {
        const L = pp.total, PW = cv.width, PH = cv.height;
        const states = [first]; for (let p = 1; p < L; p++) { await gtLater(); states.push(drawState(p)); }
        const steps = gtPageSteps(pp.pages.map(p => p.length), G.PAGE_HOLD, G.PAGE_SLIDE);
        const sc = document.createElement('canvas'); sc.width = PW; sc.height = PH;
        const sx = sc.getContext('2d', { willReadFrequently: true });
        const get = n => {
          const st = steps[n];
          if (st.page !== undefined) { sx.drawImage(states[st.page].cv, 0, 0); return { rgba: sx.getImageData(0, 0, PW, PH).data, ms: st.ms }; }
          const A = states[st.from].cv, B = states[st.to].cv, d = Math.round(st.t * PW);
          sx.drawImage(A, 0, 0);
          first.regions.forEach((rg, si) => {
            if (!st.move[si]) return;
            sx.save(); sx.beginPath(); sx.rect(0, rg.y0, PW, rg.y1 - rg.y0); sx.clip();
            sx.drawImage(A, -d, 0); sx.drawImage(B, PW - d, 0);
            sx.restore();
          });
          return { rgba: sx.getImageData(0, 0, PW, PH).data, ms: st.ms };
        };
        log(`Garage picture: ${L} pages, ${steps.length} frames - encoding the GIF in the background (the page stays usable)`, 'info');
        const t0 = performance.now();
        const gif = await gtDrainAsync(gtGifSeqG(PW, PH, steps.length, get));
        log(`Garage picture: GIF encoded in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${Math.round(gif.length / 1024)} KB`, 'info');
        if (gif.length > 10_000_000_000) throw new Error('over the size cap');
        let uniq = 0, withPhoto = 0;
        for (const s of secs) for (const c of s.cars) { uniq++; if (c.imageUrl && _gtImgCache.get(c.imageUrl)) withPhoto++; }
        return { blob: new Blob([gif], { type: 'image/gif' }), w: PW, h: PH, cards: uniq, loaded: withPhoto, errors: [...errs], animated: true, pages: L };
      } catch (e) {
        log('Garage picture: the paged picture failed (' + ((e && e.message) || e) + ') - making the long picture instead', 'warn');
        return renderGarageImage(vehicles, { ...opt, animate: false });
      }
    }

    let blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    if (blob && blob.size > 10_000_000_000) {     // size cap set to 10 GB: effectively never falls back to a solid-background JPEG
      const c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height;
      const x2 = c2.getContext('2d'); x2.fillStyle = '#1e1e1e'; x2.fillRect(0, 0, c2.width, c2.height); x2.drawImage(cv, 0, 0);
      blob = (await new Promise(r => c2.toBlob(r, 'image/jpeg', 0.9))) || blob;
    }
    if (!blob) throw new Error('the browser could not encode the picture');

    // Flicker: an animated GIF of the lit picture with a few random cards blinking, a group at a time. Every blink is a small
    // frame covering just that group, so the picture stays light to animate. Any failure keeps the still PNG picture.
    let animated = false;
    if (neon && G.FLICKER && opt.animate !== false && blob.type === 'image/png') {
      try {
        const W = cv.width, H = cv.height, byCard = new Map();
        for (const it of items) if (it.card !== undefined) { if (!byCard.has(it.card)) byCard.set(it.card, []); byCard.get(it.card).push(it); }
        const ids = [...byCard.keys()];
        const plan = gtFlickerPlan(ids.length, G.FLICKER_CARDS, { gap: G.FLICKER_GAP, start: G.FLICKER_START, group: G.FLICKER_GROUP, reach: G.FLICKER_REACH }, Math.random);
        const cache = new Map();
        // the rectangle round a group of cards (with room for their glow) with a dip painted over those cards only
        const grab = (group, level) => {
          const key = group.join(',') + level; if (cache.has(key)) return cache.get(key);
          const its = group.flatMap(id => byCard.get(id)); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const it of its) { x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); x1 = Math.max(x1, it.x + it.w); y1 = Math.max(y1, it.y + it.h); }
          const rx = Math.max(0, Math.floor((x0 - 10) * S)), ry = Math.max(0, Math.floor((y0 - 10) * S));
          const rw = Math.min(W, Math.ceil((x1 + 10) * S)) - rx, rh = Math.min(H, Math.ceil((y1 + 10) * S)) - ry;
          const c = document.createElement('canvas'); c.width = rw; c.height = rh;
          const x = c.getContext('2d'); x.drawImage(cv, -rx, -ry);
          x.translate(-rx, -ry); x.scale(S, S); gtDrawDim(x, its, S, level === 'd2' ? 0.85 : 0.5);
          const res = { x: rx, y: ry, w: rw, h: rh, rgba: x.getImageData(0, 0, rw, rh).data };
          cache.set(key, res); return res;
        };
        const lit = cv.getContext('2d').getImageData(0, 0, W, H).data;
        const frames = plan.steps.map(s => s.cards.length ? { ...grab(s.cards.map(c => ids[c]), s.level), ms: s.ms } : { rgba: null, ms: s.ms });
        const gif = await gtDrainAsync(gtGifG(W, H, lit, plan.baseMs, frames));
        if (gif.length <= 10_000_000_000) { blob = new Blob([gif], { type: 'image/gif' }); animated = true; }
        else log('Garage picture: the flicker version is ' + Math.round(gif.length / 1024) + ' KB, over the 10 GB size cap - using the still picture', 'warn');
      } catch (e) { log('Garage picture: flicker failed (' + ((e && e.message) || e) + ') - using the still picture', 'warn'); }
    }
    return { blob, w: cv.width, h: cv.height, cards, drawn, loaded, errors: [...errs], animated };
  }

  // Same call the profile editor's "Add image" makes. Goes through the request queue like every other API call.
  async function uploadGarageImage(blob) {
    const fd = new FormData();
    fd.append('image', blob, 'garage.' + ({ 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[blob.type] || 'png'));
    const res = await apiRequest(`${API}/images`, { method: 'POST', headers: hdrs(), body: fd });
    // what the server actually said, shortened: so a failed upload can be diagnosed from the log
    const said = () => { try { return JSON.stringify(res).replace(/\s+/g, ' ').slice(0, 400); } catch (e) { return String(res).slice(0, 200); } };
    if (res.type === 'error') return { error: (res.context?.message ?? 'upload failed') + ' [server said: ' + said() + ']' };
    const ref = res.payload?.reference;
    if (typeof ref !== 'string' || !/^[a-z0-9.-]+$/i.test(ref)) return { error: 'the upload gave no usable reference [server said: ' + said() + ']' };
    return { ref, payload: res.payload };
  }

  // The profile block for picture mode, or null if anything fails (the caller then writes the text list).
  // The flickering picture is tried first. If the server refuses it (it has answered HTTP 500 to big animated GIFs) the
  // same garage is uploaded as a still picture instead, so the profile still gets a picture; the flicker is then not
  // tried again until the page is reloaded.
  let _gtFlickerRefused = false;
  async function buildGarageImageBlock(vehicles, header) {
    const G = GT_GRID;
    const GT_ANIM_MAX_BYTES = 9_800_000;
    const GT_ANIM_MIN_CARDS = 18;
    if (G.NEON && G.FLICKER && !_gtFlickerRefused) {
      let maxCards = null;
      for (let trim = 0; trim < 4; trim++) {
        let out;
        try { out = await renderGarageImage(vehicles, maxCards ? { animate: true, maxCards } : { animate: true }); }
        catch (e) { log('Garage picture: could not draw the grid - ' + ((e && e.message) || e), 'warn'); return null; }
        if (!out) return null;
        if (!out.loaded) {
          log('Garage picture: no car photos could be loaded (' + (out.errors[0] || 'unknown reason') + ') - writing the text list instead' +
              (typeof window.__gnFetchImage === 'function' ? '' : '. Install the GN Image Bridge userscript to enable photos'), 'warn');
          return null;
        }
        const curCards = out.drawn ?? out.cards;
        const nextMax = Math.min(curCards - 4, Math.floor(curCards * (9_200_000 / Math.max(out.blob.size, 1))));
        if (out.animated && out.blob.size > GT_ANIM_MAX_BYTES && curCards > GT_ANIM_MIN_CARDS && nextMax >= GT_ANIM_MIN_CARDS && trim < 3) {
          maxCards = nextMax;
          log(`Garage picture: animated GIF is ${Math.round(out.blob.size / 1024)} KB (over ~9.6 MB) - trimming to ${maxCards} cars (Vinny dropped first) to keep the animation`, 'warn');
          continue;
        }
        log(`Garage picture: ${out.cards} cars, ${Math.round(out.w)}x${Math.round(out.h)}px, ${Math.round(out.blob.size / 1024)} KB${out.animated ? ' (flicker)' : ''}` +
            (out.loaded < out.cards ? ` - ${out.cards - out.loaded} without a photo` : '') + ' - uploading.', 'info');
        const up = await uploadGarageImage(out.blob);
        if (!up.error) return `${header}\n[center][imgupload]${up.ref}[/imgupload][/center]`;
        if (out.animated && /413|too large/i.test(up.error) && curCards > GT_ANIM_MIN_CARDS && trim < 3) {
          maxCards = Math.max(GT_ANIM_MIN_CARDS, curCards - Math.max(6, Math.ceil(curCards * 0.15)));
          log(`Garage picture: server rejected ${Math.round(out.blob.size / 1024)} KB GIF (too large) - trimming to ${maxCards} cars and retrying`, 'warn');
          continue;
        }
        if (out.animated) {
          _gtFlickerRefused = true;
          log('Garage picture: the server refused the flickering picture (' + up.error + ') - uploading it as a still picture instead', 'warn');
          break;
        }
        log('Garage picture: upload failed (' + up.error + ') - writing the text list instead', 'warn');
        return null;
      }
    }
    let out;
    try { out = await renderGarageImage(vehicles, { animate: false }); }
    catch (e) { log('Garage picture: could not draw the grid - ' + ((e && e.message) || e), 'warn'); return null; }
    if (!out) return null;
    if (!out.loaded) {
      log('Garage picture: no car photos could be loaded (' + (out.errors[0] || 'unknown reason') + ') - writing the text list instead' +
          (typeof window.__gnFetchImage === 'function' ? '' : '. Install the GN Image Bridge userscript to enable photos'), 'warn');
      return null;
    }
    log(`Garage picture: ${out.cards} cars, ${Math.round(out.w)}x${Math.round(out.h)}px, ${Math.round(out.blob.size / 1024)} KB` +
        (out.loaded < out.cards ? ` - ${out.cards - out.loaded} without a photo` : '') + ' - uploading.', 'info');
    const up = await uploadGarageImage(out.blob);
    if (!up.error) return `${header}\n[center][imgupload]${up.ref}[/imgupload][/center]`;
    log('Garage picture: upload failed (' + up.error + ') - writing the text list instead', 'warn');
    return null;
  }

  // <gtrk-fam-pure>
  // Fetches personal garage vehicles and, when includeFamily is enabled, merges family garage vehicles
  // from GET family/vehicles (deduplicated by vehicle id).
  async function fetchTrackerVehicles(includeFamily) {
    const garageRes = await GET('garage');
    if (garageRes.type === 'error') {
      return { error: garageRes.context?.message ?? '', source: 'garage' };
    }
    const personal = garageRes.payload?.vehicles ?? garageRes.payload ?? [];
    if (!includeFamily) return { vehicles: personal, personalCount: personal.length, familyCount: 0 };

    const famRes = await GET('family/vehicles');
    if (famRes.type === 'error') {
      const msg = famRes.context?.message ?? '';
      if (isPrisonError(msg) || parseWait(msg) !== null) return { error: msg, source: 'family' };
      if (/not in a family|no family/i.test(msg)) {
        return { vehicles: personal, personalCount: personal.length, familyCount: 0, familyNote: msg || 'not in a family' };
      }
      return { error: msg || 'failed to load family garage', source: 'family', soft: true };
    }

    const family = famRes.payload?.vehicles ?? famRes.payload ?? [];
    const seenIds = new Set(personal.filter(v => v && v.id != null).map(v => v.id));
    const merged = [...personal];
    let familyCount = 0;
    for (const v of family) {
      if (v && v.id != null) {
        if (seenIds.has(v.id)) continue;
        seenIds.add(v.id);
      }
      merged.push(v);
      familyCount++;
    }
    return { vehicles: merged, personalCount: personal.length, familyCount };
  }
  // </gtrk-fam-pure>

  // Preview button: draws the grid from the current garage and shows it in the panel (nothing is uploaded).
  let _gtPrevUrl = null;
  gtrkPrev.addEventListener('click', async () => {
    const label = gtrkPrev.textContent;
    gtrkPrev.disabled = true; gtrkPrev.textContent = 'drawing…';
    try {
      const fetched = await fetchTrackerVehicles(gtrkFam.checked);
      if (fetched.error) { log('Garage preview: ' + (fetched.error || 'could not load the garage'), 'warn'); return; }
      const out = await renderGarageImage(fetched.vehicles);
      if (!out) { log('Garage preview: no cars in the garage', 'warn'); return; }
      if (_gtPrevUrl) URL.revokeObjectURL(_gtPrevUrl);
      _gtPrevUrl = URL.createObjectURL(out.blob);
      gtrkPrevImg.src = _gtPrevUrl; gtrkPrevImg.style.display = 'block';
      log(`Garage preview: ${out.cards} cars, ${Math.round(out.w)}×${Math.round(out.h)}px, ${Math.round(out.blob.size / 1024)} KB${out.animated ? ' (flicker)' : ''}` +
          (out.loaded < out.cards ? ` — ${out.cards - out.loaded} without a photo (${out.errors[0] || 'no picture url'})` : ''), out.loaded ? 'good' : 'warn');
      if (!out.loaded && typeof window.__gnFetchImage !== 'function') log('Install the GN Image Bridge userscript (gn-image-bridge.user.js) to get car photos', 'warn');
    } catch (e) {
      log('Garage preview failed: ' + ((e && e.message) || e), 'err');
    } finally {
      gtrkPrev.disabled = false; gtrkPrev.textContent = label;
    }
  });
  gtrkPrevImg.addEventListener('click', () => { if (gtrkPrevImg.src) window.open(gtrkPrevImg.src, '_blank'); });

  // Upload banner: pick the banner image once (e.g. images/bleppys-dealership-banner.png from the repo). It is uploaded
  // like the profile editor's "Add image" and its reference is kept in the Banner box (saved with the other settings).
  gtrkBannerBtn.addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/png,image/gif,image/jpeg,image/webp';
    inp.addEventListener('change', async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const label = gtrkBannerBtn.textContent;
      gtrkBannerBtn.disabled = true; gtrkBannerBtn.textContent = 'uploading';
      try {
        const up = await uploadGarageImage(file);
        if (up.error) { log('Garage banner: upload failed - ' + up.error, 'warn'); return; }
        gtrkBanner.value = up.ref;
        gtrkBanner.dispatchEvent(new Event('input', { bubbles: true }));
        log('Garage banner: uploaded ' + file.name + ' (' + Math.round(file.size / 1024) + ' KB, ' + (file.type || 'unknown type') + '), reference ' + up.ref + '. The profile picks it up on the next update.', 'good');
        log('Garage banner: server reply ' + JSON.stringify(up.payload ?? {}).slice(0, 180), 'info');
      } catch (e) { log('Garage banner: upload failed - ' + ((e && e.message) || e), 'warn'); }
      finally { gtrkBannerBtn.disabled = false; gtrkBannerBtn.textContent = label; }
    });
    inp.click();
  });

  // ── Removing the garage section ─────────────────────────────────────────────
  // Switching the Garage Tracker off takes the whole garage section (picture and text) off the profile again.
  // The section always runs from this heading to the end of the profile (see spliceGarageBlock), so everything
  // from here on is ours; whatever the user wrote above it is kept.
  const GARAGE_BLOCK_START = '[center][b][size=16]🚗 Garage[/size][/b][/center]';

  // <garage-banner-helpers>
  // The profile heading. Without a banner it is the old text heading; with one it is the banner picture, written as
  // [center][b][/b][imgupload]ref[/imgupload][/center]. The empty [b][/b] shows nothing but makes the line recognisable
  // later whatever the reference is, so the tracker can still find and replace its own section.
  const GARAGE_BANNER_RE = /\[center\]\[b\]\[\/b\]\[imgupload\][a-z0-9.-]+\[\/imgupload\]\[\/center\]/i;
  function garageHeader(ref) {
    const r = String(ref || '').trim();
    return /^[a-z0-9.-]+$/i.test(r) ? '[center][b][/b][imgupload]' + r + '[/imgupload][/center]' : GARAGE_BLOCK_START;
  }
  // Where our section starts in the profile text: the old text heading or a banner heading (whichever is first), else -1.
  function garageBlockStart(text) {
    const a = text.indexOf(GARAGE_BLOCK_START);
    const m = GARAGE_BANNER_RE.exec(text);
    const b = m ? m.index : -1;
    return a === -1 ? b : b === -1 ? a : Math.min(a, b);
  }
  // </garage-banner-helpers>
  async function removeGarageBlock() {
    const profRes = await GET('profile');
    if (profRes.type === 'error') {
      log('Garage Tracker: could not remove the garage section — ' + (profRes.context?.message ?? 'failed to load profile'), 'warn');
      return;
    }
    const profile  = profRes.payload?.profile ?? profRes.payload ?? {};
    const existing = profile.content ?? '';
    const s = garageBlockStart(existing);
    if (s === -1) return;                                   // nothing of ours on the profile
    const patchRes = await PATCH('profile', { profile: { ...profile, content: existing.slice(0, s).trimEnd() } });
    if (patchRes.type === 'error') log('Garage Tracker: could not remove the garage section — ' + (patchRes.context?.message ?? 'failed'), 'warn');
    else log('Garage section removed from profile ✓', 'good');
  }
  gtrkTog.addEventListener('change', () => {
    if (!gtrkTog.checked) removeGarageBlock().catch(e => log('Garage Tracker: could not remove the garage section — ' + ((e && e.message) || e), 'warn'));
  });
  gtrkFam.addEventListener('change', () => { cvRefreshGarage(); });

  // ── Garage Tracker ──────────────────────────────────────────────────────────
  // Polls GET garage every 30 s. On any change updates a BBCode block at the END
  // of the profile with three sub-sections (each omitted when empty):
  //
  //   Heist Vehicles — vans + Dodge Viper SRT, each with its own listed price
  //   Vinny — everything else (not a van / Viper / Milli); always shown when non-empty,
  //     labelled as a group rather than per-car
  //   Millis — vehicles with API value ≥ $1,000,000; shown only when present
  //
  // All of the above prices (and the Millis multiplier) are editable in the Garage Tracker
  // card itself (see HEIST_PRICE_KEYS / vinnyPriceLabel / millisMultiplier) rather than hardcoded here.
  async function runGarageTracker() {
    log('Garage Tracker started', 'info');
    const POLL_MS     = 30_000;
    const BLOCK_START = GARAGE_BLOCK_START;
    let curHeader = BLOCK_START;   // heading for this write: the banner picture when a banner is set

    let lastImgMode = null;   // picture grid vs text list: switching forces a refresh
    let lastFamMode = null;   // personal only vs personal + family garage: switching forces a refresh
    let lastFamNote = null;   // last "not in a family" note logged
    let lastBannerRef = null;   // banner reference last written to the profile (a change forces an update)
    let _gtrkLogged = null, _gtrkFail = 0;   // _gtrkLogged: last garage we logged deltas for; _gtrkFail: consecutive failed profile updates
  let lastGarageSnap = null; // { [name]: count } — for change detection only

    function buildCountMap(vehicles) {
      const map = {};
      for (const v of vehicles) {
        const name = (v.name ?? v.vehicle_name ?? v.model ?? '(unknown)').trim();
        map[name] = (map[name] ?? 0) + 1;
      }
      return map;
    }

    function countMapEqual(a, b) {
      if (!a || !b) return false;
      const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
      if (ka.join('\0') !== kb.join('\0')) return false;
      return ka.every(k => a[k] === b[k]);
    }

    function buildGarageBlock(vehicles) {
      // heistMap: { name → { count, price } }
      // vinnyMap: { name → count }
      // millisMap: { name → { count, price } }
      const heistMap = {}, vinnyMap = {}, millisMap = {};
      const millisNames = garageMillisNames(vehicles);   // judged on undamaged value, see garageBaseValue

      for (const v of vehicles) {
        const name  = (v.name ?? v.vehicle_name ?? v.model ?? '(unknown)').trim();
        const nl    = name.toLowerCase();
        const value = v.value ?? v.price ?? 0;

        if (millisNames.has(nl)) {
          if (!millisMap[name]) millisMap[name] = { count: 0, price: formatMilliPrice(value) };
          millisMap[name].count++;
        } else if (isHeist(nl)) {
          if (!heistMap[name]) heistMap[name] = { count: 0, price: heistPrice(nl) };
          heistMap[name].count++;
        } else {
          vinnyMap[name] = (vinnyMap[name] ?? 0) + 1;
        }
      }

      const sections = [];

      // Heist Vehicles — individual prices per car model
      const heistEntries = Object.entries(heistMap);
      if (heistEntries.length) {
        const lines = heistEntries
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, { count, price }]) =>
            `[center][b]${name}[/b] — x${count} [color=#aaaaaa](${price} each)[/color][/center]`)
          .join('\n');
        sections.push(`[center][b][size=15]Heist Vehicles[/size][/b][/center]\n${lines}`);
      }

      // Vinny — group label, always shown when non-empty
      const vinnyEntries = Object.entries(vinnyMap);
      if (vinnyEntries.length) {
        const lines = vinnyEntries
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, cnt]) => `[center][b]${name}[/b] — x${cnt}[/center]`)
          .join('\n');
        sections.push(`[center][b][size=15]Vinny[/size][/b] [color=#aaaaaa](Vinny: ${vinnyPriceLabel()})[/color][/center]\n${lines}`);
      }

      // Millis — 40× API value, shown only when present
      const millisEntries = Object.entries(millisMap);
      if (millisEntries.length) {
        const lines = millisEntries
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, { count, price }]) =>
            `[center][b]${name}[/b] — x${count} [color=#aaaaaa](${price} each)[/color][/center]`)
          .join('\n');
        sections.push(`[center][b][size=15]Millis[/size][/b][/center]\n${lines}`);
      }

      return `${curHeader}\n${sections.join('\n\n')}`;
    }

    function spliceGarageBlock(existing, newBlock) {
      const s = garageBlockStart(existing);
      if (s !== -1) {
        // Always at the end — replace from heading to end-of-string
        return existing.slice(0, s) + newBlock;
      }
      return existing + (existing.trim().length > 0 ? '\n\n' : '') + newBlock;
    }

    while (!stop.gtrk) {
      setStat(gtrkStat, 'RUNNING');

      // 1. Fetch garage (and family garage if enabled)
      const fetched = await fetchTrackerVehicles(gtrkFam.checked);
      if (fetched.error) {
        const msg = fetched.error;
        if (isPrisonError(msg)) { await waitOutPrison(gtrkStat, gtrkTimer); continue; }
        const wait = parseWait(msg);
        if (wait !== null) {
          setStat(gtrkStat, 'WAITING');
          const cancel = startCountdown(gtrkTimer, wait); await sleep(wait); cancel();
          continue;
        }
        if (fetched.soft || isRetryableError(msg)) {
          log(`Garage Tracker: ${msg} — retrying next poll`, 'warn');
          setStat(gtrkStat, 'WAITING');
          const cancel = startCountdown(gtrkTimer, POLL_MS); await sleep(POLL_MS); cancel();
          continue;
        }
        log('Garage Tracker ERR: ' + (msg || 'failed to load garage'), 'err');
        gtrkTog.checked = false; setStat(gtrkStat, 'ERROR'); return;
      }
      if (fetched.familyNote && fetched.familyNote !== lastFamNote) {
        lastFamNote = fetched.familyNote;
        log(`Garage Tracker: ${fetched.familyNote} — tracking personal garage only`, 'warn');
      } else if (!fetched.familyNote) {
        lastFamNote = null;
      }
      const vehicles = fetched.vehicles;
      const countMap = buildCountMap(vehicles);
      const _bannerNow = gtrkBanner.value.trim();
      if (gtrkImg.checked !== lastImgMode || gtrkFam.checked !== lastFamMode || _bannerNow !== lastBannerRef) {
        lastImgMode = gtrkImg.checked; lastFamMode = gtrkFam.checked; lastBannerRef = _bannerNow; lastGarageSnap = null;
      }

      // Keep Garage Viewer and Chat car colours in sync with every Tracker poll
      _gviewVehicles = vehicles.map(v => ({
        name: (v.name ?? v.vehicle_name ?? v.model ?? '(unknown)').trim(),
        value: v.value ?? v.price ?? 0,
      }));
      renderGview();
      cvUpdateOwnedFromVehicles(vehicles);

      // 2. Skip if nothing changed
      if (lastGarageSnap !== null && countMapEqual(lastGarageSnap, countMap)) {
        setStat(gtrkStat, 'WAITING');
        const cancel = startCountdown(gtrkTimer, POLL_MS); await sleep(POLL_MS); cancel();
        continue;
      }

      // 3. Log deltas
      if (lastGarageSnap !== null && !countMapEqual(_gtrkLogged, countMap)) {
        const allNames = new Set([...Object.keys(lastGarageSnap), ...Object.keys(countMap)]);
        const gained = [], lost = [];
        for (const n of allNames) {
          const prev = lastGarageSnap[n] ?? 0, curr = countMap[n] ?? 0;
          if (curr > prev) gained.push(`${n} (+${curr - prev})`);
          else if (curr < prev) lost.push(`${n} (-${prev - curr})`);
        }
        if (gained.length) log(`Garage gained: ${gained.join(', ')}`, 'good');
        if (lost.length)   log(`Garage lost: ${lost.join(', ')}`, 'warn');
      }
      _gtrkLogged = countMap;   // NOT committed as "profile is up to date" yet - only after the profile update really succeeds (below)

      // 4. Fetch current profile content
      log('Garage changed — updating profile...', 'info');
      const profRes = await GET('profile');
      if (profRes.type === 'error') {
        log('Garage Tracker: could not fetch profile — ' + (profRes.context?.message ?? 'failed'), 'warn');
        setStat(gtrkStat, 'WAITING');
        const cancel = startCountdown(gtrkTimer, POLL_MS); await sleep(POLL_MS); cancel();
        continue;
      }
      const profile         = profRes.payload?.profile ?? profRes.payload ?? {};
      const existingContent = profile.content ?? '';
      curHeader = garageHeader(gtrkBanner.value);
      const imgBlock = gtrkImg.checked ? await buildGarageImageBlock(vehicles, curHeader) : null;   // null = use the text list
      const newContent      = spliceGarageBlock(existingContent, imgBlock ?? buildGarageBlock(vehicles));
      if (stop.gtrk) break;                        // switched off while this update was being prepared

      // 5. Patch — only the content field is touched
      const patchRes = await PATCH('profile', { profile: { ...profile, content: newContent } });
      if (patchRes.type === 'error') {
        const _pm = patchRes.context?.message ?? '';
        const _pw = parseWait(_pm);
        if (_pw !== null) {   // the profile is on a cooldown: wait it out and retry, don't forget this change
          const ms = Math.max(_pw, 2000);
          log(`Garage Tracker: profile cooldown - retrying in ${Math.ceil(ms / 1000)}s`, 'warn');
          setStat(gtrkStat, 'WAITING');
          const cancel = startCountdown(gtrkTimer, ms); await sleep(ms); cancel();
          continue;
        }
        if (++_gtrkFail >= 3) { lastGarageSnap = countMap; _gtrkFail = 0; log('Garage Tracker: profile update failed 3 times - giving up until the garage changes (switch the tracker off and on to try again)', 'warn'); }
        else log(`Garage Tracker: will retry this update (attempt ${_gtrkFail} of 3)`, 'warn');
        log('Garage Tracker: profile update failed — ' + (patchRes.context?.message ?? 'failed'), 'warn');
      } else {
        lastGarageSnap = countMap; _gtrkFail = 0;   // only now is the profile known to match the garage
        log(`Garage Tracker: wrote ${vehicles.length} cars (${Object.keys(countMap).length} different) to the profile`, 'info');
        log('Profile garage section updated ✓', 'good');
      }

      setStat(gtrkStat, 'WAITING');
      const cancel = startCountdown(gtrkTimer, POLL_MS); await sleep(POLL_MS); cancel();
    }
    log('Garage Tracker stopped', 'info');
    setStat(gtrkStat, 'OFF');
  }

  // <takeover-pure>
  function pickTakeoverTarget(properties, selectedId, myCharId) {
    const candidates = (properties ?? []).filter(p => p && p.id != null && !(myCharId != null && p.character?.id === myCharId));
    if (!candidates.length) return null;
    if (selectedId && selectedId !== '__auto') {
      const exact = candidates.find(p => String(p.id) === String(selectedId));
      if (exact) return exact;
    }
    return candidates.find(p => p.takeover_available && p.last_check_id)
      ?? candidates.find(p => p.takeover_pending || Number(p.units_remaining) === 0)
      ?? [...candidates].sort((a, b) => (Number(a.units_remaining) || 0) - (Number(b.units_remaining) || 0))[0];
  }

  function nextTakeoverAction(prop, nowMs = Date.now()) {
    if (!prop) return { action: 'wait', ms: 15000, reason: 'no target property' };
    if (prop.takeover_available && prop.last_check_id) {
      return { action: 'takeover', checkId: prop.last_check_id };
    }
    if (prop.takeover_pending || Number(prop.units_remaining) === 0) {
      const waitEnd = prop.check_wait_until ? Date.parse(prop.check_wait_until) : NaN;
      if (Number.isFinite(waitEnd) && waitEnd > nowMs) {
        return { action: 'wait', ms: Math.max(1000, waitEnd - nowMs), reason: 'check cooldown' };
      }
      return { action: 'check' };
    }
    const rem = Math.max(0, Number(prop.units_remaining) || 0);
    return { action: 'wait', ms: Math.min(30000, Math.max(5000, rem * 1000)), reason: `strength ${rem}` };
  }
  // </takeover-pure>

  let _takePropsPopulated = false;
  async function runTakeover() {
    log('Property Takeover started', 'info');
    while (!stop.take) {
      setStat(takeStat, 'RUNNING');
      const data = await GET('property');
      if (data.type === 'error') {
        const msg = data.context?.message ?? '';
        if (isPrisonError(msg)) { await waitOutPrison(takeStat, takeTimer); continue; }
        const wait = parseWait(msg);
        if (wait !== null) {
          setStat(takeStat, 'WAITING');
          const cancel = startCountdown(takeTimer, wait); await sleep(wait); cancel();
          continue;
        }
        if (isRetryableError(msg)) {
          log('Property Takeover: ' + msg + ' — retry in 10s', 'warn');
          setStat(takeStat, 'WAITING');
          const cancel = startCountdown(takeTimer, 10000); await sleep(10000); cancel();
          continue;
        }
        log('Property Takeover ERR: ' + (msg || 'failed to load properties'), 'err');
        takeTog.checked = false; setStat(takeStat, 'ERROR'); return;
      }

      const props = data.payload?.properties ?? [];
      const myCharId = data.state?.character?.id ?? null;

      if (!_takePropsPopulated && props.length) {
        _takePropsPopulated = true;
        const prev = takeProp.value;
        while (takeProp.options.length > 1) takeProp.remove(1);
        for (const p of props) {
          const opt = document.createElement('option');
          opt.value = String(p.id);
          const loc = p.location_name ? ` (${p.location_name})` : '';
          opt.textContent = `${p.name ?? '#' + p.id}${loc} — ${p.units_remaining ?? 0} str`;
          takeProp.appendChild(opt);
        }
        if ([...takeProp.options].some(o => o.value === prev)) takeProp.value = prev;
      }

      const prop = pickTakeoverTarget(props, takeProp.value, myCharId);
      const act = nextTakeoverAction(prop, Date.now());

      if (act.action === 'check') {
        log(`Property Takeover: checking ${prop.name ?? '#' + prop.id}...`, 'info');
        const chk = await POST(`property/${prop.id}/check`, {});
        if (chk.type === 'error') {
          const msg = chk.context?.message ?? '';
          if (isPrisonError(msg)) { await waitOutPrison(takeStat, takeTimer); continue; }
          const wait = parseWait(msg);
          if (wait !== null) {
            setStat(takeStat, 'WAITING');
            const cancel = startCountdown(takeTimer, Math.max(wait, 1000)); await sleep(Math.max(wait, 1000)); cancel();
            continue;
          }
          log('Property Takeover check ERR: ' + (msg || 'failed'), 'warn');
          setStat(takeStat, 'WAITING');
          const cancel = startCountdown(takeTimer, 15000); await sleep(15000); cancel();
          continue;
        }
        const cp = chk.payload ?? {};
        if (cp.takeover_available && cp.check_id) {
          log(`Property Takeover: ${prop.name ?? '#' + prop.id} is available — taking over!`, 'good');
          const tk = await POST(`property/${prop.id}/takeover`, { check_id: cp.check_id });
          if (tk.type === 'error') {
            log('Property Takeover ERR: ' + (tk.context?.message ?? 'takeover failed'), 'warn');
          } else {
            log(`Property Takeover: took over ${prop.name ?? '#' + prop.id}!`, 'good');
            takeTog.checked = false; setStat(takeStat, 'OFF'); return;
          }
        }
        const waitEnd = cp.wait_until ? Date.parse(cp.wait_until) : NaN;
        const ms = Number.isFinite(waitEnd) && waitEnd > Date.now() ? Math.max(1000, waitEnd - Date.now()) : 15000;
        setStat(takeStat, 'WAITING');
        const cancel = startCountdown(takeTimer, ms); await sleep(ms); cancel();
        continue;
      }

      if (act.action === 'takeover') {
        log(`Property Takeover: taking over ${prop.name ?? '#' + prop.id}...`, 'good');
        const tk = await POST(`property/${prop.id}/takeover`, { check_id: act.checkId });
        if (tk.type === 'error') {
          log('Property Takeover ERR: ' + (tk.context?.message ?? 'takeover failed'), 'warn');
        } else {
          log(`Property Takeover: took over ${prop.name ?? '#' + prop.id}!`, 'good');
          takeTog.checked = false; setStat(takeStat, 'OFF'); return;
        }
      }

      setStat(takeStat, 'WAITING');
      const cancel = startCountdown(takeTimer, act.ms); await sleep(act.ms); cancel();
    }
    log('Property Takeover stopped', 'info');
    setStat(takeStat, 'OFF');
  }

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
        if (isPrisonError(msg)) { await waitOutPrison(exchStat, exchTimer); continue; }
        if (isRetryableError(msg)) { log('ERR: ' + msg + ' — retry in 10s', 'warn'); setStat(exchStat, 'WAITING'); const cancel = startCountdown(exchTimer, 10000); await sleep(10000); cancel(); setStat(exchStat, 'RUNNING'); continue; }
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
            await waitOutPrison(exchStat, exchTimer); break;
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

  // ── Roulette Bot ─────────────────────────────────────────────────────────────
  // Strategies:
  //   flat       — same bet every round
  //   martingale — double on loss, reset to base on win
  //   dalembert  — +1 unit on loss, -1 unit on win (floors at base)
  //
  // Bet targets map directly to the roulette API's bets object keys.
  // Even-money bets (red/black/odd/even/low/high) pay 1:1 so profit === bet on win.
  async function runRoulette() {
    const roulInfo = ref('roul-info');
    function setInfo(t) { if (roulInfo) roulInfo.textContent = t; }

    function getParams() {
      const strategy   = ref('roul-strategy')?.value  ?? 'flat';
      const target     = ref('roul-target')?.value    ?? 'red';
      const baseBet    = Math.max(100, parseInt(ref('roul-base')?.value    ?? '1000', 10) || 1000);
      const stopProfit = Math.max(0,   parseInt(ref('roul-stop-profit')?.value ?? '0', 10)  || 0);
      const stopLoss   = Math.max(0,   parseInt(ref('roul-stop-loss')?.value   ?? '0', 10)  || 0);
      return { strategy, target, baseBet, stopProfit, stopLoss };
    }

    // Trio Spread: three rotating sets of 3 numbers, each spread across the wheel.
    // Each spin uses one set, betting ⅓ of currentBet on each number.
    // A hit pays 35:1 on ⅓ = 11.67× total bet; chance ≈ 8.1% per spin.
    const TRIO_SETS = [
      [2,  14, 26],
      [6,  18, 30],
      [10, 22, 34],
    ];
    let trioIdx = 0; // which set is active; advances every spin

    log('Roulette Bot started', 'info');
    let sessionProfit = 0;
    let { baseBet: initBase } = getParams();
    let currentBet = initBase;

    while (!stop.roul) {
      const { strategy, target, baseBet, stopProfit, stopLoss } = getParams();

      // Re-anchor flat/trio base if the user changed the input mid-run
      if (strategy === 'flat' || strategy === 'trio') currentBet = baseBet;

      const trioNums = TRIO_SETS[trioIdx % TRIO_SETS.length];
      const displayTarget = strategy === 'trio' ? `[${trioNums.join(',')}]` : target;
      setInfo(`net: ${sessionProfit >= 0 ? '+' : ''}$${sessionProfit.toLocaleString()} | bet: $${currentBet.toLocaleString()} | ${strategy} on ${displayTarget}`);

      // Stop-condition checks
      if (stopProfit > 0 && sessionProfit >= stopProfit) {
        log(`🎲 Profit target reached (+$${sessionProfit.toLocaleString()}) — stopping`, 'good');
        roulTog.checked = false; setStat(roulStat, 'OFF'); setInfo(''); return;
      }
      if (stopLoss > 0 && sessionProfit <= -stopLoss) {
        log(`🎲 Stop-loss hit (-$${Math.abs(sessionProfit).toLocaleString()}) — stopping`, 'err');
        roulTog.checked = false; setStat(roulStat, 'OFF'); setInfo(''); return;
      }

      // Make sure we have enough cash on hand — withdraw from bank if short
      const charRes = await GET('character');
      if (charRes.type === 'error') {
        const msg = charRes.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(roulStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(roulTimer, ms); await sleep(ms); cancel();
          setStat(roulStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { await waitOutPrison(roulStat, roulTimer); continue; }
        log('ERR (character): ' + (msg || 'failed'), 'err');
        roulTog.checked = false; setStat(roulStat, 'ERROR'); setInfo(''); return;
      }
      const cash = charRes.payload?.character?.money ?? charRes.payload?.money ?? 0;
      if (cash < currentBet) {
        const needed = currentBet - cash;
        const wRes = await POST('bank/withdraw', { amount: needed });
        if (wRes.type === 'error') {
          const wMsg = wRes.context?.message ?? '';
          if (isMoneyError(wMsg)) {
            log(`🎲 Not enough funds (need $${currentBet.toLocaleString()}) — stopping`, 'err');
            roulTog.checked = false; setStat(roulStat, 'OFF'); setInfo(''); return;
          }
          log('ERR (withdraw): ' + wMsg, 'err');
          roulTog.checked = false; setStat(roulStat, 'ERROR'); setInfo(''); return;
        }
      }

      // Build the bets object — trio splits into three equal number bets, others use a single target
      let betsObj;
      if (strategy === 'trio') {
        const third = Math.floor(currentBet / 3);
        const rem   = currentBet - third * 2; // remainder goes on last number
        betsObj = {
          [`number-${trioNums[0]}`]: third,
          [`number-${trioNums[1]}`]: third,
          [`number-${trioNums[2]}`]: rem,
        };
      } else {
        betsObj = { [target]: currentBet };
      }

      // Place the bet
      setStat(roulStat, 'RUNNING');
      const betRes = await POST('roulette', { bets: betsObj });

      if (betRes.type === 'error') {
        const msg = betRes.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(roulStat, 'WAITING');
          log(`Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(roulTimer, ms); await sleep(ms); cancel();
          setStat(roulStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { await waitOutPrison(roulStat, roulTimer); continue; }
        log('ERR (roulette): ' + (msg || 'unknown'), 'err');
        roulTog.checked = false; setStat(roulStat, 'ERROR'); setInfo(''); return;
      }

      const result  = betRes.payload?.result  ?? null;
      const profit  = betRes.payload?.profit  ?? 0;
      sessionProfit += profit;
      const won = profit > 0;

      const rollStr = result !== null ? `Roll ${result} | ` : '';
      log(`🎲 ${rollStr}${won ? `+$${profit.toLocaleString()}` : `-$${Math.abs(profit).toLocaleString()}`} | net: ${sessionProfit >= 0 ? '+' : ''}$${sessionProfit.toLocaleString()}`,
          won ? 'good' : 'warn');

      // Adjust bet for next round
      if (strategy === 'martingale') {
        currentBet = won ? baseBet : Math.min(currentBet * 2, 10_000_000);
      } else if (strategy === 'dalembert') {
        currentBet = won
          ? Math.max(baseBet, currentBet - baseBet)  // -1 unit on win, floor at base
          : currentBet + baseBet;                     // +1 unit on loss
      } else if (strategy === 'trio') {
        trioIdx++;  // rotate to next number set every spin
        // currentBet stays at baseBet (re-anchored at top of loop)
      }
      // flat: currentBet stays = baseBet (re-anchored at top of loop)

      await sleep(600);
    }
    log('Roulette Bot stopped', 'info');
    setStat(roulStat, 'OFF');
    setInfo('');
  }

  // ── Slots Bot ─────────────────────────────────────────────────────────────
  // Generates the same 32-char session token the game client uses, opens its
  // own GN WebSocket to obtain a real socket_id (required by the server to
  // deliver reel results), then spins with random delays to mimic human timing.
  function genSlotSession() {
    const C = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < 32; i++) s += C[Math.floor(Math.random() * C.length)];
    return s;
  }

  function setSlotInfo(txt) { const el = ref('slot-info'); if (el) el.textContent = txt; }

  // The game's own client reads the allowed bet sizes from GET slots -> payload.valid_amounts.
  // Fill the dropdown from that. It used to stay on "loading…" forever, so Slots could never start.
  let _slotAmtsLoaded = false;
  async function loadSlotAmounts() {
    const sel = ref('slot-amount');
    if (!sel) return false;
    const r = await GET('slots');
    if (r.type === 'error') { log('Slots: could not load bet amounts — ' + (r.context?.message ?? 'unknown'), 'err'); return false; }
    const amts = (r.payload?.valid_amounts ?? [])
      .map(a => Number(typeof a === 'object' && a !== null ? (a.amount ?? a.value) : a))
      .filter(n => Number.isFinite(n) && n > 0);
    if (!amts.length) { log('Slots: server returned no valid bet amounts', 'err'); return false; }
    const prev = sel.value;
    sel.innerHTML = amts.map(a => '<option value="' + a + '">$' + a.toLocaleString() + '</option>').join('');
    if (prev && amts.includes(Number(prev))) sel.value = prev;
    _slotAmtsLoaded = true;
    log('Slots: ' + amts.length + ' bet amounts loaded ($' + amts[0].toLocaleString() + ' to $' + amts[amts.length - 1].toLocaleString() + ')', 'info');
    return true;
  }

  async function runSlots() {
    if (!_slotAmtsLoaded || !parseInt(ref('slot-amount')?.value || '0', 10)) await loadSlotAmounts();
    log('🎰 Slots Bot started', 'info');
    setStat(slotStat, 'RUNNING');

    // No websocket needed: the spin result comes back in the HTTP response, and spins work with a
    // generated socket_id. (Opening our own socket only delayed every start by ~6s and always timed out.)
    let _slotWs = null;
    const socketId = Math.floor(Math.random() * 999999) + '.' + Math.floor(Math.random() * 999999);

    const session = genSlotSession();
    let sessionProfit = 0, spins = 0, moneyFixes = 0;

    while (!stop.slot) {
      const amountEl  = ref('slot-amount');
      const amount    = parseInt(amountEl?.value ?? '0', 10);
      if (!amount) {
        log('🎰 No bet amount — select one from the dropdown', 'err');
        slotTog.checked = false; setStat(slotStat, 'ERROR'); setSlotInfo(''); break;
      }

      const minMs = Math.max(1000, parseFloat(ref('slot-min')?.value ?? '2') * 1000);
      const maxMs = Math.max(minMs, parseFloat(ref('slot-max')?.value ?? '6') * 1000);

      setStat(slotStat, 'RUNNING');
      setSlotInfo(`spins: ${spins} | net: ${sessionProfit >= 0 ? '+' : ''}$${sessionProfit.toLocaleString()}`);

      const res = await POST('slots/spin', { amount, session, socket_id: socketId });

      if (res.type === 'error') {
        const msg = res.context?.message ?? '';
        const wait = parseWait(msg);
        if (wait !== null) {
          const ms = Math.max(wait, 2000);
          setStat(slotStat, 'WAITING');
          log(`🎰 Cooldown ${Math.ceil(ms / 1000)}s`, 'warn');
          const cancel = startCountdown(slotTimer, ms); await sleep(ms); cancel();
          setStat(slotStat, 'RUNNING'); continue;
        }
        if (isPrisonError(msg)) { await waitOutPrison(slotStat, slotTimer); continue; }
        if (isMoneyError(msg)) {
          // Not enough cash on hand: take some out of the bank (about 20 spins' worth, or one bet if the bank is short), then spin again.
          if (++moneyFixes > 5) { log('Slots: still out of cash after several withdrawals — stopping', 'err'); slotTog.checked = false; setStat(slotStat, 'ERROR'); setSlotInfo(''); break; }
          let take = amount * 20;
          let w = await POST('bank/withdraw', { amount: take });
          if (w.type === 'error' && isMoneyError(w.context?.message ?? '')) { take = amount; w = await POST('bank/withdraw', { amount: take }); }
          if (w.type !== 'error') { log(`Slots: out of cash — withdrew $${take.toLocaleString()} from the bank`, 'info'); continue; }
          const wMsg = w.context?.message ?? '';
          if (isPrisonError(wMsg)) { await waitOutPrison(slotStat, slotTimer); continue; }
          const wWait = parseWait(wMsg);
          if (wWait !== null) {
            const ms = Math.max(wWait, 2000);
            setStat(slotStat, 'WAITING');
            const cancel = startCountdown(slotTimer, ms); await sleep(ms); cancel();
            setStat(slotStat, 'RUNNING'); continue;
          }
          if (isMoneyError(wMsg)) { log(`Slots: not enough cash or bank money for a $${amount.toLocaleString()} bet — stopping`, 'err'); slotTog.checked = false; setStat(slotStat, 'OFF'); setSlotInfo(''); break; }
          log('Slots ERR (withdraw): ' + (wMsg || 'failed'), 'err');
          slotTog.checked = false; setStat(slotStat, 'ERROR'); setSlotInfo(''); break;
        }
        if (isRetryableError(msg)) {
          log('Slots: ' + msg + ' - retrying in 10s', 'warn');
          setStat(slotStat, 'WAITING');
          const cancel = startCountdown(slotTimer, 10000); await sleep(10000); cancel();
          setStat(slotStat, 'RUNNING'); continue;
        }
        log('🎰 ERR: ' + (msg || 'unknown'), 'err');
        slotTog.checked = false; setStat(slotStat, 'ERROR'); setSlotInfo(''); break;
      }

      moneyFixes = 0;
      const payout = res.payload?.payout ?? 0;
      const profit = payout - amount;
      sessionProfit += profit;
      spins++;

      // Result is an array of reel symbols
      const reels = res.payload?.result ?? [];
      const reelStr = Array.isArray(reels) ? reels.join(' | ') : String(reels);
      log(`🎰 [${spins}] ${reelStr} → ${profit >= 0 ? '+' : ''}$${profit.toLocaleString()} (net ${sessionProfit >= 0 ? '+' : ''}$${sessionProfit.toLocaleString()})`,
          profit > 0 ? 'good' : '');

      // ── Human-like delay ─────────────────────────────────────────────────
      // Base random delay in the configured range, plus a ~10% chance of a
      // longer "distraction" pause (15–45 s) to break the constant spin pattern.
      let delay = minMs + Math.random() * (maxMs - minMs);
      if (Math.random() < 0.10) {
        const extra = 15000 + Math.random() * 30000;
        delay += extra;
        log(`🎰 Taking a short break (${Math.round(delay / 1000)}s)…`, 'info');
      }

      setStat(slotStat, 'WAITING');
      const cancel = startCountdown(slotTimer, delay);
      await sleep(delay);
      cancel();
    }

    if (_slotWs) try { _slotWs.close(); } catch(e) {}
    log('🎰 Slots Bot stopped', 'info');
    setStat(slotStat, 'OFF');
    setSlotInfo('');
  }
  // ─────────────────────────────────────────────────────────────────────────

  // ── Auto crush ──────────────────────────────────────────────────────────────
  // Repairs and then crushes your cars for bullets, most valuable first, but only as many as the game lets you crush this
  // hour. The game reports that allowance itself (GET garage -> crusher_remaining), so nothing is counted here: when it
  // reads 0 the module waits and looks again at the top of the hour (and at least every 5 minutes, in case the game's
  // hour is a rolling one). Crushing cannot be undone (the game's Recover only works for 15 minutes), so:
  //   - locked cars and cars in use or listed in an auction are never touched (lock a car in the garage to keep it),
  //   - heist cars are kept unless you untick the box,
  //   - "preview" shows exactly what the next pass would do,
  //   - it never starts by itself after a page reload.
  // Uses the garage's own bulk actions: POST garage/action { action: 'repair' | 'crush', vehicle_ids }.
  const CRSH_BATCH = 10;                 // cars per repair / crush request
  const CRSH_RECHECK_MS = 5 * 60_000;    // while the allowance is used up: look again at least this often

  // The cars a pass would crush: most valuable first, judged on the UNDAMAGED value because they are repaired before they go.
  function crushPlan(vehicles, remaining, keepHeist) {
    const plan = { picks: [], pool: 0, locked: 0, inUse: 0, heist: 0, remaining: Math.max(0, Number(remaining) || 0) };
    const list = [];
    for (const v of vehicles) {
      if (!v || v.id == null || v.discarded_at) continue;
      if (v.locked) { plan.locked++; continue; }
      if (v.in_use || /auction/i.test(String(v.status_text ?? ''))) { plan.inUse++; continue; }
      if (keepHeist && isHeist(String(v.name ?? '').trim().toLowerCase())) { plan.heist++; continue; }
      list.push(v);
    }
    list.sort((a, b) => garageBaseValue(b) - garageBaseValue(a) || Number(b.bullets ?? 0) - Number(a.bullets ?? 0) || Number(a.id) - Number(b.id));
    plan.pool = list.length;
    plan.picks = list.slice(0, plan.remaining);
    return plan;
  }

  // How long to wait while the allowance is used up: until just after the next full hour, but never more than 5 minutes.
  function crushWaitMs(nowMs) {
    const toTopOfHour = 3_600_000 - (nowMs % 3_600_000) + 5_000;
    return Math.min(toTopOfHour, CRSH_RECHECK_MS);
  }

  async function crushSleep(ms) {
    setStat(crshStat, 'WAITING');
    const cancel = startCountdown(crshTimer, ms);
    try { for (let t = 0; t < ms && !stop.crsh && !_dead; t += 5000) await sleep(Math.min(5000, ms - t)); } finally { cancel(); }
    if (!stop.crsh && !_dead) setStat(crshStat, 'RUNNING');
  }

  // Repairs the damaged cars in `batch` (a repaired car is worth more and yields more bullets), taking the money out of the
  // bank when the cash on hand is short. -> { ok: true, cost } or { error }.
  async function crushRepair(batch) {
    const damaged = batch.filter(v => Number(v.damage) > 0);
    if (!damaged.length) return { ok: true, cost: 0 };
    const need = damaged.reduce((s, v) => s + Number(v.repair_cost ?? 0), 0);
    for (let attempt = 0; attempt < 3 && !stop.crsh && !_dead; attempt++) {
      const r = await POST('garage/action', { action: 'repair', vehicle_ids: damaged.map(v => v.id) });
      if (r.type !== 'error') return { ok: true, cost: Number(r.payload?.cost ?? need) };
      const msg = r.context?.message ?? '';
      if (isPrisonError(msg)) { await waitOutPrison(crshStat, crshTimer); continue; }
      if (isMoneyError(msg)) {
        const w = await POST('bank/withdraw', { amount: Math.max(need, 1) });
        if (w.type === 'error') return { error: `cannot pay the $${need.toLocaleString()} repair bill (${w.context?.message ?? 'the bank refused'})` };
        continue;
      }
      const wait = parseWait(msg);
      if (wait !== null) { await sleep(Math.max(wait, 2000)); continue; }
      if (isRetryableError(msg)) { await sleep(10_000); continue; }
      return { error: msg || 'the repair was refused' };
    }
    return { error: 'the repair kept failing' };
  }

  // Crushes `batch`. -> { crushed, bullets } | { limit: true } (this hour's allowance is gone) | { error }.
  async function crushSend(batch) {
    const ids = batch.map(v => v.id);
    for (let attempt = 0; attempt < 3 && !stop.crsh && !_dead; attempt++) {
      const r = await POST('garage/action', { action: 'crush', vehicle_ids: ids });
      if (r.type !== 'error') return { crushed: r.payload?.vehicles?.length ?? ids.length, bullets: Number(r.payload?.bullets ?? 0) };
      const msg = r.context?.message ?? '';
      if (isPrisonError(msg)) { await waitOutPrison(crshStat, crshTimer); continue; }
      if (/this hour|crush(?:er|ed|ing)?\b.*\b(?:limit|anymore|any more|no more|allowed)|\b(?:limit|allowed)\b.*\bcrush/i.test(msg)) return { limit: true, msg };
      const wait = parseWait(msg);
      if (wait !== null) { await sleep(Math.max(wait, 2000)); continue; }
      if (isRetryableError(msg)) { await sleep(10_000); continue; }
      return { error: msg || 'the crush was refused' };
    }
    return { error: 'the crush kept failing' };
  }

  async function runAutoCrush() {
    log('Auto crush: started', 'info');
    while (!stop.crsh && !_dead) {
      const g = await GET('garage');
      if (g.type === 'error') {
        const msg = g.context?.message ?? '';
        if (isPrisonError(msg)) { await waitOutPrison(crshStat, crshTimer); continue; }
        log('Auto crush: could not load the garage - ' + (msg || 'unknown error'), 'warn');
        await crushSleep(60_000);
        continue;
      }
      const vehicles = g.payload?.vehicles ?? (Array.isArray(g.payload) ? g.payload : []);
      const remaining = Number(g.payload?.crusher_remaining ?? 0);
      if (!(remaining > 0)) { await crushSleep(crushWaitMs(Date.now() + _skew)); continue; }   // used up: wait for the hour to turn

      const plan = crushPlan(vehicles, remaining, crshHeist.checked);
      if (!plan.picks.length) {
        log(`Auto crush: ${remaining} crush(es) available but nothing to crush (${plan.locked} locked, ${plan.inUse} in use or listed${crshHeist.checked ? `, ${plan.heist} heist car(s) kept` : ''}), checking again in 5 min`, 'info');
        await crushSleep(CRSH_RECHECK_MS);
        continue;
      }
      log(`Auto crush: ${plan.picks.length} car(s) this pass (${remaining} allowed this hour), most valuable first`, 'info');

      let done = 0, bullets = 0, halted = false;
      for (let i = 0; i < plan.picks.length && !stop.crsh && !_dead; i += CRSH_BATCH) {
        const batch = plan.picks.slice(i, i + CRSH_BATCH);
        const rep = await crushRepair(batch);
        if (rep.error) { log(`Auto crush: ${rep.error} - leaving these uncrushed for now`, 'warn'); halted = true; break; }
        if (rep.cost) log(`  repaired for $${rep.cost.toLocaleString()}`, 'info');
        const res = await crushSend(batch);
        if (res.limit) { log("Auto crush: the game says this hour's crushes are used up", 'info'); break; }
        if (res.error) { log(`Auto crush: ${res.error}`, 'err'); halted = true; break; }
        done += res.crushed; bullets += res.bullets;
        const names = batch.map(v => v.name).join(', ');
        log(`  crushed ${res.crushed} for ${res.bullets.toLocaleString()} bullets: ${names.length > 140 ? names.slice(0, 137) + '...' : names}`, 'good');
      }
      log(`Auto crush: ${done} crushed this pass for ${bullets.toLocaleString()} bullets`, done ? 'good' : 'info');
      if (halted) await crushSleep(CRSH_RECHECK_MS);   // something went wrong (money, a refusal): don't retry at once
    }
    crshTog.checked = false;
    setStat(crshStat, 'OFF');
  }

  // "Preview" shows exactly what the next pass would do, without repairing or crushing anything.
  crshPreview.addEventListener('click', async () => {
    crshPreview.disabled = true;
    try {
      const g = await GET('garage');
      if (g.type === 'error') { log('Auto crush preview: ' + (g.context?.message ?? 'could not load the garage'), 'warn'); return; }
      const vehicles = g.payload?.vehicles ?? (Array.isArray(g.payload) ? g.payload : []);
      const remaining = Number(g.payload?.crusher_remaining ?? 0);
      const plan = crushPlan(vehicles, remaining, crshHeist.checked);
      log(`Auto crush preview: ${remaining} crush(es) left this hour, ${plan.picks.length} car(s) would be crushed now (most valuable first); skipping ${plan.locked} locked, ${plan.inUse} in use or listed${crshHeist.checked ? `, ${plan.heist} heist car(s) kept` : ''}; ${plan.pool} car(s) are eligible`, 'info');
      let repair = 0, yieldNow = 0;
      plan.picks.forEach((v, i) => {
        repair += Number(v.repair_cost ?? 0); yieldNow += Number(v.bullets ?? 0);
        if (i < 12) log(`  ${i + 1}. ${v.name}  worth $${Math.round(garageBaseValue(v)).toLocaleString()}${Number(v.damage) > 0 ? `  damage ${v.damage}%  repair $${Number(v.repair_cost ?? 0).toLocaleString()}` : ''}  ~${Number(v.bullets ?? 0).toLocaleString()} bullets`, 'info');
      });
      if (plan.picks.length > 12) log(`  ... and ${plan.picks.length - 12} more`, 'info');
      if (plan.picks.length) log(`  repairs would cost about $${repair.toLocaleString()}, crush yield about ${yieldNow.toLocaleString()} bullets before repairs`, 'info');
      if (remaining <= 0) log('  nothing would be crushed until the allowance comes back (it resets every hour)', 'info');
    } finally { crshPreview.disabled = false; }
  });
  // (end of auto crush)

  function wire(tog, stat, key, fn0) {
    // fn0 runs after any wait that was still pending when the page was reloaded
    const fn = async () => {
      await _resumeGate(key, stat);
      if (stop[key] || _dead) { setStat(stat, 'OFF'); return; }
      return fn0();
    };
    tog.addEventListener('change', async () => {
      if (!tog.checked) { stop[key] = true; return; }
      if (_running[key]) {
        // Previous run is still unwinding from a sleep — wait for it instead of doubling up.
        stop[key] = true; setStat(stat, 'WAITING');
        log('Waiting for the previous run to finish…', 'warn');
        while (_running[key] && !_dead) await sleep(250);
        if (!tog.checked || _dead) { setStat(stat, 'OFF'); return; }
      }
      stop[key] = false; setStat(stat, 'RUNNING'); _running[key] = true;
      fn().catch(e => { log('ERR: ' + e.message, 'err'); setStat(stat, 'ERROR'); tog.checked = false; })
          .finally(() => { _running[key] = false; });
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
  wire(vtftTog, vtftStat, 'vtft', runVehicleTheft);
  wire(exchTog, exchStat, 'exch', runExchange);
  wire(roulTog, roulStat, 'roul', runRoulette);
  wire(slotTog, slotStat, 'slot', runSlots);
  wire(auctTog, auctStat, 'auct', runAuctionAll);
  wire(modsTog, modsStat, 'mods', runMods);
  wire(crshTog, crshStat, 'crsh', runAutoCrush);
  wire(takeTog, takeStat, 'take', runTakeover);
  // Load the Slots bet amounts the first time the casino tab is opened
  shadow.querySelector('.tab[data-tab="casino"]').addEventListener('click', () => { if (!_slotAmtsLoaded) loadSlotAmounts(); });
  wire(gtrkTog, gtrkStat, 'gtrk', runGarageTracker);

  // ── Cross-device safe sync ──────────────────────────────────────────────────
  function startSync() {
    const raw = (syncUrl.value || '').trim();
    if (!raw) {
      log('[sync] paste your Replit URL into the sync box first', 'err');
      syncTog.checked = false; setStat(syncStat, 'OFF'); return;
    }
    let origin, token = '';
    try { const u = new URL(raw); origin = u.origin; token = u.searchParams.get('token') || ''; }
    catch (e) { origin = raw.replace(/\/+$/, ''); }
    // Never use unencrypted ws:// except for a local relay.
    if (/^http:\/\//.test(origin) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)) origin = origin.replace(/^http:/, 'https:');
    const wsUrl = origin.replace(/^http/, 'ws') + '/sync-ws' + (token ? '?token=' + encodeURIComponent(token) : '');
    _syncWs = new WebSocket(wsUrl);

    _syncWs.onopen = () => {
      _syncFails = 0;
      setStat(syncStat, 'RUNNING');
      log('[sync] connected — sharing safe ranges cross-device', 'info');
    };

    _syncWs.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type !== 'safe_range') return;
        const { safe_id } = msg;
        const lo = Number(msg.lo), hi = Number(msg.hi);
        const idOk = typeof safe_id === 'number' || (typeof safe_id === 'string' && safe_id.length < 40);
        if (!idOk || !Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi > 9999 || lo > hi) return; // ignore junk

        if (safe_id === safeRange.id) {
          // Same safe currently being worked — narrow our bounds immediately
          const prevLo = safeRange.lo, prevHi = safeRange.hi;
          safeRange.lo = Math.max(safeRange.lo, lo);
          safeRange.hi = Math.min(safeRange.hi, hi);
          if (safeRange.lo !== prevLo || safeRange.hi !== prevHi) {
            log(`[sync] range narrowed → ${safeRange.lo}-${safeRange.hi}`, 'info');
          }
        } else if (safeRange.id === null) {
          // No safe loaded yet — accept the incoming range so we start pre-narrowed
          safeRange.id = safe_id;
          safeRange.lo = lo;
          safeRange.hi = hi;
          log(`[sync] pre-loaded safe #${safe_id} range ${lo}-${hi}`, 'info');
        }
        // Different safe_id and we already have one — ignore (their safe, not ours)
      } catch (err) {}
    };

    _syncWs.onclose = () => {
      _syncWs = null;
      if (syncTog.checked && !_dead) {
        setStat(syncStat, 'WAITING');
        log('[sync] disconnected', 'warn');
        if (++_syncFails > 5) { log('[sync] gave up after 5 failed reconnects — toggle sync off/on to retry', 'err'); syncTog.checked = false; setStat(syncStat, 'OFF'); }
        else setTimeout(startSync, Math.min(30000, 3000 * 2 ** (_syncFails - 1)));
      } else {
        setStat(syncStat, 'OFF');
      }
    };

    _syncWs.onerror = () => {
      log('[sync] connection error', 'err');
    };
  }

  syncTog.addEventListener('change', () => {
    if (syncTog.checked) _syncFails = 0;
    if (syncTog.checked) {
      startSync();
    } else {
      if (_syncWs) { _syncWs.close(); _syncWs = null; }
      setStat(syncStat, 'OFF');
      log('[sync] disabled', 'info');
    }
  });
  // ───────────────────────────────────────────────────────────────────────────

  ref('miss-refresh').addEventListener('click', loadMissions);
  ref('depo-now-btn').addEventListener('click', async () => {
    const btn = ref('depo-now-btn');
    btn.disabled = true; btn.textContent = 'Depositing…';
    await doDeposit();
    btn.disabled = false; btn.textContent = '💰 Deposit Now';
  });

  // Adds timers our own requests learned (and the game has not seen yet) to a reply the game is about to read, so its
  // icons go back to a countdown without you clicking. Timers the reply already carries are the server's newest word
  // and are left alone. Returns true when the reply was changed.
  function topUpGameTimers(j) {
    if (!_timersDirty.size || !j || typeof j !== 'object') return false;
    if (ref('icon-sync')?.checked === false) { _timersDirty.clear(); return false; }   // switched off in the panel
    const have = (j.state && j.state.timers && typeof j.state.timers === 'object') ? j.state.timers : {};
    const add = {};
    for (const name of _timersDirty) if (!(name in have) && _timersRaw[name]) add[name] = _timersRaw[name];
    _timersDirty.clear();
    if (!Object.keys(add).length) return false;
    if (!j.state || typeof j.state !== 'object') j.state = {};
    j.state.timers = { ...have, ...add };
    return true;
  }

  // Instant refresh of the game's green "ready" icons. The game only reads timers from replies to ITS requests, and its own
  // state poll runs every 15 s. The GN Image Bridge (it runs before the page does) keeps hold of that poll as
  // window.__gnStatePoll, so right after one of our requests teaches us a new timer we run the poll once and answer it
  // ourselves, on the spot, with a reply that carries just those timers (no network request): the game then repaints its
  // icons immediately. Without the bridge (1.1.0+) nothing changes: the icons catch up on the game's next 15 s poll.
  function scheduleIconRefresh() {
    if (_dead || _pokeT || !_timersDirty.size) return;
    if (ref('icon-sync')?.checked === false) return;                        // switched off in the panel
    if (typeof window.__gnStatePoll !== 'function') {
      if (!_pokeWarned) { _pokeWarned = true; log('[icons] update the GN Image Bridge to 1.1.0 for instant green-icon refresh (until then: the game\'s next 15 s poll)', 'info'); }
      return;
    }
    _pokeT = setTimeout(() => {                                             // short delay: one reply often teaches several timers
      _pokeT = null;
      if (_dead || !_timersDirty.size) return;
      _instantFlag = true;
      try { Promise.resolve(window.__gnStatePoll()).catch(() => {}); } catch (e) { _instantFlag = false; }
      setTimeout(() => { _instantFlag = false; }, 2000);                    // the game never asked: drop the flag
    }, 120);
  }

  // -- Casino advisor ----------------------------------------------------------------------------------------------------
  // Advice only: it reads the replies to hands YOU play in the game's own UI (no requests of its own) and shows the
  // best move for the cards on screen.  Blackjack = basic strategy for hit/stand/double (this game has no split or
  // insurance) using only the dealer's FIRST card.  Video poker = the exact best hold for 9/6 Jacks or Better, found
  // by enumerating every possible draw (done in small slices so the page never freezes).
  const ADV_SUIT = { clubs: 0, diamonds: 1, hearts: 2, spades: 3, c: 0, d: 1, h: 2, s: 3 };
  function advParseCard(c) {   // 'hearts_12' | 'h12' | { id, name }  ->  { r: 1..13 (1 = ace), s: 0..3 }  or null
    const id = typeof c === 'string' ? c : (c && c.id);
    let m = typeof id === 'string' && id.match(/^(clubs|diamonds|hearts|spades|[cdhs])_?(\d{1,2})$/i);
    if (m && +m[2] >= 1 && +m[2] <= 13) return { r: +m[2], s: ADV_SUIT[m[1].toLowerCase()] };
    const nm = c && typeof c === 'object' ? c.name : '';
    m = typeof nm === 'string' && nm.match(/^(ace|king|queen|jack|\d{1,2})\s+of\s+(clubs|diamonds|hearts|spades)$/i);
    if (m) {
      const w = m[1].toLowerCase();
      const r = w === 'ace' ? 1 : w === 'jack' ? 11 : w === 'queen' ? 12 : w === 'king' ? 13 : +w;
      if (r >= 1 && r <= 13) return { r, s: ADV_SUIT[m[2].toLowerCase()] };
    }
    return null;
  }
  const advLabel = c => ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }[c.r] || String(c.r)) + 'cdhs'[c.s];

  // Blackjack ---------------------------------------------------------------------------------------------
  function advBjTotal(cards) {
    let t = 0, aces = 0;
    for (const c of cards) { if (c.r === 1) { aces++; t += 11; } else t += Math.min(c.r, 10); }
    while (t > 21 && aces > 0) { t -= 10; aces--; }
    return { total: t, soft: aces > 0 };
  }
  function advBjMove(player, dealerUp, canDouble) {
    const { total, soft } = advBjTotal(player);
    const up = dealerUp.r === 1 ? 11 : Math.min(dealerUp.r, 10);
    if (total > 21) return { move: 'bust', total, soft };
    if (total === 21) return { move: 'stand', total, soft };
    let mv;
    if (soft) {
      if (total >= 19) mv = 'stand';
      else if (total === 18) mv = (up >= 3 && up <= 6) ? 'double' : (up === 2 || up === 7 || up === 8) ? 'stand' : 'hit';
      else if (total === 17) mv = (up >= 3 && up <= 6) ? 'double' : 'hit';
      else if (total >= 15) mv = (up >= 4 && up <= 6) ? 'double' : 'hit';
      else mv = (up >= 5 && up <= 6) ? 'double' : 'hit';
    } else if (total >= 17) mv = 'stand';
    else if (total >= 13) mv = up <= 6 ? 'stand' : 'hit';
    else if (total === 12) mv = (up >= 4 && up <= 6) ? 'stand' : 'hit';
    else if (total === 11) mv = up <= 10 ? 'double' : 'hit';
    else if (total === 10) mv = up <= 9 ? 'double' : 'hit';
    else if (total === 9) mv = (up >= 3 && up <= 6) ? 'double' : 'hit';
    else mv = 'hit';
    if (mv === 'double' && !canDouble) mv = (soft && total === 18) ? 'stand' : 'hit';
    return { move: mv, total, soft };
  }

  // Video poker (9/6 Jacks or Better, 1 coin: 250 / 50 / 25 / 9 / 6 / 4 / 3 / 2 / 1) ------------------------
  const ADV_PAY = [0, 1, 2, 3, 4, 6, 9, 25, 50, 250];   // by category: 0 none, 1 jacks+, 2 two pair, 3 trips, 4 straight, 5 flush, 6 full house, 7 quads, 8 straight flush, 9 royal
  const ADV_NAME = ['nothing', 'jacks or better', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush', 'royal flush'];
  const _advCnt = new Int8Array(13);
  function advVpCat(a, b, c, d, e, sa, sb, sc, sd, se) {   // ranks 0..12 (0 = deuce, 12 = ace)
    _advCnt[a]++; _advCnt[b]++; _advCnt[c]++; _advCnt[d]++; _advCnt[e]++;
    let pairs = 0, trips = 0, quads = 0, hi = 0;
    for (let i = 0; i < 5; i++) {
      const x = i === 0 ? a : i === 1 ? b : i === 2 ? c : i === 3 ? d : e;
      const n = _advCnt[x];
      if (n) { _advCnt[x] = 0; if (n === 2) { pairs++; if (x >= 9) hi = 1; } else if (n === 3) trips++; else if (n === 4) quads++; }
    }
    if (quads) return 7;
    if (trips && pairs) return 6;
    const flush = sa === sb && sb === sc && sc === sd && sd === se;
    let straight = false, mask = 0;
    if (!pairs && !trips) {
      mask = (1 << a) | (1 << b) | (1 << c) | (1 << d) | (1 << e);
      straight = (mask / (mask & -mask)) === 31 || mask === 0x100F;
    }
    if (straight && flush) return mask === 0x1F00 ? 9 : 8;
    if (flush) return 5;
    if (straight) return 4;
    if (trips) return 3;
    if (pairs === 2) return 2;
    return (pairs === 1 && hi) ? 1 : 0;
  }
  function* advVpSearch(cards) {   // cards: five { i: 0..12, s: 0..3 }; yields now and then; returns [{ mask, ev }] for all 32 holds
    const used = new Set(cards.map(c => c.s * 13 + c.i));
    const rr = [], rs = [];
    for (let k = 0; k < 52; k++) if (!used.has(k)) { rr.push(k % 13); rs.push((k / 13) | 0); }
    const n = rr.length, out = [], R = [0, 0, 0, 0, 0], S = [0, 0, 0, 0, 0];
    let work = 0;
    for (let mask = 0; mask < 32; mask++) {
      let h = 0;
      for (let j = 0; j < 5; j++) if (mask & (1 << j)) { R[h] = cards[j].i; S[h] = cards[j].s; h++; }
      const need = 5 - h;
      let total = 0, count = 0;
      if (need === 0) { total = ADV_PAY[advVpCat(R[0], R[1], R[2], R[3], R[4], S[0], S[1], S[2], S[3], S[4])]; count = 1; }
      else {
        const idx = []; for (let t = 0; t < need; t++) idx.push(t);
        for (;;) {
          for (let t = 0; t < need; t++) { R[h + t] = rr[idx[t]]; S[h + t] = rs[idx[t]]; }
          total += ADV_PAY[advVpCat(R[0], R[1], R[2], R[3], R[4], S[0], S[1], S[2], S[3], S[4])]; count++;
          if (++work % 150000 === 0) yield;
          let p = need - 1;
          while (p >= 0 && idx[p] === n - need + p) p--;
          if (p < 0) break;
          idx[p]++; for (let q = p + 1; q < need; q++) idx[q] = idx[q - 1] + 1;
        }
      }
      out.push({ mask, ev: total / count });
    }
    return out;
  }
  function advVpBest(results) {   // highest EV; on an exact tie hold fewer cards (e.g. quads: keep the four, not the kicker)
    const pop = m => { let c = 0; for (; m; m &= m - 1) c++; return c; };
    const sorted = results.slice().sort((x, y) => (Math.abs(y.ev - x.ev) > 1e-12 ? y.ev - x.ev : pop(x.mask) - pop(y.mask)));
    return { best: sorted[0], next: sorted[1] };
  }
  function advRun(gen, done) {   // drive a generator in ~12 ms slices
    const step = () => {
      const t0 = performance.now(); let r;
      do { r = gen.next(); } while (!r.done && performance.now() - t0 < 12);
      if (r.done) done(r.value); else setTimeout(step, 0);
    };
    step();
  }

  // Panel + page glue ------------------------------------------------------------------------------------------
  const advEl = id => shadow.getElementById(id);
  const ADV_STYLE_ID = 'gn-adv-style';
  let _advVpToken = 0;
  function advClearMarks() { document.querySelectorAll('[data-gn-hold]').forEach(b => b.removeAttribute('data-gn-hold')); }
  function advMarkHolds(mask) {
    advClearMarks();
    const box = advEl('adv-mark');
    if (!mask || (box && !box.checked) || !/videopoker/i.test(location.hash)) return;
    const btns = Array.from(document.querySelectorAll('button.card')).slice(0, 5);
    if (btns.length < 5) return;
    if (!document.getElementById(ADV_STYLE_ID)) {
      const st = document.createElement('style'); st.id = ADV_STYLE_ID;
      st.textContent = 'button.card[data-gn-hold]{outline:3px solid #ffd54a !important;outline-offset:-3px;box-shadow:0 0 14px rgba(255,213,74,.7) !important}';
      document.head.appendChild(st);
    }
    btns.forEach((b, i) => { if (mask & (1 << i)) b.setAttribute('data-gn-hold', '1'); });
  }
  function advShowBJ(g) {
    const el = advEl('adv-bj'); if (!el) return;
    const mine = (g.player_cards || []).map(advParseCard).filter(Boolean);
    const dealer = (g.dealer_cards || []).map(advParseCard).filter(Boolean);
    if (g.result) {
      const profit = Number(g.profit);
      el.textContent = 'Hand over: ' + String(g.result).replace(/_/g, ' ') + (Number.isFinite(profit) ? ` (${profit >= 0 ? '+' : '-'}$${Math.abs(profit).toLocaleString()})` : '');
      return;
    }
    if (!mine.length || !dealer.length) return;
    const adv = advBjMove(mine, dealer[0], !!g.can_double_down);   // dealer[0] only: the up-card
    el.textContent = `You: ${mine.map(advLabel).join(' ')} (${adv.soft ? 'soft ' : ''}${adv.total})   dealer shows: ${advLabel(dealer[0])}\n=> ${adv.move.toUpperCase()}`;
  }
  function advShowVP(rawCards) {
    const el = advEl('adv-vp'); if (!el) return;
    const parsed = rawCards.map(advParseCard);
    if (parsed.length !== 5 || parsed.some(c => !c)) { el.textContent = 'Could not read the cards from the game reply.'; return; }
    const token = ++_advVpToken;
    advClearMarks();
    el.textContent = 'Working out the best hold...';
    const cards = parsed.map(c => ({ i: c.r === 1 ? 12 : c.r - 2, s: c.s }));
    advRun(advVpSearch(cards), results => {
      if (token !== _advVpToken || _dead) return;   // a newer deal arrived, or the script was stopped
      const { best, next } = advVpBest(results);
      const held = parsed.filter((_, k) => best.mask & (1 << k)).map(advLabel);
      const pos = parsed.map((_, k) => k).filter(k => best.mask & (1 << k)).map(k => k + 1);
      el.textContent = `Hand: ${parsed.map(advLabel).join(' ')}\n=> ` + (held.length ? `HOLD ${held.join(' ')} (card${pos.length > 1 ? 's' : ''} ${pos.join(', ')})` : 'DISCARD ALL FIVE') +
        `\nexpected return ${best.ev.toFixed(3)}x` + (next ? ` (next best ${next.ev.toFixed(3)}x)` : '');
      advMarkHolds(best.mask);
    });
  }
  function casinoSeen(url, method, j) {   // called for the game's OWN requests only
    const m = String(url).match(/\/(?:gn-api|api)\/(blackjack|videopoker)(?:\/([a-z_]+))?(?:[?#].*)?$/);
    if (!m || !j || j.type === 'error') return;
    const verb = String(method || 'GET').toUpperCase(), sub = m[2] || '';
    if (m[1] === 'blackjack') {
      const g = verb === 'GET' ? (j.payload && j.payload.game) : j.payload;
      if (g && Array.isArray(g.player_cards)) advShowBJ(g);
    } else if (verb === 'POST' && sub === '') {
      const cards = j.payload && j.payload.cards;
      if (Array.isArray(cards) && cards.length === 5) advShowVP(cards);
    } else if (verb === 'POST' && sub === 'complete') {
      _advVpToken++; advClearMarks();
      const p = j.payload || {}, el = advEl('adv-vp');
      if (el) el.textContent = (p.result_name ? `Result: ${p.result_name}` : 'Result: no win') + (p.payout ? ` (+$${Number(p.payout).toLocaleString()})` : '');
    } else if (verb === 'GET') {
      const g = j.payload && j.payload.game;
      if (g && Array.isArray(g.cards) && g.cards.length === 5 && !g.complete && !g.result) advShowVP(g.cards);
    }
  }
  function advTeardown() { _advVpToken++; advClearMarks(); document.getElementById(ADV_STYLE_ID)?.remove(); }

  // intercept fetch to capture which vehicle the game opens — set before Vue renders the modal
  let _gnHoVehicleId = null;
  const _gnHoPrevFetch = window.fetch;
  const _gnHoOrigFetch = window.fetch.bind(window);
  const _gnHoPatchedFetch = window.fetch = function(input, init, ...rest) {
    const url = typeof input === 'string' ? input : (input?.url ?? '');
    // Match both /gn-api/vehicles/{id} and /api/vehicles/{id} (absolute or relative)
    const m = url.match(/\/(?:gn-api|api)\/vehicles\/(\d+)(?:[/?#].*)?$/);
    if (m && (!init?.method || init.method.toUpperCase() === 'GET')) {
      _gnHoVehicleId = m[1];
    }
    const _mine = _ownDepth > 0;   // true when this call came from our own _ownFetch
    // The poll we triggered ourselves (scheduleIconRefresh): answer it locally with the timers our requests learned.
    if (_instantFlag && !_mine && !_dead && /\/api\/state(?:[?#]|$)/.test(url) && (!init?.method || String(init.method).toUpperCase() === 'GET')) {
      _instantFlag = false;
      const j = { type: 'success', payload: {}, state: {} };
      if (topUpGameTimers(j)) {
        return Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
    }
    const req = _gnHoOrigFetch(input, init, ...rest);
    if (_dead || !/\/api\//.test(url)) return req;
    const _ingest = (j, own) => {
      if (!j || typeof j !== 'object') return;
      ingestState(/\/api\/state(?:[?#]|$)/.test(url) && j.payload ? { state: j.payload } : j, own);
    };
    if (_mine) {
      // Our own request: just learn from the reply (its `state` block: cash, cooldowns, unread alerts, card count).
      req.then(r => {
        if (!r || !r.ok) return;
        r.clone().json().then(j => _ingest(j, true)).catch(() => {});
      }).catch(() => {});
      return req;
    }
    // The game's own request (its GET state runs every 15 s): learn from the reply too, and top its timers up with
    // what our requests learned, so the game's green "ready" icons match what the script has already done.
    return req.then(async r => {
      if (!r || !r.ok) return r;
      try {
        const j = await r.clone().json();
        _ingest(j, false);
        try { casinoSeen(url, (init && init.method) || (input && input.method), j); } catch (e) { /* the advisor must never break the game's own request */ }
        if (topUpGameTimers(j)) {
          return new Response(JSON.stringify(j), { status: r.status, statusText: r.statusText,
            headers: { 'Content-Type': r.headers.get('content-type') || 'application/json' } });
        }
      } catch (e) { /* not JSON, or anything unexpected: the game gets its original reply */ }
      return r;
    });
  };
  _restoreFetch = () => { if (window.fetch === _gnHoPatchedFetch) window.fetch = _gnHoPrevFetch; };

  // Heist profiles — stat priority arrays (index 0 = most important).
  // Stats available per mod: speed, acceleration, capacity, bullets, susp.
  const GN_HEIST_PROFILES = {
    traphouse: { label: '🏠 Traphouse', stats: ['speed', 'acceleration'], tip: 'Speed + Acceleration' },
    bank:      { label: '🏦 Bank',      stats: ['capacity', 'speed'],      tip: 'Capacity + Speed'     },
    dh:        { label: '💎 DH',        stats: ['bullets', 'susp'],         tip: 'Bullets + Susp'      },
  };

  // Score a mod for a profile: first stat weighted 3×, second 2×.
  function gnHoScore(mod, stats) {
    return stats.reduce((s, k, i) => s + (mod[k] ?? 0) * (3 - i), 0);
  }

  async function gnHoApply(vehicleId, heistKey) {
    const profile = GN_HEIST_PROFILES[heistKey];
    log(`Heist optimize: ${profile.label} on vehicle ${vehicleId}`, 'info');

    // Use the real game API origin directly — /gn-api/ only works on the local proxy
    const GN_ORIGIN = 'https://www.gangsternation.net/api';
    const sessKey = localStorage.getItem('gn-session-key');
    const sessH = {
      'Authorization':  `Bearer ${sessKey}`,
      'Accept':          'application/json',
      'GN-Version':      '2',
      'GN-Interface':    'desktop',
      'GN-Platform':     'website',
      'Origin':          'https://www.gangsternation.net',
      'Referer':         'https://www.gangsternation.net/app/',
    };
    const liveCid = localStorage.getItem('gn-client-id') || localStorage.getItem('gn-cid');
    if (liveCid) sessH['GN-CID'] = liveCid;
    const jsonH = { ...sessH, 'Content-Type': 'application/json;charset=UTF-8' };

    // 1. Fetch vehicle data to get mod list + limit
    // Response: { payload: { vehicle, mod_options: [...], mod_groups: [...] } }
    const vRes  = await _gnHoOrigFetch(`${GN_ORIGIN}/vehicles/${vehicleId}`, {
      headers: sessH, credentials: 'include',
    });
    const vData = await vRes.json();
    if (vData.type === 'error') {
      log(`Heist optimize fetch: ${vData.context?.message ?? 'unknown error'}`, 'err');
      return false;
    }
    const vehicle  = vData.payload.vehicle;
    const modLimit = vehicle.mod_limit ?? 6;
    // The endpoint returns mod_options (all available mods), not "mods" (installed mods)
    const allMods  = vData.payload.mod_options ?? vData.payload.mods ?? [];

    if (!vehicle.can_edit_mods) {
      log('Heist optimize: cannot edit mods on this vehicle right now.', 'err');
      return false;
    }

    // 2. Clear all installed mods (no body — matches what the game sends)
    const clrRes  = await _gnHoOrigFetch(`${GN_ORIGIN}/vehicles/${vehicleId}/clear-mods`, {
      method: 'POST', headers: jsonH, credentials: 'include',
    });
    const clrData = await clrRes.json();
    if (clrData.type === 'error') {
      log(`Heist optimize clear: ${clrData.context?.message ?? 'failed'}`, 'err');
      return false;
    }
    log('  Mods cleared.', 'info');
    // clear-mods response returns the refreshed mod_options
    const freshMods = clrData.payload?.mod_options ?? clrData.payload?.mods ?? allMods;

    // 3. Rank by heist profile score, install best mods up to mod_limit
    const ranked    = [...freshMods].sort((a, b) => gnHoScore(b, profile.stats) - gnHoScore(a, profile.stats));
    const toInstall = ranked.slice(0, modLimit);

    for (const mod of toInstall) {
      // mod.id is the string key (e.g. "sports_suspension") — confirmed from DevTools
      const r  = await _gnHoOrigFetch(`${GN_ORIGIN}/vehicles/${vehicleId}/change-mod`, {
        method: 'POST', headers: jsonH, credentials: 'include',
        body: JSON.stringify({ mod: mod.id, installed: true }),
      });
      const rd = await r.json();
      if (rd.type === 'error') {
        log(`  Install mod ${mod.id}: ${rd.context?.message ?? 'failed'}`, 'err');
        return false;
      }
      await new Promise(res => setTimeout(res, 250));
    }

    log(`✅ ${toInstall.length} mods applied (${profile.tip}). Refresh the modal to see updated stats.`, 'good');
    return true;
  }

  // Inject the "Optimize for Heist" button row into the VehicleModal.
  // Called with a small delay so Vue finishes rendering action buttons after the img.
  function gnHoInjectButton(anchor) {
    const vehicleId = _gnHoVehicleId;
    if (!vehicleId) return;

    // Walk up from anchor (up to 20 levels) to find a container that has
    // the modal action buttons (Sell, Scrap, Crush, Repair, Mods, etc.).
    // querySelectorAll on each ancestor searches ALL descendants, so sibling
    // branches of the DOM tree are included once we reach a common ancestor.
    let btnContainer = null;
    let el = anchor;
    for (let i = 0; i < 20 && el; i++) {
      const btns = Array.from(el.querySelectorAll('button'));
      // Match known action button labels OR any cluster of ≥2 primary buttons
      const hasSellBtn = btns.some(b => /Sell|Scrap|Crush|Repair|Mods|Insure|Recover/i.test(b.textContent));
      const hasPrimaryCluster = el.querySelectorAll('button.button.primary, button.button.secondary').length >= 2;
      if (hasSellBtn || hasPrimaryCluster) {
        btnContainer = el;
        break;
      }
      el = el.parentElement;
    }
    if (!btnContainer) return;
    if (btnContainer.querySelector('[data-gn-ho]')) return; // already injected

    // Outer wrapper
    const wrap = document.createElement('div');
    wrap.setAttribute('data-gn-ho', vehicleId);
    wrap.style.cssText = 'margin-top:8px;display:flex;flex-direction:column;gap:5px;';

    // Main toggle button — matches game's own .button.primary style
    const mainBtn = document.createElement('button');
    mainBtn.className = 'button primary';
    mainBtn.style.cssText = 'width:100%;display:flex;align-items:center;justify-content:center;gap:6px;';
    mainBtn.innerHTML = '<span class="label">🎯 Optimize for Heist</span><span style="font-size:10px;opacity:.7;">▼</span>';

    // Heist picker row (hidden by default)
    const picker = document.createElement('div');
    picker.style.cssText = 'display:none;gap:5px;';

    Object.entries(GN_HEIST_PROFILES).forEach(([key, profile]) => {
      const btn = document.createElement('button');
      btn.className = 'button primary';
      btn.title = profile.tip;
      btn.style.cssText = 'flex:1;font-size:11px;padding:6px 4px;';
      btn.innerHTML = `<span class="label">${profile.label}</span>`;
      btn.onclick = async () => {
        picker.style.display = 'none';
        mainBtn.disabled = true;
        mainBtn.querySelector('.label').textContent = `Applying ${profile.label}…`;
        try {
          const ok = await gnHoApply(vehicleId, key);
          mainBtn.querySelector('.label').textContent = ok
            ? `✅ ${profile.label} applied`
            : `❌ Error — check log`;
        } catch(e) {
          mainBtn.querySelector('.label').textContent = '❌ Error — check log';
          log('Heist optimize error: ' + e.message, 'err');
        } finally {
          mainBtn.disabled = false;
        }
      };
      picker.appendChild(btn);
    });

    mainBtn.onclick = () => {
      const open = picker.style.display !== 'none';
      picker.style.display = open ? 'none' : 'flex';
    };

    wrap.appendChild(mainBtn);
    wrap.appendChild(picker);
    btnContainer.appendChild(wrap);
  }

  // Watch for VehicleModal appearing — detect by img.vehicle-image being added.
  // We delay the inject by 120 ms so Vue has time to finish rendering the action
  // buttons (Sell/Scrap/etc.) which are siblings of the img in the template.
  const _gnHoObserver = new MutationObserver(muts => {
    for (const mut of muts) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        // Node itself is the img, or contains it
        const isImg = node.tagName === 'IMG' && node.classList.contains('vehicle-image');
        const img   = isImg ? node : node.querySelector?.('img.vehicle-image');
        if (img) {
          // First try immediately; if the action buttons aren't rendered yet,
          // retry after a short delay to let Vue finish the render cycle.
          gnHoInjectButton(img);
          setTimeout(() => gnHoInjectButton(img), 150);
          setTimeout(() => gnHoInjectButton(img), 500);
        }
      }
    }
  });
  _gnHoObserver.observe(document.body, { childList: true, subtree: true });

  // ── Background state poller ──────────────────────────────────────────────
  // Every 30 s this checks the actual API state for any modules currently
  // sitting in a timed wait, and fires their wake token early when the
  // blocking condition has already cleared — no more waiting for the clock
  // when the game has already moved on.
  //
  // Covered conditions:
  //   'prison' — any module paused by waitOutPrison()
  //              Probe: GET crimes. If the response is NOT a prison error the
  //              character is free, so the 60 s blind wait is cancelled.
  //   'bull'   — runBullets() waiting for the hourly restock
  //              Probe: GET bullets. If stock > 0 a special restock already
  //              happened; no need to wait until the top of the hour.
  (function startStatePoll() {
    const POLL_MS = 30_000;
    async function poll() {
      if (paused) return;

      // 1. (Prison early-wake removed.) GET crimes succeeds even while locked up, so it can never tell us we are free:
      //    probing it woke every waiting module within a second of each bribe failure and caused a request loop.
      //    A prison hold now simply runs its 60 s, then modules retry once.
      // 2. Bullets restock check — rawGet so it works even during a prison hold.
      if (_wakeMap['bull']) {
        try {
          const data = await rawGet('bullets');
          if (data.type !== 'error') {
            const stock = data.payload?.purchase?.stock ?? 0;
            // Only wake when there's enough for at least one full batch (100).
            // A partial stock below 100 would cause the buy POST to error out.
            if (stock >= 100) {
              log(`[Poll] Bullets restocked (${stock.toLocaleString()} in stock) — resuming early`, 'good');
              fireWake('bull');
            }
          }
        } catch (e) { /* network blip — try again next tick */ }
      }
    }
    // Expose so POST() can fire an immediate check after every action
    _pollNow = poll;
    setIv(poll, POLL_MS);
    log('[Poll] State poller active (30 s interval)', 'info');
  })();

  // ── Safe Deposit Watcher ─────────────────────────────────────────────────
  // When Safe Cracker is active and a game notification announces a large
  // deposit in a remote safe, automatically travel there — unless in a heist.
  const SAFE_DEPOSIT_RE = /A large amount of money was deposited in the (.+?) safe/i;
  let _lastSafeDepositCity = null; // debounce: ignore repeated notices for same city

  async function handleSafeDeposit(cityName) {
    if (cityName === _lastSafeDepositCity) return;       // duplicate DOM mutation
    _lastSafeDepositCity = cityName;
    setTimeout(() => { if (_lastSafeDepositCity === cityName) _lastSafeDepositCity = null; }, 20 * 60_000);

    log(`💰 Safe deposit spotted in ${cityName} — checking travel...`, 'info');
    addEvtNotif('safe', '💰', 'Safe Deposit', cityName, { dedupeMs: 20 * 60_000 });
    if (!safeTog.checked || stop.safe) return;   // the card is always shown; only travel when Safe Cracker is on

    // Heist check
    const charRes = await GET('character');
    if (charRes.type === 'error') {
      log(`Safe deposit travel: character fetch failed — skipping`, 'warn');
      return;
    }
    const character = charRes.payload?.character ?? charRes.payload;
    if (character?.in_heist) {
      log(`💰 ${cityName} safe deposit: skipping — currently in a heist`, 'warn');
      return;
    }

    // Fetch airport to resolve location IDs and available flight types
    const airportRes = await GET('airport');
    if (airportRes.type === 'error') {
      log(`Safe deposit travel: airport fetch failed — ${airportRes.context?.message ?? 'unknown'}`, 'warn');
      return;
    }
    const locations = airportRes.payload?.locations ?? [];
    const types     = airportRes.payload?.types     ?? [];

    // Match city name (case-insensitive)
    const target = locations.find(l =>
      (l.name ?? '').toLowerCase() === cityName.toLowerCase()
    );
    if (!target) {
      log(`Safe deposit travel: city "${cityName}" not found in airport list (got: ${locations.map(l=>l.name).join(', ')})`, 'warn');
      return;
    }

    // Already there?
    if (character?.location_id === target.id) {
      log(`💰 Already in ${cityName} — no travel needed`, 'info');
      return;
    }

    if (types.length === 0) {
      log(`Safe deposit travel: no flight types returned by airport API`, 'warn');
      return;
    }

    // type_id is the array INDEX of the chosen type (0 = first/cheapest).
    // The game's own UI passes the loop index c, not the type object's .id field.
    const typeIndex = 0;
    const flightType = types[typeIndex];
    log(`✈️ Travelling to ${cityName} (${flightType.name ?? typeIndex}, $${(flightType.cost ?? 0).toLocaleString()})...`, 'info');
    const travelRes = await POST('airport', { location_id: parseInt(target.id, 10), type_id: typeIndex });
    if (travelRes.type === 'error') {
      log(`Safe deposit travel ERR: ${travelRes.context?.message ?? 'failed'}`, 'err');
      return;
    }
    log(`✈️ En route to ${cityName}! Safe cracker will pick up the new safe on arrival.`, 'good');
    safeRange.id = null; // force fresh safe fetch at new location
  }

  // (Safe deposits are detected from the game's alerts — see "Event detection" in the Notifications section below.)
  // ───────────────────────────────────────────────────────────────────────────

  // ── Notifications tab ────────────────────────────────────────────────────
  // Replaces the old floating "events" box. It lives in the main panel as the
  // "notifs" tab: cash / prison / event-window stats, a live cooldown board read
  // from the server's timers, and event cards (drug surge, bullet restock, safe
  // deposit) with their 12-hour windows. Needs the notifs tab HTML to exist first.
  const _EVT_WIN_MS = 12 * 3600 * 1000;
  const _EVT_LS_KEY = 'gn-evt-last';
  const _EVT_MAX    = 8;
  const _evtSeen    = {}; // dedupe: kind|city -> last timestamp

  const _ebox    = ref('ebox');
  const _evtCdEl = ref('evt-cd');
  const _ntTab   = shadow.querySelector('.tab[data-tab="notifs"]');
  const _ntDesk  = ref('nt-desk');

  function fmtHms(ms) {
    if (ms <= 0) return '0:00:00';
    const s = Math.ceil(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  function fmtCd(ms) {
    const s = Math.ceil(ms / 1000);
    if (s >= 3600) return fmtHms(ms);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  // _evtExp = when the next event window is due, anchored to the LAST REAL event. It is never invented:
  // with no stored event it stays null and the header shows "--:--:--".
  function _evtMark(ts) {
    try { localStorage.setItem(_EVT_LS_KEY, String(ts)); } catch {}
    return ts + _EVT_WIN_MS;
  }
  function _evtLoadExp() {
    try {
      const v = Number(localStorage.getItem(_EVT_LS_KEY));
      if (Number.isFinite(v) && v > 0) return v + _EVT_WIN_MS;
    } catch {}
    return null;
  }
  let _evtExp = _evtLoadExp();
  function _evtHeader() {
    if (_evtExp == null) return '--:--:--';
    const left = _evtExp - Date.now();
    return left > 0 ? fmtHms(left) : 'due +' + fmtHms(-left);
  }

  // Unread badge on the tab
  let _ntUnread = 0;
  const _ntBadge = document.createElement('span');
  _ntBadge.className = 'badge hide';
  _ntTab.appendChild(_ntBadge);
  function _ntBump() {
    if (_ntTab.classList.contains('active')) return;
    _ntUnread++;
    _ntBadge.textContent = String(_ntUnread);
    _ntBadge.classList.remove('hide');
  }

  // Cooldown board + stats, driven by the server timers the script already reads
  const CD_LABELS = {
    small: 'Small crimes', safe: 'Safe', extortion: 'Extortion', chase: 'Police chase',
    bomb: 'Bomb', prison: 'Prison bust', vehicletheft: 'Vehicle theft', bullets: 'Bullets',
    looting: 'Loot', fraud: 'Fraud', robbery: 'Armed robbery', mentoring: 'Mentoring',
  };
  function _renderNotifs() {
    if (!_ntTab.classList.contains('active')) return;
    ref('nt-cash').textContent = _cash != null ? '$' + _cash.toLocaleString() : '--';
    const pe = ref('nt-prison');
    pe.textContent = _inPrisonHold ? 'In prison' : 'Free';
    pe.className = 'nt-v ' + (_inPrisonHold ? 'bad' : 'ok');
    const rows = Object.keys(_timers)
      .map(k => ({ k, left: timerLeft(k) }))
      .sort((a, b) => ((b.left > 0) - (a.left > 0)) || (a.left - b.left));
    ref('cd-grid').innerHTML = rows.length
      ? rows.map(r =>
          `<div class="cd-item"><span class="cd-name">${esc(CD_LABELS[r.k] ?? r.k)}</span>` +
          `<span class="cd-val ${r.left > 0 ? 'wait' : 'ready'}">${r.left > 0 ? fmtCd(r.left) : 'ready'}</span></div>`
        ).join('')
      : '<div class="nt-empty">waiting for server timers…</div>';
  }
  _ntTab.addEventListener('click', () => {
    _ntUnread = 0; _ntBadge.classList.add('hide');
    _renderNotifs();
  });

  // Header countdown to the next event window (anchored to the last real event) + 1s refresh of the tab
  setIv(() => { _evtCdEl.textContent = _evtHeader(); _renderNotifs(); }, 1000);
  _evtCdEl.textContent = _evtHeader();

  // Optional browser notification when an event fires
  _ntDesk.addEventListener('change', () => {
    if (_ntDesk.checked && 'Notification' in window && Notification.permission === 'default') {
      try { Notification.requestPermission(); } catch {}
    }
  });
  function _evtDesktop(label, city) {
    if (!_ntDesk.checked || !('Notification' in window) || Notification.permission !== 'granted') return;
    try { new Notification('GN: ' + label, { body: city || '' }); } catch {}
  }

  const _EVT_CARDS_KEY = 'gn-evt-cards';
  const _EVT_DEDUP_MS  = 2 * 3600_000; // same kind+city again inside this window = the game re-showing an old notice, not a new event
  let _evtCards = [];                  // saved so the list survives a reload
  try {
    _evtCards = (JSON.parse(localStorage.getItem(_EVT_CARDS_KEY) || '[]') || [])
      .filter(c => c && Number.isFinite(c.ts) && c.ts + _EVT_WIN_MS > Date.now());
  } catch {}
  for (const c of _evtCards) {
    const k = c.kind + '|' + (c.city || '');
    _evtSeen[k] = Math.max(_evtSeen[k] || 0, c.ts);
  }
  function _evtSaveCards() {
    try { localStorage.setItem(_EVT_CARDS_KEY, JSON.stringify(_evtCards.slice(0, _EVT_MAX))); } catch {}
  }

  function _evtEnsureEmpty() {
    if (!_ebox.children.length) {
      _ebox.innerHTML = '<div class="nt-empty">no events yet — they show up here as they happen</div>';
    }
  }

  function _evtRenderCard(c) {
    const exp = c.ts + _EVT_WIN_MS;
    const t = new Date(c.ts);
    const whenStr = t.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit' }) +
                    '  ' + t.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });
    const card = document.createElement('div');
    card.className = `ec ${c.kind}`;
    card.innerHTML =
      `<div class="ec-head"><span class="ec-icon">${esc(c.icon)}</span><span class="ec-name">${esc(c.label)}</span></div>` +
      (c.city ? `<div class="ec-city">\u{1F4CD} ${esc(c.city)}</div>` : '') +
      `<div class="ec-when">${whenStr}</div><div class="ec-cd"></div>`;
    const cdEl = card.querySelector('.ec-cd');
    cdEl.textContent = fmtHms(exp - Date.now());
    const iv = setIv(() => {
      const left = exp - Date.now();
      if (left > 0) { cdEl.textContent = fmtHms(left); return; }
      cdEl.textContent = 'window ended';
      cdEl.classList.add('done');
      clearInterval(iv);
      setTimeout(() => {
        _evtCards = _evtCards.filter(x => x !== c); _evtSaveCards();
        if (card.isConnected) { card.remove(); _evtEnsureEmpty(); }
      }, 60_000);
    }, 1000);
    return card;
  }

  // Add an event card. opts.window === false: leave the header window alone (for things that aren't real events).
  // opts.dedupeMs: how long a repeat of the same kind+city is treated as the game re-rendering the old notice.
  function addEvtNotif(kind, icon, label, city, opts = {}) {
    const key = kind + '|' + (city || '');
    const now = Number.isFinite(opts.ts) ? Math.min(opts.ts, Date.now()) : Date.now(); // opts.ts: when the server says it happened
    if (_evtSeen[key] && Math.abs(now - _evtSeen[key]) < (opts.dedupeMs ?? _EVT_DEDUP_MS)) return;
    _evtSeen[key] = Math.max(_evtSeen[key] || 0, now);
    if (opts.window !== false && (_evtExp == null || now + _EVT_WIN_MS > _evtExp)) _evtExp = _evtMark(now);

    const c = { kind, icon, label, city: city || '', ts: now };
    _evtCards.unshift(c); _evtCards = _evtCards.slice(0, _EVT_MAX); _evtSaveCards();
    _ebox.querySelector('.nt-empty')?.remove();
    _ebox.insertBefore(_evtRenderCard(c), _ebox.firstChild);
    while (_ebox.children.length > _EVT_MAX) _ebox.lastChild.remove();

    _ntBump();
    _evtDesktop(label, city);
  }

  // Bring the saved cards back (newest first) after a reload
  if (_evtCards.length) {
    _ebox.querySelector('.nt-empty')?.remove();
    for (const c of _evtCards) _ebox.appendChild(_evtRenderCard(c));
  }

  // Drug surge observer — exact format: "The demand for drugs in Atlanta has surged."
  const DRUG_SURGE_RE = /The demand for drugs in (.+?) has surged/i;
  // Bullet bonus restock observer — exact format: "The Atlanta Bullet Store received a bonus restock."
  const BULL_RESTOCK_RE = /The (.+?) Bullet Store received a bonus restock/i;

  const _EVT_RES = [
    { re: DRUG_SURGE_RE,   kind: 'drug', icon: '💊', label: 'Drug Surge' },
    { re: BULL_RESTOCK_RE, kind: 'bull', icon: '🔫', label: 'Bullet Restock' },
    { re: SAFE_DEPOSIT_RE, kind: 'safe', icon: '💰', label: 'Safe Deposit' },
  ];
  const _evtDef = kind => _EVT_RES.find(d => d.kind === kind);

  // ── Floating alert popups ───────────────────────────────────────────────────
  // Every NEW game alert (one the game would still show as unread) gets a card in the top-left corner of the screen and
  // stays there until you dismiss it. Why: reading the alerts list is what marks alerts as read on the game's side (its
  // counter drops to 0), and a script cannot undo that, so this is what keeps them in front of you instead. The cards
  // are kept in localStorage, so a reload doesn't lose the ones you haven't dismissed yet. Alert text is plain text.
  let _alertPopupsCleanup = null;
  const AP_KEY = 'gn-alert-popups', AP_SHOWN = 6, AP_KEPT = 60;
  const apOn = ref('ap-on');
  let _apList = [];                                      // newest first: { id, type, text, at (server ms), label? }
  try {
    const v = JSON.parse(localStorage.getItem(AP_KEY) || '[]');
    if (Array.isArray(v)) _apList = v.filter(x => x && Number.isFinite(Number(x.id)) && typeof x.text === 'string').slice(0, AP_KEPT);
  } catch { /* nothing saved */ }
  const _apSave = () => { try { localStorage.setItem(AP_KEY, JSON.stringify(_apList)); } catch { /* storage blocked */ } };
  const _apSeen = new Set(_apList.map(x => Number(x.id)));   // cards already shown once: only new ones slide in
  let _apAgoEls = [];

  // "family.invite" -> "Family invite"
  const apLabel = type => { const t = String(type || '').replace(/[._-]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'Alert'; };
  function apAgo(at, now) {
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }

  // The popups live in their own element with its own shadow root, so the game's CSS can't touch them.
  const _apHost = document.createElement('div');
  _apHost.id = 'gn-alert-popups';
  _apHost.style.cssText = 'position:fixed;top:12px;left:12px;z-index:2147483600;width:min(340px,calc(100vw - 24px));pointer-events:none';
  const _apRoot = _apHost.attachShadow({ mode: 'open' });
  const _apStyle = document.createElement('style');
  _apStyle.textContent = `
    .stack{display:flex;flex-direction:column;gap:8px;font:12.5px/1.4 'Plus Jakarta Sans',Inter,'Segoe UI',system-ui,sans-serif;color:#f4f4f4}
    .card{pointer-events:auto;background:rgba(24,24,24,.95);border:1px solid rgba(255,210,90,.5);border-radius:10px;padding:8px 10px 9px;box-shadow:0 6px 22px rgba(0,0,0,.45)}
    .fresh{animation:in .22s ease-out}
    .top{display:flex;align-items:center;gap:8px;margin-bottom:3px}
    .tag{font-weight:700;font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;color:#ffd25a}
    .ago{color:#9a9a9a;font-size:10.5px;margin-left:auto}
    .x{all:unset;cursor:pointer;color:#bdbdbd;font-size:14px;line-height:1;padding:0 3px;border-radius:4px}
    .x:hover{color:#fff;background:rgba(255,255,255,.12)}
    .txt{white-space:pre-wrap;overflow-wrap:anywhere;max-height:7.5em;overflow:hidden}
    .more{pointer-events:auto;display:flex;align-items:center;gap:8px;background:rgba(24,24,24,.95);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:6px 10px;color:#cfcfcf}
    .more button{all:unset;cursor:pointer;margin-left:auto;color:#ffd25a;font-weight:700}
    .more button:hover{text-decoration:underline}
    @keyframes in{from{opacity:0;transform:translateX(-14px)}to{opacity:1;transform:none}}
    @media (prefers-reduced-motion:reduce){.fresh{animation:none}}`;
  const _apStack = document.createElement('div');
  _apStack.className = 'stack';
  _apRoot.append(_apStyle, _apStack);
  document.body.appendChild(_apHost);

  function apRender() {
    _apStack.textContent = '';
    _apAgoEls = [];
    if (apOn && !apOn.checked) return;                   // switched off in the panel: hidden, the list is kept
    const now = Date.now() + _skew;
    for (const x of _apList.slice(0, AP_SHOWN)) {
      const card = document.createElement('div');
      card.className = _apSeen.has(Number(x.id)) ? 'card' : 'card fresh';
      _apSeen.add(Number(x.id));
      const top = document.createElement('div'); top.className = 'top';
      const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = x.label || apLabel(x.type);
      const ago = document.createElement('span'); ago.className = 'ago'; ago.textContent = apAgo(x.at, now);
      _apAgoEls.push([ago, x.at]);
      const btn = document.createElement('button'); btn.className = 'x'; btn.textContent = '\u2715'; btn.title = 'dismiss';
      btn.addEventListener('click', () => apDismiss(x.id));
      top.append(tag, ago, btn);
      const txt = document.createElement('div'); txt.className = 'txt'; txt.textContent = x.text;
      card.append(top, txt);
      _apStack.append(card);
    }
    if (_apList.length > 1) {
      const more = document.createElement('div'); more.className = 'more';
      const label = document.createElement('span');
      label.textContent = _apList.length > AP_SHOWN ? `+${_apList.length - AP_SHOWN} more` : `${_apList.length} alerts`;
      const all = document.createElement('button'); all.textContent = 'Dismiss all';
      all.addEventListener('click', apDismissAll);
      more.append(label, all);
      _apStack.append(more);
    }
  }
  function apDismiss(id) { _apList = _apList.filter(x => Number(x.id) !== Number(id)); _apSave(); apRender(); }
  function apDismissAll() { _apList = []; _apSave(); apRender(); }

  // Called for every alert the game still showed as unread when we read it.
  function _alertPopupAdd(a, text, ts) {
    if (apOn && !apOn.checked) return;
    const id = Number(a.id);
    if (!Number.isFinite(id) || _apList.some(x => Number(x.id) === id)) return;
    const hit = _classifyAlert(text);                    // event alerts (surge / restock / safe deposit) keep their event name as the title
    _apList.push({ id, type: String(a.type || ''), text: text || '(no text)', at: ts, label: hit ? hit.d.label : undefined });
    _apList.sort((p, q) => q.id - p.id);
    if (_apList.length > AP_KEPT) _apList.length = AP_KEPT;
    _apSave(); apRender();
  }

  if (apOn) apOn.addEventListener('change', apRender);
  setIv(() => { const now = Date.now() + _skew; for (const [el, at] of _apAgoEls) el.textContent = apAgo(at, now); }, 30_000);
  _alertPopupsCleanup = () => { _apHost.remove(); };
  apRender();
  // (end of floating alert popups)

  // ── Event detection from the game's own data (no DOM scraping) ─────────────
  // How the real client gets these (from its bundle in resources/):
  //  • Mini events are server-side ALERTS. Every reply's `state` has `unread_alerts`; when it goes up we read
  //    GET alerts?page=1 → { data: [{ id, type, message, created_at, read_at }], current_page, last_page }.
  //    Each alert has a stable id and a real timestamp, so nothing is double-counted and the 12h window is exact.
  //    Needs the game setting "Mini Event Alerts" switched on, otherwise the server never sends them.
  //  • Drug surges are also flagged in GET drugs/prices: drugs[].locations[].price_trend === 'surge' (works
  //    even with the alert setting off). Checked every 5 minutes.
  const _ALERT_LS_KEY = 'gn-alert-last-id';
  let _alertLastId = 0;
  try { _alertLastId = Number(localStorage.getItem(_ALERT_LS_KEY)) || 0; } catch {}
  const _alertOtherTypes = new Set();
  let _alertBusy = false, _alertAgain = false;
  // Alert text is game markup / HTML. DOMParser documents are inert (no scripts, no image loads).
  function _plainText(s) {
    let t = '';
    try { t = new DOMParser().parseFromString(String(s ?? ''), 'text/html').body.textContent || ''; } catch { t = String(s ?? ''); }
    return t.replace(/\[\/?[a-z]+(?:=[^\]]*)?\]/gi, '').replace(/\s+/g, ' ').trim();
  }
  function _classifyAlert(text) {
    for (const d of _EVT_RES) { const m = text.match(d.re); if (m) return { d, city: m[1].trim() }; }
    return null;
  }
  async function _checkAlerts() {
    if (_alertBusy) { _alertAgain = true; return; }
    _alertBusy = true;
    try {
      const res = await rawGet('alerts?page=1');
      if (!res || res.type === 'error') { log('[alerts] could not read alerts: ' + (res?.context?.message ?? 'unknown'), 'warn'); return; }
      const list = Array.isArray(res.payload?.data) ? res.payload.data : [];
      const fresh = list.filter(a => Number(a.id) > _alertLastId).sort((a, b) => Number(a.id) - Number(b.id));
      if (!fresh.length) return;
      _alertLastId = Math.max(_alertLastId, ...fresh.map(a => Number(a.id) || 0));
      try { localStorage.setItem(_ALERT_LS_KEY, String(_alertLastId)); } catch {}
      for (const a of fresh) {
        const ts = toMs(a.created_at) ?? Date.now();
        const age = Date.now() + _skew - ts;
        if (a.read_at == null) _alertPopupAdd(a, _plainText(a.message), ts);   // floating popup for EVERY new alert, not just events
        if (age > _EVT_WIN_MS) continue;                 // older than the event window: history, not news
        const text = _plainText(a.message);
        const hit = _classifyAlert(text);
        if (!hit) {
          // other alert types (gifts, respect, extortion...) are not events - skip them quietly
          continue;
        }
        log(`[evt] ${hit.d.label}: ${hit.city}  (alert #${a.id}, type "${a.type}")`, 'info');
        // Only travel for a fresh deposit; an old one just gets its card.
        if (hit.d.kind === 'safe' && age < 10 * 60_000) handleSafeDeposit(hit.city);
        else addEvtNotif(hit.d.kind, hit.d.icon, hit.d.label, hit.city, { ts: ts - _skew, dedupeMs: hit.d.kind === 'safe' ? 20 * 60_000 : undefined });
      }
    } finally {
      _alertBusy = false;
      if (_alertAgain && !_dead) { _alertAgain = false; setTimeout(_checkAlerts, 1500); }
    }
  }
  _onUnreadAlerts = (n, prev) => { if (n > 0 && (prev == null || n > prev)) _checkAlerts(); };
  if (_unreadAlerts > 0) _checkAlerts();   // a reply already arrived before this section loaded

  let _surgeCities = null;                // null until the first read
  async function _checkSurges() {
    if (paused || _dead) return;
    const res = await rawGet('drugs/prices');
    const drugs = res && res.type !== 'error' ? res.payload?.drugs : null;
    if (!Array.isArray(drugs)) return;
    const now = new Set();
    for (const drug of drugs) for (const loc of (drug.locations || [])) {
      if (loc && loc.price_trend === 'surge' && loc.name) now.add(String(loc.name));
    }
    const d = _evtDef('drug');
    for (const city of now) {
      if (_surgeCities && _surgeCities.has(city)) continue;
      log(`[evt] Drug Surge: ${city}  (surge pricing in drugs/prices)`, 'info');
      // A surge that was already on when we loaded started at an unknown time, so it doesn't move the window.
      addEvtNotif(d.kind, d.icon, d.label, city, { window: _surgeCities !== null });
    }
    _surgeCities = now;
  }
  setTimeout(_checkSurges, 6000);
  setIv(_checkSurges, 5 * 60_000);

  // Console helper: the latest alerts as plain text, to check how the server words each type.
  window.__gnAlerts = async () => ((await rawGet('alerts?page=1')).payload?.data || [])
    .map(a => ({ id: a.id, type: a.type, at: a.created_at, read: !!a.read_at, text: _plainText(a.message) }));
  // ────────────────────────────────────────────────────────────────────────────

  // ── Bank amount shorthand ────────────────────────────────────────────────
  // The game's Vue component blocks non-numeric keystrokes on .number-input fields.
  // Fix: MutationObserver patches each input as it appears — capture-phase keydown
  // runs BEFORE Vue's bubble-phase handler, so k/m letters are inserted manually
  // and Vue never gets a chance to block them.  On Enter the value is translated
  // and the native input+change events make Vue pick up the final number.
  (function setupBankShorthand() {
    const _valSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

    function parseShorthand(str) {
      const s = str.trim().toLowerCase().replace(/,/g, '').replace(/\s/g, '');
      const m = s.match(/^([\d.]+)([km]?)$/);
      if (!m) return null;
      const n = parseFloat(m[1]);
      if (isNaN(n) || n < 0) return null;
      if (m[2] === 'k') return Math.round(n * 1_000);
      if (m[2] === 'm') return Math.round(n * 1_000_000);
      return Math.round(n);
    }

    function setNativeValue(input, val) {
      _valSetter.call(input, val);
      input.dispatchEvent(new Event('input',  { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function applyShorthand(input) {
      if (!/[km]/i.test(input.value)) return;
      const parsed = parseShorthand(input.value);
      if (parsed !== null) setNativeValue(input, String(parsed));
    }

    function patchInput(input) {
      if (input._gnShorthandPatched) return;
      input._gnShorthandPatched = true;

      // Remove inputmode so mobile keyboards also allow letters
      input.removeAttribute('inputmode');

      // Capture phase — runs before Vue's bubble-phase validator
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          // Translate shorthand first, then let the form submit fire naturally
          applyShorthand(input);
          return;
        }
        if (/^[km]$/i.test(e.key)) {
          // Prevent Vue's handler from blocking the letter, then insert it ourselves
          e.stopImmediatePropagation();
          e.preventDefault();
          const cur = input.value;
          const sel = input.selectionStart ?? cur.length;
          const end = input.selectionEnd   ?? sel;
          input.value = cur.slice(0, sel) + e.key + cur.slice(end);
          input.setSelectionRange(sel + 1, sel + 1);
        }
      }, true); // ← capture phase

      // Also translate when the field loses focus
      input.addEventListener('blur', () => applyShorthand(input));
    }

    function scanInputs() {
      document.querySelectorAll('input.number-input').forEach(patchInput);
    }

    // Patch inputs that appear after Vue renders the bank page
    const _obs = new MutationObserver(scanInputs);
    _obs.observe(document.body, { childList: true, subtree: true });
    // Patch any already-rendered inputs
    scanInputs();

    log('Bank shorthand active — type 100k / 2m in deposit or withdraw fields', 'info');
  })();

  // ── Saved settings ───────────────────────────────────────────────────────
  // Remembers which modules are on, every dropdown / number / text field, the loot
  // categories, the vehicle-theft mode and the open tab, in localStorage. On load the
  // fields are restored and modules that were on are switched back on one by one
  // (staggered, so they don't all fire requests at the same moment).
  const _SET_KEY = 'gn-mod-settings';
  const _MODULE_TOGS = ['crsh', 'safe', 'hors', 'crim', 'bull', 'bomb', 'exto', 'poli', 'depo', 'scra', 'pris',
    'frau', 'loot', 'rob', 'vtft', 'exch', 'roul', 'slot', 'gtrk', 'sync', 'take', 'auct', 'mods'].map(k => k + '-tog');
  const _LATE_SELECTS = ['slot-amount', 'rob-tier', 'rob-weapon', 'auct-period', 'take-prop']; // options arrive after load, so a saved value needs a temporary option
  const _NO_AUTOSTART = ['roul-tog', 'hors-tog', 'auct-tog', 'mods-tog', 'crsh-tog']; // Roulette and Horses: settings are remembered, but they never start by themselves (Slots does resume); Auction all cars and Auto-buy mods never start by themselves either
  let _setReady = false;   // nothing is saved until the previous state has been restored
  let _setLast = '';
  const _resumeWait = {};  // module key -> epoch ms its on-screen wait was due to end before the reload
  // A module restored after a reload first sits out whatever wait it was in the middle of, so it doesn't fire early.
  async function _resumeGate(key, stat) {
    const end = _resumeWait[key]; delete _resumeWait[key];
    // Scratch & Win's long wait is only "check again later" and now ends early when new cards show up, so after a
    // reload it checks straight away instead of sitting out the old countdown to midnight.
    if (key === 'scra') return;
    const left = end ? end - Date.now() : 0;
    // A saved wait longer than the module could ever legitimately need is a leftover from a bug: ignore it.
    // (Bullets only ever waits for the next hourly restock, so anything over ~1h is bogus.)
    const _RESUME_CAP = key === 'bull' ? 3_700_000 : 12 * 3600_000;
    if (left <= 1000 || left > _RESUME_CAP) return;
    log(key + ': resuming saved wait — ' + Math.ceil(left / 1000) + 's left (no request sent)', 'info');
    setStat(stat, 'WAITING');
    const timerEl = ref(key + '-timer');
    const cancel = timerEl ? startCountdown(timerEl, left) : () => {};
    await sleep(left); cancel();
    if (!stop[key]) setStat(stat, 'RUNNING');
  }

  function _setCollect() {
    const checks = {}, values = {};
    shadow.querySelectorAll('input[type=checkbox][id]').forEach(el => {
      let on = el.checked;
      // A module that switched itself off after an error still counts as ON, so a reload turns it back on.
      // (One you switch off yourself ends up as OFF, not ERROR, so it stays off.)
      if (!on && _MODULE_TOGS.includes(el.id) && ref(el.id.replace('-tog', '-stat'))?.textContent === 'ERROR') on = true;
      checks[el.id] = on;
    });
    shadow.querySelectorAll('input[type=text][id],input[type=number][id],select[id]').forEach(el => {
      if (el.id === 'gview-search') return;               // a search box, not a setting
      if (el.tagName === 'SELECT' && el.value === '') return; // dropdown still loading: keep what was saved
      values[el.id] = el.value;
    });
    const _live = o => Object.fromEntries(Object.entries(o).filter(([, e]) => Number.isFinite(e) && e > Date.now()));
    return { v: 1, tab: shadow.querySelector('.tab.active')?.dataset.tab ?? 'general', vtftMode, checks, values,
      waits: _live(Object.fromEntries(_cdEndById)),   // on-screen countdowns still running (key = timer element id)
      timers: _live(_timers) };                       // server cooldown expiries, so a reload doesn't start blind
  }

  function saveSettings() {
    if (!_setReady || _dead) return;
    try {
      const json = JSON.stringify(_setCollect());
      if (json !== _setLast) { localStorage.setItem(_SET_KEY, json); _setLast = json; }
    } catch (e) { /* storage blocked or full */ }
  }

  async function restoreSettings() {
    let st = null;
    try { st = JSON.parse(localStorage.getItem(_SET_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (!st || st.v !== 1) { _setReady = true; return; }

    // 0. Cooldown expiries the server reported before the reload — so preflight() knows about them
    //    straight away instead of every module sending a request just to be told "wait N seconds".
    for (const [name, end] of Object.entries(st.timers || {})) {
      if (Number.isFinite(end) && end > Date.now() && !(name in _timers)) _timers[name] = end;
    }

    // 1. Field values
    for (const [id, val] of Object.entries(st.values || {})) {
      const el = ref(id);
      if (!el) continue;
      if (el.tagName === 'SELECT' && !Array.from(el.options).some(o => o.value === val)) {
        if (!_LATE_SELECTS.includes(id)) continue;
        const opt = document.createElement('option');
        opt.value = val; opt.textContent = val;
        el.appendChild(opt);
      }
      el.value = val;
    }

    // 2. Plain checkboxes (loot categories, filters...) — not the module on/off toggles
    for (const [id, on] of Object.entries(st.checks || {})) {
      if (_MODULE_TOGS.includes(id)) continue;
      const el = ref(id);
      if (!el || el.checked === !!on) continue;
      el.checked = !!on;
      el.dispatchEvent(new Event('change', { bubbles: true })); // keeps labels / flags in sync
    }

    // 3. Vehicle-theft disposal mode and the open tab
    if (st.vtftMode) ref('vtft-disposal')?.querySelector('.seg-btn[data-mode="' + st.vtftMode + '"]')?.click();
    if (st.tab && st.tab !== 'general') shadow.querySelector('.tab[data-tab="' + st.tab + '"]')?.click();

    // 4. Modules to resume (gambling bots are remembered but never auto-started)
    const wasOn = _MODULE_TOGS.filter(id => st.checks?.[id] && ref(id) && !_NO_AUTOSTART.includes(id));
    const skipped = _NO_AUTOSTART.filter(id => st.checks?.[id] && ref(id));
    if (skipped.length) log('Not auto-starting (by design): ' + skipped.map(id => id.replace('-tog', '')).join(', ') + ' (switch on manually)', 'warn');

    // 5. Refresh server state once (cash + cooldowns), then switch the saved modules back on, one at a time
    if (wasOn.length) {
      const sr = await GET('state');
      if (sr && sr.type === 'error') log('Restore: could not refresh server state — ' + (sr.context?.message ?? 'unknown'), 'warn');
      for (const id of wasOn) {
        const w = st.waits?.[id.replace('-tog', '-timer')];
        if (Number.isFinite(w) && w > Date.now()) _resumeWait[id.replace('-tog', '')] = w;
      }
    }
    if (wasOn.length) log('Restoring ' + wasOn.length + ' saved module(s): ' + wasOn.map(id => id.replace('-tog', '')).join(', '), 'info');
    for (const id of wasOn) {
      if (_dead) return;
      await new Promise(r => setTimeout(r, 400 + Math.random() * 300));
      if (_dead) return;
      const tog = ref(id);
      if (tog.checked) continue;
      tog.checked = true;
      tog.dispatchEvent(new Event('change'));
    }
    _setReady = true;
    saveSettings();
  }

  shadow.addEventListener('change', saveSettings);
  shadow.addEventListener('input', saveSettings);
  setIv(saveSettings, 3000); // also catches modules that switch themselves off after an error (those are saved as still ON)
  window.addEventListener('pagehide', saveSettings);
  restoreSettings().catch(e => { log('Restore settings failed: ' + e.message, 'err'); _setReady = true; });
  // ────────────────────────────────────────────────────────────────────────────

  log('Ready — press ` to hide/show', 'good');
};

// Start once the session key exists (works for fresh page loads and for logging in later).
(function gnWaitAndBoot() {
  if (localStorage.getItem('gn-session-key')) { __gnBoot(); return; }
  if (typeof window.__gnModTeardown === 'function') { __gnBoot(); return; }
  let tries = 0;
  const t = setInterval(() => {
    if (localStorage.getItem('gn-session-key')) { clearInterval(t); __gnBoot(); }
    else if (++tries > 600) clearInterval(t); // give up after ~15 min
  }, 1500);
})();
