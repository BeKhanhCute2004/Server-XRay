"""Doc log container qua docker.sock roi gui di."""
import http.client, socket, time
class U(http.client.HTTPConnection):
    def connect(self): self.sock = socket.socket(socket.AF_UNIX); self.sock.connect("/var/run/docker.sock")
while True:
    try:
        c = U("d"); c.request("GET", "/containers/json"); n = c.getresponse().read().count(b'"Id"'); print(f"shipper: theo doi {n} container", flush=True)
    except OSError as e: print("shipper: loi", e, flush=True)
    time.sleep(30)
