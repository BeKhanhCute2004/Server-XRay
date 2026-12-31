# Programs that really call each other. PORT listens and picks up; PORT:deaf listens for one caller and never picks up;
# HOST:PORT:N makes N calls and holds on, again and again when nobody answers.
import socket, sys, threading, time
held = []
def serve(port, deaf):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("0.0.0.0", port)); s.listen(1 if deaf else 64); held.append(s)
    while not deaf: held.append(s.accept()[0])
def call(host, port):
    while True:
        s = socket.socket(); s.settimeout(60)
        try: s.connect((host, port)); s.settimeout(None); s.recv(1)
        except OSError: s.close(); time.sleep(1)
def go(f, *a):
    t = threading.Thread(target=f, args=a); t.daemon = True; t.start()
for a in sys.argv[1:]:
    f = a.split(":")
    if len(f) < 3: go(serve, int(f[0]), len(f) == 2)
time.sleep(2)
for a in sys.argv[1:]:
    f = a.split(":")
    if len(f) == 3: [go(call, f[0], int(f[1])) for _ in range(int(f[2]))]
time.sleep(600)
