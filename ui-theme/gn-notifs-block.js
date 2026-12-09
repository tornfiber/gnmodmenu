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
  function _evtResetCd() {
    const now = Date.now();
    try { localStorage.setItem(_EVT_LS_KEY, String(now)); } catch {}
    return now + _EVT_WIN_MS;
  }
  function _evtLoadExp() {
    try {
      const v = localStorage.getItem(_EVT_LS_KEY);
      if (v) {
        const exp = Number(v) + _EVT_WIN_MS;
        if (exp > Date.now()) return exp;
      }
    } catch {}
    return _evtResetCd();
  }
  let _evtExp = _evtLoadExp();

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

  // Header countdown to the next guaranteed event + 1s refresh of the tab
  setIv(() => {
    const left = _evtExp - Date.now();
    _evtCdEl.textContent = fmtHms(left);
    if (left <= 0) _evtExp = _evtResetCd();
    _renderNotifs();
  }, 1000);
  _evtCdEl.textContent = fmtHms(_evtExp - Date.now());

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

  function _evtEnsureEmpty() {
    if (!_ebox.children.length) {
      _ebox.innerHTML = '<div class="nt-empty">no events yet — they show up here as they happen</div>';
    }
  }

  // Add an event card (same signature as before, so existing calls keep working)
  function addEvtNotif(kind, icon, label, city) {
    const key = kind + '|' + (city || '');
    const now = Date.now();
    if (_evtSeen[key] && now - _evtSeen[key] < 30_000) return; // suppress dups within 30s
    _evtSeen[key] = now;

    // Reset the 12-hour header countdown on every real event
    _evtExp = _evtResetCd();

    const exp = now + _EVT_WIN_MS;
    const t = new Date(now);
    const whenStr = t.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit' }) +
                    '  ' + t.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });

    const card = document.createElement('div');
    card.className = `ec ${kind}`;
    card.innerHTML =
      `<div class="ec-head"><span class="ec-icon">${esc(icon)}</span><span class="ec-name">${esc(label)}</span></div>` +
      (city ? `<div class="ec-city">\u{1F4CD} ${esc(city)}</div>` : '') +
      `<div class="ec-when">${whenStr}</div><div class="ec-cd"></div>`;

    const cdEl = card.querySelector('.ec-cd');
    cdEl.textContent = fmtHms(_EVT_WIN_MS);
    const iv = setIv(() => {
      const left = exp - Date.now();
      cdEl.textContent = fmtHms(left);
      if (left <= 0) {
        cdEl.classList.add('done');
        clearInterval(iv);
        setTimeout(() => { if (card.isConnected) { card.remove(); _evtEnsureEmpty(); } }, 60_000);
      }
    }, 1000);

    _ebox.querySelector('.nt-empty')?.remove();
    _ebox.insertBefore(card, _ebox.firstChild);
    while (_ebox.children.length > _EVT_MAX) _ebox.lastChild.remove();

    _ntBump();
    _evtDesktop(label, city);
  }

  // Drug surge observer — exact format: "The demand for drugs in Atlanta has surged."
  const DRUG_SURGE_RE = /The demand for drugs in (.+?) has surged/i;
  // Bullet bonus restock observer — exact format: "The Atlanta Bullet Store received a bonus restock."
  const BULL_RESTOCK_RE = /The (.+?) Bullet Store received a bonus restock/i;

  new MutationObserver(muts => {
    for (const mut of muts) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        const text = (node.textContent ?? '').trim();
        if (text.length > 300) continue; // skip large page-content blocks

        const drugM = text.match(DRUG_SURGE_RE);
        if (drugM) { addEvtNotif('drug', '💊', 'Drug Surge', drugM[1].trim()); continue; }

        const bullM = text.match(BULL_RESTOCK_RE);
        if (bullM) { addEvtNotif('bull', '🔫', 'Bullet Restock', bullM[1].trim()); }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  // ────────────────────────────────────────────────────────────────────────────
