"""Lap chi muc tim kiem. Co loi ro bo nho: moi vong giu lai mot khoi, toi luc bi kernel dung."""
import os, time
print("index: bat dau, doc 48210 san pham", flush=True)
kept = []
while True:
    kept.append(bytearray(os.urandom(4096) * 256 * 12))
    if len(kept) % 10 == 0: print(f"index: da nap {len(kept) * 12} MB", flush=True)
    time.sleep(1.5)
