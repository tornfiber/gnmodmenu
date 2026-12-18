// @mention autocomplete: query detection, online filtering, and Tab/click completion.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <mention-ac-pure>'), b = src.indexOf('// </mention-ac-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { findMentionQuery, filterOnlineMentions, applyMentionCompletion } = new Function(
  src.slice(a, b) + '\n;return { findMentionQuery, filterOnlineMentions, applyMentionCompletion };'
)();

// 1. findMentionQuery
{
  const m1 = findMentionQuery('hello @ble', 10);
  check('detects @query after space', m1 && m1.start === 6 && m1.end === 10 && m1.query === 'ble');

  const m2 = findMentionQuery('@', 1);
  check('detects bare @ at start of input', m2 && m2.start === 0 && m2.end === 1 && m2.query === '');

  check('ignores email-like text without leading space',
    findMentionQuery('test@blep', 9) === null);
}

// 2. filterOnlineMentions
{
  const names = ['Alice', 'Bob', 'Bleppy', 'lilblep', 'Zed'];
  const res = filterOnlineMentions(names, 'ble');
  check('prioritizes prefix matches before substring matches',
    res.join(',') === 'Bleppy,lilblep');
  check('empty query returns up to limit',
    filterOnlineMentions(names, '', 3).length === 3);
}

// 3. applyMentionCompletion
{
  const m = findMentionQuery('yo @ble', 7);
  const done = applyMentionCompletion('yo @ble', m, 'Bleppy');
  check('replaces @query with @Username and trailing space',
    done.value === 'yo @Bleppy ' && done.cursor === 11);
}

// 4. wiring
{
  check('wiring: fetches online gangsters via characters?round_id=current&active_now=true&dead=false',
    src.includes("GET('characters?round_id=current&active_now=true&dead=false')"));
  check('wiring: removes #gn-mention-ac on teardown',
    src.includes("document.getElementById('gn-mention-ac')?.remove()"));
}

process.exit(ok ? 0 : 1);
