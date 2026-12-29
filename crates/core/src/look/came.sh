# Since version 9.8 the part of sshd that deals with one visitor signs its lines as sshd-session.
SSHD="-t sshd -t sshd-session -t sshd-auth"
# came LINES: who came in, from what sshd and login wrote into the journal, the newest first: "in out user address how". Systems made for the time
# after 2038 keep no wtmp and have no last. Out is "now" for who is still here, and "-" when nobody saw them leave.
came() {
  $T journalctl -q --no-pager -o short-unix -r $SSHD -t login 2>/dev/null |
    grep -E '\]: (Accepted |pam_unix\(login:session\): session opened |pam_unix\((sshd|login):session\): session closed )' | head -n "$1" | awk '
    function here(id,  f, x, ok) { f = "/proc/" id "/stat"; ok = (getline x < f) == 1; close(f); return ok && x ~ /\((sshd|sshd-session|login)\)/ }
    { at = int($1); id = $3; sub(/^[^[]*\[/, "", id); sub(/\].*/, "", id) }
    $6 == "closed" { gone[id] = at; next }
    $4 == "Accepted" { user = $7; from = $9; how = $5 }
    $4 != "Accepted" { user = $9; sub(/\(.*/, "", user); from = "-"; how = "console" }
    { print at, (id in gone ? gone[id] : here(id) ? "now" : "-"), user, from, how; delete gone[id] }'
}
