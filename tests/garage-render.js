const fs = require('fs');
const block = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'patch-garage-block.txt'), 'utf8');

// ---- stand-ins for what the userscript provides ----
const logs = [];
const log = (m, t) => logs.push((t || 'info') + ': ' + m);
const isHeist = nl => ['mercedes sprinter', 'nissan nv', 'savanna gmc', 'dodge viper srt'].some(k => nl.includes(k));
const heistPrice = nl => ({ 'mercedes sprinter': '$500k', 'nissan nv': '$450k' }[Object.keys({ 'mercedes sprinter': 1, 'nissan nv': 1 }).find(k => nl.includes(k))] || '$425k');
const formatMilliPrice = v => '$' + (v * 40 / 1e6) + 'M';
const calls = { fill: 0, drawImage: 0, text: [] };
function makeCtx() {
  return new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return s => ({ width: String(s).length * 7 });
      if (k === 'drawImage') return () => { calls.drawImage++; };
      if (k === 'fillText') return (s) => { calls.text.push(s); };
      if (k === 'fill') return () => { calls.fill++; };
      if (k === 'roundRect') return () => {};
      return typeof t[k] !== 'undefined' ? t[k] : () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
const document = {
  fonts: { load: async () => {} },
  createElement: () => ({ width: 0, height: 0, getContext: () => makeCtx(), toBlob(cb, type) { cb(new Blob([new Uint8Array(20000)], { type })); } }),
};
class FakeImage { set src(v) { this.width = 400; this.height = 250; queueMicrotask(() => this.onload && this.onload()); } }
function run(withBridge, uploadReply) {
  const window = withBridge ? { __gnFetchImage: async () => 'data:image/png;base64,AAAA' } : {};
  const el = () => ({ addEventListener() {}, style: {}, textContent: 'Preview' });
  const apiRequest = async () => uploadReply;
  const API = 'https://x/api', hdrs = () => ({});
  const factory = new Function('document', 'window', 'log', 'Image', 'FormData', 'apiRequest', 'API', 'hdrs', 'GET',
    'isHeist', 'heistPrice', 'formatMilliPrice', 'gtrkPrev', 'gtrkPrevImg', 'URL',
    block + '\n;return { renderGarageImage, buildGarageImageBlock, garageSections };');
  return factory(document, window, log, FakeImage, FormData, apiRequest, API, hdrs, async () => ({}),
    isHeist, heistPrice, formatMilliPrice, el(), el(), URL);
}

const img = n => `https://vehicle-images.gangsternation.net/${n}.png`;
const vehicles = [
  { name: 'Mercedes Sprinter', value: 480000, image_url: img('sprinter') },
  { name: 'Mercedes Sprinter', value: 480000, image_url: img('sprinter') },
  { name: 'Nissan NV', value: 450000, image_url: img('nv') },
  { name: 'Hyundai Tucson', value: 30000, image_url: img('tucson') },
  { name: 'Volkswagen Golf', value: 20000, image_url: img('golf') },
  { name: 'Volkswagen Golf', value: 20000, image_url: img('golf') },
  { name: 'Honda Ridgeline With A Really Quite Long Trim Name', value: 40000, image_url: img('ridgeline') },
  { name: 'Ferrari 488', value: 2000000, image_url: img('ferrari') },
  { name: 'Mystery Car', value: 1000 },                      // no image_url
];

(async () => {
  let ok = true;
  const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) ok = false; };

  const A = run(true, { type: 'success', payload: { reference: 'abc123.def-4' } });
  const secs = A.garageSections(vehicles);
  check('3 sections in order heist/vinny/millis', secs.map(s => s.title).join('|') === 'Heist Vehicles|Vinny|Millis', secs.map(s => s.title + ':' + s.cars.length).join(' '));
  check('quantities grouped (Sprinter x2, Golf x2)', secs[0].cars.find(c => c.name === 'Mercedes Sprinter').count === 2 && secs[1].cars.find(c => c.name === 'Volkswagen Golf').count === 2);

  const out = await A.renderGarageImage(vehicles);
  console.log('   render:', { w: out.w, h: out.h, cards: out.cards, loaded: out.loaded, errors: out.errors, bytes: out.blob.size });
  check('9 cars minus dupes = 7 distinct cards', out.cards === 7);
  check('8 distinct... photos drawn for all but the car with no url', out.loaded === out.cards - 1);
  check('canvas is 2x scale wide: (6*2 + 3*250 + 2*4) * 2 = 1540', out.w === 1540, 'w=' + out.w);
  check('quantity labels were drawn', calls.text.includes('x2') && calls.text.includes('x1'));
  check('long name was cut with an ellipsis', calls.text.some(t => t.endsWith('…')));

  logs.length = 0;
  const block1 = await A.buildGarageImageBlock(vehicles, '[HEADER]');
  check('block uses [imgupload] with the returned reference', block1 === '[HEADER]\n[center][imgupload]abc123.def-4[/imgupload][/center]', JSON.stringify(block1));
  console.log('   log:', logs.join(' | '));

  logs.length = 0;
  const bad = await run(true, { type: 'error', context: { message: 'File too large' } }).buildGarageImageBlock(vehicles, '[H]');
  check('upload error -> null (text fallback) and says why', bad === null && logs.some(l => /upload failed \(File too large\)/.test(l)));

  logs.length = 0;
  const noRef = await run(true, { type: 'success', payload: {} }).buildGarageImageBlock(vehicles, '[H]');
  check('no reference in reply -> null', noRef === null);

  logs.length = 0;
  const nb = await run(false, {}).buildGarageImageBlock(vehicles, '[H]');
  check('no bridge -> null (text fallback) with install hint', nb === null && logs.some(l => /Install the GN Image Bridge/.test(l)), logs.join(' | '));

  const empty = await run(true, {}).renderGarageImage([]);
  check('empty garage -> null', empty === null);

  console.log(ok ? '\nALL PASS' : '\nSOME FAILED');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
