// Bomb Defusal: clue parsing (either/or, last, is not) and highest-probability next wire selection.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <bomb-pure>'), b = src.indexOf('// </bomb-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { parseClues, solveBomb, pickNextBombWire } = new Function(
  'const log = () => {};\n' +
  src.slice(a, b) +
  '\n;return { parseClues, solveBomb, pickNextBombWire };'
)();

// 1. "either 2nd or 4th" + "always 2nd or last"
{
  const sols = solveBomb(['The red wire is either 2nd or 4th.'], []);
  check('either 2nd or 4th keeps red only at index 1 or 3',
    sols.length === 12 && sols.every(p => p[1] === 'red' || p[3] === 'red'));

  const solsLast = solveBomb(['The red wire is always 2nd or last.'], []);
  check('always 2nd or last keeps red only at index 1 or 3',
    solsLast.length === 12 && solsLast.every(p => p[1] === 'red' || p[3] === 'red'));
}

// 2. "is not" / "cannot be" / "the 1st wire is not red"
{
  const sols = solveBomb([
    'The red wire is not 1st.',
    'The 2nd wire is not blue.',
    'The yellow wire cannot be last.',
  ], []);
  check('is not / cannot be constraints filter correctly',
    sols.length > 0 && sols.every(p => p[0] !== 'red' && p[1] !== 'blue' && p[3] !== 'yellow'));
}

// 3. Respects already-snipped wires: never picks red 3rd when red is 2nd or 4th and 2 wires are snipped
{
  const sols = solveBomb(['The red wire is either 2nd or 4th.'], ['green', 'blue']);
  check('with 2 wires snipped and red 2nd or 4th, red must be 4th (index 3)',
    sols.length === 2 && sols.every(p => p[3] === 'red'));
  check('pickNextBombWire does not pick red 3rd when red is 2nd or 4th',
    pickNextBombWire(sols, ['green', 'blue']) === 'yellow');
}

// 4. pickNextBombWire picks the wire appearing most often at the next step
{
  const fakeSols = [
    ['blue', 'red', 'yellow', 'green'],
    ['green', 'red', 'yellow', 'blue'],
    ['green', 'yellow', 'red', 'blue'],
  ];
  check('pickNextBombWire picks highest-frequency wire at current index',
    pickNextBombWire(fakeSols, []) === 'green');
}

process.exit(ok ? 0 : 1);
