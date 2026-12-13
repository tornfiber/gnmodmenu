const fs = require('fs');
const block = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'patch-chatveh-block.txt'), 'utf8');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeEnv({ supported = true, stored = undefined, messages = [] } = {}) {
  const store = {}; if (stored !== undefined) store['gn-chat-veh-rules'] = JSON.stringify(stored);
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const handlers = {};
  const mkEl = (extra = {}) => ({ style: {}, handlers: {}, children: [], addEventListener(t, f) { this.handlers[t] = f; }, append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); }, remove() { this.removed = true; }, ...extra });
  const els = { 'cveh-on': mkEl({ checked: true }), 'cveh-name': mkEl({ value: '' }), 'cveh-color': mkEl({ value: '#ffcc00' }), 'cveh-add': mkEl(), 'cveh-list': mkEl({ innerHTML: '' }) };
  Object.defineProperty(els['cveh-list'], 'innerHTML', { get() { return this._h || ''; }, set(v) { this._h = v; this.children = []; } });
  const ref = id => els[id];
  const bodies = messages.map(texts => ({ textNodes: texts.map(t => ({ nodeValue: t })) }));
  const env = { bodies, store, els };
  const highlights = new Map();
  class Highlight { constructor(...r) { this.ranges = r; this.priority = 0; } }
  class Range { setStart(n, o) { this.node = n; this.start = o; } setEnd(n, o) { this.end = o; } }
  const styleEl = mkEl();
  let obsCb = null;
  const document = {
    head: { appendChild: () => {} }, body: {},
    createElement: tag => (tag === 'style' ? styleEl : mkEl()),
    querySelectorAll: sel => (sel === '.chat--root .messages .message .body' ? env.bodies : []),
    createTreeWalker: body => { let i = 0; return { nextNode: () => body.textNodes[i++] ?? null }; },
  };
  class MutationObserver { constructor(cb) { obsCb = cb; } observe() {} disconnect() { env.disconnected = true; } }
  const CSS = supported ? { highlights: highlights } : {};
  const f = new Function('ref', 'document', 'localStorage', 'CSS', 'Highlight', 'Range', 'NodeFilter', 'MutationObserver', '_dead',
    block + '\n;return { cvRules: () => cvRules, cvApply, cvAddRule, cvRender, cleanup: () => _chatVehCleanup, cvSupported };');
  env.api = f(ref, document, localStorage, CSS, supported ? Highlight : undefined, Range, { SHOW_TEXT: 4 }, MutationObserver, false);
  env.highlights = highlights; env.styleEl = styleEl;
  env.fireMutation = (inChat) => obsCb([{ target: { nodeType: 1, closest: sel => (inChat && sel === '.chat--root' ? {} : null) } }]);
  env.matched = name => (highlights.get(name)?.ranges ?? []).map(r => r.node.nodeValue.slice(r.start, r.end));
  return env;
}

(async () => {
  // ── seeding + matching ──
  let e = makeEnv({ messages: [['anyone selling a Dodge Viper?'], ['VENENO for sale', ' and two venenos'], ['dodge  viper cheap'], ['the venenomous snake'], ['a viper only']] });
  const r = e.api.cvRules();
  check('first run seeds the two examples', r.length === 2 && r[0].name === 'dodge viper' && r[0].color === '#2ecc71' && r[1].name === 'veneno' && r[1].color === '#e74c3c');
  e.api.cvApply();
  check('"dodge viper" matches Dodge Viper and the double-space version', JSON.stringify(e.matched('gn-veh-0')) === JSON.stringify(['Dodge Viper', 'dodge  viper']), JSON.stringify(e.matched('gn-veh-0')));
  check('"veneno" matches VENENO and venenos (plural) but not "venenomous"', JSON.stringify(e.matched('gn-veh-1')) === JSON.stringify(['VENENO', 'venenos']), JSON.stringify(e.matched('gn-veh-1')));
  check('a lone "viper" does not match the "dodge viper" rule', e.matched('gn-veh-0').length === 2);
  check('css has each colour with a tint', /::highlight\(gn-veh-0\)\{color:#2ecc71;background-color:#2ecc7133;\}/.test(e.styleEl.textContent) && /gn-veh-1\)\{color:#e74c3c/.test(e.styleEl.textContent));
  check('priority: rule higher up the list wins (2 > 1)', e.highlights.get('gn-veh-0').priority === 2 && e.highlights.get('gn-veh-1').priority === 1);

  // ── add / replace / remove ──
  e.els['cveh-name'].value = '  Lamborghini   Aventador ';
  e.els['cveh-add'].handlers.click();
  check('add cleans the name, keeps the picked colour, saves it', e.api.cvRules().length === 3 && e.api.cvRules()[2].name === 'Lamborghini Aventador' && e.api.cvRules()[2].color === '#ffcc00' && /Lamborghini Aventador/.test(e.store['gn-chat-veh-rules']));
  check('input is cleared after adding', e.els['cveh-name'].value === '');
  e.els['cveh-name'].value = 'VENENO'; e.els['cveh-color'].value = '#0000ff';
  e.els['cveh-add'].handlers.click();
  check('adding an existing name (any case) changes its colour instead of duplicating', e.api.cvRules().length === 3 && e.api.cvRules()[1].color === '#0000ff');
  e.els['cveh-name'].value = 'x'; e.els['cveh-add'].handlers.click();
  check('too-short names are ignored', e.api.cvRules().length === 3);
  // remove through the rendered list (first row's delete button)
  const rows = e.els['cveh-list'].children;
  const del = rows[0].children[2];
  del.handlers.click();
  check('remove button deletes the rule and saves', e.api.cvRules().length === 2 && !/dodge viper/.test(e.store['gn-chat-veh-rules']));

  // ── overlapping rules ──
  e = makeEnv({ stored: [{ name: 'dodge viper', color: '#00ff00' }, { name: 'viper', color: '#ffff00' }], messages: [['a dodge viper here']] });
  e.api.cvApply();
  check('both overlapping rules paint, first one has priority', e.matched('gn-veh-0').length === 1 && e.matched('gn-veh-1').length === 1 && e.highlights.get('gn-veh-0').priority > e.highlights.get('gn-veh-1').priority);

  // ── switch off / empty ──
  e.els['cveh-on'].checked = false; e.api.cvApply();
  check('switching it off removes every highlight and the css', e.highlights.size === 0 && e.styleEl.textContent === '');
  e = makeEnv({ stored: [], messages: [['dodge viper']] });
  e.api.cvApply();
  check('an emptied list stays empty (no re-seeding) and paints nothing', e.api.cvRules().length === 0 && e.highlights.size === 0);

  // ── observer: only chat changes trigger a repaint ──
  e = makeEnv({ messages: [] });
  e.fireMutation(false); await sleep(200);
  check('a change outside the chat does nothing', e.highlights.size === 0);
  e.bodies.push({ textNodes: [{ nodeValue: 'wtb veneno' }] });
  e.fireMutation(true); e.fireMutation(true); await sleep(250);
  check('a change inside the chat repaints (new message picked up)', JSON.stringify(e.matched('gn-veh-1')) === JSON.stringify(['veneno']));

  // ── cleanup ──
  e.api.cleanup()();
  check('cleanup removes our highlights, disconnects and drops the style', e.highlights.size === 0 && e.disconnected === true && e.styleEl.removed === true);

  // ── old browser ──
  e = makeEnv({ supported: false, messages: [['dodge viper']] });
  e.api.cvApply();
  check('without the Highlight API: no crash, a notice is shown in the panel', e.api.cvSupported === false && /Custom Highlight API/.test(e.els['cveh-list'].innerHTML));

  console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
  process.exit(ok ? 0 : 1);
})().catch(err => { console.error('HARNESS ERROR', err); process.exit(2); });
