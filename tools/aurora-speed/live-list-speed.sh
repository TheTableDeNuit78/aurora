#!/usr/bin/env bash
# The speed lock of Direct's side list (H26 5-10 b, window 5, 27 Nov 2026): apps/electron-backend-e2e/src/aurora-live-list-speed.e2e.ts
# on the fake Xtream server — never on Hugo's account, where a click on a tile starts a real playback or meets « Compte plein » —
# in this copy's e2e build of Electron, on the hidden desktop (the main folder's `notes/mesures-hooks/bureau-cache.ps1`), sound
# muted (e2e-main-loader.cjs). Refuses while Hugo plays (`.claude/hooks/mode-jeu.cjs`; Hugo, 26 Nov 2026 at 01:00: « je vais joue ca
# va fausser des trucs »), and the essay redoes a launch he played through. Its ceilings: live-list-ceilings-f5.json. Launches no
# Aurora.exe. 48 s of build-e2e (LIVE_LIST_BUILD=0 skips it; so does a run again on the same code, below) and 45 s of essay, measured
# on 27 Nov 2026 at 07:06. One heavy command at a time. Its test: node --test tools/aurora-speed/live-list-speed.test.cjs
# Then, in the same build, Direct while a channel plays (window 7, 23 Dec 2026, series 5, lines 74, 85, 110 and 111):
# aurora-live-playing-speed.e2e.ts, judged on live-playing-ceilings-f7.json. Without that file it is skipped, and said, unless
# LIVE_PLAYING=1 (its first measure); LIVE_PLAYING=0 leaves it out. Not after a loaded machine or his game: both are run again.
# Usage: bash tools/aurora-speed/live-list-speed.sh [out dir]
#   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-live-list/ by default.
# Exit: 0 every lock holds, 1 one falls (or the essay failed), 3 the machine is loaded (run again), 5 Hugo plays, 6 he played during
# it — a launch still taken in his game after its two redos (thrown away, the ms not judged), 2 no build (or hugo-joue.sh unreadable).
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-live-list}
WIN=${SPEED_WINDOW:-$(basename "$ROOT" | sed -n 's/^nouvelle-aurora-//p')}
WIN=${WIN:-main}
# Each window's own fake-server ports (notes/A-DEUX-FENETRES.md § 5), unless given.
case "$WIN" in
    f1) PORTS="3250 3251" ;;
    f4) PORTS="3220 3221" ;;
    f5) PORTS="3230 3231" ;;
    *) PORTS="3210 3211" ;;
esac
export MOCK_PORT=${MOCK_PORT:-${PORTS% *}} XTREAM_MOCK_PORT=${XTREAM_MOCK_PORT:-${PORTS#* }}
export NX_DAEMON=false
[ -d "$MAIN/.outils/ms-playwright" ] && export PLAYWRIGHT_BROWSERS_PATH="$MAIN/.outils/ms-playwright"
mkdir -p "$OUT"
# `joue` (window 1, 27 Nov 2026): a game guarded less than 60 s ago, or no two reads in full that say "jeu":false (a full-power note
# and an incomplete read tell nothing) → he plays; the essay's twin, same rule: apps/electron-backend-e2e/src/hugo-plays.cjs.
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
# The build of a run again (3O-MESURES-VITESSE-RACCOURCIES-F3, window 3, 22 Dec 2026): « machine chargée » asks for this script
# again, and it built the same code twice, 1 min 41. `code`: the commit's tree and the packages installed, nothing when a file is
# changed or git cannot tell; `built`: every file of the two builds, its size and its date. The build is skipped only when both
# are those its own last build left: a commit, an edit, another build in this folder, and it is done again.
STAMP=$ROOT/dist/live-list-build.txt
code() {
    [ -z "$(git -C "$ROOT" status --porcelain 2>&1)" ] || return 0
    echo "$(git -C "$ROOT" rev-parse 'HEAD^{tree}') $(cksum < "$ROOT/node_modules/.pnpm/lock.yaml" 2>/dev/null)"
}
built() { find "$ROOT/dist/apps/web" "$ROOT/dist/apps/electron-backend" -type f -printf '%p %s %T@\n' 2>&1 | sort | sha256sum; }
if [ "${LIVE_LIST_BUILD:-1}" = 1 ]; then
    CODE=$(code)
    if [ -n "$CODE" ] && [ "$(cat "$STAMP" 2>/dev/null)" = "$CODE $(built)" ]; then
        echo "build-e2e pas refait : dist est encore celui de ce code"
    else
        rm -f "$STAMP"
        pnpm --dir "$ROOT" exec nx run electron-backend:build-e2e --output-style=static --skip-nx-cache > "$OUT/build.txt" 2>&1 \
            || { echo "build-e2e en échec : $OUT/build.txt"; exit 2; }
        [ -n "$CODE" ] && [ "$CODE" = "$(code)" ] && echo "$CODE $(built)" > "$STAMP"
    fi
fi
[ -f "$ROOT/dist/apps/electron-backend/main.js" ] || { echo "pas de build e2e dans $ROOT"; exit 2; }
export AURORA_MODE_JEU_CJS="$(cygpath -w "$MAIN/.claude/hooks/mode-jeu.cjs")"
export AURORA_E2E_SORTIE="$(cygpath -w "$OUT/live-list")"
# essay <its filter> <its output>: one essay on the hidden desktop, its code, and what fell in it.
essay() {
    local log code
    log=$(cygpath -w "$2")
    powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass \
        -File "$(cygpath -w "$MAIN/notes/mesures-hooks/bureau-cache.ps1")" \
        -Bureau aurora-live-list-$WIN -Dossier "$(cygpath -w "$ROOT/apps/electron-backend-e2e")" \
        -Ligne "pnpm exec playwright test --config=playwright.config.ts --reporter=line $1 > \"$log\" 2>&1"
    code=$?
    sed 's/\x1b\[[0-9;]*m//g' "$2" | grep -E '^ +[0-9]+ (passed|failed)|✘|Error:|expect\(' | head -12
    return "$code"
}
# verdict <its json> <the essay's code>: this script's exit code for it.
verdict() {
    [ "$2" = 0 ] || return 1
    grep -q '"verdict": "machine chargée"' "$1" && return 3
    grep -q '"verdict": "Hugo joue"' "$1" && { echo "Hugo a joué pendant la mesure, ou personne ne pouvait le dire : jetée"; return 6; }
    return 0
}
# The last line told is a « verdict : » one, whatever is measured: the alert after a new exe reads that line alone
# (notes/a-deux-outils/verrous-ecran.cjs, lireBanc). So what is left out is said first, and the gestures before their verdict.
follows=1
if [ "${LIVE_PLAYING:-}" = 0 ] || { [ ! -f "$HERE/live-playing-ceilings-f7.json" ] && [ "${LIVE_PLAYING:-}" != 1 ]; }; then
    follows=0
    echo "Direct pendant qu'une chaîne joue : pas mesuré (LIVE_PLAYING=1 le mesure ; ses plafonds : live-playing-ceilings-f7.json)"
fi
echo "liste de Direct : $(date +%T) ; ports $MOCK_PORT/$XTREAM_MOCK_PORT ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
essay aurora-live-list-speed "$OUT/live-list.txt"
code=$?
JSON="$OUT/live-list-liste-vitesse.json"
[ -f "$JSON" ] || { echo "aucune mesure écrite"; exit 1; }
told=$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`verdict : ${r.verdict} ; liste, attente (ms) normal ${r.attente.normal}, sans animations ${r.attente.reduit}, images au plus ${r.imagesMax} ; tuiles, attente (ms) normal ${r.attenteTuile ? r.attenteTuile.normal : "-"}, sans animations ${r.attenteTuile ? r.attenteTuile.reduit : "-"} ; témoin sans animations ${r.temoin.reduit} ms`)' "$JSON")
echo "$told"
verdict "$JSON" "$code"
list=$?
case "$list" in 3 | 6) exit "$list" ;; esac
[ "$follows" = 1 ] || exit "$list"
echo "Direct pendant qu'une chaîne joue : $(date +%T)"
essay aurora-live-playing-speed "$OUT/direct-joue.txt"
code=$?
PLAYING="$OUT/live-list-direct-joue.json"
[ -f "$PLAYING" ] || { echo "aucune mesure écrite"; exit 1; }
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const [n,t] of Object.entries(r.times))console.log(`  ${n} : ${t.reduit} ms sans animations, ${t.normal} avec`);console.log([`verdict : ${r.verdict}`,"Direct, une chaîne joue",...r.fallen.map((f)=>`TOMBE ${f}`),`témoin ${r.temoin} ms`].join(" ; "))' "$PLAYING"
verdict "$PLAYING" "$code"
playing=$?
# The list fell: its own verdict is the last word.
[ "$list" = 0 ] || { echo "$told"; exit "$list"; }
exit "$playing"
