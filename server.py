#!/usr/bin/env python3
"""
Static file server + reverse proxy for the Gangster Nation offline archive.

- Serves an allow-listed set of static files (app/, resources/, attached_assets/, the userscript)
- Proxies /gn-api/* → https://www.gangsternation.net/api/*
- Proxies /gn-ws   → wss://www.gangsternation.net/ws  (WebSocket)
- Serves a patched JS bundle that rewrites hardcoded URLs to use the proxy
- /sync-ws         → safe-range relay for the mod menu's cross-device sync

Environment variables:
  PORT         listen port (default 5000)
  HOST         bind address (default 0.0.0.0 — needed on Replit; use 127.0.0.1 locally)
  SYNC_TOKEN   if set, /sync-ws requires ?token=<SYNC_TOKEN>
"""

import asyncio
import json
import mimetypes
import os
import pathlib

import aiohttp
from aiohttp import web

PORT = int(os.environ.get("PORT", "5000"))
HOST = os.environ.get("HOST", "0.0.0.0")
SYNC_TOKEN = os.environ.get("SYNC_TOKEN", "")
ROOT = pathlib.Path(__file__).parent.resolve()
GN_API = "https://www.gangsternation.net/api"
GN_WS = "wss://www.gangsternation.net/ws"
JS_PATH = ROOT / "resources/www.gangsternation.net/app/assets/index-BMFH_Cjp.js"

# Only these are ever served. Everything else (server.py, .replit, uv.lock, …) is a 404.
ALLOWED_DIRS = {"app", "resources", "attached_assets"}
ALLOWED_FILES = {"bookmarklet.html", "safe_cracker_browser.js", "gn-mod-menu.user.js"}

# --- Patch the JS bundle once at startup ---
print("Patching JS bundle...")
_js_raw = JS_PATH.read_text(encoding="utf-8")
_js_patched = _js_raw
# Order matters: replace more-specific strings first
_js_patched = _js_patched.replace('"https://www.gangsternation.net/api"', '"/gn-api"')
_js_patched = _js_patched.replace(
    '"wss://www.gangsternation.net/ws"',
    '(location.protocol==="https:"?"wss":"ws")+"://"+location.host+"/gn-ws"',
)
_js_patched = _js_patched.replace('"https://www.gangsternation.net"', '""')
print("JS patched.")


# --- Route handlers ---

async def handle_root(request):
    raise web.HTTPFound("/app/")


async def handle_patched_js(request):
    return web.Response(
        text=_js_patched,
        content_type="application/javascript",
        headers={"Cache-Control": "no-cache"},
    )


def _safe_path(rel: str):
    """Resolve rel under ROOT; return None if it escapes ROOT or isn't allow-listed."""
    try:
        filepath = (ROOT / rel).resolve()
        parts = filepath.relative_to(ROOT).parts  # raises ValueError on traversal
    except (ValueError, OSError):
        return None
    if not parts:
        return None
    if parts[0] not in ALLOWED_DIRS and not (len(parts) == 1 and parts[0] in ALLOWED_FILES):
        return None
    return filepath


async def handle_static(request):
    filepath = _safe_path(request.match_info["path"])
    if filepath is None:
        raise web.HTTPNotFound()
    if filepath.is_dir():
        filepath = filepath / "index.html"
    if not filepath.is_file():
        raise web.HTTPNotFound()
    mime, _ = mimetypes.guess_type(str(filepath))
    return web.FileResponse(filepath, headers={
        "Cache-Control": "no-cache",
        "Content-Type": mime or "application/octet-stream",
    })


async def handle_api_proxy(request):
    """Forward /gn-api/* → https://www.gangsternation.net/api/* (same-origin only: no CORS headers)."""
    sub = request.match_info.get("sub", "")
    target = f"{GN_API}/{sub}" if sub else GN_API
    if request.query_string:
        target += "?" + request.query_string

    headers = {k: v for k, v in request.headers.items()
               if k.lower() not in ("host", "content-length")}
    headers["Origin"] = "https://www.gangsternation.net"
    headers["Referer"] = "https://www.gangsternation.net/"

    body = await request.read()
    session: aiohttp.ClientSession = request.app["http"]
    async with session.request(
        method=request.method, url=target, headers=headers,
        data=body or None, allow_redirects=False, ssl=True,
    ) as resp:
        resp_body = await resp.read()
        resp_headers = {
            k: v for k, v in resp.headers.items()
            if k.lower() not in (
                "content-encoding", "transfer-encoding", "content-length", "connection",
                "access-control-allow-origin", "access-control-allow-credentials",
            )
        }
        return web.Response(status=resp.status, body=resp_body, headers=resp_headers)


# --- Cross-device sync relay ---

_sync_clients: set = set()
MAX_SYNC_MSG = 512  # bytes; a safe_range message is ~80


def _valid_sync_msg(data: str) -> bool:
    try:
        m = json.loads(data)
        return (isinstance(m, dict) and m.get("type") == "safe_range"
                and isinstance(m.get("lo"), int) and isinstance(m.get("hi"), int)
                and 0 <= m["lo"] <= m["hi"] <= 9999)
    except (ValueError, TypeError):
        return False


async def handle_sync_ws(request):
    """Broadcast relay: each valid message from one client is forwarded to all others."""
    if SYNC_TOKEN and request.query.get("token") != SYNC_TOKEN:
        raise web.HTTPUnauthorized()
    ws = web.WebSocketResponse(max_msg_size=MAX_SYNC_MSG, heartbeat=30)
    await ws.prepare(request)
    _sync_clients.add(ws)
    print(f"[sync] connected    ({len(_sync_clients)} total)", flush=True)
    try:
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT and _valid_sync_msg(msg.data):
                peers = [p for p in list(_sync_clients) if p is not ws and not p.closed]
                await asyncio.gather(*(p.send_str(msg.data) for p in peers), return_exceptions=True)
            elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                break
    finally:
        _sync_clients.discard(ws)
        print(f"[sync] disconnected ({len(_sync_clients)} total)", flush=True)
    return ws


async def handle_ws_proxy(request):
    """Bidirectional WebSocket proxy: /gn-ws → wss://www.gangsternation.net/ws"""
    ws_client = web.WebSocketResponse()
    await ws_client.prepare(request)

    headers = {"Origin": "https://www.gangsternation.net"}
    if "Cookie" in request.headers:
        headers["Cookie"] = request.headers["Cookie"]

    session: aiohttp.ClientSession = request.app["http"]
    async with session.ws_connect(GN_WS, headers=headers, ssl=True) as ws_server:

        async def pump(src, dst):
            async for msg in src:
                if msg.type == aiohttp.WSMsgType.TEXT:
                    await dst.send_str(msg.data)
                elif msg.type == aiohttp.WSMsgType.BINARY:
                    await dst.send_bytes(msg.data)
                elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                    break

        tasks = [asyncio.ensure_future(pump(ws_client, ws_server)),
                 asyncio.ensure_future(pump(ws_server, ws_client))]
        _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()  # one side closed → drop the other instead of hanging

    return ws_client


# --- App setup ---

async def http_session_ctx(app):
    app["http"] = aiohttp.ClientSession()  # one shared session instead of one per request
    yield
    await app["http"].close()


app = web.Application()
app.cleanup_ctx.append(http_session_ctx)
app.router.add_get("/", handle_root)
app.router.add_get("/sync-ws", handle_sync_ws)
app.router.add_get("/gn-ws", handle_ws_proxy)
app.router.add_route("*", "/gn-api", handle_api_proxy)
app.router.add_route("*", r"/gn-api/{sub:.+}", handle_api_proxy)
app.router.add_get(
    "/resources/www.gangsternation.net/app/assets/index-BMFH_Cjp.js",
    handle_patched_js,
)
app.router.add_get(r"/{path:.+}", handle_static)

if __name__ == "__main__":
    print(f"Serving on http://{HOST}:{PORT}" + ("  (sync token required)" if SYNC_TOKEN else ""))
    web.run_app(app, host=HOST, port=PORT, print=None)
