# A share over the network in trouble, made inside a test container (needs --privileged):
#   python3 share.py TYPE SOURCE PLACE silent|gone|PERCENT
# silent: takes every question and never answers, like sshfs whose line is down. gone: the program behind it has ended.
# A number: an empty share that answers and is that full. It is taken away again when this program is stopped.
import ctypes, os, signal, struct, sys, time
kind, source, place, mode = sys.argv[1:]
fd, libc = os.open('/dev/fuse', os.O_RDWR), ctypes.CDLL(None, use_errno=True)
os.makedirs(place, exist_ok=True)
if libc.mount(source.encode(), place.encode(), kind.encode(), 0, b'fd=%d,rootmode=40000,user_id=0,group_id=0,allow_other' % fd):
    sys.exit('mount: ' + os.strerror(ctypes.get_errno()))


def say(who, body=b'', error=0):
    os.write(fd, struct.pack('<IiQ', 16 + len(body), -error, who) + body)


def serve():
    _, _, who = struct.unpack('<IIQ', os.read(fd, 1 << 17)[:16])  # the greeting of the kernel
    say(who, struct.pack('<IIIIHHIIHHI', 7, 31, 65536, 0, 12, 9, 65536, 1, 0, 0, 0) + bytes(28))
    if mode == 'gone':
        os.close(fd)
    while mode == 'gone':
        time.sleep(9)
    while True:
        _, what, who = struct.unpack('<IIQ', os.read(fd, 1 << 17)[:16])
        if mode == 'silent' or what in (2, 36, 42):  # forget, interrupt
            continue
        now, blocks = int(time.time()), 5 * 10**8
        folder = struct.pack('<QQQQQQIIIIIIIIII', 1, 4096, 8, now, now, now, 0, 0, 0, 0o40755, 2, 0, 0, 0, 4096, 0)
        free = blocks * (100 - int(mode)) // 100
        if what == 3:
            say(who, struct.pack('<QII', 1, 0, 0) + folder)
        elif what == 17:
            say(who, struct.pack('<QQQQQIIII', blocks, free, free, 10**7, 9 * 10**6, 4096, 255, 4096, 0) + bytes(24))
        elif what == 27:
            say(who, struct.pack('<QII', 1, 0, 0))
        elif what in (25, 28, 29, 34):
            say(who)
        else:
            say(who, error=2 if what == 1 else 38)


signal.signal(signal.SIGTERM, lambda *_: sys.exit())
try:
    serve()
finally:
    libc.umount2(place.encode(), 2)
    os.rmdir(place)
