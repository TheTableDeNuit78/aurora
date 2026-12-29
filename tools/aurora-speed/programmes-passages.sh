#!/usr/bin/env bash
# Direct scrolled without a stop, its tiles then the list beside a playing channel (window 2, 24 Dec 2026, 5-DIRECT-LIGNES-… and
# 5-DIRECT-TUILES-PROGRAMME-300-MS-F6): the six passes of run-speed-locks.sh's part « programmes », three with the app's animations and three without,
# alternated. The copy of the profile gets a made-up guide just before the exe opens (semer-programmes.cjs) and is plugged on a provider of this PC that has
# no programme at all (defile-serveur.cjs --sans-programme): what is written under a channel comes from this PC. Nothing is asked of Hugo's provider.
# About 1 min 40 a pass.
# Usage: bash tools/aurora-speed/programmes-passages.sh <out dir> <exe dir>   → <out dir>/programmes-normal and <out dir>/programmes-reduit
# Exit: 0; 1 a pass failed (its passage-N.txt says why); 2 no stream, or the port is taken: nothing was opened.
set -u
OUT=${1:?out dir}
EXE=${2:?exe dir}
HERE=$(cd "$(dirname "$0")" && pwd)
export SPEED_PROBE=measure-programmes.cjs SPEED_BEFORE_EXE=semer-programmes.cjs SPEED_PROVIDER_PORT=${SPEED_PROVIDER_PORT:-3978}
mkdir -p "$OUT"
node "$HERE/defile-serveur.cjs" --flux || exit 2
node "$HERE/defile-serveur.cjs" "$SPEED_PROVIDER_PORT" --sans-programme > "$OUT/programmes-serveur.txt" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 50); do grep -q prêt "$OUT/programmes-serveur.txt" && break; sleep 0.1; done
grep -q prêt "$OUT/programmes-serveur.txt" || { echo "la chaîne de ce PC n'est pas servie : $(cat "$OUT/programmes-serveur.txt")"; exit 2; }
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/programmes-normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/programmes-reduit" "$EXE" || failed=1
done
exit $failed
