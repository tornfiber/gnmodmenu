// Chat GIF Pool: ref parsing, storage, and chatbar button/popup wiring.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <chat-gif-pure>'), b = src.indexOf('// </chat-gif-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { parseGifRef, loadGifPool, saveGifPool } = new Function(
  src.slice(a, b) + '\n;return { parseGifRef, loadGifPool, saveGifPool };'
)();

check('parseGifRef extracts ref from [imgupload] BBCode or plain ref',
  parseGifRef('[imgupload]abc123.gif[/imgupload]') === 'abc123.gif' &&
  parseGifRef('xyz-9.gif') === 'xyz-9.gif' &&
  parseGifRef('bad ref!') === null);

{
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveGifPool(['a.gif', 'b.gif', 'a.gif'], storage);
  check('loadGifPool / saveGifPool deduplicates and round-trips refs',
    loadGifPool(storage).join(',') === 'a.gif,b.gif');
}

check('wiring: #gn-gif-pool-pop and .gn-gif-btn are cleaned up on teardown',
  src.includes("document.getElementById('gn-gif-pool-pop')?.remove()") &&
  src.includes("document.querySelectorAll('.gn-gif-btn').forEach(b => b.remove())"));

process.exit(ok ? 0 : 1);
