#!/usr/bin/env bash
# A sheet opened again after its film or its episode was played here (window 2, 24 Dec 2026, 5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3): three passes of
# run-speed-locks.sh's part « fiches-rouvertes », without the app's animations. The film and the episodes are this PC's: lecteur-serveur.cjs serves
# them, and pass.sh plugs the copy of the profile on it before the exe opens (SPEED_PROVIDER_PORT). Nothing is asked of Hugo's provider.
# Usage: bash tools/aurora-speed/fiches-rouvertes-passages.sh <out dir> <exe dir> [<passes, 3>]   → <out dir>/fiches-rouvertes, judged as both series
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no film, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
PASSES=${3:-3}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-fiches-rouvertes.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3979} SANS_ANIMATIONS=1
mkdir -p "$OUT"
node "$HERE/lecteur-serveur.cjs" --films || exit 2
node "$HERE/lecteur-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/fiches-rouvertes-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/fiches-rouvertes-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/fiches-rouvertes-serveur.txt" || { echo "le film de ce PC n'est pas servi : $(cat "$OUT/fiches-rouvertes-serveur.txt")"; exit 2; }
failed=0
for n in $(seq 1 "$PASSES"); do
    bash "$HERE/pass.sh" "$n" "$OUT/fiches-rouvertes" "$EXE" || failed=1
done
exit $failed
