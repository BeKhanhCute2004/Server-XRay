"""Doc don hang tu Redis, ghi PostgreSQL, day file xuat len kho."""
import argparse, multiprocessing as mp, os, random, signal, socket, sys, time
import psycopg2, redis

def conf(path):
    # Du dung cho file worker.yaml: "khoa: gia tri" theo tung khoi
    out, block = {}, ""
    for line in open(path, encoding="utf-8"):
        if not line.strip() or line.lstrip().startswith("#"): continue
        key, _, value = line.partition(":")
        if not line.startswith(" "): block = key.strip()
        out[f"{block}.{key.strip()}" if line.startswith(" ") else block] = value.strip()
    return out

def work(n, c):
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    q = redis.Redis(host="127.0.0.1", port=6379)
    db = psycopg2.connect(host=c["database.host"], dbname=c["database.name"], user=c["database.user"], password=c["database.password"])
    db.autocommit = True
    held = [bytearray(os.urandom(1024) * 1024 * random.randint(30, 60))]
    store = []
    while True:
        try:
            if len(store) < 3: store.append(socket.create_connection(("10.20.0.40", 9000), 2))
            store[0].sendall(os.urandom(6000))
        except OSError: store.clear()
        with db.cursor() as cur:
            cur.execute("select count(*), sum(total) from orders where status = %s", (random.choice(["new", "paid", "shipped"]),))
        q.lpush("orders:done", n); q.ltrim("orders:done", 0, 500)
        end = time.time() + 0.05 * (n + 1)
        while time.time() < end: hash(random.random())
        time.sleep(0.25)

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("--config"); c = conf(a.parse_args().config)
    # Log cu bi xoa nhung tien trinh van giu, nen o dia khong lay lai duoc cho
    log = open("/data/logs/worker-trace.log", "ab") if os.path.isdir("/data/logs") else None
    for i in range(int(c.get("workers", "2"))): mp.Process(target=work, args=(i, c), name=f"worker-{i}").start()
    print("worker: san sang,", c["workers"], "tien trinh con", flush=True)
