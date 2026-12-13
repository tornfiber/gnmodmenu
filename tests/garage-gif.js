// Garage flicker GIF: the encoder in the script, checked with an independent GIF decoder written here.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <gt-gif>'), b = src.indexOf('// </gt-gif>');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
if (a < 0 || b < a) { console.log('FAIL encoder block not found in the script'); process.exit(1); }
const { gtGif, gtGifLzw, gtGifPalette, gtFlickerPlan } = new Function(src.slice(a, b) + '\n;return { gtGif, gtGifLzw, gtGifPalette, gtFlickerPlan };')();

// ---- independent decoder (spec LZW, frames composited with disposal 1/2/3) ----
function lzwDecode(data, minCode) {
  const clear = 1 << minCode, eoi = clear + 1, out = [];
  let dict = [], size = minCode + 1, prev = null, acc = 0, nb = 0, pos = 0;
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = null; dict[eoi] = null; size = minCode + 1; prev = null; };
  reset();
  for (;;) {
    while (nb < size && pos < data.length) { acc |= data[pos++] << nb; nb += 8; }
    if (nb < size) break;
    const code = acc & ((1 << size) - 1); acc >>>= size; nb -= size;
    if (code === clear) { reset(); continue; }
    if (code === eoi) break;
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (code === dict.length && prev) entry = prev.concat(prev[0]);
    else throw new Error('bad LZW code ' + code + ' (table has ' + dict.length + ')');
    for (const v of entry) out.push(v);
    if (prev && dict.length < 4096) dict.push(prev.concat(entry[0]));
    prev = entry;
    if (dict.length === (1 << size) && size < 12) size++;
  }
  return out;
}
function decodeGif(u8) {
  const sig = String.fromCharCode(...u8.subarray(0, 6));
  if (sig !== 'GIF89a') throw new Error('bad signature ' + sig);
  const W = u8[6] | (u8[7] << 8), H = u8[8] | (u8[9] << 8);
  let p = 13; if (u8[10] & 0x80) p += 3 * (2 << (u8[10] & 7));
  const canvas = new Uint8Array(W * H * 4), frames = []; let gce = null, loops = null;
  while (p < u8.length) {
    const t = u8[p++];
    if (t === 0x3B) return { W, H, frames, loops };
    if (t === 0x21) {
      const label = u8[p++];
      const blocks = []; for (let n = u8[p++]; n; n = u8[p++]) { blocks.push(u8.subarray(p, p + n)); p += n; }
      if (label === 0xF9) gce = { disposal: (blocks[0][0] >> 2) & 7, transp: blocks[0][0] & 1 ? blocks[0][3] : -1, delay: (blocks[0][1] | (blocks[0][2] << 8)) * 10 };
      if (label === 0xFF && blocks[1]) loops = blocks[1][1] | (blocks[1][2] << 8);
    } else if (t === 0x2C) {
      const x = u8[p] | (u8[p + 1] << 8), y = u8[p + 2] | (u8[p + 3] << 8), w = u8[p + 4] | (u8[p + 5] << 8), h = u8[p + 6] | (u8[p + 7] << 8), fl = u8[p + 8]; p += 9;
      let pal = null; if (fl & 0x80) { const n = 2 << (fl & 7); pal = u8.subarray(p, p + n * 3); p += n * 3; }
      const minCode = u8[p++], data = []; for (let n = u8[p++]; n; n = u8[p++]) { for (let i = 0; i < n; i++) data.push(u8[p + i]); p += n; }
      const idx = lzwDecode(data, minCode);
      if (idx.length !== w * h) throw new Error('frame has ' + idx.length + ' pixels, expected ' + w * h);
      const before = gce && gce.disposal === 3 ? canvas.slice() : null;
      for (let i = 0; i < w * h; i++) {
        if (gce && idx[i] === gce.transp) continue;
        const o = ((y + ((i / w) | 0)) * W + x + (i % w)) * 4;
        canvas[o] = pal[idx[i] * 3]; canvas[o + 1] = pal[idx[i] * 3 + 1]; canvas[o + 2] = pal[idx[i] * 3 + 2]; canvas[o + 3] = 255;
      }
      frames.push({ pixels: canvas.slice(), delay: gce ? gce.delay : 0, rect: [x, y, w, h] });
      if (gce && gce.disposal === 3) canvas.set(before);
      if (gce && gce.disposal === 2) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) canvas.fill(0, ((y + j) * W + x + i) * 4, ((y + j) * W + x + i) * 4 + 4);
      gce = null;
    } else throw new Error('unexpected block 0x' + t.toString(16) + ' at ' + (p - 1));
  }
  throw new Error('no trailer');
}
let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

// 1. LZW round trip: crosses every code size, fills and resets the 4096-entry table
for (const [name, n, syms] of [['tiny', 1, 256], ['short', 50, 256], ['noise 300k, 256 symbols', 300000, 256], ['runs', 200000, 4]]) {
  const px = new Uint8Array(n); for (let i = 0; i < n; i++) px[i] = name === 'runs' ? (rnd() < 0.9 && i ? px[i - 1] : (rnd() * syms) | 0) : (rnd() * syms) | 0;
  const enc = gtGifLzw(px, 8), data = []; let p = 1; for (let k = enc[p++]; k; k = enc[p++]) { for (let i = 0; i < k; i++) data.push(enc[p + i]); p += k; }
  let same = false; try { const dec = lzwDecode(data, 8); same = dec.length === px.length && dec.every((v, i) => v === px[i]); } catch (e) { console.log('   ' + e.message); }
  check('LZW round trip: ' + name, same);
}
{ const enc = gtGifLzw(Uint8Array.of(0), 2), data = []; let p = 1; for (let k = enc[p++]; k; k = enc[p++]) { for (let i = 0; i < k; i++) data.push(enc[p + i]); p += k; }
  check('LZW 2-bit single pixel (the wait frame)', JSON.stringify(lzwDecode(data, 2)) === '[0]'); }

// 2. a flat picture with a card and two dips: colours must come back exact, dips must restore
const W = 60, H = 40, base = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0, card = x >= 10 && x < 40 && y >= 8 && y < 30; base.set(card ? [58, 58, 58, 255] : [30, 30, 30, 255], i * 4); if (x === 10 || x === 39) base.set([255, 210, 90, 255], i * 4); }
const dip = (k) => { const d = base.slice(); for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0; if (x >= 10 && x < 40 && y >= 8 && y < 30) for (let c = 0; c < 3; c++) d[i * 4 + c] = Math.round(base[i * 4 + c] * (1 - k) + 30 * k); } return d; };
const d1 = dip(0.5), d2 = dip(0.85);
const gif = gtGif(W, H, base, 1900, [{ rgba: d1, ms: 60 }, { rgba: null, ms: 110 }, { rgba: d2, ms: 70 }, { rgba: d1, ms: 50 }, { rgba: null, ms: 2300 }]);
const dec = decodeGif(gif);
const same = (px, ref) => { for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) if (px[i * 4 + c] !== ref[i * 4 + c]) return false; return true; };
check('GIF decodes: right size, 6 frames, loops forever', dec.W === W && dec.H === H && dec.frames.length === 6 && dec.loops === 0, dec.frames.length + ' frames, loops=' + dec.loops);
check('frame delays follow the sequence', dec.frames.map(f => f.delay).join() === '1900,60,110,70,50,2300', dec.frames.map(f => f.delay).join());
check('frame 0 is the lit picture, colours exact', same(dec.frames[0].pixels, base));
check('dip 1 shows the dimmed card (exact)', same(dec.frames[1].pixels, d1));
check('after a dip the lit picture is back', same(dec.frames[2].pixels, base));
check('dip 2 differs from dip 1 and is exact', same(dec.frames[3].pixels, d2) && !same(dec.frames[3].pixels, d1));
check('the last wait leaves the lit picture', same(dec.frames[5].pixels, base));

// 3. a photo-like picture (thousands of colours): lands on 256 colours with a small average error, dips still restore
const PW = 90, PH = 70, photo = new Uint8ClampedArray(PW * PH * 4);
for (let i = 0; i < PW * PH; i++) { const x = i % PW, y = (i / PW) | 0; photo.set([(x * 2.8 + rnd() * 20) | 0, (y * 3.5 + rnd() * 20) | 0, ((x + y) * 1.6 + rnd() * 30) | 0, 255], i * 4); }
const pd = photo.slice(); for (let i = 0; i < PW * PH; i++) { const x = i % PW; if (x > 30 && x < 60) for (let c = 0; c < 3; c++) pd[i * 4 + c] = photo[i * 4 + c] * 0.5; }
const pg = decodeGif(gtGif(PW, PH, photo, 1000, [{ rgba: pd, ms: 60 }, { rgba: null, ms: 100 }]));
const err = (px, ref) => { let s = 0; for (let i = 0; i < PW * PH; i++) for (let c = 0; c < 3; c++) s += Math.abs(px[i * 4 + c] - ref[i * 4 + c]); return s / (PW * PH * 3); };
check('photo: lit frame close to the original', err(pg.frames[0].pixels, photo) < 8, 'mean error ' + err(pg.frames[0].pixels, photo).toFixed(2) + ' of 255');
check('photo: dip frame close to the dimmed original', err(pg.frames[1].pixels, pd) < 8, 'mean error ' + err(pg.frames[1].pixels, pd).toFixed(2));
check('photo: lit picture returns after the dip, identical to frame 0', pg.frames[2].pixels.every((v, i) => v === pg.frames[0].pixels[i]));
check('palette never exceeds 256 colours', gtGifPalette(photo, null, 256).length <= 256);

// 4. a frame that covers only a rectangle (one card's blink): small, exact, and the picture is back afterwards
{
  const RW = 120, RH = 80, b2 = new Uint8ClampedArray(RW * RH * 4);
  for (let i = 0; i < RW * RH; i++) b2.set([30, 30, 30, 255], i * 4);
  const rx = 50, ry = 30, rw = 40, rh = 20, dipPx = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const edge = x === 0 || y === 0 || x === rw - 1 || y === rh - 1;
    b2.set(edge ? [255, 205, 80, 255] : [58, 58, 58, 255], ((ry + y) * RW + rx + x) * 4);
    dipPx.set(edge ? [128, 102, 40, 255] : [44, 44, 44, 255], (y * rw + x) * 4);
  }
  const g = decodeGif(gtGif(RW, RH, b2, 1000, [{ x: rx, y: ry, w: rw, h: rh, rgba: dipPx, ms: 60 }, { rgba: null, ms: 200 }]));
  const [fx, fy, fw, fh] = g.frames[1].rect;
  check('region frame: only that card rectangle is sent', fx === rx && fy === ry && fw === rw && fh === rh, JSON.stringify(g.frames[1].rect));
  let exact = true, rest = true;
  for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
    const inside = x >= rx && x < rx + rw && y >= ry && y < ry + rh, o = (y * RW + x) * 4, px = g.frames[1].pixels;
    const want = inside ? dipPx.subarray(((y - ry) * rw + x - rx) * 4, ((y - ry) * rw + x - rx) * 4 + 3) : b2.subarray(o, o + 3);
    for (let c = 0; c < 3; c++) if (px[o + c] !== want[c]) { if (inside) exact = false; else rest = false; }
  }
  check('region frame: the dip is exact inside the card', exact);
  check('region frame: the rest of the picture is untouched', rest);
  check('region frame: the lit picture is back afterwards', g.frames[2].pixels.every((v, i) => v === g.frames[0].pixels[i]));
}

// 5. who blinks and when: 10 cards, 2-3 at a time, in few frames
{
  const cfg = { gap: [800, 2400], start: 1500, group: [2, 3], reach: 6 }, p = gtFlickerPlan(100, 10, cfg, rnd), st = p.steps;
  const dips = st.filter(s => s.cards.length), hit = [...new Set(dips.flatMap(s => s.cards))];
  const groups = [...new Set(dips.map(s => s.cards.join(',')))].map(k => k.split(',').map(Number));
  check('plan: exactly 10 different cards blink', hit.length === 10 && hit.every(c => c >= 0 && c < 100));
  check('plan: they blink 2 or 3 at a time', groups.every(g => g.length === 2 || g.length === 3) && groups.length >= 4 && groups.length <= 5, groups.map(g => g.length).join('+'));
  check('plan: no card is in two groups', groups.flat().length === 10 && new Set(groups.flat()).size === 10);
  check('plan: the cards of a group sit close together', groups.every(g => Math.max(...g) - Math.min(...g) <= 25), groups.map(g => Math.max(...g) - Math.min(...g)).join(','));
  check('plan: 2 or 3 dips per group', groups.every(g => { const n = dips.filter(s => s.cards.join(',') === g.join(',')).length; return n === 2 || n === 3; }));
  check('plan: a group blinks in one go, one group at a time', groups.every(g => { const k = g.join(','), i = st.findIndex(s => s.cards.join(',') === k), j = st.length - 1 - [...st].reverse().findIndex(s => s.cards.join(',') === k); return st.slice(i, j + 1).every(s => s.cards.join(',') === k || !s.cards.length); }));
  check('plan: starts and ends with a wait, never two waits in a row', !st[0].cards.length && !st[st.length - 1].cards.length && st.every((s, i) => !i || s.cards.length || st[i - 1].cards.length));
  check('plan: rests between groups stay inside the configured range', st.filter((s, i) => !s.cards.length && (i === 0 || !st[i - 1].cards.length || st[i + 1] === undefined || (st[i - 1].cards.length && st[i + 1].cards.join() !== st[i - 1].cards.join()))).every(s => s.ms >= 800 && s.ms <= 2400));
  check('plan: dips are quick (45-80 ms)', dips.every(s => s.ms >= 45 && s.ms <= 80 && (s.level === 'd1' || s.level === 'd2')));
  check('plan: few frames (the 98-frame version got an HTTP 500)', st.length + 1 <= 34, (st.length + 1) + ' frames');
  const total = st.reduce((n, s) => n + s.ms, p.baseMs);
  check('plan: the loop is a sensible length', total > 6000 && total < 40000, Math.round(total / 1000) + ' s');
  let lone = 0; for (let k = 0; k < 200; k++) { const g = gtFlickerPlan(100, 10, cfg, rnd).steps.filter(s => s.cards.length).map(s => s.cards.join(',')); const sizes = [...new Set(g)].map(x => x.split(',').length); if (sizes.some(z => z < 2 || z > 3)) lone++; }
  check('plan: never a lone card or a group of 4 (200 random plans)', lone === 0);
  const few = gtFlickerPlan(5, 10, cfg, rnd).steps.filter(s => s.cards.length);
  check('plan: fewer cards than asked for means all of them blink', new Set(few.flatMap(s => s.cards)).size === 5);
  check('plan: no cards means no blinking', gtFlickerPlan(0, 10, cfg, rnd).steps.length === 0);
  check('plan: a plain number still means that many at a time', [...new Set(gtFlickerPlan(100, 10, { ...cfg, group: 5 }, rnd).steps.filter(s => s.cards.length).map(s => s.cards.length))].join() === '5');
  check('plan: two plans are different (it is random)', JSON.stringify(gtFlickerPlan(100, 10, cfg, rnd)) !== JSON.stringify(gtFlickerPlan(100, 10, cfg, rnd)));
}

// 6. the script itself: cards are tagged, the config asks for 10 in groups of 2-3, and no blink covers the whole picture
check('each card tags its outline and text area', (src.match(/card: cards,/g) || []).length === 2);
check('config: 10 random cards blink, 2-3 at a time', /FLICKER_CARDS:\s*10\b/.test(src) && /FLICKER_GROUP:\s*\[2,\s*3\]/.test(src));
check('whole-picture blink sequence is gone', !src.includes('FLICKER_SEQ') && !src.includes('dipped(0.5)'));
check('render uses the plan and per-group frames', src.includes('gtFlickerPlan(ids.length, G.FLICKER_CARDS') && src.includes('const grab = (group, level)'));
process.exit(ok ? 0 : 1);

