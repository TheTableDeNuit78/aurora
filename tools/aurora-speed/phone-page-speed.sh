#!/usr/bin/env bash
# The speed lock of the page the PC serves to a phone (window 4, 23 Dec 2026, 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4): phone-page-speed.mts,
# judged on phone-page-ceilings-f4.json — the time to the first screen, and what the PC sends, at the first opening and after Aurora started
# again. The page is the exe's (its app.asar), the server this copy's, the browser has no window: no Aurora.exe, no account, nothing leaves
# the PC. Refuses while Hugo plays (hugo-joue.sh) and says so when he started meanwhile. One heavy command at a time.
# Usage: bash tools/aurora-speed/phone-page-speed.sh [out dir] [exe dir] [rounds] [--avant]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-phone-page/ by default, the exe on Hugo's desktop, 5 rounds.
#   PHONE_PAGE_CEILINGS=<file> judges on another ceilings file; PHONE_PAGE_CEILINGS=- only measures (to set the ceilings). --avant also
#   opens the page as it was sent before.
# Exit: 0 the lock holds, 1 it falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-phone-page}
EXE=${2:-$MAIN/.aurora/exe-a-tester}
ROUNDS=${3:-5}
AVANT=${4:-}
[ -f "$EXE/resources/app.asar" ] || { echo "pas d'exe ici : $EXE"; exit 2; }
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
[ -d "$MAIN/.outils/ms-playwright" ] && export PLAYWRIGHT_BROWSERS_PATH="$MAIN/.outils/ms-playwright"
echo "la page servie au téléphone : $(date +%T) ; $ROUNDS tours ; exe : $EXE"
# node is a Windows program: every path it gets is written C:/… (`pwd` gives /c/…).
W=$(cygpath -m "$ROOT")
TSX_TSCONFIG_PATH="$W/tsconfig.base.json" node --import "file:///$W/node_modules/tsx/dist/loader.mjs" \
    "$W/tools/aurora-speed/phone-page-speed.mts" "$(cygpath -m "$EXE")/resources/app.asar" \
    "${PHONE_PAGE_CEILINGS:-$W/tools/aurora-speed/phone-page-ceilings-f4.json}" "$ROUNDS" "$(cygpath -m "$OUT")/phone-page.json" \
    $AVANT 2>&1 | tee "$OUT/phone-page.txt"
code=${PIPESTATUS[0]}
if joue; then echo "Hugo s'est mis à jouer pendant la mesure : à refaire"; exit 6; fi
# A script that throws leaves with 1 too: only the verdict says that the lock fell (« tomb »: grep here misses the accented letters).
case "$code" in
    0 | 3) exit "$code" ;;
    1) grep -q '^tomb' "$OUT/phone-page.txt" && exit 1 ;;
esac
echo "le banc a raté (code $code) : $OUT/phone-page.txt"
exit 2
