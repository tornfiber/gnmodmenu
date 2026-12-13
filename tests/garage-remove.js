const fs = require('fs');
const code = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'patch-garage-remove.txt'), 'utf8');
const HEAD = '[center][b][size=16]🚗 Garage[/size][/b][/center]';

async function run(content, getReply) {
  const logs = [], patches = [];
  const listeners = [];
  const gtrkTog = { checked: true, addEventListener: (t, fn) => listeners.push(fn) };
  const GET = async () => getReply ?? { type: 'success', payload: { profile: { content, bg_colour: '#123' } } };
  const PATCH = async (p, d) => { patches.push(d); return { type: 'success' }; };
  const log = (m, t) => logs.push(t + ': ' + m);
  const f = new Function('gtrkTog', 'GET', 'PATCH', 'log', code + '\n;return { removeGarageBlock, listeners: () => 0, GARAGE_BLOCK_START };');
  const api = f(gtrkTog, GET, PATCH, log);
  return { api, gtrkTog, listeners, logs, patches };
}

(async () => {
  let ok = true;
  const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

  // block at the end of text the user wrote
  let t = await run('Hello I am a gangster.\n\n' + HEAD + '\n[center][imgupload]abc[/imgupload][/center]');
  await t.api.removeGarageBlock();
  check('user text kept, garage block gone', t.patches.length === 1 && t.patches[0].profile.content === 'Hello I am a gangster.', JSON.stringify(t.patches[0]?.profile.content));
  check('other profile fields kept', t.patches[0].profile.bg_colour === '#123');
  check('says it removed it', t.logs.some(l => /removed from profile/.test(l)));

  // profile that is only the block
  t = await run(HEAD + '\n[center][b]Vinny[/b][/center]');
  await t.api.removeGarageBlock();
  check('block-only profile becomes empty', t.patches[0].profile.content === '');

  // nothing of ours there
  t = await run('Just my own text');
  await t.api.removeGarageBlock();
  check('no block -> no PATCH', t.patches.length === 0);

  // profile load error
  t = await run('x', { type: 'error', context: { message: 'nope' } });
  await t.api.removeGarageBlock();
  check('GET error -> no PATCH, warns', t.patches.length === 0 && t.logs.some(l => /warn: .*could not remove.*nope/.test(l)));

  // the toggle listener: only reacts to OFF
  t = await run('A\n\n' + HEAD + '\nx');
  const fn = t.listeners[0];
  check('toggle listener registered', typeof fn === 'function');
  t.gtrkTog.checked = true;  fn(); await new Promise(r => setTimeout(r, 5));
  check('turning ON does nothing', t.patches.length === 0);
  t.gtrkTog.checked = false; fn(); await new Promise(r => setTimeout(r, 5));
  check('turning OFF removes the section', t.patches.length === 1 && t.patches[0].profile.content === 'A');

  console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
