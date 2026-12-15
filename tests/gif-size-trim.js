// Garage picture: trim cars (Vinny dropped first) when the animated GIF exceeds ~9.8 MB or hits HTTP 413.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('  let _gtFlickerRefused = false;'), b = src.indexOf('  // Preview button');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
if (a < 0 || b < a) { console.log('FAIL buildGarageImageBlock not found'); process.exit(1); }

function make(renderFn, uploadFn) {
  const logs = [], calls = { render: [], upload: [] };
  const GT_GRID = { NEON: true, FLICKER: true };
  const window = { __gnFetchImage: () => {} };
  const renderGarageImage = async (v, opt) => { calls.render.push(opt); return renderFn(opt); };
  const uploadGarageImage = async blob => { calls.upload.push(blob); return uploadFn(blob); };
  const log = (m, t) => logs.push((t || 'info') + ': ' + m);
  const build = new Function('GT_GRID', 'window', 'renderGarageImage', 'uploadGarageImage', 'log',
    src.slice(a, b) + '\n;return buildGarageImageBlock;')(GT_GRID, window, renderGarageImage, uploadGarageImage, log);
  return { build, logs, calls };
}

(async () => {
  // 1. Oversized GIF (> 9.8 MB) is trimmed before uploading (saves a wasted 413 upload)
  {
    const t = make(
      opt => {
        const cards = opt.maxCards ?? 98;
        const size = cards > 80 ? 11_650 * 1024 : 9_100 * 1024;
        return { blob: { size }, w: 1588, h: 1488, cards, drawn: cards, loaded: cards, errors: [], animated: !!opt.animate };
      },
      blob => ({ ref: 'trimmed.gif' })
    );
    const res = await t.build([], '[H]');
    check('oversized GIF trims maxCards before uploading and keeps animation',
      res === '[H]\n[center][imgupload]trimmed.gif[/imgupload][/center]' &&
      t.calls.render.length === 2 &&
      t.calls.render[1].maxCards > 18 && t.calls.render[1].maxCards < 98 &&
      t.calls.upload.length === 1 &&
      t.logs.some(l => /trimming to \d+ cars/.test(l)));
  }

  // 2. Server returns HTTP 413 even when size <= 9.8 MB -> trims and retries animated instead of dropping to still
  {
    let attempt = 0;
    const t = make(
      opt => {
        const cards = opt.maxCards ?? 90;
        return { blob: { size: 8_500 * 1024 }, w: 1588, h: 1488, cards, drawn: cards, loaded: cards, errors: [], animated: !!opt.animate };
      },
      () => (++attempt === 1 ? { error: 'HTTP 413 (non-JSON response)' } : { ref: 'retried.gif' })
    );
    const res = await t.build([], '[H]');
    check('HTTP 413 trims maxCards and retries animated upload',
      res === '[H]\n[center][imgupload]retried.gif[/imgupload][/center]' &&
      t.calls.render.length === 2 &&
      t.calls.render[0].animate === true && t.calls.render[1].animate === true &&
      t.calls.render[1].maxCards < 90 &&
      t.calls.upload.length === 2);
  }

  // 3. renderGarageImage applies opt.maxCards via gtLimitCards before paging
  {
    check('renderGarageImage applies opt.maxCards via gtLimitCards before gtPagePlan',
      /const baseSecs = opt\.maxCards > 0 \? gtLimitCards\(allSecs, opt\.maxCards\) : allSecs;/.test(src) &&
      /gtPagePlan\(baseSecs, perPage, G\.PAGE_MAX\)/.test(src));
  }

  process.exit(ok ? 0 : 1);
})();
