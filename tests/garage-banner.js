// Garage profile heading: banner picture vs the old text heading, and finding our section by either.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <garage-banner-helpers>');
const b = src.indexOf('// </garage-banner-helpers>');
const head = src.match(/const GARAGE_BLOCK_START = '([^']*)';/);
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };
if (a < 0 || b < a || !head) { console.log('FAIL helpers not found in the script'); process.exit(1); }
const OLD = head[1];
const api = new Function('GARAGE_BLOCK_START', src.slice(a, b) + '\n;return { garageHeader, garageBlockStart };')(OLD);

check('no banner -> old text heading', api.garageHeader('') === OLD && api.garageHeader(undefined) === OLD && api.garageHeader('   ') === OLD);
check('banner ref -> banner heading', api.garageHeader('abc123.png') === '[center][b][/b][imgupload]abc123.png[/imgupload][/center]');
check('unsafe ref is ignored', api.garageHeader('bad ref[/imgupload]') === OLD);

const B1 = api.garageHeader('abc123.png'), B2 = api.garageHeader('zzz9.gif');
check('finds an old heading', api.garageBlockStart('Hi\n\n' + OLD + '\nrest') === 4);
check('finds a banner heading, whatever its ref', api.garageBlockStart('Hi\n\n' + B2 + '\nrest') === 4 && api.garageBlockStart(B1) === 0);
check('nothing of ours -> -1', api.garageBlockStart('just my text [center][imgupload]x[/imgupload][/center]') === -1);
check('takes the earliest when both are present', api.garageBlockStart('A\n' + B1 + '\nB\n' + OLD) === 2 && api.garageBlockStart('A\n' + OLD + '\nB\n' + B1) === 2);
process.exit(ok ? 0 : 1);
