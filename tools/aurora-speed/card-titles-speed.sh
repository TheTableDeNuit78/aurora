#!/usr/bin/env bash
# The speed lock of the card names read first at every start (window 8, 22 Dec 2026, 5-NOMS-DES-CARTES-PLAFOND-25): card-titles-speed.mts
# in this copy's Electron as node (better-sqlite3 is built for Electron), judged on card-titles-ceilings-f5.json (25 ms at most, Hugo's
# own ceiling, with a witness timed beside it, round by round). No window, no Aurora.exe, no network: a synthetic table the size of
# Hugo's on a database file in the temporary folder, removed at the end. Refuses while Hugo plays (hugo-joue.sh) and says so when he
# started meanwhile. One heavy command at a time.
# Usage: bash tools/aurora-speed/card-titles-speed.sh [out dir] [rounds] [--avant]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-card-titles/ by default. CARD_TITLES_CEILINGS=<file> judges on another
#   ceilings file; CARD_TITLES_CEILINGS=- only measures (to set a ceiling). --avant also times the read without its index.
# Exit: 0 the lock holds, 1 it falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-card-titles}
ROUNDS=${2:-15}
AVANT=${3:-}
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
echo "noms des cartes : $(date +%T) ; $ROUNDS tours ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
# Electron is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…).
W=$(cygpath -m "$ROOT")
ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH="$W/tsconfig.base.json" "$ROOT/node_modules/electron/dist/electron.exe" \
    --import "file:///$W/node_modules/tsx/dist/loader.mjs" "$W/tools/aurora-speed/card-titles-speed.mts" \
    "${CARD_TITLES_CEILINGS:-$W/tools/aurora-speed/card-titles-ceilings-f5.json}" "$ROUNDS" "$(cygpath -m "$OUT")/card-titles.json" \
    $AVANT 2>&1 | tee "$OUT/card-titles.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
# A script that throws leaves with 1 too: only the verdict says that the lock fell (« tomb »: grep here misses the accented letters).
case "$code" in
    0 | 3) exit "$code" ;;
    1) grep -q '^tomb' "$OUT/card-titles.txt" && exit 1 ;;
esac
echo "le banc a raté (code $code) : $OUT/card-titles.txt"
exit 2
