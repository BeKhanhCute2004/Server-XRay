"""Mot dich vu HTTP nho dung chung cho shop-api va shop-web."""
import http.server, json, os, random, sys, threading, time, urllib.request
NAME, PORT = os.environ.get("APP_NAME", "app"), int(os.environ.get("PORT", "8080"))
HELD = bytearray(os.urandom(1024) * 1024 * int(os.environ.get("CACHE_MB", "24")))
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def do_GET(self):
        t = time.time()
        while time.time() - t < 0.004: hash(random.random())
        if self.path == "/health": body = b'{"ok":true}'
        else: body = json.dumps({"app": NAME, "path": self.path, "items": [random.randint(1, 48210) for _ in range(24)]}).encode()
        code = 500 if self.path.startswith("/api/report") and random.random() < 0.2 else 200
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
        if code == 500: print(f"{NAME} ERROR report: relation \"daily_totals\" does not exist", file=sys.stderr, flush=True)
    def log_message(self, f, *a): print(f"{NAME} {self.address_string()} {f % a}", flush=True)
s = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), H)
if hasattr(os, "fork"):
    for _ in range(int(os.environ.get("WORKERS", "1")) - 1):
        if os.fork() == 0: break
print(f"{NAME} nghe o port {PORT}", flush=True); s.serve_forever()
