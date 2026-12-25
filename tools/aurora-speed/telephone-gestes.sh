#!/usr/bin/env bash
# The phone's gestures, measured (window 8, 23 Dec 2026 ; 5-GESTES-F1 and 5-AUTRES-ECRANS-F1): the categories' page and drawer, a page
# scrolled by the finger, a sheet's summary, joining the PC, copying between devices. The exe has none of them: this copy's built web
# app, in the PC's browser with no window, at a phone's size, its processor slowed down four times
# (apps/web-e2e/src/aurora-telephone-gestes-vitesse.e2e.ts). NOT HUGO'S PHONE: these times are only compared with each other. No real
# account, nothing leaves the PC. It only measures: run-speed-locks.sh, part « telephone », judges on telephone-ceilings-f8.json.
# Refuses while Hugo plays (hugo-joue.sh). One heavy command at a time. Its test: node --test tools/aurora-speed/telephone-passages.test.cjs
# Usage: bash tools/aurora-speed/telephone-gestes.sh <out dir> [passes, 3 unless said]
#   → <out dir>/telephone-normal and telephone-reduit (passage-N.json); telephone-brut: the raw lines, the pictures, the logs.
# Exit: 0 measured; 2 no build, or hugo-joue.sh unreadable; 4 a gesture failed or is missing (said); 5 Hugo plays; 6 he played during it.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
OUT=${1:-}
N=${2:-3}
[ -n "$OUT" ] && [[ $N =~ ^[1-9][0-9]*$ ]] || { echo "usage : telephone-gestes.sh <dossier de sortie> [passages]"; exit 2; }
. "$HERE/hugo-joue.sh" || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
if joue; then echo "$(joue_dit joue) : pas de mesure"; exit 5; fi
RAW=$OUT/telephone-brut
mkdir -p "$RAW"
[ -d "$MAIN/.outils/ms-playwright" ] && export PLAYWRIGHT_BROWSERS_PATH="$MAIN/.outils/ms-playwright"
export NX_DAEMON=false
# Its own ports, nobody else's (notes/A-DEUX-FENETRES.md § 5), unless given.
export MOCK_PORT=${MOCK_PORT:-3276} XTREAM_MOCK_PORT=${XTREAM_MOCK_PORT:-3277} SOURCE_SYNC_PORT=${SOURCE_SYNC_PORT:-3278}
export WEB_BACKEND_PORT=${WEB_BACKEND_PORT:-3463} STORAGE_BACKEND_PORT=${STORAGE_BACKEND_PORT:-3464}
export AURORA_STORAGE_BACKEND_PORT=${AURORA_STORAGE_BACKEND_PORT:-3465}
# The built app, not the development server; a BASE_URL left there would win over it (apps/web-e2e/src/app-url.ts).
unset BASE_URL
export IPTVNATOR_E2E_STATIC_PWA=1 IPTVNATOR_E2E_STATIC_PORT=${IPTVNATOR_E2E_STATIC_PORT:-4285}
SONDE_DOSSIER=$(cygpath -m "$HERE")
SONDE_SORTIE=$(cygpath -m "$RAW")
export SONDE_DOSSIER SONDE_SORTIE SONDE_PASSAGES=$N SONDE_FREIN=4
# The build first, from nx's cache when it is there: the essay's server asks for it again and has only 120 s.
pnpm --dir "$ROOT" exec nx run web:build:pwa --output-style=static > "$RAW/build.txt" 2>&1 \
    || { echo "web:build:pwa en échec : $RAW/build.txt"; exit 2; }
echo "gestes du téléphone : $(date +%T) ; $N passages, avec et sans animations"
pnpm --dir "$ROOT" exec nx run web-e2e:e2e --output-style=static --skip-nx-cache -- --project=chromium --reporter=line --workers=1 \
    --retries=0 aurora-telephone-gestes-vitesse > "$RAW/e2e.txt" 2>&1
code=$?
if joue; then echo "$(joue_dit "a joué") pendant la mesure : jetée"; exit 6; fi
node "$HERE/telephone-passages.cjs" "$SONDE_SORTIE" "$(cygpath -m "$OUT")" "$N" || exit 4
[ "$code" = 0 ] || { echo "l’essai est tombé après ses gestes : $RAW/e2e.txt"; exit 4; }
exit 0
