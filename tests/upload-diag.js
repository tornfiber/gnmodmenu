// A failed garage upload must put what the server replied into the log, so it can be diagnosed.
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('async function uploadGarageImage'), b = src.indexOf('// The profile block for picture mode');
check('uploadGarageImage found', a > 0 && b > a);
// run the real function with a fake server reply
const run = async res => {
  const fn = new Function('apiRequest', 'API', 'hdrs', 'FormData', src.slice(a, b) + '\nreturn uploadGarageImage;')(async () => res, 'x', () => ({}), class { append() {} });
  return fn({ type: 'image/gif' });
};
(async () => {
  let r = await run({ type: 'success', payload: { reference: 'abc123.gif' } });
  check('a good reply gives the reference', r.ref === 'abc123.gif' && !r.error);
  r = await run({ type: 'success', payload: { status: 'processing', id: 7 } });
  check('no reference: the error shows the server reply', /no usable reference/.test(r.error) && r.error.includes('"status":"processing"'), r.error);
  r = await run({ type: 'error', context: { message: 'Image is invalid' } });
  check('server error: message kept, reply shown too', r.error.startsWith('Image is invalid') && r.error.includes('server said'), r.error);
  r = await run({ type: 'success', payload: { reference: 'x'.repeat(2000) + '/..' } });
  check('a long reply is cut short', r.error.length < 700, 'length ' + r.error.length);
  process.exit(ok ? 0 : 1);
})();