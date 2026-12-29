#!/usr/bin/env bash
# The ceiling in ms of the small picture above a film's bar (window 2, 29 Dec 2026, 5-PETITE-IMAGE-1RE-FOIS-FILM-FIGE-300MS-F6): the
# first one froze the film 256 to 321 ms. film-picture-speed.cjs in this copy's Electron, on the hidden desktop, sound muted: a real 4K
# film of this PC's disk (E:/Films, only read), the app's own film server and small pictures, three launches. No Aurora.exe, no
# provider. Judged on film-picture-ceilings-f2.json, the same launches' frames away from the pictures as witness. About a minute.
# Refuses while Hugo plays (hugo-joue.sh) and says so when he started meanwhile. One heavy command at a time.
# Usage: bash tools/aurora-speed/film-picture-speed.sh [out dir] [--avant]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-petite-image/ by default. --avant: the way it was, the lock must fall.
# Exit: 0 the lock holds, 1 it falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played meanwhile, 2 the bench failed
# (no 4K film on the disk is said there too: nothing was measured).
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-petite-image}
BEFORE=${2:-}
WIN=${SPEED_WINDOW:-$(basename "$ROOT" | sed -n 's/^nouvelle-aurora-//p')}
WIN=${WIN:-main}
mkdir -p "$OUT"
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
PROBE=$(cygpath -m "$HERE/film-picture-speed.cjs")
FOLDER=$(cygpath -m "$OUT")
echo "petite image : $(date +%T)${BEFORE:+ ; comme avant}"
# A pass of another day in the same folder would be judged as today's.
rm -f "$OUT"/passage-*.json
node "$PROBE" prepare "$FOLDER" || exit 2
for n in 1 2 3; do
    powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass \
        -File "$(cygpath -w "$MAIN/notes/mesures-hooks/bureau-cache.ps1")" \
        -Bureau "aurora-petite-image-$WIN" -Dossier "$(cygpath -w "$OUT")" \
        -Ligne "\"$(cygpath -w "$ROOT/node_modules/electron/dist/electron.exe")\" \"$(cygpath -w "$HERE/film-picture-speed.cjs")\" \"$(cygpath -w "$OUT")\" $n $BEFORE" \
        > "$OUT/electron-$n.txt" 2>&1
done
if joue; then echo "$(joue_dit "a joué") pendant la mesure : jetée"; rm -f "$OUT"/passage-*.json; exit 6; fi
rm -rf "$OUT/data"
node "$PROBE" judge "$FOLDER" "$(cygpath -m "$HERE/film-picture-ceilings-f2.json")"
