"""Packs a recorded session into the sample inside the page: pack.py session.json out.json.gz

Long texts are cut to 48 KB, logs from the front and other files from the back."""
import gzip
import json
import sys

LIMIT = 48 * 1024
session = json.load(open(sys.argv[1], encoding="utf-8"))
for detail in session["details"].values():
    for part in detail["parts"]:
        text = part.get("text")
        if text and len(text["body"]) > LIMIT:
            body = text["body"]
            text["body"] = body[-LIMIT:].split("\n", 1)[1] if text["lang"] == "log" else body[:LIMIT].rsplit("\n", 1)[0]
raw = json.dumps(session, ensure_ascii=False, separators=(",", ":")).encode()
packed = gzip.compress(raw, 9, mtime=0)
open(sys.argv[2], "wb").write(packed)
print(f"{len(session['details'])} chỗ, {len(raw) // 1024} KB, nén còn {len(packed) // 1024} KB")
