// Chat car colours: must paint DMs, and its card must live in the Trading tab (not General).
const fs = require('fs'), path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');

const at = id => src.indexOf(`<div class="tab-content${id === 'tab-general' ? ' active' : ''}" id="${id}">`);
const [gen, crime, trading, market] = ['tab-general', 'tab-crime', 'tab-trading', 'tab-market'].map(at);
check('all four tab containers found', [gen, crime, trading, market].every(i => i >= 0));
const cveh = src.indexOf('id="cveh-on"');
check('exactly one chat-colours toggle in the template', src.split('id="cveh-on"').length === 2);
check('it is inside the Trading tab', cveh > trading && cveh < market);
check('and no longer inside General', !(cveh > gen && cveh < crime));
for (const [name, a, b] of [['General', gen, crime], ['Trading', trading, market]]) {
  const seg = src.slice(a, b);
  const open = (seg.match(/<div\b/g) || []).length, close = (seg.match(/<\/div>/g) || []).length;
  check(name + ' tab markup is balanced', open === close, `${open} open / ${close} close`);
}
check('colour painter reads public chat AND DMs', /CV_BODY_SEL\s*=\s*'[^']*\.chat--root \.messages \.message \.body[^']*\.message-group \.messages \.message \.body/.test(src));
check('painter actually uses that selector', src.includes('document.querySelectorAll(CV_BODY_SEL)'));
check('observer repaints for DM roots', /CV_ROOTS\s*=\s*'[^']*\.message-group/.test(src) && src.includes('el.closest(CV_ROOTS)'));
process.exit(ok ? 0 : 1);