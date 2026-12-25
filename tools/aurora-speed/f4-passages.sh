#!/usr/bin/env bash
# Window 4's gestures (series 5, 22 Dec 2026): the six passes of one part of run-speed-locks.sh, three with the app's animations and three without,
# alternated. gestures-f4/ holds the probes.
#   fiches, vu       a sheet's gestures; « Vu », « Retirer », « Copier le lien »: the copy's own provider, its sheets only, never a stream
#   lecture          resume, the episodes, an account that loads      a provider of this PC (port 3969)
#   telechargement   a paused download resumed                        the same (3970), written inside the pass's copy of the profile
#   places           what is first shown out of its place             the same (3971); between 23:15 and 0:25 it waits (70 min at most)
# The provider of this PC: window 5's lecteur-serveur.cjs and lecteur-brancher.cjs — Hugo's has one place, it stays his.
# Usage: bash tools/aurora-speed/f4-passages.sh <part> <out dir> <exe dir>   → <out dir>/<part>-normal and <out dir>/<part>-reduit
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 an unknown part, no film, or the port is taken: nothing was opened.
set -u
PART=${1:?part}
OUT=${2:?out dir}
EXE=${3:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
PORT=
case "$PART" in
    fiches | vu)
        FOLDER=gestures-f4/gestes-fiche
        export SPEED_PROBE=$FOLDER/measure-fiches.cjs FICHES_SUITE=$PART
        ;;
    lecture) FOLDER=gestures-f4/gestes-lecture PORT=3969 ;;
    telechargement)
        FOLDER=gestures-f4/gestes-telechargement PORT=3970
        export SPEED_BEFORE_EXE=$FOLDER/poser-dossier.cjs
        ;;
    places) FOLDER=gestures-f4/gestes-place PORT=3971 ;;
    *) echo "f4-passages.sh : partie inconnue « $PART »" >&2; exit 2 ;;
esac
# measure-fiches.cjs reads its film and its series in the pass's own copy of the profile: the window pass.sh would find by itself, told to both.
SPEED_WINDOW=${SPEED_WINDOW:-$(basename "$ROOT" | sed -n 's/^nouvelle-aurora-//p')}
export SPEED_WINDOW=${SPEED_WINDOW:-main}
mkdir -p "$OUT"
if [ -n "$PORT" ]; then
    export SPEED_PROBE=$FOLDER/sonde.cjs SPEED_PROVIDER_PORT=$PORT
    if [ "$PART" != places ]; then node "$HERE/lecteur-serveur.cjs" --films || exit 2; fi
    node "$HERE/$FOLDER/serveur.cjs" "$PORT" > "$OUT/$PART-serveur.txt" 2>&1 &
    SERVER=$!
    trap 'kill $SERVER 2>/dev/null' EXIT
    for i in $(seq 1 50); do grep -q prêt "$OUT/$PART-serveur.txt" && break; sleep 0.1; done
    grep -q prêt "$OUT/$PART-serveur.txt" || { echo "le fournisseur de ce PC ne s'ouvre pas : $(cat "$OUT/$PART-serveur.txt")"; exit 2; }
fi
if [ "$PART" = places ]; then
    minute() { echo $((10#$(date +%H) * 60 + 10#$(date +%M))); }
    while [ "$(minute)" -lt 25 ] || [ "$(minute)" -ge 1395 ]; do sleep 30; done
fi
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/$PART-normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/$PART-reduit" "$EXE" || failed=1
done
exit $failed
