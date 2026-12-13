// If the server refuses the flickering picture, the garage is uploaded as a still picture instead of dropping to the text list.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('  let _gtFlickerRefused = false;'), b = src.indexOf('  // Preview button');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
if (a < 0 || b < a) { console.log('FAIL fallback code not found in the script'); process.exit(1); }

function make(uploadReply) {
  const logs = [], calls = { render: [], upload: [] };
  const GT_GRID = { NEON: true, FLICKER: true };
  const window = { __gnFetchImage: () => {} };
  const renderGarageImage = async (v, opt) => { calls.render.push(opt.animate); return { blob: { size: 1024, animated: opt.animate }, w: 10, h: 10, cards: 3, loaded: 3, errors: [], animated: opt.animate }; };
  const uploadGarageImage = async blob => { calls.upload.push(blob.animated); return uploadReply(blob); };
  const log = (m, t) => logs.push((t || 'info') + ': ' + m);
  const build = new Function('GT_GRID', 'window', 'renderGarageImage', 'uploadGarageImage', 'log',
    src.slice(a, b) + '\n;return buildGarageImageBlock;')(GT_GRID, window, renderGarageImage, uploadGarageImage, log);
  return { build, logs, calls };
}

(async () => {
  // 1. animated refused, still accepted
  let t = make(blob => blob.animated ? { error: 'the upload gave no usable reference [server said: {"message":"Server Error"}]' } : { ref: 'abc.png' });
  let r = await t.build([], '[H]');
  check('flicker refused -> the still picture is uploaded and used', r === '[H]\n[center][imgupload]abc.png[/imgupload][/center]', JSON.stringify(t.calls));
  check('it tried animated first, then still', t.calls.render.join() === 'true,false' && t.calls.upload.join() === 'true,false');
  check('the log says why it switched', t.logs.some(l => /refused the flickering picture/.test(l) && /Server Error/.test(l)));
  r = await t.build([], '[H]');
  check('next time the flicker is not tried again', t.calls.render.slice(2).join() === 'false' && r.includes('abc.png'), t.calls.render.join());

  // 2. everything refused -> null (the text list), after trying both
  t = make(() => ({ error: 'boom' }));
  r = await t.build([], '[H]');
  check('both refused -> null so the caller writes the text list', r === null && t.calls.upload.join() === 'true,false');
  check('the log says the text list is used', t.logs.some(l => /writing the text list instead/.test(l)));

  // 3. animated accepted -> no second upload
  t = make(() => ({ ref: 'ok1' }));
  r = await t.build([], '[H]');
  check('animated accepted -> one upload only', r.includes('ok1') && t.calls.upload.length === 1 && t.calls.upload[0] === true);

  // 4. the script wires the option through
  check('render takes the animate option', /async function renderGarageImage\(vehicles, opt = \{\}\)/.test(src) && src.includes("opt.animate !== false && blob.type === 'image/png'"));
  process.exit(ok ? 0 : 1);
})();
