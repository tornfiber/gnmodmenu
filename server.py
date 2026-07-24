#!/usr/bin/env python3
"""
Static file server + reverse proxy for Gangster Nation offline archive.

- Serves static files from the project root
- Proxies /gn-api/* → https://www.gangsternation.net/api/*
- Proxies /gn-ws   → wss://www.gangsternation.net/ws  (WebSocket)
- Serves a patched JS bundle that rewrites hardcoded URLs to use the proxy
- Redirects / → /app/
"""

import asyncio
import mimetypes
import os
import pathlib
import aiohttp
from aiohttp import web

PORT = 5000
ROOT = pathlib.Path(__file__).parent
GN_API = "https://www.gangsternation.net/api"
GN_WS  = "wss://www.gangsternation.net/ws"
JS_PATH = ROOT / "resources/www.gangsternation.net/app/assets/index-BMFH_Cjp.js"

# --- Patch the JS bundle once at startup ---
print("Patching JS bundle...")
_js_raw = JS_PATH.read_text(encoding="utf-8")
_js_patched = _js_raw
# Order matters: replace more-specific strings first
_js_patched = _js_patched.replace(
    '"https://www.gangsternation.net/api"', '"/gn-api"'
)
_js_patched = _js_patched.replace(
    '"wss://www.gangsternation.net/ws"',
    '(location.protocol==="https:"?"wss":"ws")+"://"+location.host+"/gn-ws"'
)
_js_patched = _js_patched.replace(
    '"https://www.gangsternation.net"', '""'
)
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


async def handle_static(request):
    rel = request.match_info["path"]
    filepath = ROOT / rel
    if filepath.is_dir():
        filepath = filepath / "index.html"
    if not filepath.exists():
        raise web.HTTPNotFound()
    mime, _ = mimetypes.guess_type(str(filepath))
    return web.FileResponse(filepath, headers={
        "Cache-Control": "no-cache",
        "Content-Type": mime or "application/octet-stream",
    })


async def handle_api_proxy(request):
    """Forward /gn-api/* → https://www.gangsternation.net/api/*"""
    sub = request.match_info.get("sub", "")
    target = f"{GN_API}/{sub}" if sub else GN_API
    if request.query_string:
        target += "?" + request.query_string

    # Forward all headers except Host
    headers = {k: v for k, v in request.headers.items()
               if k.lower() not in ("host", "content-length")}
    headers["Origin"] = "https://www.gangsternation.net"
    headers["Referer"] = "https://www.gangsternation.net/"

    body = await request.read()

    async with aiohttp.ClientSession() as session:
        async with session.request(
            method=request.method,
            url=target,
            headers=headers,
            data=body or None,
            allow_redirects=False,
            ssl=True,
        ) as resp:
            resp_body = await resp.read()
            resp_headers = {
                k: v for k, v in resp.headers.items()
                if k.lower() not in (
                    "content-encoding", "transfer-encoding",
                    "content-length", "connection",
                    "access-control-allow-origin",
                    "access-control-allow-credentials",
                )
            }
            resp_headers["Access-Control-Allow-Origin"] = "*"
            return web.Response(
                status=resp.status,
                body=resp_body,
                headers=resp_headers,
            )


# --- Cross-device sync relay ---

_sync_clients: set = set()

async def handle_sync_ws(request):
    """Broadcast relay: each message from one client is forwarded to all others."""
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    _sync_clients.add(ws)
    ip = request.headers.get("X-Forwarded-For", request.remote)
    print(f"[sync] connected:    {ip}  ({len(_sync_clients)} total)", flush=True)
    try:
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT:
                for peer in list(_sync_clients):
                    if peer is not ws and not peer.closed:
                        await peer.send_str(msg.data)
            elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                break
    finally:
        _sync_clients.discard(ws)
        print(f"[sync] disconnected: {ip}  ({len(_sync_clients)} total)", flush=True)
    return ws


async def handle_ws_proxy(request):
    """Bidirectional WebSocket proxy: /gn-ws → wss://www.gangsternation.net/ws"""
    ws_client = web.WebSocketResponse()
    await ws_client.prepare(request)

    headers = {
        "Origin": "https://www.gangsternation.net",
    }
    # Forward cookies so the game can authenticate
    if "Cookie" in request.headers:
        headers["Cookie"] = request.headers["Cookie"]

    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(GN_WS, headers=headers, ssl=True) as ws_server:

            async def client_to_server():
                async for msg in ws_client:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        await ws_server.send_str(msg.data)
                    elif msg.type == aiohttp.WSMsgType.BINARY:
                        await ws_server.send_bytes(msg.data)
                    elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                        break

            async def server_to_client():
                async for msg in ws_server:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        await ws_client.send_str(msg.data)
                    elif msg.type == aiohttp.WSMsgType.BINARY:
                        await ws_client.send_bytes(msg.data)
                    elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                        break

            await asyncio.gather(client_to_server(), server_to_client())

    return ws_client


# --- App setup ---

app = web.Application()
app.router.add_get("/", handle_root)
app.router.add_get("/sync-ws", handle_sync_ws)
app.router.add_get("/gn-ws", handle_ws_proxy)
app.router.add_route("*", "/gn-api", handle_api_proxy)
app.router.add_route("*", r"/gn-api/{sub:.+}", handle_api_proxy)
# Serve the patched JS instead of the original
app.router.add_get(
    "/resources/www.gangsternation.net/app/assets/index-BMFH_Cjp.js",
    handle_patched_js,
)
app.router.add_get(r"/{path:.+}", handle_static)

if __name__ == "__main__":
    print(f"Serving on http://0.0.0.0:{PORT}")
    web.run_app(app, host="0.0.0.0", port=PORT, print=None)
