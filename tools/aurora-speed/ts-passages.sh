#!/usr/bin/env bash
# A `.ts` channel started (window 3's 5-CHAINES-TS-DEPART-PLAFOND-F3, 29 Dec 2026): the six passes of run-speed-locks.sh's part « ts », three with the
# app's animations and three without, alternated. The channels are this PC's: ts-serveur.cjs serves them, and pass.sh plugs the copy of the profile on
# it before the exe opens (SPEED_PROVIDER_PORT) — Hugo's provider has one place, it stays his. The film they play is the scrolled channel's
# (defile-serveur.cjs), made once.
# Usage: bash tools/aurora-speed/ts-passages.sh <out dir> <exe dir>   → <out dir>/ts-normal and <out dir>/ts-reduit
# TS_SUR_LA_PAGE=1: the slowness put back on purpose, the pieces prepared on the page as before; the locks must fall.
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no stream, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-ts.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3975}
mkdir -p "$OUT"
node "$HERE/defile-serveur.cjs" --flux || exit 2
node "$HERE/ts-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/ts-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/ts-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/ts-serveur.txt" || { echo "la chaîne de ce PC n'est pas servie : $(cat "$OUT/ts-serveur.txt")"; exit 2; }
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/ts-normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/ts-reduit" "$EXE" || failed=1
done
exit $failed
