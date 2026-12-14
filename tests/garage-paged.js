// Paged garage picture: the page plan, the frame list, and the GIF that stores only what changes between pictures.
// Runs the real functions from gn-mod-menu.user.js; the GIF is read back with the independent decoder from garage-gif.js.
const fs = require('fs');
const path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const block = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b); if (i < 0 || j < i) throw new Error(a + ' block not found'); return src.slice(i, j); };
const { gtGifSeq, gtGifSeqG, gtDrainAsync } = new Function(block('// <gt-gif>', '// </gt-gif>') + '\n;return { gtGifSeq, gtGifSeqG, gtDrainAsync };')();
const { gtPagePlan, gtPageSteps } = new Function(block('// <gt-pages>', '// </gt-pages>') + '\n;return { gtPagePlan, gtPageSteps };')();
const g = fs.readFileSync(path.join(__dirname, 'garage-gif.js'), 'utf8');
const { decodeGif } = new Function(g.slice(g.indexOf('function lzwDecode'), g.indexOf('let seed')) + '\n;return { decodeGif };')();

const cars = n => Array.from({ length: n }, (_, i) => ({ name: 'Car ' + i, count: 1 }));

// ---- page plan ----
{
  const secs = [{ title: 'Heist', cars: cars(5) }, { title: 'Vinny', cars: cars(40) }, { title: 'Millis', cars: cars(18) }];
  const pp = gtPagePlan(secs, 18, 6);
  check('pages per category: 1, 3, 1', pp.pages.map(p => p.length).join() === '1,3,1', pp.pages.map(p => p.length).join());
  check('page sizes 18, 18, 4 for 40 cars', pp.pages[1].map(p => p.length).join() === '18,18,4');
  check('total pages is the longest category', pp.total === 3);
  check('every car lands on exactly one page, in order', pp.pages[1].flat().map(c => c.name).join() === secs[1].cars.map(c => c.name).join());
  const big = gtPagePlan([{ cars: cars(200) }], 18, 6);
  check('page cap: 200 cars -> 6 pages, 108 cars', big.total === 6 && big.pages[0].flat().length === 108);
  check('one page only -> total 1', gtPagePlan([{ cars: cars(10) }], 18, 6).total === 1);
  check('empty list does not crash', gtPagePlan([], 18, 6).total === 1);
}

// ---- frame list ----
{
  const slide = [40, 40, 40, 40], steps = gtPageSteps([1, 3, 2], 2000, slide);
  const holds = steps.filter(s => s.page !== undefined), slides = steps.filter(s => s.page === undefined);
  check('starts on page 0, held 2 s', steps[0].page === 0 && steps[0].ms === 2000);
  check('3 pages -> 3 slides of 4 in-between frames, 2 more holds', slides.length === 12 && holds.length === 3, `${slides.length} slide frames, ${holds.length} holds`);
  check('every hold is 2 s, every slide frame 40 ms', holds.every(h => h.ms === 2000) && slides.every(s => s.ms === 40));
  check('the loop ends with the slide back to page 0 (no page 0 hold repeated)', steps[steps.length - 1].to === 0 && steps[steps.length - 1].page === undefined && holds.map(h => h.page).join() === '0,1,2');
  check('slide positions rise from 0 to 1 and are eased', slides.slice(0, 4).every((s, i, a) => s.t > 0 && s.t < 1 && (!i || s.t > a[i - 1].t)) && slides[0].t < 0.2 && slides[3].t > 0.8);
  check('a category with one page never moves', slides.every(s => s.move[0] === false));
  check('a 2-page category moves 0->1 and back at the wrap, not 1->2', steps.filter(s => s.from === 0).every(s => s.move[2]) && steps.filter(s => s.from === 1).every(s => !s.move[2]) && steps.filter(s => s.from === 2).every(s => s.move[2]));
  check('the 3-page category moves every time', slides.every(s => s.move[1]));
  check('single page -> just the hold', gtPageSteps([1, 1], 2000, slide).length === 1);
}

// ---- the GIF: pictures shown one after another, only changes stored ----
{
  const W = 80, H = 50, pic = f => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0; a.set(f(x, y), i * 4); } return a; };
  const bar = x0 => pic((x, y) => (y >= 10 && y < 40 && x >= x0 && x < x0 + 20) ? [200, 120, 40, 255] : [30, 30, 30, 255]);
  const frames = [{ rgba: bar(0), ms: 2000 }, { rgba: bar(15), ms: 40 }, { rgba: bar(15), ms: 50 }, { rgba: bar(40), ms: 2000 }];
  let asked = []; const gif = gtGifSeq(W, H, frames.length, n => { asked.push(n); return frames[n]; });
  check('frames are asked for in order, once each', asked.join() === '0,1,2,3');
  const d = decodeGif(gif);
  check('decodes: size, 4 frames, loops forever', d.W === W && d.H === H && d.frames.length === 4 && d.loops === 0, d.frames.length + ' frames, loops=' + d.loops);
  check('delays follow the list', d.frames.map(f => f.delay).join() === '2000,40,50,2000', d.frames.map(f => f.delay).join());
  const same = (px, ref) => { for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) if (px[i * 4 + c] !== ref[i * 4 + c]) return false; return true; };
  frames.forEach((f, i) => check('frame ' + i + ' shows exactly its picture', same(d.frames[i].pixels, f.rgba)));
  check('a frame that changes only part of the picture covers only that part', d.frames[1].rect[2] < W && d.frames[3].rect[2] < W, JSON.stringify(d.frames.map(f => f.rect)));
  check('an unchanged picture costs a 1x1 frame', d.frames[2].rect[2] === 1 && d.frames[2].rect[3] === 1);
}

// ---- photo-like pictures: still within 256 colours, small error, and the slide frame reuses what did not move ----
{
  const W = 120, H = 70; let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const photo = (sx) => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) { const x = (i % W) + sx, y = (i / W) | 0; a.set([(x * 2 + rnd() * 12) & 255, (y * 3 + rnd() * 12) & 255, ((x + y) + rnd() * 20) & 255, 255], i * 4); } return a; };
  const A = photo(0); const B = A.slice(); for (let i = 0; i < W * H; i++) if ((i % W) > 60) B[i * 4] = 255 - B[i * 4];
  const d = decodeGif(gtGifSeq(W, H, 2, n => ({ rgba: n ? B : A, ms: 100 })));
  const err = (px, ref) => { let s = 0; for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) s += Math.abs(px[i * 4 + c] - ref[i * 4 + c]); return s / (W * H * 3); };
  check('photo frame 0 close to the original', err(d.frames[0].pixels, A) < 9, err(d.frames[0].pixels, A).toFixed(2));
  check('photo frame 1 close to its picture', err(d.frames[1].pixels, B) < 9, err(d.frames[1].pixels, B).toFixed(2));
  check('the part that did not change is untouched in frame 1', d.frames[1].rect[0] >= 60, JSON.stringify(d.frames[1].rect));
}

// (exit happens at the end of the async checks below)
// ---- the encoder works in slices, so the page never freezes ----
(async () => {
  const W = 700, H = 500; let seed = 3; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const mk = sx => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) { const x = (i % W) + sx, y = (i / W) | 0; a.set([(x * 0.35 + rnd() * 25) & 255, (y * 0.5 + rnd() * 25) & 255, ((x + y) * 0.2 + rnd() * 30) & 255, 255], i * 4); } return a; };
  const frames = [{ rgba: mk(0), ms: 100 }, { rgba: mk(40), ms: 40 }, { rgba: mk(80), ms: 40 }];
  const sync = gtGifSeq(W, H, 3, n => frames[n]);
  // step it by hand and time every slice between two yields
  let slices = 0, worst = 0, last = Date.now();
  const g = gtGifSeqG(W, H, 3, n => frames[n]); let r;
  while (!(r = g.next()).done) { const now = Date.now(); worst = Math.max(worst, now - last); last = Date.now(); slices++; }
  worst = Math.max(worst, Date.now() - last);
  check('the encoder hands control back many times (not once per frame)', slices > 30, slices + ' slices for 3 frames');
  check('no slice runs long enough to freeze the page (worst < 120 ms)', worst < 120, 'worst slice ' + worst + ' ms');
  const viaAsync = await gtDrainAsync(gtGifSeqG(W, H, 3, n => frames[n]));
  check('async encoding gives exactly the same bytes as the all-at-once call', viaAsync.length === sync.length && viaAsync.every((v, i) => v === sync[i]), viaAsync.length + ' vs ' + sync.length + ' bytes');
  process.exit(ok ? 0 : 1);
})();

