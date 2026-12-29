"""Packs a recorded session into the sample inside the page: pack.py session.json out.json.gz [before.json diff.json]

Long texts are cut to 48 KB, logs from the front and other files from the back. before.json is an older scan
of the same server and diff.json what `xray diff --json` says about the two."""
import gzip
import json
import sys

LIMIT = 48 * 1024
read = lambda path: json.load(open(path, encoding="utf-8"))
session = read(sys.argv[1])
for detail in session["details"].values():
    for part in detail["parts"]:
        text = part.get("text")
        if text and len(text["body"]) > LIMIT:
            body = text["body"]
            text["body"] = body[-LIMIT:].split("\n", 1)[1] if text["lang"] == "log" else body[:LIMIT].rsplit("\n", 1)[0]
if len(sys.argv) > 3:
    session["before"] = {"snapshot": read(sys.argv[3]), "diff": read(sys.argv[4])}
raw = json.dumps(session, ensure_ascii=False, separators=(",", ":")).encode()
packed = gzip.compress(raw, 9, mtime=0)
open(sys.argv[2], "wb").write(packed)
print(f"{len(session['details'])} chỗ, {len(raw) // 1024} KB, nén còn {len(packed) // 1024} KB")
