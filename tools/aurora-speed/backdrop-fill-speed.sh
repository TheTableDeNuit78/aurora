#!/usr/bin/env bash
# The speed lock of the series backdrop fill (window 4, 27 Nov 2026, C158 a): backdrop-fill-speed.mts in this copy's Electron as
# node (better-sqlite3 is built for Electron), judged on backdrop-fill-ceilings-f4.json (the worker's longest block over a witness
# timed beside it, round by round). No window, no Aurora.exe, no network: a synthetic account of Hugo's size on in-memory
# databases. Refuses while Hugo plays (hugo-joue.sh, on `.claude/hooks/mode-jeu.cjs`; Hugo, 26 Nov 2026 at 01:00: « je vais joue ca va
# fausser des trucs ») and says so when he started meanwhile. One heavy command at a time.
# Usage: bash tools/aurora-speed/backdrop-fill-speed.sh [out dir] [rounds]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-backdrop-fill/ by default. BACKDROP_FILL_CEILINGS=<file> judges on another
#   ceilings file; BACKDROP_FILL_CEILINGS=- only measures (to set a ceiling).
# Exit: 0 the lock holds, 1 it falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-backdrop-fill}
ROUNDS=${2:-7}
mkdir -p "$OUT"
# `joue`: hugo-joue.sh (window 1, 27 Nov 2026 at 18:02: the full-power note ignored, an incomplete read read again, « joue » when
# nobody can tell).
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
echo "fond des séries : $(date +%T) ; $ROUNDS tours ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
# Electron is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…, which a file:/// URL and an environment
# variable do not convert).
W=$(cygpath -m "$ROOT")
ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH="$W/tsconfig.base.json" "$ROOT/node_modules/electron/dist/electron.exe" \
    --import "file:///$W/node_modules/tsx/dist/loader.mjs" "$W/tools/aurora-speed/backdrop-fill-speed.mts" \
    "${BACKDROP_FILL_CEILINGS:-$W/tools/aurora-speed/backdrop-fill-ceilings-f4.json}" "$ROUNDS" \
    "$(cygpath -m "$OUT")/backdrop-fill.json" 2>&1 | tee "$OUT/backdrop-fill.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
case "$code" in 0 | 1 | 3) exit "$code" ;; *) echo "le banc a raté (code $code) : $OUT/backdrop-fill.txt"; exit 2 ;; esac
