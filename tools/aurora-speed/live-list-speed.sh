#!/usr/bin/env bash
# The speed lock of Direct's side list (H26 5-10 b, window 5, 27 Nov 2026): apps/electron-backend-e2e/src/aurora-live-list-speed.e2e.ts
# on the fake Xtream server — never on Hugo's account, where a click on a tile starts a real playback or meets « Compte plein » —
# in this copy's e2e build of Electron, on the hidden desktop (the main folder's `notes/mesures-hooks/bureau-cache.ps1`), sound
# muted (e2e-main-loader.cjs). Refuses while Hugo plays (`.claude/hooks/mode-jeu.cjs`; Hugo, 26 Nov 2026 at 01:00: « je vais joue ca
# va fausser des trucs »), and the essay redoes a launch he played through. Its ceilings: live-list-ceilings-f5.json. Launches no
# Aurora.exe. 48 s of build-e2e (LIVE_LIST_BUILD=0 skips it; so does a run again on the same code, below) and 45 s of essay, measured
# on 27 Nov 2026 at 07:06. One heavy command at a time. Its test: node --test tools/aurora-speed/live-list-speed.test.cjs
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
if joue; then echo "Hugo joue : pas de mesure"; exit 5; fi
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
LOG=$(cygpath -w "$OUT/live-list.txt")
echo "liste de Direct : $(date +%T) ; ports $MOCK_PORT/$XTREAM_MOCK_PORT ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass \
    -File "$(cygpath -w "$MAIN/notes/mesures-hooks/bureau-cache.ps1")" \
    -Bureau aurora-live-list-$WIN -Dossier "$(cygpath -w "$ROOT/apps/electron-backend-e2e")" \
    -Ligne "pnpm exec playwright test --config=playwright.config.ts --reporter=line aurora-live-list-speed > \"$LOG\" 2>&1"
code=$?
sed 's/\x1b\[[0-9;]*m//g' "$OUT/live-list.txt" | grep -E '^ +[0-9]+ (passed|failed)|✘|Error:|expect\(' | head -12
JSON="$OUT/live-list-liste-vitesse.json"
[ -f "$JSON" ] || { echo "aucune mesure écrite"; exit 1; }
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`verdict : ${r.verdict} ; liste, attente (ms) normal ${r.attente.normal}, sans animations ${r.attente.reduit}, images au plus ${r.imagesMax} ; tuiles, attente (ms) normal ${r.attenteTuile ? r.attenteTuile.normal : "-"}, sans animations ${r.attenteTuile ? r.attenteTuile.reduit : "-"} ; témoin sans animations ${r.temoin.reduit} ms`)' "$JSON"
[ "$code" = 0 ] || exit 1
grep -q '"verdict": "machine chargée"' "$JSON" && exit 3
grep -q '"verdict": "Hugo joue"' "$JSON" && { echo "Hugo a joué pendant la mesure : jetée"; exit 6; }
exit 0
