/**
 * Gangster Nation — Safe Cracker (browser console edition)
 *
 * Usage:
 *   1. Log in at https://www.gangsternation.net
 *   2. Open DevTools console (F12 → Console)
 *   3. Paste this entire script and press Enter
 *
 * Reads your session key and client ID straight from localStorage,
 * so no manual copy-paste needed.
 */
(async () => {
  const API = "https://www.gangsternation.net/api";

  const key = localStorage.getItem("gn-session-key");
  const cid = localStorage.getItem("gn-cid");

  if (!key) {
    console.error("❌ Not logged in — no gn-session-key found in localStorage.");
    return;
  }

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

  async function getSafe() {
    const r = await fetch(`${API}/safe`, { headers: buildHeaders() });
    return r.json();
  }

  async function submitGuess(safeId, guess) {
    const r = await fetch(`${API}/safe`, {
      method: "POST",
      headers: buildHeaders(true),
      body: JSON.stringify({ safe_id: safeId, guess: String(guess) }),
    });
    return r.json();
  }

  // ── Load current safe ────────────────────────────────────────────────────
  console.log("Fetching safe info…");
  const initData = await getSafe();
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
    if (a.clue === "up"   && g > lo) lo = g + 1;
    if (a.clue === "down" && g < hi) hi = g - 1;
  }

  console.log(`Safe ID : ${safeId}`);
  console.log(`Holding : $${p.holding?.toLocaleString()}`);
  console.log(`Range   : ${lo} – ${hi}`);
  console.log("Starting binary search…\n");

  // ── Binary search loop ───────────────────────────────────────────────────
  let attempts = 0;
  while (lo <= hi) {
    const guess = Math.floor((lo + hi) / 2);
    attempts++;
     console.log(`[${attempts}] Guessing ${guess}…`);

    const res = await submitGuess(safeId, guess);

    if (res.type === "error") {
      const code = res.context?.code;
      const msg  = res.context?.message ?? "";
      if (code === "safe_cracked") {
        console.warn("💀 Someone else cracked it! Loading next safe…");
        const nd = await getSafe();
        if (nd.type === "error") { console.error("❌", nd.context?.message); return; }
        p = nd.payload; safeId = p.safe_id;
        lo = p.range?.[0] ?? 1000; hi = p.range?.[1] ?? 9999;
        attempts = 0;
        console.log(`New safe ${safeId} | Range ${lo}–${hi}`);
        continue;
      }
      // Rate-limit: "You must wait before performing this action (N seconds)."
      const waitMatch = msg.match(/(\d+)\s*second/);
      if (waitMatch) {
        const secs = parseInt(waitMatch[1], 10);
        console.warn(`⏳ Rate limited — waiting ${secs}s then retrying…`);
        await new Promise(r => setTimeout(r, secs * 1000));
        attempts--; // don't count this as a used guess
        continue;   // retry the same guess
      }
      console.error("❌", msg);
      return;
    }

    const attempt   = res.payload?.attempt ?? {};
    const newRange  = res.payload?.range;
    if (newRange) { lo = newRange[0]; hi = newRange[1]; }

    if (attempt.success) {
      console.log(`\n🏆 CRACKED in ${attempts} guesses! Code: ${guess}`);
      console.log(`Winnings: $${attempt.holding?.toLocaleString() ?? "?"}`);
      console.log("Loading next safe…");
      const nd = await getSafe();
      if (nd.type === "error") { console.error("❌", nd.context?.message); return; }
      p = nd.payload; safeId = p.safe_id;
      lo = p.range?.[0] ?? 1000; hi = p.range?.[1] ?? 9999;
      attempts = 0;
      console.log(`New safe ${safeId} | Holding $${p.holding?.toLocaleString()} | Range ${lo}–${hi}`);
      console.log("Continuing…\n");
    } else {
      const clue = attempt.clue;
      if (clue === "up")   { lo = guess + 1; console.log(`↑ higher  (range now ${lo}–${hi})`); }
      else if (clue === "down") { hi = guess - 1; console.log(`↓ lower   (range now ${lo}–${hi})`); }
      else { console.log(`? clue=${clue}`); break; }
    }

    // Small delay to avoid hammering the API
    await new Promise(r => setTimeout(r, 400));
  }

  console.log("Done.");
})();
