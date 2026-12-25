#!/usr/bin/env bash
# Direct's and the TV guide's gestures while a channel plays (window 5's 5-DIRECT-F5 and 5-GUIDE-F5, 23 Dec 2026): the six passes of
# run-speed-locks.sh's part « chaine », three with the app's animations and three without, alternated. The channel is this PC's: chaine-serveur.cjs
# serves it, and pass.sh plugs the copy of the profile on it before the exe opens (SPEED_PROVIDER_PORT), three days of archive on every channel
# (SPEED_PROVIDER_ARCHIVE) and an imported guide that knows what is on, like his (SPEED_PROVIDER_GUIDE) — Hugo's provider has one place, it stays his. The film it plays is made once, with the player's (lecteur-passages.sh).
# Usage: bash tools/aurora-speed/chaine-passages.sh <out dir> <exe dir>   → <out dir>/chaine-normal and <out dir>/chaine-reduit
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no stream, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-chaine.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3969} SPEED_PROVIDER_ARCHIVE=3 SPEED_PROVIDER_GUIDE=1
mkdir -p "$OUT"
node "$HERE/lecteur-serveur.cjs" --films && node "$HERE/chaine-serveur.cjs" --flux || exit 2
node "$HERE/chaine-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/chaine-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/chaine-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/chaine-serveur.txt" || { echo "la chaîne de ce PC n'est pas servie : $(cat "$OUT/chaine-serveur.txt")"; exit 2; }
failed=0
# A pass cut while the channels were silent (/mesure?muet=1) would leave the next one without a picture.
speak() { curl -s -o /dev/null "http://127.0.0.1:$SPEED_PROVIDER_PORT/mesure?muet=0" || { echo "la chaîne de ce PC ne répond plus"; exit 2; }; }
for n in 1 2 3; do
    speak
    bash "$HERE/pass.sh" $n "$OUT/chaine-normal" "$EXE" || failed=1
    speak
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/chaine-reduit" "$EXE" || failed=1
done
exit $failed
