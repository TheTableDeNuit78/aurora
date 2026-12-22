#!/usr/bin/env bash
# The speed locks of the four screens, run again — at the end of every series and before every report (CLAUDE.md,
# « Chaque lenteur baissée reçoit un verrou »; window 1, 27 Nov 2026). 3 normal passes and 3 without animations, alternated, in
# the given exe (by default the one on Hugo's desktop, `.aurora/exe-a-tester` of the main folder), then check-speed-locks.mjs on
# every ceilings-*.json; then 3 short passes without animations where Series is visited first (#11 A), judged on
# series-first-ceilings-f1.json (about 1 min 15); then the sound's three locks (audio-relay-start.sh, window 5's 5-5 and 5-6: it runs this copy's Electron
# and its audio-relay-args.ts, not the exe; about 25 s more); then Direct's side list (live-list-speed.sh, window 5's 5-10 b: this
# copy's e2e build and the fake Xtream server, never Hugo's account; about 1 min 45 more, measured by window 5 at 07:06 on 27 Nov).
# Then the series import (import-speed.sh, window 4's 4-R4: about 12 s), then the series backdrop fill (backdrop-fill-speed.sh,
# window 4's C158 a: about 30 s, 7 rounds, measured by window 4 at 19:30 on 27 Nov), then « Actualiser »'s in-place update
# (refresh-speed.sh, window 5's R5-mesure, 30 Nov), then the guide refresh (epg-refresh-speed.sh, window 4's 4-17). About 8 min (a full pass: 59 s, with the reopened sheet and
# Nouveautés at its end). One heavy command at a time.
# Usage: bash tools/aurora-speed/run-speed-locks.sh [exe dir] [name]   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-<name>/
# Exit: check-speed-locks.mjs's (0 pass, 1 a lock fell, 3 machine loaded or the window changed between passes: run again), on the screens then on Series first, else the sound's when the screens held (1 a
# lock fell, 2 its probe failed, 3 loaded, 5 Hugo plays, 6 he played meanwhile), else the side list's when the sound held too (1 a
# lock fell, 2 no e2e build, 3 loaded, 5 Hugo plays), else the import's when the list held too (1 a lock fell, 2 the bench failed,
# 3 loaded, 5 Hugo plays, 6 he played meanwhile), else the backdrop fill's when the import held too (the same codes), else the
# in-place update's when the backdrop fill held too (the same codes), else the guide refresh's when the in-place update held too
# (the same codes), or 4 when a pass failed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
EXE=${1:-$MAIN/.aurora/exe-a-tester}
OUT=$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-${2:-exe}
mkdir -p "$OUT"
echo "exe : $EXE ; sortie : $OUT"
failed=0
for n in 1 2 3; do
    bash "$HERE/pass.sh" $n "$OUT/normal" "$EXE" || failed=1
    SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/reduit" "$EXE" || failed=1
done
node "$HERE/check-speed-locks.mjs" "$OUT/normal" "$OUT/reduit" | tee "$OUT/verrous.txt"
code=${PIPESTATUS[0]}
# Series visited first (#11 A, window 1): 3 short passes without animations (Series, Live, Series again), judged on their own
# ceilings — series-first-ceilings-f1.json, which no ceilings-*.json glob takes. No cost lock there: the same directory is given
# twice. About 1 min 15 more.
for n in 1 2 3; do
    MESURE_SERIES_D_ABORD=1 SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/series-d-abord" "$EXE" || failed=1
done
node "$HERE/check-speed-locks.mjs" "$OUT/series-d-abord" "$OUT/series-d-abord" "$HERE/series-first-ceilings-f1.json" |
    tee "$OUT/series-d-abord.txt"
premiere=${PIPESTATUS[0]}
[ "$code" = 0 ] && code=$premiere
bash "$HERE/audio-relay-start.sh" "$OUT/son" | tee "$OUT/son.txt"
son=${PIPESTATUS[0]}
bash "$HERE/live-list-speed.sh" "$OUT/liste" | tee "$OUT/liste.txt"
liste=${PIPESTATUS[0]}
# The series import (window 4's 4-R4, 27 Nov 2026): this copy's Electron as node on in-memory databases, judged on
# import-ceilings-f4.json against a witness that runs none of the app's code. About 12 s more.
bash "$HERE/import-speed.sh" "$OUT/import" | tee "$OUT/import-verrou.txt"
import=${PIPESTATUS[0]}
# The series backdrop fill (window 4's C158 a, 27 Nov 2026): the database worker's longest block while it fills the backdrops
# once per account, the same way, judged on backdrop-fill-ceilings-f4.json. About 30 s more.
bash "$HERE/backdrop-fill-speed.sh" "$OUT/fond" | tee "$OUT/fond-verrou.txt"
fond=${PIPESTATUS[0]}
# « Actualiser »'s in-place update (window 5's R5-mesure, 30 Nov 2026): this copy's Electron as node on in-memory databases, the
# update of a catalog the size of Hugo's movies judged on refresh-ceilings-f5.json against a witness that runs none of the
# app's code. No window, no network.
bash "$HERE/refresh-speed.sh" "$OUT/actualiser" | tee "$OUT/actualiser-verrou.txt"
actualiser=${PIPESTATUS[0]}
# The guide refresh (window 4's 4-17, 12 Dec 2026): this copy's Electron as node on database files in the temporary folder, the
# re-import of a guide whose every programme is already held, judged on epg-refresh-ceilings-f4.json against a witness that runs
# none of the app's code. No window, no network.
bash "$HERE/epg-refresh-speed.sh" "$OUT/guide" | tee "$OUT/guide-verrou.txt"
guide=${PIPESTATUS[0]}
[ "$code" = 0 ] && code=$son
[ "$code" = 0 ] && code=$liste
[ "$code" = 0 ] && code=$import
[ "$code" = 0 ] && code=$fond
[ "$code" = 0 ] && code=$actualiser
[ "$code" = 0 ] && code=$guide
[ $failed = 1 ] && { echo "UN PASSAGE A RATÉ : voir $OUT/*/passage-*.txt"; exit 4; }
exit $code
