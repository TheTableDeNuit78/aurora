#!/usr/bin/env bash
# The first loading of an account as big as Hugo's (window 1's bench of 5-PREMIER-CHARGEMENT-LISTES-A-LA-SUITE-F6, 24 Dec 2026): three passes, without
# the app's animations (the waits are read from the server's side; the loading screen itself has no closing fade). The provider is this PC's:
# chargement-serveur.cjs serves the new accounts, and pass.sh plugs the copy of the profile on it before the exe opens (SPEED_PROVIDER_PORT).
# Usage: bash tools/aurora-speed/chargement-passages.sh <out dir> <exe dir> [<passes, 3>]   → <out dir>/chargement, judged as both series
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
PASSES=${3:-3}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-chargement.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3970} SANS_ANIMATIONS=1
mkdir -p "$OUT"
node "$HERE/chargement-serveur.cjs" "$SPEED_PROVIDER_PORT" > "$OUT/chargement-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
# 80 MB of lists are made before it listens: about a second.
for i in $(seq 1 200); do grep -q prêt "$OUT/chargement-serveur.txt" && break; kill -0 $SERVER 2>/dev/null || break; sleep 0.1; done
grep -q prêt "$OUT/chargement-serveur.txt" || { echo "le fournisseur de ce PC ne sert pas : $(cat "$OUT/chargement-serveur.txt")"; exit 2; }
failed=0
for n in $(seq 1 "$PASSES"); do
    bash "$HERE/pass.sh" "$n" "$OUT/chargement" "$EXE" || failed=1
done
exit $failed
