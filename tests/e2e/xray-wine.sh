#!/bin/bash
# Runs the Windows build of xray under 64-bit Wine, so the other tests here can be run against it:
#   cargo build --profile quick --target x86_64-pc-windows-gnu -p xray
#   WINE=1 XRAY=tests/e2e/xray-wine.sh node tests/e2e/connect.mjs
# Its user folder is a link to the home folder of the test. Wine starts from a small environment, since a crowded one upsets it.
set -e
export WINEPREFIX=${WINEPREFIX:-/tmp/e2e/wine}; EXE=${XRAY_EXE:-target/x86_64-pc-windows-gnu/quick/xray.exe}; W=${WINE64:-/usr/lib/wine/wine64}
run() { exec env -i PATH=/usr/bin:/bin HOME="$WINEPREFIX" WINEPREFIX="$WINEPREFIX" WINEARCH=win64 WINELOADER="$W" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree=;mshtml=;winemenubuilder.exe=" LANG=C.UTF-8 "$@"; }
drive() { printf 'Z:%s' "${1//\//\\}"; }
U=$WINEPREFIX/drive_c/users/$(id -un)
if [ ! -e "$WINEPREFIX/drive_c/windows/system32/cmd.exe" ]; then mkdir -p "$WINEPREFIX"; (run "$W" wineboot -i >/dev/null 2>&1); fi
[ -L "$U" ] || mv "$U" "$U.first"
ln -sfn "$HOME" "$U"
run XRAY_DATA="$(drive "${XDG_DATA_HOME:-$HOME/data}/server-xray")" ${XRAY_SSH_CONFIG:+XRAY_SSH_CONFIG="$(drive "$XRAY_SSH_CONFIG")"} "$W" "$EXE" "$@"
