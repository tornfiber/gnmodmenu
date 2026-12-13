// Floating alert popups: every new (unread) game alert gets a card top-left that stays until dismissed.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const a = src.indexOf('  let _alertPopupsCleanup = null;'), b = src.indexOf('  // (end of floating alert popups)');
const c1 = src.indexOf('  async function _checkAlerts() {'), c2 = src.indexOf('  _onUnreadAlerts = (n, prev)');
if (a < 0 || b < a || c1 < 0 || c2 < c1) { console.log('FAIL popup code not found in the script'); process.exit(1); }
const popupCode = src.slice(a, b), checkCode = src.slice(c1, c2);

// ---- a tiny fake DOM: just what the popup code touches ----
class El {
  constructor(tag) { this.tag = tag; this.className = ''; this.style = {}; this.children = []; this.listeners = {}; this._text = ''; this.removed = false; }
  set textContent(v) { this._text = String(v); if (v === '') this.children = []; }
  get textContent() { return this._text; }
  append(...n) { this.children.push(...n); } appendChild(n) { this.children.push(n); }
  addEventListener(t, f) { this.listeners[t] = f; } click() { this.listeners.click && this.listeners.click(); }
  attachShadow() { this.shadow = new El('#shadow'); return this.shadow; }
  remove() { this.removed = true; }
}
const walk = (el, f) => { f(el); el.children.forEach(c => walk(c, f)); };

function make({ saved, on = true, skew = 0 } = {}) {
  const store = {}; if (saved) store['gn-alert-popups'] = JSON.stringify(saved);
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const body = new El('body');
  const document = { createElement: t => new El(t), body };
  const apOn = { checked: on, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } };
  const ivs = [];
  const _classifyAlert = t => (/surged/.test(t) ? { d: { label: 'Drug Surge', kind: 'drug', icon: '' }, city: 'Miami' } : null);
  const f = new Function('ref', 'document', 'localStorage', '_skew', 'setIv', '_classifyAlert',
    popupCode + '\n;return { _alertPopupAdd, apDismiss, apDismissAll, apRender, apAgo, apLabel, cleanup: () => _alertPopupsCleanup, host: _apHost, stack: _apStack, list: () => _apList };');
  const api = f(id => (id === 'ap-on' ? apOn : null), document, localStorage, skew, (fn, ms) => ivs.push([fn, ms]), _classifyAlert);
  const cards = () => api.stack.children.filter(c => /card/.test(c.className));
  const more = () => api.stack.children.find(c => c.className === 'more');
  const txt = card => { let t = ''; walk(card, e => { if (e.className === 'txt') t = e.textContent; }); return t; };
  const tag = card => { let t = ''; walk(card, e => { if (e.className === 'tag') t = e.textContent; }); return t; };
  const xbtn = card => { let b; walk(card, e => { if (e.className === 'x') b = e; }); return b; };
  return { api, store, body, apOn, cards, more, txt, tag, xbtn, ivs, saved: () => JSON.parse(store['gn-alert-popups'] || '[]') };
}

const NOW = Date.now();
let t = make();
check('the popup box is placed top-left, fixed, above the game, and ignores clicks outside its cards',
  /position:fixed/.test(t.api.host.style.cssText) && /top:12px/.test(t.api.host.style.cssText) && /left:12px/.test(t.api.host.style.cssText) && /pointer-events:none/.test(t.api.host.style.cssText) && /z-index:2147483/.test(t.api.host.style.cssText));
check('it is mounted on the page', t.body.children.includes(t.api.host));
check('with nothing to show there are no cards', t.cards().length === 0 && !t.more());

// ---- adding ----
t.api._alertPopupAdd({ id: 5, type: 'respect.send' }, 'Bob sent you respect', NOW);
check('a new alert shows as one card with its text and a title made from its type', t.cards().length === 1 && t.txt(t.cards()[0]) === 'Bob sent you respect' && t.tag(t.cards()[0]) === 'Respect send');
check('a single card has no "dismiss all" row', !t.more());
t.api._alertPopupAdd({ id: 5, type: 'respect.send' }, 'Bob sent you respect', NOW);
check('the same alert twice is ignored', t.api.list().length === 1);
t.api._alertPopupAdd({ id: 9, type: 'gift' }, 'You got a gift', NOW);
check('newest (highest id) is on top', t.cards().map(c => t.txt(c)).join('|') === 'You got a gift|Bob sent you respect');
check('two or more cards get a "2 alerts / Dismiss all" row', t.more() && t.more().children[0].textContent === '2 alerts' && t.more().children[1].textContent === 'Dismiss all');
t.api._alertPopupAdd({ id: 12, type: 'x' }, 'Drug prices in Miami have surged!', NOW);
check('an event alert keeps its event name as the title', t.tag(t.cards()[0]) === 'Drug Surge');

// ---- saved so a reload does not lose them ----
check('the list is saved to storage', t.saved().map(x => x.id).join() === '12,9,5');
const t2 = make({ saved: t.saved() });
check('after a reload the undismissed cards come back', t2.cards().length === 3 && t2.txt(t2.cards()[2]) === 'Bob sent you respect');
check('restored cards do not re-animate (only brand new ones slide in)', t2.cards().every(c => c.className === 'card'));
t2.api._alertPopupAdd({ id: 20, type: 'n' }, 'brand new', NOW);
check('a brand new card slides in', t2.cards()[0].className === 'card fresh' && t2.cards()[1].className === 'card');

// ---- dismissing ----
t.xbtn(t.cards()[1]).click();
check('the cross dismisses just that card and saves', t.cards().length === 2 && t.saved().map(x => x.id).join() === '12,5');
t.more().children[1].click();
check('"Dismiss all" clears every card and the saved list', t.cards().length === 0 && !t.more() && t.saved().length === 0);

// ---- many alerts ----
t = make();
for (let i = 1; i <= 9; i++) t.api._alertPopupAdd({ id: i, type: 't' }, 'alert ' + i, NOW);
check('at most 6 cards show, newest first', t.cards().length === 6 && t.txt(t.cards()[0]) === 'alert 9' && t.txt(t.cards()[5]) === 'alert 4');
check('the rest are counted, not lost', t.more().children[0].textContent === '+3 more' && t.api.list().length === 9);
t.xbtn(t.cards()[0]).click();
check('dismissing one brings the next one up', t.cards().length === 6 && t.txt(t.cards()[5]) === 'alert 3' && t.more().children[0].textContent === '+2 more');
for (let i = 100; i < 170; i++) t.api._alertPopupAdd({ id: i, type: 't' }, 'a' + i, NOW);
check('the kept list is capped at 60', t.api.list().length === 60);

// ---- the switch in the panel ----
t = make({ on: false });
t.api._alertPopupAdd({ id: 1, type: 't' }, 'ignored while off', NOW);
check('switched off: new alerts are not queued and nothing shows', t.api.list().length === 0 && t.cards().length === 0);
t = make({ saved: [{ id: 3, type: 't', text: 'kept', at: NOW }], on: true });
t.apOn.checked = false; t.apOn.listeners.change();
check('switching off hides the cards but keeps them', t.cards().length === 0 && t.api.list().length === 1);
t.apOn.checked = true; t.apOn.listeners.change();
check('switching back on shows them again', t.cards().length === 1 && t.txt(t.cards()[0]) === 'kept');

// ---- times and titles ----
const ap = t.api;
check('relative times', ap.apAgo(NOW, NOW + 10_000) === 'just now' && ap.apAgo(NOW, NOW + 5 * 60_000) === '5 min ago' && ap.apAgo(NOW, NOW + 3 * 3600_000) === '3 h ago' && ap.apAgo(NOW, NOW + 2 * 86400_000) === '2 d ago');
check('titles from alert types', ap.apLabel('family.invite') === 'Family invite' && ap.apLabel('') === 'Alert' && ap.apLabel(undefined) === 'Alert' && ap.apLabel('horse_race') === 'Horse race');
check('the "ago" labels refresh on a timer', t.ivs.length === 1 && t.ivs[0][1] === 30000);

// ---- cleanup ----
t.api.cleanup()();
check('teardown removes the popup box', t.api.host.removed === true);

// ---- text is never treated as HTML ----
t = make();
t.api._alertPopupAdd({ id: 1, type: 't' }, '<img src=x onerror=alert(1)> hello', NOW);
check('alert text goes in as text only', t.txt(t.cards()[0]) === '<img src=x onerror=alert(1)> hello' && !t.cards()[0].innerHTML);

// ---- the real _checkAlerts: which alerts become popups ----
async function runCheck(list) {
  const popups = [], evts = [], safe = [], logs = [];
  const ls = {}; const localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
  const rawGet = async () => ({ type: 'data', payload: { data: list } });
  const toMs = s => (s ? new Date(s).getTime() : null);
  const _plainText = s => String(s).replace(/<[^>]+>/g, '');
  const _classifyAlert = tx => (/surged/.test(tx) ? { d: { kind: 'drug', label: 'Drug Surge', icon: '' }, city: 'Miami' } : null);
  const f = new Function('rawGet', 'toMs', '_skew', '_EVT_WIN_MS', '_plainText', '_classifyAlert', '_alertPopupAdd', 'addEvtNotif', 'handleSafeDeposit', 'log', 'localStorage', '_dead', '_ALERT_LS_KEY', 'setTimeout',
    'let _alertLastId = 0, _alertBusy = false, _alertAgain = false;\n' + checkCode + '\n;return _checkAlerts;');
  const check_ = f(rawGet, toMs, 0, 12 * 3600_000, _plainText, _classifyAlert, (al, tx) => popups.push(al.id + ':' + tx), (...x) => evts.push(x[3]), c => safe.push(c), (m, t) => logs.push(m), localStorage, false, 'k', () => {});
  await check_();
  return { popups, evts, safe, logs };
}
const iso = ms => new Date(ms).toISOString();
let r = await0();
function await0() { return null; }
(async () => {
  r = await runCheck([
    { id: 1, type: 'gift', message: 'old read one', created_at: iso(NOW - 60_000), read_at: iso(NOW - 30_000) },
    { id: 2, type: 'respect.send', message: 'Bob sent you <b>respect</b>', created_at: iso(NOW - 60_000), read_at: null },
    { id: 3, type: 'mini', message: 'Drug prices in Miami have surged!', created_at: iso(NOW - 60_000), read_at: null },
    { id: 4, type: 'gift', message: 'a day old but still unread', created_at: iso(NOW - 30 * 3600_000), read_at: null },
  ]);
  check('only alerts the game still showed as unread become popups', r.popups.join('|') === '2:Bob sent you respect|3:Drug prices in Miami have surged!|4:a day old but still unread', r.popups.join('|'));
  check('an old alert that was already read is not popped up', !r.popups.some(p => p.startsWith('1:')));
  check('event alerts still do their event job as well', r.evts.length === 1 && r.evts[0] === 'Miami');
  check('alert markup is turned into plain text first', r.popups[0] === '2:Bob sent you respect');
  r = await runCheck([{ id: 7, type: 'x', message: 'no read_at field at all', created_at: iso(NOW) }]);
  check('an alert with no read_at field counts as unread', r.popups.join('|') === '7:no read_at field at all');

  check('the script wires it up: switch markup, loop hook and teardown',
    src.includes('id="ap-on"') && /if \(a\.read_at == null\) _alertPopupAdd\(a, _plainText\(a\.message\), ts\);/.test(src) && /if \(_alertPopupsCleanup\)/.test(src));
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
