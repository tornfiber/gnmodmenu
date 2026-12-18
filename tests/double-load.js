// Loading the script twice (installed userscript + the Vercel loader, two installed copies, ...) must not switch the running copy off.
// A deliberate re-run later (pasting into the console) still does. Runs the real script in a simulated page.
const fs = require('fs');
const path = require('path');
let JSDOM; try { ({ JSDOM } = require('jsdom')); } catch (e) { JSDOM = null; }
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

check('wiring: a duplicate load within 30 s is ignored', /Date\.now\(\) - started < 30000/.test(src) && /ignoring the duplicate load/.test(src));
check('wiring: the host records when it started (visible across JS contexts)', /host\.dataset\.startedAt = String\(Date\.now\(\)\)/.test(src) && /window\.__gnModStartedAt =/.test(src));
if (!JSDOM) { console.log('SKIP browser-simulation checks (jsdom is not installed: run npm.cmd install)'); console.log(ok ? '\nALL PASS' : '\nSOME FAILED'); process.exit(ok ? 0 : 1); }

process.on('unhandledRejection', () => {}); process.on('uncaughtException', () => {});
const wait = ms => new Promise(r => setTimeout(r, ms));
function page() {
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'https://www.gangsternation.net/app/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('gn-session-key', 'K'); w.localStorage.setItem('gn-client-id', 'C');
  w.Response = Response; w.Headers = Headers;
  w.fetch = async () => new Response(JSON.stringify({ type: 'success', payload: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const infos = []; const ci = w.console.info; w.console.info = (...a) => { infos.push(a.join(' ')); };
  w.console.warn = () => {}; w.console.error = () => {};
  return { w, infos, hosts: () => w.document.querySelectorAll('#gn-mod-host').length };
}
(async () => {
  console.log('-- two copies auto-load together');
  let p = page(); p.w.eval(src); await wait(150); p.w.eval(src); await wait(150);
  check('exactly one panel is left running', p.hosts() === 1 && typeof p.w.__gnModTeardown === 'function');
  check('the duplicate says why it did nothing', p.infos.some(m => /already running - ignoring the duplicate load/.test(m)));
  p.w.eval(src); await wait(100);
  check('a third load straight after is ignored too', p.hosts() === 1);

  console.log('-- a deliberate re-run later still switches it off (console paste)');
  p.w.__gnModStartedAt = Date.now() - 31000; p.w.document.getElementById('gn-mod-host').dataset.startedAt = String(Date.now() - 31000);
  p.w.eval(src); await wait(150);
  check('the running copy is stopped and removed', p.hosts() === 0 && p.w.__gnModTeardown == null);
  p.w.eval(src); await wait(150);
  check('loading again afterwards starts a fresh copy', p.hosts() === 1);

  console.log('-- the other copy lives in a different JS context (cannot see __gnModTeardown)');
  p = page(); p.w.eval(src); await wait(150);
  delete p.w.__gnModTeardown; delete p.w.__gnModStartedAt;           // what a second script context would see
  p.w.eval(src); await wait(150);
  check('within 30 s: no second panel on top of it', p.hosts() === 1);
  p.w.document.getElementById('gn-mod-host').dataset.startedAt = String(Date.now() - 60000);
  p.w.eval(src); await wait(150);
  check('even after 30 s: still no second panel, and it says why', p.hosts() === 1 && p.infos.some(m => /another context is already running/.test(m)));

  console.log('-- the X button, then a new load');
  p = page(); p.w.eval(src); await wait(150);
  p.w.document.getElementById('gn-mod-host').shadowRoot.getElementById('btn-close').click(); await wait(100);
  check('X removes the panel', p.hosts() === 0);
  p.w.eval(src); await wait(150);
  check('a new load right after X starts a fresh copy (not treated as a duplicate)', p.hosts() === 1);
  console.log(ok ? '\nALL PASS' : '\nSOME FAILED'); process.exit(ok ? 0 : 1);
})();