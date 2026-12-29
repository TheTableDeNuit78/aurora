#!/usr/bin/env bash
# One pass of measure.cjs inside an exe, on the hidden desktop (window 1, 27 Nov 2026).
# Usage: [SANS_ANIMATIONS=1] [GARDER_PROFIL=1] [PASS_ANCIEN=1] [SPEED_PROBE=measure-gestes.cjs] bash tools/aurora-speed/pass.sh <n> <out dir> <exe dir>
# SPEED_PROBE: another probe of this folder in measure.cjs's place (window 1, 22 Dec 2026: the gestures); same arguments, same passage-N.json.
# SPEED_PROVIDER_PORT: the copy of the profile is plugged on a provider of this PC, at that port, before the exe opens (window 5, 22 Dec 2026:
# the player's gestures play a film; Hugo's provider has one place, it stays his). Refused: exit 4, nothing opens.
# SPEED_BEFORE_EXE: a script of this folder, given the pass's copy of the profile just before the exe opens (window 4, 22 Dec 2026: the downloads go
# into that copy). Refused: exit 4, nothing opens.
# SPEED_INTRO=1: the app's intro is played before every probe, as before (window 7, 25 Dec 2026; « The app's intro », below).
# Needs, in the main folder (main-folder.sh: AURORA_MAIN, else the folder whose .git this copy shares): `.aurora/profil-copie` (a copy
# of the profile, brought back into `.aurora/profil-mesure-speed-<window>` for every pass — never %APPDATA%\aurora nor the profile of
# the exe Hugo uses) and `notes/mesures-hooks/bureau-cache.ps1` (the hidden desktop: nothing comes to the front). Sound muted, port 9342 (f1), 9344 (f4), 9345 (f5).
# Before and after every pass, `.claude/hooks/mode-jeu.cjs` (Hugo, 26 Nov 2026 at 01:00: « je vais joue ca va fausser des trucs »):
# if he plays, exit 5 (nothing measured) or 6 (thrown away; also when the app was hidden twice, « His screens off », below, or when the Internet
# was cut twice, « The Internet cut », below). An exe that raised the base's schema generation during the pass
# (schema-generation.cjs, read before and after): exit 7, thrown away — it measured a migration of the copy, not the app.
# `.aurora/profil-copie-gen<N>`, when there is one, serves the exes of generation N in place of profil-copie; SPEED_COPY names another (below).
# Faster between passes (window 5, 27 Nov 2026, Hugo at 20:32: « faudrait voir si on peut ameliorer le temps d'attente »; measured
# in a 24 s pass: `joue` 4.2 s before and 4.2 s after, the copy 1.2 s, the wait for the exe up to 1 s):
#   - the profile comes back by mirror-profile.cjs (0.5 s): byte-identical to profil-copie, only what the previous pass changed rewritten;
#   - the closing exe is looked at every 0.1 s instead of every second.
# `joue` is still read before and after every pass (Hugo's rule: every pass reads mode-jeu just before; window 1 at 20:51: not loosened):
# between two passes in a row, the read after the first, 5 s old at most, is the read before the second (hugo-joue.sh; window 7, 25 Dec 2026).
# PASS_ANCIEN=1: the old way for both (whole copy, 1 s steps) — to compare, or if a doubt comes back.
set -u
N=${1:?pass number}
OUT=${2:?out dir}
# The exe dir made whole: bureau-cache.ps1 launches the exe from its own folder (-Dossier), where a relative path leads nowhere —
# every pass of run-speed-locks on 27 Nov 2026 at 22:04, given `.aurora/exe-a-tester`, got « bureau caché : code 1 en 0 s », then
# « CDP jamais prêt (60 s) » (window 1).
E_DIR=$(cd "${3:?exe dir}" 2>/dev/null && pwd) || { echo "aucun dossier $3"; exit 2; }
E="$E_DIR/Aurora.exe"
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
# Each window its own profile, desktop and port (SPEED_WINDOW=f4 or f5 in theirs): never the same files.
WIN=${SPEED_WINDOW:-$(basename "$ROOT" | sed -n 's/^nouvelle-aurora-//p')}
WIN=${WIN:-main}
# Told to the probe too: it refuses a copy plugged on Hugo's online backup, and must look at this pass's copy (window 8, 23 Dec 2026: launched
# without it — the replay after an exe — the probes looked at window 2's copy, whatever the pass had opened).
export SPEED_WINDOW=$WIN
case "$WIN" in f4) PORT=9344 ;; f5) PORT=9345 ;; f1) PORT=9342 ;; *) PORT=9340 ;; esac
PROFIL=$MAIN/.aurora/profil-mesure-speed-$WIN
ANCIEN=${PASS_ANCIEN:-0}
mkdir -p "$OUT"
[ -f "$E" ] || { echo "aucun Aurora.exe dans $3"; exit 2; }
[ -d "$MAIN/.aurora/profil-copie" ] || { echo "pas de copie du profil ($MAIN/.aurora/profil-copie)"; exit 2; }
# SPEED_CEILINGS=<the ceilings files the series will be judged on, a,b — or all>, given by run-speed-locks.sh: the third pass is played only when it
# can still change what a lock says (passes-enough.mjs; window 6, 25 Dec 2026). Not given — a measure that SETS a ceiling — or at the least doubt:
# it is played. TROIS_PASSAGES=1: always.
if [ "$N" = 3 ] && [ -n "${SPEED_CEILINGS:-}" ] && [ -z "${TROIS_PASSAGES:-}" ]; then
    if ASSEZ=$(node "$HERE/passes-enough.mjs" "$OUT" "$SPEED_CEILINGS" "${SANS_ANIMATIONS:-0}" 2>/dev/null) && [ -n "$ASSEZ" ]; then
        echo "passage 3 : pas joué — $ASSEZ"
        exit 0
    fi
fi
if tasklist //FI "IMAGENAME eq Aurora.exe" //NH 2>/dev/null | grep -qi aurora.exe; then
    echo "un Aurora.exe tourne déjà : pas de mesure"; exit 3
fi
# A step that failed in the first pass fails in the next ones (window 2, 23 Dec 2026, 5-MESURE-ETAPE-MANQUANTE-ARRET-F2; Hugo at 14:27: « fait tout
# les trucs que tu peux pour regler nos freins »): of the 61 measures of three days, 13 had one, 12 of them to the last pass, none done at the
# second — 58 min of tables with a hole that same day. The next passes do not start (8), and the step is said. PASS_MALGRE=1: they do, for who
# wants the other steps (run-speed-locks.sh).
# The first pass of its twin stops it too, pass 1 included (window 7, 25 Dec 2026, 5-MESURE-JUMEAU-D-UN-PASSAGE-RATE-F7; Hugo at 00:33: « pour les
# freins actuel et ceux que vous trouvez si vous avez des solutions ect code les »): the same gestures with or without animations, in the folder
# beside, « …normal » and « …reduit ». In the night of the 24th they went all the same after a first pass that had failed: about 29 min of the 109
# lost to failed measures. Only the twin of this very measure: missing-steps.cjs reads when it began, in the heavy lock.
# A first pass that wrote NOTHING — the app that never opened, a probe that fell before its file — stops them even with PASS_MALGRE=1: there is no
# other step to want (window 6, 26 Dec 2026, 5-MESURE-RIEN-ECRIT-CONTINUE-F6; Hugo at 01:31: « faudrait corrige les trucs sil continue alors qu'il
# y a une erreur ou rien mesure »). Of the 149 series kept, 3 first passes wrote nothing, and none of their 6 next passes did; the 5 with a few
# failed steps were worth going on. A pass thrown away for a game (6) or a migration (7) leaves no such note.
MANQUE=""
OU="au passage 1"
case "$OUT" in
    *normal) JUMEAU=${OUT%normal}reduit ;;
    *reduit) JUMEAU=${OUT%reduit}normal ;;
    *avec-animations) JUMEAU=${OUT%avec-animations}sans-animations ;;
    *sans-animations) JUMEAU=${OUT%sans-animations}avec-animations ;;
    *) JUMEAU="" ;;
esac
rm -f "$OUT/rien-$N.txt"
if [ "$N" != 1 ] && [ -f "$OUT/rien-1.txt" ]; then
    MANQUE=$(node "$HERE/missing-steps.cjs" "$OUT/rien-1.txt" 2>/dev/null)
elif [ -n "$JUMEAU" ] && [ -f "$JUMEAU/rien-1.txt" ]; then
    MANQUE=$(node "$HERE/missing-steps.cjs" "$JUMEAU/rien-1.txt" "$MAIN/.aurora/lourd.json" 2>/dev/null)
    OU="au passage 1 de « ${JUMEAU##*/} »"
fi
if [ -n "$MANQUE" ]; then
    echo "passage $N : pas parti — $OU, rien n'a été mesuré : $MANQUE. À corriger d'abord"
    exit 8
fi
if [ -z "${PASS_MALGRE:-}" ]; then
    OU="au passage 1"
    if [ "$N" != 1 ] && [ -f "$OUT/passage-1.json" ]; then
        MANQUE=$(node "$HERE/missing-steps.cjs" "$OUT/passage-1.json" 2>/dev/null)
    fi
    if [ -z "$MANQUE" ] && [ -n "$JUMEAU" ] && [ -f "$JUMEAU/passage-1.json" ]; then
        MANQUE=$(node "$HERE/missing-steps.cjs" "$JUMEAU/passage-1.json" "$MAIN/.aurora/lourd.json" 2>/dev/null)
        OU="au passage 1 de « ${JUMEAU##*/} »"
    fi
    if [ -n "$MANQUE" ]; then
        echo "passage $N : pas parti — $OU, il manque : $MANQUE. À corriger d'abord (PASS_MALGRE=1 : mesurer quand même le reste)"
        exit 8
    fi
fi
# joue: past the full-power note and an incomplete read, and the pause for the short commands that wait (hugo-joue.sh). Without it, `if joue`
# would be false and the pass would measure (window 4, 27 Nov 2026 at 18:05): no measure.
. "$HERE/hugo-joue.sh" && declare -F joue_avant joue_apres joue_dit > /dev/null || { echo "hugo-joue.sh illisible : pas de mesure"; exit 2; }
# SPEED_SUITE=<file>, given by run-speed-locks.sh: what each launch gave, one line (« mesure », « rien », « joue », « ecran » or « internet », then its
# part), so that a whole control stops when the app opens in no part, when he plays, or when each pass is thrown away for good (its arret()).
PARTIE=${OUT##*/}
PARTIE=${PARTIE%normal}
PARTIE=${PARTIE%reduit}
PARTIE=${PARTIE%-}
noter_suite() { [ -z "${SPEED_SUITE:-}" ] || echo "$1 ${PARTIE:-ecrans}" >> "$SPEED_SUITE"; }
if joue_avant; then
    [ -z "${JOUE_VU:-}" ] || noter_suite joue
    echo "$(joue_dit joue) : pas de mesure"; exit 5
fi
# The copy at the exe's own schema generation, when one is kept beside (window 4, 23 Dec 2026): the exe of 12:14 (generation 7) threw
# every pass away on the copy at 6, and an exe before it refuses a base at 7 — one copy cannot serve a « before » and its « after ».
COPIE_DE=$MAIN/.aurora/profil-copie
DITE=""
# Its first word only (window 6, 26 Dec 2026): an exe built to compare says « f46732bb56 ab-commit » (ab-commit.sh), and the two words glued
# together were no commit: the copy at 6 served an exe of generation 7, every pass thrown away.
COMMIT_EXE=""
read -r COMMIT_EXE _ < <(cat "$E_DIR/resources/aurora-commit.txt" 2>/dev/null | tr -d '\r')
if [ -n "$COMMIT_EXE" ]; then
    GEN_EXE=$(git -C "$MAIN" show "$COMMIT_EXE:libs/shared/database/src/lib/schema-generation.ts" 2>/dev/null | sed -n 's/^export const SCHEMA_GENERATION = \([0-9][0-9]*\).*/\1/p')
    if [ -n "$GEN_EXE" ] && [ "$(node "$HERE/schema-generation.cjs" "$COPIE_DE" 2>/dev/null)" != "$GEN_EXE" ] &&
        [ "$(node "$HERE/schema-generation.cjs" "$COPIE_DE-gen$GEN_EXE" 2>/dev/null)" = "$GEN_EXE" ]; then
        COPIE_DE=$COPIE_DE-gen$GEN_EXE
        DITE=" de profil-copie-gen$GEN_EXE"
    fi
fi
# SPEED_COPY=<profil-copie-…, a folder of .aurora>: that copy in place of profil-copie (window 1, 24 Dec 2026,
# 5-MESURES-BASE-PLUS-LEGERE-QUE-LA-SIENNE-F1: the base of profil-copie weighs 83 MB, Hugo's 935). Refused, exit 4, nothing opens: any other
# folder, a copy plugged on his online backup (the exe would write there), a copy at another generation than the exe's.
if [ -n "${SPEED_COPY:-}" ]; then
    case "$SPEED_COPY" in
        */* | *\\* | *..*) echo "SPEED_COPY : un nom de dossier de .aurora, pas un chemin ($SPEED_COPY)"; exit 4 ;;
        profil-copie*) ;;
        *) echo "SPEED_COPY : seulement une copie « profil-copie… » ($SPEED_COPY)"; exit 4 ;;
    esac
    COPIE_DE=$MAIN/.aurora/$SPEED_COPY
    [ -d "$COPIE_DE" ] || { echo "SPEED_COPY : aucun dossier $COPIE_DE"; exit 4; }
    [ -f "$COPIE_DE/firebase-backup.json" ] && { echo "SPEED_COPY : $SPEED_COPY est branchée sur la sauvegarde en ligne"; exit 4; }
    GEN_COPIE=$(node "$HERE/schema-generation.cjs" "$COPIE_DE" 2>/dev/null)
    if [ -n "${GEN_EXE:-}" ] && [ "$GEN_COPIE" != "$GEN_EXE" ]; then
        echo "SPEED_COPY : $SPEED_COPY est à la génération ${GEN_COPIE:-inconnue}, l'exe à la $GEN_EXE"; exit 4
    fi
    DITE=" de $SPEED_COPY"
fi
# GARDER_PROFIL=1: reuse the previous pass's profile, its image cache warm with what that pass showed (to tell a cold cache from a
# slower app: the copy's cache holds what Hugo last saw, so a new order of a list starts cold there).
if [ "${GARDER_PROFIL:-0}" = 1 ] && [ -d "$PROFIL" ]; then
    COPIE="gardé"
elif [ "$ANCIEN" = 1 ]; then
    rm -rf "$PROFIL" && cp -r "$COPIE_DE" "$PROFIL" || { echo "copie du profil ratée"; exit 4; }
    COPIE="copié (copie entière)$DITE"
else
    M=$(node "$HERE/mirror-profile.cjs" "$COPIE_DE" "$PROFIL" 2>&1) || { echo "copie du profil ratée : $M"; exit 4; }
    echo "$M" > "$OUT/miroir-$N.json"
    COPIE="copié (miroir $(echo "$M" | sed -n 's/.*"ms":\([0-9]*\).*/\1/p') ms)$DITE"
fi
rm -f "$PROFIL"/user-data/DevToolsActivePort
# 3R-VERROUS-MIGRATION-MESUREE-SANS-ALERTE-F2 (window 2, 21 Dec 2026): the base's schema generation before the exe, read again after.
GEN_AVANT=$(node "$HERE/schema-generation.cjs" "$PROFIL" 2>/dev/null)
echo "passage $N : profil $COPIE $(date +%T) ; charge : $(tasklist //NH 2>/dev/null | grep -ciE '^(node|electron)\.exe') node/electron en route"
LOCAL=""
if [ -n "${SPEED_PROVIDER_PORT:-}" ]; then
    node "$HERE/lecteur-brancher.cjs" "$PROFIL" "$SPEED_PROVIDER_PORT" || exit 4
    LOCAL="set IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS=1&& "
fi
PW=$(cygpath -w "$PROFIL")
if [ -n "${SPEED_BEFORE_EXE:-}" ]; then
    node "$HERE/$SPEED_BEFORE_EXE" "$PROFIL" || exit 4
fi
# The app's intro (window 7, 25 Dec 2026, 5-MESURE-INTRO-SAUTEE-F7; Hugo at 00:33: « pour les freins actuel et ceux que vous trouvez si vous avez
# des solutions ect code les »): these probes wait for its end, then 4 s more, and time none of it: about 2.6 s a launch for nothing. The switch
# makes navigator.webdriver true, read in one place of the app: the gate of its intro (intro-gate.ts). Never for what times the start itself
# (measure.cjs, the first loading, Movies' big picture, the first click), nor for a probe that is not named here: they keep it.
INTRO=""
if [ "${SPEED_INTRO:-0}" != 1 ]; then
    case "${SPEED_PROBE:-}" in
        measure-gestes.cjs | measure-direct-guide.cjs | measure-listes.cjs | measure-m3u.cjs | measure-chaine.cjs | measure-lecteur.cjs | \
            measure-programmes.cjs | measure-defile.cjs | measure-ts.cjs | measure-fiches-rouvertes.cjs | gestures-f4/*.cjs | gestures-f6/*.cjs)
            INTRO=" --enable-automation"
            echo "passage $N : sans l'intro de l'app (SPEED_INTRO=1 : la garder)"
            ;;
    esac
fi
EW=$(cygpath -w "$E")
# His screens off (window 6, 26 Dec 2026, 5-MESURE-ECRAN-QUI-CHANGE-PAS-VU-F6; Hugo at 02:03: « J'ai éteint mes écrans. Est-ce que c'est peut-être
# pour ça que des trucs sont faux »): when Windows says the screens are off, or locks the session, Chromium stops drawing the app. The pass of 01:58,
# just as he switched them off, took 4 min instead of 50 s, and eight of its thirteen pictures never came: it fits, it is not proved. What the card
# says of its screens (nvidia-smi) was the first sign tried: « Disabled » with his screens on. The page knows it by itself: page-cachee.cjs, loaded
# in front of the probe, reads its history as the app closes, into ecran-<n>.txt. Hidden, even for a moment, or never seen: the pass is thrown away
# and played again once, there and then. Not readable, or no file: nothing is judged. measure-cachee.cjs hides the app itself: never judged.
# The Internet cut during a pass (window 6, 26 Dec 2026, 5-MESURE-PASSAGE-SANS-INTERNET-PAS-VU-F6; the tool is window 7's; Hugo at 01:31: « faudrait
# corrige les trucs sil continue alors qu'il y a une erreur »): the pass of 02:15 ran through two cuts, 3.7 s and 13.8 s, and nothing said so — the
# app had left its own Films page for another, and the times read there went to a table as Films'. Windows dates each loss and each return in its
# journal: read once the exe is closed, between these two instants (internet-coupe.cjs). Cut: the pass is thrown away and played again once, there
# and then, as for the screens. Nobody can tell (its code 3): nothing is judged, its reason stays in internet-<n>.txt.
DEBUT_MS=$(date +%s%3N)
# The exe at the priority of Hugo's own (window 1, 25 Dec 2026, 5-MESURES-APP-EN-PRIORITE-BASSE-F1): every command of a window goes below normal
# (priorite-basse.sh) and its children inherit it, the exe's main process with them — the base, the answers to the page —, on a par with the small
# commands of eight windows; Chromium raises only the page and the GPU. Double-clicked, his is at normal. PASS_BASSE=1: the old way, to compare.
CLASSE=()
BASSE=$(nice 2>/dev/null)
if [ "${PASS_BASSE:-0}" != 1 ] && [[ $BASSE =~ ^[1-9][0-9]*$ ]]; then CLASSE=(nice -n "-$BASSE"); fi
(
    "${CLASSE[@]}" powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass \
        -File "$MAIN/notes/mesures-hooks/bureau-cache.ps1" \
        -Bureau aurora-mesure-speed-$WIN -Dossier "$(dirname "$EW")" \
        -Ligne "${LOCAL}set IPTVNATOR_E2E_DATA_DIR=$PW&& \"$EW\" --remote-debugging-port=$PORT --mute-audio$INTRO"
    echo "code $?"
) > "$OUT/exe-$N.txt" 2>&1 &
EXE=$!
# What is read after the probe is this pass's own: never the file of a pass played before in the same folder.
rm -f "$OUT/passage-$N.json"
OPTION=""
[ "${SANS_ANIMATIONS:-0}" = 1 ] && OPTION=--sans-animations
OPTIONS_NODE=${NODE_OPTIONS-}
rm -f "$OUT/ecran-$N.txt"
if [ "${SPEED_PROBE:-}" != measure-cachee.cjs ] && [ -f "$HERE/page-cachee.cjs" ]; then
    export PAGE_CACHEE="$OUT/ecran-$N.txt"
    export NODE_OPTIONS="$OPTIONS_NODE --require \"$(cygpath -m "$HERE/page-cachee.cjs")\""
fi
if [ -n "${SPEED_PROBE:-}" ]; then
    node "$HERE/$SPEED_PROBE" $PORT "$OUT/passage-$N.json" $OPTION > "$OUT/passage-$N.txt" 2>&1
else
# The next line keeps its text and its place at the start of the line: the windows' own measures put their probe there with sed.
node "$HERE/measure.cjs" $PORT "$OUT/passage-$N.json" $OPTION > "$OUT/passage-$N.txt" 2>&1
fi
code=$?
# For the probe alone: the tools below are node too.
unset PAGE_CACHEE
if [ -n "$OPTIONS_NODE" ]; then export NODE_OPTIONS="$OPTIONS_NODE"; else unset NODE_OPTIONS; fi
FIN_MS=$(date +%s%3N)
if [ "$ANCIEN" = 1 ]; then
    for i in $(seq 1 60); do kill -0 $EXE 2>/dev/null || break; sleep 1; done
else
    for i in $(seq 1 600); do kill -0 $EXE 2>/dev/null || break; sleep 0.1; done
fi
kill -0 $EXE 2>/dev/null && echo "l'exe ne s'est pas fermé en 60 s"
if joue_apres; then
    [ -z "${JOUE_VU:-}" ] || noter_suite joue
    echo "$(joue_dit "a joué") pendant le passage $N : jeté"; rm -f "$OUT/passage-$N.json"; exit 6
fi
# Never the accent in the pattern: the grep of Git Bash misses it.
CACHEE=$(grep -aE '^(cach|jamais vue)' "$OUT/ecran-$N.txt" 2>/dev/null | tr -d '\r' | paste -sd ';' -)
if [ -n "$CACHEE" ]; then
    rm -f "$OUT/passage-$N.json"
    echo "passage $N : l'app n'a pas été à l'écran jusqu'au bout ($CACHEE) : jeté"
    # Once only; never on a kept profile, which this pass has just warmed.
    if [ -z "${PASS_ECRAN_REJOUE:-}" ] && [ "${GARDER_PROFIL:-0}" != 1 ]; then
        echo "passage $N : rejoué"
        PASS_ECRAN_REJOUE=1 exec bash "$0" "$@"
    fi
    # Its own words: what plays a night reads them, a launcher in between does not always give the code 6 back.
    echo "passage $N : écran éteint, jeté pour de bon"
    noter_suite ecran
    exit 6
fi
COUPE=$(node "$HERE/internet-coupe.cjs" "$DEBUT_MS" "$FIN_MS" 2> "$OUT/internet-$N.txt")
if [ -n "$COUPE" ]; then
    rm -f "$OUT/passage-$N.json"
    echo "passage $N : internet coupé $COUPE : jeté"
    if [ -z "${PASS_INTERNET_REJOUE:-}" ] && [ "${GARDER_PROFIL:-0}" != 1 ]; then
        echo "passage $N : rejoué"
        PASS_INTERNET_REJOUE=1 exec bash "$0" "$@"
    fi
    echo "passage $N : internet coupé, jeté pour de bon"
    noter_suite internet
    exit 6
fi
# An exe newer than the copy migrates it during the pass: the pass then measured that migration, not the app (21 Dec 2026: the copy at
# generation 0, start-up 3815 ms instead of 528, taken for a regression for hours). Thrown away; two numbers, or nothing is judged.
GEN_APRES=$(node "$HERE/schema-generation.cjs" "$PROFIL" 2>/dev/null)
case "$GEN_AVANT/$GEN_APRES" in
    [0-9]*/[0-9]*)
        if [ "$GEN_APRES" -gt "$GEN_AVANT" ]; then
            echo "passage $N : MIGRATION MESURÉE — l'exe a monté la base du profil de la génération $GEN_AVANT à $GEN_APRES pendant le passage : jeté ; mettre une .aurora/profil-copie-gen$GEN_APRES, au schéma de cet exe, avant de mesurer"
            rm -f "$OUT/passage-$N.json"
            exit 7
        fi
        ;;
esac
if [ -f "$OUT/passage-$N.json" ]; then
    noter_suite mesure
else
    # The probe's last word, for the next passes and whoever reads the series.
    DERNIER=$(grep -av '^[[:space:]]*$' "$OUT/passage-$N.txt" 2>/dev/null | tail -n 1 | tr -d '\r' | cut -c1-200)
    # Never « ${DERNIER:-… n'a …} »: bash reads that apostrophe as a quote, up to the next one, lines below included.
    [ -n "$DERNIER" ] || DERNIER="la sonde n'a rien dit, code $code"
    echo "$DERNIER" > "$OUT/rien-$N.txt"
    noter_suite rien
    [ "$code" != 0 ] || code=1
    echo "passage $N : RIEN MESURÉ — $DERNIER"
fi
echo "passage $N : mesure code $code, fin $(date +%T)"
exit $code
