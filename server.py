#!/usr/bin/env python3
"""Simple static file server for the Gangster Nation offline archive."""
import http.server
import socketserver
import os

PORT = 5000
# Serve from the project root so relative paths in index.html work
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self.send_response(302)
            self.send_header("Location", "/app/")
            self.end_headers()
            return
        super().do_GET()

    def end_headers(self):
        # Allow iframe embedding and disable caching for dev
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        # Suppress noisy access logs; comment out to re-enable
        pass

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("0.0.0.0", PORT), Handler) as httpd:
    print(f"Serving on http://0.0.0.0:{PORT}")
    print(f"Open: http://0.0.0.0:{PORT}/app/")
    httpd.serve_forever()
