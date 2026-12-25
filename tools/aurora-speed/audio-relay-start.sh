#!/usr/bin/env bash
# The ceiling in ms of the sound at the start of a relayed film (5-5, window 5, 27 Nov 2026): audio-relay-start.cjs in this
# copy's Electron, on the hidden desktop (nothing comes to the front), sound muted. Like pass.sh, it needs the main folder's
# `notes/mesures-hooks/bureau-cache.ps1` and refuses while Hugo plays (`.claude/hooks/mode-jeu.cjs`; Hugo, 26 Nov 2026 at 01:00:
# « je vais joue ca va fausser des trucs »). Launches no Aurora.exe. About 30 s. One heavy command at a time.
# Usage: bash tools/aurora-speed/audio-relay-start.sh [out dir] [--old-args | --direct | --ask-again]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-audio-relay/ by default.
# Exit: 0 every lock holds, 1 one falls, 3 the machine is loaded (run again), 5 Hugo plays, 6 he played during it (thrown away),
# 2 the probe failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-audio-relay}
OPTION=${2:-}
WIN=${SPEED_WINDOW:-$(basename "$ROOT" | sed -n 's/^nouvelle-aurora-//p')}
WIN=${WIN:-main}
mkdir -p "$OUT"
# `joue` (window 1, 27 Nov 2026): a game guarded less than 60 s ago, or no two reads in full that say "jeu":false (a full-power note
# and an incomplete read tell nothing) → he plays.
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
NAME=result${OPTION#-}
ELECTRON=$(cygpath -w "$ROOT/node_modules/electron/dist/electron.exe")
SCRIPT=$(cygpath -w "$HERE/audio-relay-start.cjs")
JSON=$(cygpath -w "$OUT/$NAME.json")
LOG=$(cygpath -w "$OUT/$NAME.txt")
echo "son au début : $(date +%T) ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron|ffmpeg)\.exe') node/electron/ffmpeg en route"
powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass \
    -File "$(cygpath -w "$MAIN/notes/mesures-hooks/bureau-cache.ps1")" \
    -Bureau aurora-audio-relay-$WIN -Dossier "$(cygpath -w "$HERE")" \
    -Ligne "cmd /c \"\"$ELECTRON\" \"$SCRIPT\" \"$JSON\" 3 $OPTION > \"$LOG\" 2>&1\""
code=$?
if joue; then echo "$(joue_dit "a joué") pendant la mesure : jetée"; rm -f "$OUT/$NAME.json"; exit 6; fi
grep -vE '^\{' "$OUT/$NAME.txt" 2>/dev/null
exit $code
