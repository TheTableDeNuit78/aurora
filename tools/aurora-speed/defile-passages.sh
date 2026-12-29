#!/usr/bin/env bash
# Movies scrolled while a channel plays in the small player (window 3's 5-PLAFOND-DIRECT-DECOUPE-F3, 23 Dec 2026): the six passes of
# run-speed-locks.sh's part « defile », three with the app's animations and three without, alternated. The channel is this PC's: defile-serveur.cjs
# serves it, and pass.sh plugs the copy of the profile on it before the exe opens (SPEED_PROVIDER_PORT) — Hugo's provider has one place, it
# stays his. The film it plays is made once. About 1 min 20 a pass.
# Usage: bash tools/aurora-speed/defile-passages.sh <out dir> <exe dir>   → <out dir>/defile-normal and <out dir>/defile-reduit
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no stream, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-defile.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3973}
mkdir -p "$OUT"
node "$HERE/defile-serveur.cjs" --flux || exit 2
node "$HERE/defile-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/defile-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/defile-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/defile-serveur.txt" || { echo "la chaîne de ce PC n'est pas servie : $(cat "$OUT/defile-serveur.txt")"; exit 2; }
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/defile-normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/defile-reduit" "$EXE" || failed=1
done
exit $failed
