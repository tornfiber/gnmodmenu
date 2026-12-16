// Armed Robbery mask selection and request wiring.
// Extracts the real pure helpers from gn-mod-menu.user.js and tests edge cases.
const fs = require('fs');
const path = require('path');

let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <armed-mask-pure>'), b = src.indexOf('// </armed-mask-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }

const { isWeaponOwned, pickRobWeapon, findRobMaskList, isRobMaskOwned, pickRobMask } = new Function(
  src.slice(a, b) +
  '\n;return { isWeaponOwned, pickRobWeapon, findRobMaskList, isRobMaskOwned, pickRobMask };'
)();

// ---- findRobMaskList ----
{
  const top = findRobMaskList({ weapons: [], targets: [], masks: [{ id: 1, name: 'Ski Mask', count: 2 }] });
  check('finds top-level masks array', top && top.field === 'masks' && top.list.length === 1);

  const alt = findRobMaskList({ maskOptions: [{ id: 2, name: 'Balaclava', count: 1 }] });
  check('finds case-insensitive mask* array at top level', alt && alt.field === 'maskOptions' && alt.list[0].id === 2);

  const nested = findRobMaskList({ equipment: { masks: [{ id: 3, name: 'Bandana', count: 1 }] } });
  check('finds mask list nested one level down', nested && nested.field === 'equipment.masks' && nested.list[0].id === 3);

  check('ignores non-array mask field and returns null when no list exists',
    findRobMaskList({ mask: { id: 1 }, weapons: [], targets: [] }) === null &&
    findRobMaskList(null) === null &&
    findRobMaskList([]) === null);
}

// ---- pickRobMask ----
{
  check('skips unowned/locked/unavailable masks and picks owned one',
    pickRobMask([
      { id: 1, name: 'None owned', count: 0 },
      { id: 2, name: 'Locked', count: 2, locked: true },
      { id: 3, name: 'Not unlocked', count: 2, unlocked: false },
      { id: 4, name: 'Owned flag false', owned: false },
      { id: 5, name: 'Unavailable', available: false },
      { id: 6, name: 'Zero qty', quantity: 0 },
      { id: 7, name: 'Ski Mask', count: 3 },
    ])?.id === 7);

  check('prefers preselected owned mask over earlier owned masks',
    pickRobMask([
      { id: 10, name: 'First', count: 1 },
      { id: 11, name: 'Preferred', count: 2, preselected: true },
    ])?.id === 11);

  check('ignores preselected if unowned and picks owned fallback',
    pickRobMask([
      { id: 10, name: 'Empty Preselected', count: 0, preselected: true },
      { id: 11, name: 'Owned', count: 1 },
    ])?.id === 11);

  check('supports free mask with count: null',
    pickRobMask([{ id: 12, name: 'Basic Mask', count: null }])?.id === 12);

  check('returns null when list is empty or no mask is owned',
    pickRobMask([]) === null &&
    pickRobMask(null) === null &&
    pickRobMask([{ id: 1, count: 0 }]) === null);
}

// ---- isWeaponOwned / pickRobWeapon (weapon select dropdown) ----
{
  check('isWeaponOwned: count null (free/unlimited) counts as owned',
    isWeaponOwned({ id: 1, count: null }) === true);
  check('isWeaponOwned: count > 0 is owned, count 0 is not',
    isWeaponOwned({ id: 1, count: 3 }) === true && isWeaponOwned({ id: 1, count: 0 }) === false);
  check('isWeaponOwned: null/undefined weapon is not owned',
    isWeaponOwned(null) === false && isWeaponOwned(undefined) === false);

  check('pickRobWeapon in Auto mode picks the owned weapon (ignores unowned ones)',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }, { id: 2, name: 'Combat Knife', count: 1 }], '__auto')?.id === 2);
  check('pickRobWeapon with no selectedId behaves like Auto (back-compat)',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }, { id: 2, name: 'Combat Knife', count: 1 }])?.id === 2);
  check('pickRobWeapon in Auto mode prefers the preselected owned weapon',
    pickRobWeapon([
      { id: 1, name: 'First', count: 1 },
      { id: 2, name: 'Preferred', count: 2, preselected: true },
    ], '__auto')?.id === 2);
  check('pickRobWeapon returns null in Auto mode when nothing is owned',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }], '__auto') === null);

  check('pickRobWeapon returns the user-selected weapon even when unowned (so the caller can trigger a buy)',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }, { id: 2, name: 'Shotgun', count: 2 }], '1')?.id === 1);
  check('pickRobWeapon returns the user-selected weapon when it is owned',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }, { id: 2, name: 'Shotgun', count: 2 }], '2')?.id === 2);
  check('pickRobWeapon falls back to Auto when the selected id is not in the list',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 1 }], '999')?.id === 1);

  check('pickRobWeapon Auto mode never reaches past Hammer, even if something stronger is owned',
    pickRobWeapon([
      { id: 1, name: 'Knife', count: 1 },
      { id: 2, name: 'Hammer', count: 1 },
      { id: 3, name: 'Shotgun', count: 5 },
    ], '__auto')?.id === 2);
  check('pickRobWeapon Auto mode prefers the preselected weapon at or before Hammer, ignoring one past it',
    pickRobWeapon([
      { id: 1, name: 'Knife', count: 1 },
      { id: 2, name: 'Hammer', count: 1 },
      { id: 3, name: 'Shotgun', count: 5, preselected: true },
    ], '__auto')?.id === 2);
  check('pickRobWeapon Auto mode still picks a weapon below Hammer when Hammer itself is unowned',
    pickRobWeapon([
      { id: 1, name: 'Knife', count: 1 },
      { id: 2, name: 'Hammer', count: 0 },
      { id: 3, name: 'Shotgun', count: 5 },
    ], '__auto')?.id === 1);
  check('pickRobWeapon Auto mode considers everything when Hammer is not in the list at all',
    pickRobWeapon([{ id: 1, name: 'Knife', count: 0 }, { id: 2, name: 'Shotgun', count: 3 }], '__auto')?.id === 2);
  check('pickRobWeapon: an explicitly selected weapon past Hammer still works (the cap only limits Auto)',
    pickRobWeapon([
      { id: 1, name: 'Knife', count: 1 },
      { id: 2, name: 'Hammer', count: 1 },
      { id: 3, name: 'Shotgun', count: 5 },
    ], '3')?.id === 3);
}

// ---- wiring in runRobbery ----
{
  check('wiring: POST armed sends mask_id alongside target_id and weapon_id',
    /POST\('armed',\s*\{\s*target_id:\s*target\.id\s*\?\?\s*target\.character_id,\s*weapon_id:\s*weapon\.id,\s*mask_id:\s*mask\.id\s*\}\)/.test(src));
  check('wiring: runRobbery checks findRobMaskList and pickRobMask before posting',
    /const maskFound = findRobMaskList\(p\)/.test(src) && /const mask = pickRobMask\(maskFound\.list\)/.test(src));
  check('wiring: logs payload fields when mask list is missing',
    /no mask list in reply \(fields: \$\{keys\}\)/.test(src));
  check('wiring: waits 15s when no mask is owned',
    /No mask owned — retry in 15s/.test(src));
}

process.exit(ok ? 0 : 1);
