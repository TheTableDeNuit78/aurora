#!/usr/bin/env bash
# The speed lock of the guide refresh (window 4, 12 Dec 2026, 4-17): epg-refresh-speed.mts in this copy's Electron as node
# (better-sqlite3 is built for Electron), judged on epg-refresh-ceilings-f4.json (the re-import of a guide whose every programme
# is already held, over a witness timed beside it, round by round, as the import lock). No window, no Aurora.exe, no network: a
# synthetic guide on database files in the temporary folder, removed after each round. Refuses while Hugo plays (hugo-joue.sh)
# and says so when he started meanwhile. One heavy command at a time.
# Usage: bash tools/aurora-speed/epg-refresh-speed.sh [out dir] [rounds] [--avant]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-epg-refresh/ by default. EPG_REFRESH_CEILINGS=<file> judges on another
#   ceilings file; EPG_REFRESH_CEILINGS=- only measures (to set a ceiling). --avant also times the import that writes every programme again.
# Exit: 0 the lock holds, 1 it falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-epg-refresh}
ROUNDS=${2:-7}
AVANT=${3:-}
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
echo "rafraîchissement du guide : $(date +%T) ; $ROUNDS tours ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
# Electron is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…).
W=$(cygpath -m "$ROOT")
ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH="$W/tsconfig.base.json" "$ROOT/node_modules/electron/dist/electron.exe" \
    --import "file:///$W/node_modules/tsx/dist/loader.mjs" "$W/tools/aurora-speed/epg-refresh-speed.mts" \
    "${EPG_REFRESH_CEILINGS:-$W/tools/aurora-speed/epg-refresh-ceilings-f4.json}" "$ROUNDS" "$(cygpath -m "$OUT")/epg-refresh.json" \
    $AVANT 2>&1 | tee "$OUT/epg-refresh.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
case "$code" in 0 | 1 | 3) exit "$code" ;; *) echo "le banc a raté (code $code) : $OUT/epg-refresh.txt"; exit 2 ;; esac
