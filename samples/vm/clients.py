"""Vai may khach gia trong mang 10.20.0.0/24 de may mau co ket noi that. Chay trong network namespace: clients.py <vai>"""
import os, random, socket, ssl, sys, threading, time
VM = "10.20.0.11"; role = sys.argv[1]
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
def https():
    while True:
        try:
            s = ctx.wrap_socket(socket.create_connection((VM, 443), 10))
            for _ in range(random.randint(20, 60)):
                p = random.choice(["/", "/api/products?page=%d" % random.randint(1, 90), "/api/cart", "/assets/app.css", "/api/report/daily"])
                s.sendall(f"GET {p} HTTP/1.1\r\nHost: shop.example\r\nUser-Agent: shop-app/5.1\r\n\r\n".encode()); s.recv(65536); time.sleep(random.uniform(.4, 1.6))
            s.close()
        except OSError: time.sleep(2)
def hold(port, first=b""):
    while True:
        try:
            s = socket.create_connection((VM, port), 10); s.sendall(first)
            while s.recv(4096) and not time.sleep(1): s.sendall(first)
        except OSError: time.sleep(3)
def sink():
    l = socket.create_server(("0.0.0.0", 9000))
    while True:
        c, _ = l.accept(); threading.Thread(target=lambda c=c: [None for _ in iter(lambda: c.recv(65536), b"")], daemon=True).start()
def guess():
    while True:
        for u in ("admin", "oracle", "test", "postgres", "root"):
            os.system(f"ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o ConnectTimeout=8 {u}@{VM} true 2>/dev/null"); time.sleep(20)
jobs = {"lb01": [https] * 9, "office-gw": [lambda: hold(6379, b"PING\r\n")] * 2 + [https], "storage01": [sink], "db-replica": [lambda: hold(5432)] * 1, "stranger": [guess]}[role]
for j in jobs: threading.Thread(target=j, daemon=True).start()
while True: time.sleep(60)
