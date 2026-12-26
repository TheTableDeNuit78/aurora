#!/usr/bin/env bash
# The speed lock of seven requests of the database worker (window 6, 23 Dec 2026): a search by the French names, « À la télé », the countries
# of Home's titles, a batch of TMDB names, « does the account hold films », TMDB titles looked for in the accounts, « French only » put on 100 reads — base-speed.mts in this
# copy's Electron as node (better-sqlite3 is built for Electron), judged on base-ceilings-f6.json. No window, no Aurora.exe, no network: a
# synthetic base the size of Hugo's in the temporary folder, removed at the end. Refuses while Hugo plays (hugo-joue.sh) and says so when
# he started meanwhile.
# Usage: bash tools/aurora-speed/base-speed.sh [out dir] [rounds]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-base/ by default. BASE_CEILINGS=<file> judges on another ceilings file;
#   BASE_CEILINGS=- only measures (to set a ceiling). BASE_SPEED_ROOT=<C:/… another copy of the repository>: that copy's code is timed.
# Exit: 0 the locks hold, 1 one falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-base}
ROUNDS=${2:-7}
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
echo "sept demandes de la base : $(date +%T) ; $ROUNDS tours ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
# Electron is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…).
W=$(cygpath -m "$ROOT")
ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH="${BASE_SPEED_ROOT:-$W}/tsconfig.base.json" "$ROOT/node_modules/electron/dist/electron.exe" \
    --import "file:///$W/node_modules/tsx/dist/loader.mjs" "$W/tools/aurora-speed/base-speed.mts" \
    "${BASE_CEILINGS:-$W/tools/aurora-speed/base-ceilings-f6.json}" "$ROUNDS" "$(cygpath -m "$OUT")/base.json" 2>&1 | tee "$OUT/base.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
# A script that throws leaves with 1 too: only the verdict says that a lock fell (« tomb »: grep here misses the accented letters).
case "$code" in
    0 | 3) exit "$code" ;;
    1) grep -q '^tomb' "$OUT/base.txt" && exit 1 ;;
esac
echo "le banc a raté (code $code) : $OUT/base.txt"
exit 2
