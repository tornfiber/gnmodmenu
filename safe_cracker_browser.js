/**
 * Gangster Nation — Mod Menu
 *
 * Usage:
 *   1. Log in at https://www.gangsternation.net
 *   2. Open DevTools console (F12 → Console)
 *   3. Paste this entire script and press Enter
 *   4. Call GN.menu() to see available commands
 */
const GN = (() => {
  const API = "https://www.gangsternation.net/api";
  const key = localStorage.getItem("gn-session-key");
  const cid = localStorage.getItem("gn-cid");

  if (!key) {
    console.error("❌ Not logged in — no gn-session-key in localStorage.");
    return null;
  }

  // ── HTTP helpers ─────────────────────────────────────────────────────────

  function buildHeaders(withBody = false) {
    const h = {
      "Accept": "application/json",
      "Cache-Control": "no-cache",
      "Authorization": `Bearer ${key}`,
      "GN-Version": "2",
      "GN-Interface": "desktop",
      "GN-Platform": "website",
    };
    if (cid) h["GN-CID"] = cid;
    if (withBody) h["Content-Type"] = "application/json;charset=UTF-8";
    return h;
  }

  async function get(path) {
    const r = await fetch(`${API}/${path}`, { headers: buildHeaders() });
    return r.json();
  }

  async function post(path, data) {
    const r = await fetch(`${API}/${path}`, {
      method: "POST",
      headers: buildHeaders(true),
      body: JSON.stringify(data),
    });
    return r.json();
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  // Parses "You must wait before performing this action (N seconds)." → N
  function parseWait(msg = "") {
    const m = msg.match(/(\d+)\s*second/);
    return m ? parseInt(m[1], 10) : null;
  }

  // ── Feature: Safe Cracker ────────────────────────────────────────────────

  async function crackSafes() {
    console.log("🔐 Safe Cracker started. Call GN.stop() to halt.");

    while (!GN._stop) {
      // Load safe
      console.log("Fetching safe info…");
      const initData = await get("safe");
      if (initData.type === "error") {
        console.error("❌", initData.context?.message);
        return;
      }

      let p = initData.payload;
      let safeId = p.safe_id;
      let lo = p.range?.[0] ?? 1000;
      let hi = p.range?.[1] ?? 9999;

      // Seed range from recent attempts
      for (const a of (p.last_attempts || [])) {
        const g = Number(a.guess);
        if (a.clue === "up"   && g + 1 > lo) lo = g + 1;
        if (a.clue === "down" && g - 1 < hi) hi = g - 1;
      }

      console.log(`Safe #${safeId} | Holding $${p.holding?.toLocaleString()} | Range ${lo}–${hi}`);

      let attempts = 0;
      let cracked = false;

      while (lo <= hi && !GN._stop) {
        const guess = Math.floor((lo + hi) / 2);
        attempts++;
        console.log(`[${attempts}] Guessing ${guess}…`);

        const res = await post("safe", { safe_id: safeId, guess: String(guess) });

        if (res.type === "error") {
          const code = res.context?.code;
          const msg  = res.context?.message ?? "";

          if (code === "safe_cracked") {
            console.warn("💀 Someone else cracked it! Moving to next safe…");
            cracked = true;
            break;
          }

          const wait = parseWait(msg);
          if (wait) {
            console.warn(`⏳ Rate limited — waiting ${wait}s…`);
            await sleep(wait * 1000);
            attempts--;
            continue; // retry same guess
          }

          console.error("❌", msg);
          return;
        }

        const attempt  = res.payload?.attempt ?? {};
        const newRange = res.payload?.range;
        if (newRange) { lo = newRange[0]; hi = newRange[1]; }

        if (attempt.success) {
          console.log(`\n🏆 CRACKED in ${attempts} guess(es)! Code: ${guess} | Winnings: $${attempt.holding?.toLocaleString() ?? "?"}\n`);
          cracked = true;
          break;
        }

        const clue = attempt.clue;
        if      (clue === "up")   { lo = guess + 1; console.log(`  ↑ higher  (range ${lo}–${hi})`); }
        else if (clue === "down") { hi = guess - 1; console.log(`  ↓ lower   (range ${lo}–${hi})`); }
        else { console.warn(`  ? unknown clue: ${clue}`); break; }

        await sleep(400);
      }

      if (GN._stop) break;
      if (!cracked) console.warn("Search space exhausted without cracking — refreshing safe…");

      await sleep(1000);
    }

    console.log("🛑 Safe Cracker stopped.");
  }

  // ── Feature: Horse Racing Auto-Bet ───────────────────────────────────────

  async function autoBetHorses() {
    console.log("🐎 Horse Auto-Bet started. Call GN.stop() to halt.");
    console.log("   Strategy: 3-horse races only → max bet on the 2 highest-odds horses.");

    const betAsset = "money";
    const checked  = new Set(); // race IDs already processed

    while (!GN._stop) {
      // Fetch race list
      const listData = await get("horseracing");
      if (listData.type === "error") {
        console.error("❌", listData.context?.message);
        return;
      }

      const races = listData.payload?.races?.items ?? [];
      const targets = races.filter(r =>
        r.state === "scheduled" && r.horse_count === 3 && !checked.has(r.id)
      );

      if (targets.length === 0) {
        console.log("No new 3-horse scheduled races. Checking again in 30s…");
        await sleep(30_000);
        continue;
      }

      for (const race of targets) {
        if (GN._stop) break;
        checked.add(race.id);

        console.log(`\nRace #${race.id} — ${race.horse_count} horses, starts ${new Date(race.starts_at).toLocaleTimeString()}`);

        // Load full race details
        const detail = await get(`horseracing/${race.id}`);
        if (detail.type === "error") {
          console.warn(`  ⚠ Could not load race #${race.id}:`, detail.context?.message);
          continue;
        }

        const raceData    = detail.payload?.race;
        const betAmounts  = detail.payload?.bet_amounts?.[betAsset] ?? [];
        const currentBets = detail.payload?.current_bets ?? {};
        const maxBet      = betAmounts[betAmounts.length - 1];

        if (!raceData || !maxBet) {
          console.warn(`  ⚠ Missing race data or bet amounts for race #${race.id}`);
          continue;
        }

        if (raceData.state !== "scheduled") {
          console.log(`  Race #${race.id} is no longer scheduled (${raceData.state}), skipping.`);
          continue;
        }

        // Sort horses by odds_decimal descending → pick top 2
        const horses = [...raceData.horses].sort((a, b) => b.odds_decimal - a.odds_decimal);
        const picks  = horses.slice(0, 2);

        console.log(`  Horses by odds (desc):`);
        for (const h of raceData.horses) {
          const tag = picks.includes(h) ? "✓ BET" : "  skip";
          console.log(`    [${tag}] #${h.number} ${h.name.padEnd(20)} odds ${h.odds_decimal}x`);
        }
        console.log(`  Max bet: $${maxBet.toLocaleString()}`);

        for (const horse of picks) {
          if (GN._stop) break;

          // Skip if already bet on this horse
          if (currentBets[horse.number]) {
            console.log(`  Already bet on #${horse.number} ${horse.name}, skipping.`);
            continue;
          }

          console.log(`  Betting $${maxBet.toLocaleString()} on #${horse.number} ${horse.name} (${horse.odds_decimal}x)…`);
          const res = await post(`horseracing/${race.id}/bet`, {
            asset: betAsset,
            amount: maxBet,
            horse_number: horse.number,
          });

          if (res.success) {
            console.log(`  ✅ Bet placed on ${horse.name}!`);
          } else {
            const msg  = res.error?.message ?? res.context?.message ?? "Unknown error";
            const wait = parseWait(msg);
            if (wait) {
              console.warn(`  ⏳ Rate limited — waiting ${wait}s then retrying…`);
              await sleep(wait * 1000);
              // Retry this horse
              const retry = await post(`horseracing/${race.id}/bet`, {
                asset: betAsset,
                amount: maxBet,
                horse_number: horse.number,
              });
              if (retry.success) console.log(`  ✅ Bet placed on ${horse.name} (after retry)!`);
              else console.warn(`  ❌ Failed after retry: ${retry.error?.message ?? retry.context?.message}`);
            } else {
              console.warn(`  ❌ ${msg}`);
            }
          }

          await sleep(600);
        }
      }

      // Poll every 30 s for new races
      if (!GN._stop) {
        await sleep(30_000);
      }
    }

    console.log("🛑 Horse Auto-Bet stopped.");
  }

  // ── Control ──────────────────────────────────────────────────────────────

  let _activeTask = null;

  function stop() {
    GN._stop = true;
    console.log("⏹ Stop signal sent — current action will finish then halt.");
  }

  function start(feature) {
    GN._stop = false;
    if (feature === "safe")   _activeTask = crackSafes();
    else if (feature === "horses") _activeTask = autoBetHorses();
    else console.warn("Unknown feature. See GN.menu()");
  }

  function menu() {
    console.log(`
╔══════════════════════════════════════╗
║       Gangster Nation Mod Menu       ║
╠══════════════════════════════════════╣
║  GN.start("safe")                   ║
║    Binary-search safe cracker.       ║
║    Cracks continuously until stopped.║
║                                      ║
║  GN.start("horses")                 ║
║    Auto-bet on 3-horse races.        ║
║    Bets max on top-2 odds horses.    ║
║                                      ║
║  GN.stop()                          ║
║    Stop whatever is running.         ║
╚══════════════════════════════════════╝`);
  }

  console.log("✅ GN Mod Menu loaded. Call GN.menu() to see commands.");
  return { menu, start, stop, _stop: false };
})();
