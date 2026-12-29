"""Ghi log nginx vai ngay gan day vao he thong file mau."""
import datetime, gzip, os, random, sys
R = sys.argv[1]; random.seed(11); now = datetime.datetime.now()
paths = ["/", "/api/products?page=%d", "/api/cart", "/api/orders/%d", "/assets/app.css", "/api/report/daily", "/san-pham/SP%d", "/wp-login.php"]
agents = ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1", "kube-probe/1.30", "python-requests/2.32"]
def line(t):
    p = random.choice(paths); p = p % random.randint(1, 4000) if "%d" in p else p
    code = 404 if "wp-" in p else 500 if "report" in p and random.random() < .4 else 200
    return f'{random.choice(["10.20.0.5", "10.20.0.5", "10.20.0.30", "203.0.113.%d" % random.randint(1, 250)])} - - [{t:%d/%b/%Y:%H:%M:%S} +0000] "GET {p} HTTP/1.1" {code} {random.randint(200, 30000)} "-" "{random.choice(agents)}"\n'
def day(d, n): return "".join(line(d + datetime.timedelta(seconds=86400 * i / n)) for i in range(n))
base = f"{R}/var/log/nginx/shop.access.log"; midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
open(base, "w").write(day(midnight - datetime.timedelta(days=1), 60000)); open(base + ".1", "w").write(day(midnight - datetime.timedelta(days=2), 90000))
for i in range(2, 8):
    with gzip.open(f"{base}.{i}.gz", "wt") as f: f.write(day(midnight - datetime.timedelta(days=i + 1), 4000))
    t = (midnight - datetime.timedelta(days=i)).timestamp(); os.utime(f"{base}.{i}.gz", (t, t))
with open(f"{R}/var/log/nginx/shop.error.log", "w") as f:
    for i in range(700):
        t = midnight - datetime.timedelta(hours=24) + datetime.timedelta(seconds=i * 118)
        f.write(f'{t:%Y/%m/%d %H:%M:%S} [error] 812#812: *{4000 + i * 13} upstream prematurely closed connection while reading response header from upstream, client: 10.20.0.5, server: shop.example, request: "GET /api/report/daily HTTP/1.1", upstream: "http://127.0.0.1:8080/api/report/daily"\n')
with open(f"{R}/var/log/shop/export.log", "w") as f:
    for i in range(1500):
        t = now - datetime.timedelta(minutes=(1500 - i) * 7)
        f.write(f"{t:%Y-%m-%d %H:%M:%S} {'WARN  ket noi storage01 cham, thu lai' if i % 41 == 0 else 'INFO  day %d dong len storage01' % random.randint(50, 200)}\n")
