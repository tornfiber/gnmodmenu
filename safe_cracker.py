#!/usr/bin/env python3
"""
Gangster Nation - Safe Cracker Console Script

How to get your credentials:
  1. Log in at https://www.gangsternation.net
  2. Open DevTools (F12) → Application → Local Storage
     → https://www.gangsternation.net
  3. Copy the value of 'gn-session-key'  (session key)
  4. Copy the value of 'gn-cid'          (client ID)
"""

import requests
import sys

API = "https://www.gangsternation.net/api"

# A single session keeps cookies alive across calls (required for POST /safe)
_session = requests.Session()


def headers(key, cid=None, include_content_type=False):
    h = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
        "Cache-Control": "no-cache",
        "GN-Version": "2",
        "GN-Interface": "desktop",
        "GN-Platform": "website",
        "Origin": "https://www.gangsternation.net",
        "Referer": "https://www.gangsternation.net/app/",
    }
    if cid:
        h["GN-CID"] = cid
    if include_content_type:
        h["Content-Type"] = "application/json;charset=UTF-8"
    return h


def get_safe(key, cid=None):
    r = _session.get(f"{API}/safe", headers=headers(key, cid=cid))
    r.raise_for_status()
    return r.json()


def submit_guess(key, safe_id, guess, cid=None):
    r = _session.post(
        f"{API}/safe",
        json={"safe_id": safe_id, "guess": str(guess)},
        headers=headers(key, cid=cid, include_content_type=True),
    )
    if not r.ok:
        raise requests.HTTPError(
            f"HTTP {r.status_code} — {r.text[:500]}", response=r
        )
    return r.json()


def print_attempts(attempts):
    if not attempts:
        return
    print("  Recent guesses:")
    for a in attempts:
        clue = a.get("clue", "")
        arrow = "↑ higher" if clue == "up" else ("↓ lower" if clue == "down" else f"? {clue}")
        print(f"    {a.get('guess')}  →  {arrow}")


def load_safe(key, cid=None):
    print("  Fetching safe info...", end=" ", flush=True)
    data = get_safe(key, cid=cid)

    if data.get("type") == "error":
        msg = data.get("context", {}).get("message", "Unknown error")
        print(f"\n  ✗ {msg}")
        return None

    p = data.get("payload", {})
    holding = p.get("holding", 0)
    safe_id = p.get("safe_id")
    rng = p.get("range")
    attempts = p.get("last_attempts", [])

    print("done.")
    print(f"  Safe ID : {safe_id}")
    print(f"  Holding : ${holding:,}")
    if rng:
        print(f"  Range   : {rng[0]} – {rng[1]}")
    print_attempts(attempts)
    return p


def main():
    print("=" * 45)
    print("   Gangster Nation — Safe Cracker")
    print("=" * 45)
    print()
    print("Get your credentials from DevTools → Application → Local Storage")
    print("  → gangsternation.net")
    print()

    try:
        key = input("Session key (gn-session-key): ").strip()
    except (KeyboardInterrupt, EOFError):
        sys.exit(0)

    if not key:
        print("No session key provided.")
        sys.exit(1)

    try:
        cid = input("Client ID    (gn-cid):          ").strip() or None
    except (KeyboardInterrupt, EOFError):
        sys.exit(0)

    print()
    state = load_safe(key, cid=cid)
    if not state:
        sys.exit(1)

    safe_id = state.get("safe_id")
    print()
    print("Enter 4-digit guesses. Ctrl+C to quit.")
    print()

    while True:
        try:
            guess = input("Guess: ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nBye!")
            break

        if not guess.isdigit() or len(guess) != 4:
            print("  ⚠  Enter exactly 4 digits (e.g. 4821).")
            continue

        try:
            result = submit_guess(key, safe_id, guess, cid=cid)
        except requests.RequestException as e:
            print(f"  ✗ Request failed: {e}")
            continue

        # ── Error from server ──────────────────────────────────────
        if result.get("type") == "error":
            code = result.get("context", {}).get("code", "")
            msg  = result.get("context", {}).get("message", "Unknown error")
            if code == "safe_cracked":
                print("  💀 Too late! Another gangster cracked it.")
                print()
                state = load_safe(key, cid=cid)
                if state:
                    safe_id = state.get("safe_id")
            else:
                print(f"  ✗ {msg}")
            continue

        # ── Success response ───────────────────────────────────────
        payload  = result.get("payload", {})
        attempt  = payload.get("attempt", {})
        new_range = payload.get("range")

        if attempt.get("success"):
            print(f"\n  🏆  CRACKED with {guess}!\n")
            print()
            state = load_safe(key, cid=cid)
            if state:
                safe_id = state.get("safe_id")
        else:
            clue = attempt.get("clue", "")
            if clue == "up":
                direction = "↑  HIGHER  — try a bigger number"
            elif clue == "down":
                direction = "↓  LOWER   — try a smaller number"
            else:
                direction = f"?  clue={clue!r}"

            print(f"  {direction}")
            if new_range:
                print(f"  Range: {new_range[0]} – {new_range[1]}")

        print()


if __name__ == "__main__":
    main()
