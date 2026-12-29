#!/usr/bin/env bash
# The player's gestures (window 5's 5-LECTEUR-GESTES-F5, 22 Dec 2026): the six passes of run-speed-locks.sh's part « lecteur », three with the app's
# animations and three without, alternated. The film is this PC's: lecteur-serveur.cjs serves it, and pass.sh plugs the copy of the profile on it
# before the exe opens (SPEED_PROVIDER_PORT) — Hugo's provider has one place, it stays his. The films are made once (about 1 min, about 200 MB).
# Usage: bash tools/aurora-speed/lecteur-passages.sh <out dir> <exe dir>   → <out dir>/lecteur-normal and <out dir>/lecteur-reduit
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no film, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-lecteur.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3968}
mkdir -p "$OUT"
node "$HERE/lecteur-serveur.cjs" --films || exit 2
node "$HERE/lecteur-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/lecteur-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/lecteur-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/lecteur-serveur.txt" || { echo "le film de ce PC n'est pas servi : $(cat "$OUT/lecteur-serveur.txt")"; exit 2; }
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/lecteur-normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/lecteur-reduit" "$EXE" || failed=1
done
exit $failed
