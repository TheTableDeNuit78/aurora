#!/usr/bin/env bash
# The engine's speed locks (window 5, 23 Dec 2026, 5-PLAFONDS-DU-MOTEUR-F5): engine-speed.mts in this copy's Electron as node
# (better-sqlite3 is built for Electron), fifteen gestures of the app's own code judged on engine-ceilings-f5.json with a witness timed
# beside them, round by round. No window, no Aurora.exe, nothing asked of the network: a portal of this PC, a database file in the
# temporary folder, removed at the end. Refuses while Hugo plays (hugo-joue.sh) and says so when he started meanwhile. One heavy
# command at a time.
# Usage: bash tools/aurora-speed/engine-speed.sh [out dir] [rounds] [--avant]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-engine/ by default. ENGINE_CEILINGS=<file> judges on another ceilings file;
#   ENGINE_CEILINGS=- only measures (to set a ceiling). --avant also times each gesture as it was before its correction.
# Exit: 0 the locks hold, 1 one falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-engine}
ROUNDS=${2:-15}
AVANT=${3:-}
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
echo "moteur : $(date +%T) ; $ROUNDS tours ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
# Electron is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…).
W=$(cygpath -m "$ROOT")
ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH="$W/tsconfig.base.json" "$ROOT/node_modules/electron/dist/electron.exe" \
    --import "file:///$W/node_modules/tsx/dist/loader.mjs" "$W/tools/aurora-speed/engine-speed.mts" \
    "${ENGINE_CEILINGS:-$W/tools/aurora-speed/engine-ceilings-f5.json}" "$ROUNDS" "$(cygpath -m "$OUT")/engine.json" \
    $AVANT 2>&1 | tee "$OUT/engine.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
# A script that throws leaves with 1 too: only the verdict says that a lock fell (« tomb »: grep here misses the accented letters).
case "$code" in
    0 | 3) exit "$code" ;;
    1) grep -q '^tomb' "$OUT/engine.txt" && exit 1 ;;
esac
echo "le banc a raté (code $code) : $OUT/engine.txt"
exit 2
