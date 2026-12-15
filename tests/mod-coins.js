// Auto-buy mods: reading the Mod Coin store reply, choosing what to buy, and the wiring into the panel.
// Runs the real functions from gn-mod-menu.user.js. The store reply below is a trimmed copy of a real one.
const fs = require('fs');
const path = require('path');
let ok = true;
const check = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!c) ok = false; };

const src = fs.readFileSync(path.join(__dirname, '..', 'gn-mod-menu.user.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// <mods-pure>'), b = src.indexOf('// </mods-pure>');
if (a < 0 || b < a) { console.log('FAIL pure block not found'); process.exit(1); }
const { modsNum, modsParseStore, modsChosen, modsRound, modsPlan } =
  new Function(src.slice(a, b) + '\n;return { modsNum, modsParseStore, modsChosen, modsRound, modsPlan };')();

const prod = (title, cost, owned, extra = {}) => ({ id: title.toLowerCase().replace(/ /g, '_') + '-item:mod_coin', hash: 'h_' + title, title,
  cost_string: cost + ' Mod Coins', owned_count: owned, wait_until: null, locked_message: null, is_affordable: true, daily_limit: null, daily_limit_used: 1, ...extra });
const store = {
  detail: '3,599',
  products: [prod('Body Kit', '40', 3), prod('Vanity Plates', '10', 17), prod('Racing Decals', '20', 18), prod('Turbocharger', '35', 17),
    prod('Exhaust Flamethrower', '1,000', 4, { daily_limit_used: 0 }), prod('Ceramic Brakes', '25', 13), prod('ECU Chip', '35', 29)],
};

// ---- reading the numbers ----
check('"3,599" -> 3599', modsNum('3,599') === 3599);
check('"40 Mod Coins" -> 40', modsNum('40 Mod Coins') === 40);
check('"1,000 Mod Coins" -> 1000', modsNum('1,000 Mod Coins') === 1000);
check('junk / empty -> null', modsNum('') === null && modsNum(null) === null && modsNum('free') === null);

// ---- parsing the store reply ----
{
  const p = modsParseStore(store);
  check('parses balance and every product except the never-buy ones', p.coins === 3599 && p.items.length === 6, `${p.coins} coins, ${p.items.length} items`);
  check('cost and owned come through', p.items.find(i => i.title === 'Turbocharger').cost === 35 && p.items.find(i => i.title === 'ECU Chip').owned === 29);
  check('the Exhaust Flamethrower is never in the list, so it is never bought', !p.items.some(i => /exhaust/i.test(i.title)) && !modsParseStore({ detail: '99999', products: [prod('Exhaust Flamethrower', '1,000', 0), prod('Exhaust Sports', '30', 0)] }).items.some(i => /flamethrower/i.test(i.title)));
  check('a similar name is not caught by mistake (Sports Exhaust stays)', modsParseStore({ detail: '99', products: [{ id: 'sports_exhaust-item:mod_coin', hash: 'h', title: 'Sports Exhaust', cost_string: '30 Mod Coins' }] }).items.length === 1);
  check('id and hash are kept as sent (they go back in the buy call)', p.items[0].id === 'body_kit-item:mod_coin' && p.items[0].hash === 'h_Body Kit');
  check('nothing is blocked in a normal store', p.items.every(i => !i.blocked));
  const blocked = modsParseStore({ detail: '100', products: [prod('A', '10', 0, { locked_message: 'Level 20 required' }), prod('B', '10', 0, { wait_until: 1234 }),
    prod('C', '10', 0, { is_affordable: false }), prod('D', '10', 0, { daily_limit: 2, daily_limit_used: 2 }), prod('E', '10', 0, { daily_limit: 2, daily_limit_used: 1 })] });
  check('locked, cooling down, unaffordable and daily-limit-reached mods are blocked; a daily limit not yet reached is not', blocked.items.map(i => i.blocked).join() === 'true,true,true,true,false');
  check('a product without a hash, id or price is skipped', modsParseStore({ detail: '5', products: [{ id: 'x', title: 'x', cost_string: '5 Mod Coins' }, { hash: 'h', title: 'y', cost_string: '5 Mod Coins' }, { id: 'z', hash: 'h', cost_string: 'free' }] }).items.length === 0);
  check('no products -> an error, not a crash', !!modsParseStore({}).error && !!modsParseStore(null).error && !!modsParseStore([]).error);
  check('no balance -> an error (never buy blind)', !!modsParseStore({ products: [] }).error);
}

// ---- which mods (the ticked boxes) ----
check('nothing ticked in the Mod Coin store = every mod', modsChosen('turbocharger-item:mod_coin', new Set(), true) && modsChosen('x', undefined, true));
check('something ticked = only those', modsChosen('turbocharger-item:mod_coin', new Set(['turbocharger-item:mod_coin']), true) && !modsChosen('spoiler-item:mod_coin', new Set(['turbocharger-item:mod_coin']), true));
check('nothing ticked in the other stores = nothing', !modsChosen('respect_refill-item:hustle_coin', new Set(), false) && !modsChosen('x', undefined, false));
check('ticking works the same in those stores', modsChosen('respect_refill-item:hustle_coin', new Set(['respect_refill-item:hustle_coin']), false));

// ---- one pass ----
{
  const items = modsParseStore(store).items;
  const r = modsRound(items, 3599, 0, 0);
  check('one pass buys one of every mod that fits, cheapest first', r.buy.map(i => i.title).join() === 'Vanity Plates,Racing Decals,Ceramic Brakes,ECU Chip,Turbocharger,Body Kit', r.buy.map(i => i.title).join());
  check('the coins left are exact', r.left === 3599 - (10 + 20 + 25 + 35 + 35 + 40), String(r.left));
  const tight = modsRound(items, 60, 0, 0);
  check('only what fits is bought, and the total never goes over', tight.buy.map(i => i.title).join() === 'Vanity Plates,Racing Decals,Ceramic Brakes' && tight.left === 5, tight.buy.map(i => i.title).join() + ' left ' + tight.left);
  check('"keep coins" is never spent', modsRound(items, 100, 0, 70).buy.map(i => i.title).join() === 'Vanity Plates,Racing Decals' && modsRound(items, 100, 0, 70).left >= 70);
  const capped = modsRound(items, 3599, 17, 0).buy.map(i => i.title);
  check('cap 17: Vanity Plates (17), Racing Decals (18), Turbocharger (17), ECU Chip (29) are skipped', !capped.includes('Vanity Plates') && !capped.includes('Racing Decals') && !capped.includes('Turbocharger') && !capped.includes('ECU Chip') && capped.includes('Body Kit') && capped.includes('Ceramic Brakes') && capped.length === 2, capped.join());
  const withBlock = items.map(i => i.title === 'Body Kit' ? { ...i, blocked: true } : i);
  check('blocked mods are never bought', !modsRound(withBlock, 3599, 0, 0).buy.some(i => i.title === 'Body Kit'));
  check('no coins -> nothing to buy', modsRound(items, 0, 0, 0).buy.length === 0 && modsRound(items, 9, 0, 0).buy.length === 0);
  check('the input list is not changed', items[0].owned === 3 && items.length === 6);
}

// ---- the whole run (what preview shows) ----
{
  const items = modsParseStore(store).items;
  const p = modsPlan(items, 3599, 0, 0);
  check('the plan spends the coins fairly: every mod gets bought, not just the cheapest', p.counts.size === 6 && Math.max(...p.counts.values()) - Math.min(...p.counts.values()) <= 3, JSON.stringify([...p.counts]));
  check('spent + left = the balance', p.spent + p.left === 3599, `${p.spent} + ${p.left}`);
  check('it ends when the cheapest mod no longer fits (less than 10 left)', p.left < 10, String(p.left));
  const capped = modsPlan(items, 3599, 20, 0);
  check('own up to 20: no mod ends above 20, and mods already at 20 or more are never bought', [...capped.counts].every(([t, c]) => items.find(i => i.title === t).owned + c <= 20) && !capped.counts.has('ECU Chip'), JSON.stringify([...capped.counts]));
  const rich = modsPlan(items, 100000, 20, 0);
  check('own up to 20 with plenty of coins: every mod below 20 is topped up to exactly 20, the rest stay in the bank', [...rich.counts].every(([t, c]) => items.find(i => i.title === t).owned + c === 20) && rich.counts.size === 5 && rich.left > 0 && rich.spent + rich.left === 100000, JSON.stringify([...rich.counts]));
  const kept = modsPlan(items, 3599, 0, 1000);
  check('keep 1000: ends with at least 1000 left', kept.left >= 1000, String(kept.left));
  check('a pass that buys nothing ends the plan at once', modsPlan(items, 5, 0, 0).bought === 0);
  check('the plan cannot loop forever', modsPlan([{ id: 'a', hash: 'h', title: 'A', cost: 1, owned: 0, blocked: false }], 1e9, 0, 0).bought <= 500);
}

// ---- the other two stores (real replies, trimmed) ----
{
  const mk = (id, title, cost, extra = {}) => ({ id, hash: 'h_' + id, title, cost_string: cost, owned_count: null, wait_until: null, locked_message: null, is_affordable: true, daily_limit: null, daily_limit_used: 0, ...extra });
  const money = { detail: '$45,204', products: [
    mk('thanksgiving_gift', 'Thanksgiving Gift', null, { locked_message: 'Reached limit of 1 per player' }),
    mk('prison_bribe-money', '10 Prison Bribes', '$150,000', { owned_count: 101, wait_until: '2026-12-14T12:29:05+00:00', is_affordable: false, daily_limit_used: 1 }),
    mk('garage_crusher_limit', '2 Vehicle Crusher', '$500,000', { is_affordable: false }),
    mk('melee_pack', 'Melee Pack', '$75,000', { is_affordable: false }),
    mk('revolver-money', 'Revolver', '$100,000', { owned_count: 0, is_affordable: false }) ] };
  const hust = { detail: '267', products: [
    mk('xp_boost-item:hustle_coin', 'XP Boost', '1 Hustle Coin', { wait_until: '2026-12-14T16:52:30+00:00' }),
    mk('respect_refill-item:hustle_coin', 'Respect Refill', '5 Hustle Coins'),
    mk('scratch_card-item:hustle_coin', '10 Scratch Cards', '5 Hustle Coins', { owned_count: 0, wait_until: '2026-12-14T16:52:29+00:00' }),
    mk('bomb_technician-item:hustle_coin', '1h x Bomb Technician', '10 Hustle Coins'),
    mk('double_xp-item:hustle_coin', '1h x Double XP', '50 Hustle Coins', { wait_until: '2026-12-14T16:30:22+00:00' }),
    mk('half_crimes_timer-item:hustle_coin', '1h x Half Crimes Timer', '100 Hustle Coins', { wait_until: '2026-12-14T16:30:19+00:00' }) ] };
  const m = modsParseStore(money), h = modsParseStore(hust);
  check('money store: balance "$45,204" -> 45204, prices "$150,000" -> 150000', m.coins === 45204 && m.items.find(i => i.title === '10 Prison Bribes').cost === 150000);
  check('money store: a free gift (no price) is skipped', !m.items.some(i => i.title === 'Thanksgiving Gift'));
  check('money store: on cooldown / too expensive items are all blocked, so nothing would be bought', m.items.every(i => i.blocked) && modsRound(m.items, m.coins, 0, 0).buy.length === 0);
  check('hustle store: balance 267, "1 Hustle Coin" -> 1, "5 Hustle Coins" -> 5', h.coins === 267 && h.items.find(i => i.title === 'XP Boost').cost === 1 && h.items.find(i => i.title === 'Respect Refill').cost === 5);
  check('hustle store: items on cooldown (wait_until) are blocked, the rest are free to buy', h.items.filter(i => i.blocked).map(i => i.title).join() === 'XP Boost,10 Scratch Cards,1h x Double XP,1h x Half Crimes Timer');
  const pickedH = new Set(['respect_refill-item:hustle_coin', 'scratch_card-item:hustle_coin', 'xp_boost-item:hustle_coin']);
  const named = h.items.filter(i => modsChosen(i.id, pickedH, false));
  check('hustle store: ticking respect refill, scratch cards and xp boost, and buying once -> only Respect Refill (the others are on cooldown)', modsRound(named, h.coins, 0, 0).buy.map(i => i.title).join() === 'Respect Refill');
  check('nothing ticked in these stores matches nothing (blankMeansAll = false)', h.items.filter(i => modsChosen(i.id, new Set(), false)).length === 0);
  check('nothing ticked in the Mod Coin store still means every mod (the default)', modsChosen('spoiler-item:mod_coin', new Set()) === true && modsChosen('spoiler-item:mod_coin', new Set(), true) === true);
  const once1 = modsPlan(h.items.filter(i => modsChosen(i.id, new Set(['respect_refill-item:hustle_coin', 'bomb_technician-item:hustle_coin']), false)), h.coins, 0, 0, 1);
  check('one pass only: each named item at most once, never repeated', once1.bought === 2 && [...once1.counts.values()].every(c => c === 1) && once1.spent === 15, JSON.stringify([...once1.counts]));
  const many = modsPlan(h.items.filter(i => modsChosen(i.id, new Set(['respect_refill-item:hustle_coin']), false)), h.coins, 0, 0);
  check('without the one-pass limit the same item would be bought again and again (why the limit exists)', many.counts.get('Respect Refill') > 10);
  check('a store reply with a "money" balance cannot be mistaken for coins: parse never fails on the $ sign', modsNum('$45,204') === 45204);
}

// ---- wired into the panel ----
{
  const has = (re, what) => check('wiring: ' + what, re.test(src));
  has(/id="mods-tog"/, 'the on/off switch is in the panel');
  has(/id="mods-stat"/, 'the status label is in the panel');
  has(/id="mods-timer"/, 'the countdown label is in the panel');
  has(/id="mods-cap"[^>]*>|type="number"[^>]*id="mods-cap"/, 'the Own up to box exists');
  has(/id="mods-keep"/, 'the Keep coins box exists');
  has(/id="mods-preview"/, 'the preview button exists');
  has(/ssed: false, mods: false,|auct: false, mods: false,/, 'a stop flag for the module');
  has(/wire\(modsTog, modsStat, 'mods', runMods\)/, 'the switch starts runMods');
  has(/'auct', 'mods'\]\.map\(k => k \+ '-tog'\)/, 'the switch is remembered like the other modules');
  has(/_NO_AUTOSTART = \[[^\]]*'mods-tog'[^\]]*\]/, 'it never starts by itself after a reload (it spends currency)');
  has(/POST\('blackmarket', \{ store_id: storeId, deal_id: it\.id, hash: it\.hash \}\)/, 'it buys with the Black Market call: store_id, deal_id, hash');
  has(/GET\('blackmarket\/store\?id=' \+ storeId\)/, 'it reads the blackmarket store it is shopping in');
  has(/id: 'mod_coin'[\s\S]*id: 'hustle_coin'[\s\S]*id: 'money'/, 'the three stores: mod_coin, hustle_coin, money');
  const boxes = key => [...src.matchAll(/<input type="checkbox" id="(mods-pick-[^"]+)" data-mods-store="([^"]+)" data-pid="([^"]+)">/g)].filter(m => m[2] === key);
  check('wiring: a tick box for every mod (19), hustle item (12) and money item (10)', boxes('mod_coin').length === 19 && boxes('hustle_coin').length === 12 && boxes('money').length === 10, [boxes('mod_coin').length, boxes('hustle_coin').length, boxes('money').length].join('/'));
  check('wiring: every tick box has its own id (the saved settings are keyed by id)', new Set(['mod_coin', 'hustle_coin', 'money'].flatMap(k => boxes(k).map(m => m[1]))).size === 41);
  check('wiring: the product ids belong to their store', boxes('mod_coin').every(m => m[3].endsWith('-item:mod_coin')) && boxes('hustle_coin').every(m => m[3].endsWith('-item:hustle_coin')) && boxes('money').every(m => !m[3].includes(':')));
  check('wiring: the Exhaust Flamethrower has no tick box', !boxes('mod_coin').some(m => /exhaust_flamethrower/.test(m[3])));
  check('wiring: the all / none buttons exist for each list', ['mod_coin', 'hustle_coin', 'money'].every(k => src.includes('data-mods-set="' + k + ':all"') && src.includes('data-mods-set="' + k + ':none"')));
  check('wiring: every product from the real Hustle and Money store replies has a tick box', ['xp_boost-item:hustle_coin', 'respect_refill-item:hustle_coin', 'scratch_card-item:hustle_coin', 'double_xp-item:hustle_coin', 'half_crimes_timer-item:hustle_coin', 'prison_bribe-money', 'garage_crusher_limit', 'safe_assist-money', 'petrol_bomb-money', 'melee_pack', 'revolver-money', 'pistol-money', 'shotgun-money', 'submachine_gun-money', 'assault_rifle-money'].every(id => src.includes('data-pid="' + id + '"')));
  check('every id used in code exists in the markup', ['mods-tog', 'mods-stat', 'mods-timer', 'mods-cap', 'mods-keep', 'mods-preview'].every(id => src.includes('id="' + id + '"')));
}

process.exit(ok ? 0 : 1);
