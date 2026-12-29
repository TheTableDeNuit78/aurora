#!/usr/bin/env bash
# The speed locks of the four screens, run again — at the end of every series and before every report (CLAUDE.md,
# « Chaque lenteur baissée reçoit un verrou »; window 1, 27 Nov 2026). 3 normal passes and 3 without animations, alternated, in
# the given exe (by default the one on Hugo's desktop, `.aurora/exe-a-tester` of the main folder), then check-speed-locks.mjs on
# every ceilings-*.json; then 3 short passes without animations where Series is visited first (#11 A), judged on
# series-first-ceilings-f1.json (about 1 min 15); then the sound's three locks (audio-relay-start.sh, window 5's 5-5 and 5-6: it runs this copy's Electron
# and its audio-relay-args.ts, not the exe; about 25 s more); then Direct's side list (live-list-speed.sh, window 5's 5-10 b: this
# copy's e2e build and the fake Xtream server, never Hugo's account; about 1 min 45 more, measured by window 5 at 07:06 on 27 Nov).
# Then the series import (import-speed.sh, window 4's 4-R4: about 12 s), then the series backdrop fill (backdrop-fill-speed.sh,
# window 4's C158 a: about 30 s, 7 rounds, measured by window 4 at 19:30 on 27 Nov) and, when it holds, a click made during the
# background work (background-click-speed.sh, window 3, 23 Dec), then « Actualiser »'s in-place update
# (refresh-speed.sh, window 5's R5-mesure, 30 Nov) and, when it holds, a click made during it (refresh-click-speed.sh, window 3,
# 23 Dec), then the guide refresh (epg-refresh-speed.sh, window 4's 4-17). About 8 min (a full pass: 59 s, with the reopened sheet and
# Nouveautés at its end). One heavy command at a time.
# --parties=<a,b,…> (window 2, 22 Dec 2026, C605 A: after an exe, only the locks of what its commits touched): only those parts, out of
# ecrans, series, son, lecteur, cadre, colonne, liste, import, m3u, telephone, fond, actualiser, guide, gestes, gestes-2, gestes-3, gestes-4, gestes-5, gestes-rouvrir, pages, vitrine, fiches, fiches-rouvertes, places, lecture, listes, molette, vu, telechargement, direct, direct-abord, hors-accueil, chaine, defile, ts, premier-clic, programmes, chargement, noms, moteur, base, petite-image, ouverture, lancement, lancement-serveur, cachee; a part not asked for counts as held. Without it: all of them, as before.
# Each part tells its passes the ceilings it will be judged on (SPEED_CEILINGS): the third pass is played only when it can still change what a
# lock says (passes-enough.mjs; window 6, 25 Dec 2026). TROIS_PASSAGES=1: always, to read in a replay the time a ceiling will be set on.
# Test: node --test tools/aurora-speed/run-speed-locks.test.cjs
# Usage: bash tools/aurora-speed/run-speed-locks.sh [--parties=<a,b,…>] [exe dir] [name]   → out in <main>/.aurora/speed-locks/<YYYYMMDD-HHMM>-<name>/
# Exit: check-speed-locks.mjs's (0 pass, 1 a lock fell, 3 machine loaded or the window changed between passes: run again), on the screens then on Series first, else the sound's when the screens held (1 a
# lock fell, 2 its probe failed, 3 loaded, 5 Hugo plays, 6 he played meanwhile), else the side list's when the sound held too (1 a
# lock fell, 2 no e2e build, 3 loaded, 5 Hugo plays), else the import's when the list held too (1 a lock fell, 2 the bench failed,
# 3 loaded, 5 Hugo plays, 6 he played meanwhile), else the backdrop fill's when the import held too (the same codes), else the
# in-place update's when the backdrop fill held too (the same codes), else the guide refresh's when the in-place update held too
# (the same codes), or 4 when a pass failed or parts were left out; 5 or 6 only when he plays and no part at all was measured, else 4; 64: an unknown
# or empty part, nothing run.
set -u
ALL_PARTS=ecrans,series,son,lecteur,cadre,colonne,liste,import,m3u,telephone,fond,actualiser,guide,gestes,gestes-2,gestes-3,gestes-4,gestes-5,gestes-rouvrir,pages,vitrine,fiches,fiches-rouvertes,places,lecture,listes,molette,vu,telechargement,direct,direct-abord,hors-accueil,chaine,defile,ts,premier-clic,programmes,chargement,noms,moteur,base,petite-image,ouverture,lancement,lancement-serveur,cachee
PARTS=$ALL_PARTS
case "${1:-}" in
    --parties=*)
        PARTS=${1#--parties=}
        shift
        ;;
    --*) echo "run-speed-locks.sh : argument inconnu « $1 » — rien lancé" >&2; exit 64 ;;
esac
[ -n "$PARTS" ] || { echo "run-speed-locks.sh : --parties est vide (parmi : $ALL_PARTS) — rien lancé" >&2; exit 64; }
for part in ${PARTS//,/ }; do
    case ",$ALL_PARTS," in
        *",$part,"*) ;;
        *) echo "run-speed-locks.sh : partie inconnue « $part » (parmi : $ALL_PARTS) — rien lancé" >&2; exit 64 ;;
    esac
done
# A control that can give nothing more stops there (window 6, 26 Dec 2026, 5-MESURE-RIEN-ECRIT-CONTINUE-F6; Hugo at 01:32: « le but est de moins
# perdre de temps possible »): pass.sh writes what each launch gave in $SPEED_SUITE, banc what each bench gave. He plays in two different parts in a row, or nothing measured in
# two different parts in a row (the app does not open: a minute a pass, for some forty parts) — one part alone that measures nothing is its own
# probe's trouble: the others go on. A game closed at once is kept a minute, long enough to refuse two parts: the control stops there too, and
# the parts left out are played again after the next exe. The parts already judged keep their word: code 4, never 5, which rejeu-apres-exe.sh throws away whole (window 5's review, 26 Dec 2026). The ones left out are said at the end.
ARRET="" PAS_JOUEES=""
arret() {
    local a="" b=""
    [ -z "$ARRET" ] || return 0
    # uniq: a part writes one line a refused pass; two lines left are two different parts
    { read -r a; read -r b; } < <(uniq "$SPEED_SUITE" 2>/dev/null | tail -n 2)
    case "$a|$b" in
        joue\ *\|joue\ *) ARRET="Hugo joue" ;;
        rien\ *\|rien\ *) ARRET="rien mesuré dans deux parties de suite, l'app ne s'ouvre pas ou la sonde tombe (voir $OUT/*/rien-1.txt)" ;;
        # each pass played twice, then thrown away: the same waste (window 2's review, 26 Dec 2026)
        ecran\ *\|ecran\ *) ARRET="écran éteint dans deux parties de suite" ;;
        internet\ *\|internet\ *) ARRET="internet coupé dans deux parties de suite" ;;
    esac
    [ -n "$ARRET" ]
}
wanted() {
    case ",$PARTS," in *",$1,"*) ;; *) return 1 ;; esac
    arret || return 0
    case ",$PAS_JOUEES," in *",$1,"*) ;; *) PAS_JOUEES=${PAS_JOUEES:+$PAS_JOUEES,}$1 ;; esac
    return 1
}
# A bench has no pass: without its word in the same list, a stop after it would say that nothing was measured, and its lock that fell would be thrown
# away with the series (window 4's review, 26 Dec 2026). 2, its own trouble, says nothing.
banc() { # <part> <its code>
    case "$2" in
        0 | 1 | 3) echo "mesure $1" >> "$SPEED_SUITE" ;;
        5 | 6) echo "joue $1" >> "$SPEED_SUITE" ;;
    esac
}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
. "$HERE/main-folder.sh"
MAIN=$(aurora_main_folder "$ROOT")
EXE=${1:-$MAIN/.aurora/exe-a-tester}
OUT=$MAIN/.aurora/speed-locks/$(date +%Y%m%d-%H%M)-${2:-exe}
mkdir -p "$OUT"
# A step that failed in a first pass does not stop the next ones here: the locks of every other step are judged (pass.sh, 23 Dec 2026).
export PASS_MALGRE=1
export SPEED_SUITE=$OUT/lancements.txt
echo "exe : $EXE ; sortie : $OUT ; parties : $PARTS"
# These parts play this copy's own code, never the exe given: said at the start, with a warning when the exe is another code. On 28 Dec 2026 at 10:26
# « the app before », asked for by its exe from the new code's copy, was the new code once more (window 2, 5-VERROUS-LISTE-DIT-UN-EXE-PAS-JOUE-F2).
COPY_PARTS=son,liste,import,telephone,fond,actualiser,guide,noms,moteur,base,petite-image
here=""
for part in ${PARTS//,/ }; do
    case ",$COPY_PARTS," in *",$part,"*) here=${here:+$here,}$part ;; esac
done
if [ -n "$here" ]; then
    own=$(git -C "$ROOT" rev-parse --short=10 HEAD 2>/dev/null)
    given=$(tr -d '\r\n ' 2>/dev/null < "$EXE/resources/aurora-commit.txt")
    echo "jouées sur le code de cette copie (${own:-commit inconnu}, $ROOT), jamais sur l'exe donné : $here"
    if [ -n "$given" ] && ! git -C "$ROOT" diff --quiet "$given" HEAD -- apps libs patches package.json pnpm-lock.yaml ':!apps/*-e2e' ':!*.spec.ts' 2>/dev/null; then
        echo "ATTENTION : l'exe donné est $given, un autre code : ces parties ne disent rien de lui"
    fi
fi
failed=0
code=0 premiere=0 son=0 lecteur=0 cadre=0 colonne=0 liste=0 import=0 m3u=0 telephone=0 fond=0 actualiser=0 guide=0 gestes=0 gestes2=0 gestes3=0 gestes4=0 gestes5=0 rouvrir=0 pages=0 vitrine=0 fiches=0 rouvertes=0 places=0 lecture=0 listes=0 molette=0 vu=0 telechargement=0 direct=0 abord=0 hors=0 chaine=0 defile=0 ts=0 premierclic=0 programmes=0 chargement=0 noms=0 moteur=0 base=0 petiteimage=0 ouverture=0 lancement=0 serveur=0 cachee=0
if wanted ecrans; then
    for n in 1 2 3; do
        SPEED_CEILINGS=all bash "$HERE/pass.sh" $n "$OUT/normal" "$EXE" || failed=1
        SPEED_CEILINGS=all SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/normal" "$OUT/reduit" | tee "$OUT/verrous.txt"
    code=${PIPESTATUS[0]}
fi
# Series visited first (#11 A, window 1): 3 short passes without animations (Series, Live, Series again), judged on their own
# ceilings — series-first-ceilings-f1.json, which no ceilings-*.json glob takes. No cost lock there: the same directory is given
# twice. About 1 min 15 more.
if wanted series; then
    for n in 1 2 3; do
        SPEED_CEILINGS=series-first-ceilings-f1.json MESURE_SERIES_D_ABORD=1 SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/series-d-abord" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/series-d-abord" "$OUT/series-d-abord" "$HERE/series-first-ceilings-f1.json" |
        tee "$OUT/series-d-abord.txt"
    premiere=${PIPESTATUS[0]}
fi
[ "$code" = 0 ] && code=$premiere
if wanted son; then
    bash "$HERE/audio-relay-start.sh" "$OUT/son" | tee "$OUT/son.txt"
    son=${PIPESTATUS[0]}
    banc son "$son"
fi
# The player's gestures (window 5's 5-LECTEUR-GESTES-F5, 22 Dec 2026): pause, ten seconds, volume, speed, picture, sound, full screen, the keys,
# the small player — from the gesture to what it changes in the film and on the screen, in the exe, judged on lecteur-ceilings-f5.json. The film
# is this PC's (lecteur-serveur.cjs): nothing is asked of Hugo's provider.
# Without its ceilings (set on the first measure) the part says so and measures nothing.
if wanted lecteur && [ ! -f "$HERE/lecteur-ceilings-f5.json" ]; then
    echo "partie lecteur : pas encore de plafonds (lecteur-ceilings-f5.json) — rien mesuré"
elif wanted lecteur; then
    SPEED_CEILINGS=lecteur-ceilings-f5.json bash "$HERE/lecteur-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/lecteur-normal" "$OUT/lecteur-reduit" "$HERE/lecteur-ceilings-f5.json" |
        tee "$OUT/lecteur.txt"
    lecteur=${PIPESTATUS[0]}
fi
# The app's frame, « Mauvaise fiche ? » and a big M3U source (window 6's 5-DEUX-VERROUS-CONTROLE-F1, 23 Dec 2026): a tab, the hero's arrows, a
# rail, a column, a filter, a wrong sheet corrected, 10 000 channels in 100 groups — from the gesture to what it changes on the screen, in the exe.
# The channels are written into the pass's copy before the exe opens, every address dead on this PC: nothing leaves for the provider.
# Judged on cadre-ceilings-f6.json (no ceilings-*.json glob takes it); until it is here the part says so and measures nothing.
if wanted cadre && [ ! -f "$HERE/cadre-ceilings-f6.json" ]; then
    echo "partie cadre : pas encore de plafonds (cadre-ceilings-f6.json) — rien mesuré"
elif wanted cadre; then
    for n in 1 2 3; do
        SPEED_CEILINGS=cadre-ceilings-f6.json SPEED_PROBE=gestures-f6/measure-suite-4.cjs SPEED_BEFORE_EXE=gestures-f6/semer.cjs bash "$HERE/pass.sh" $n "$OUT/cadre-normal" "$EXE" || failed=1
        SPEED_CEILINGS=cadre-ceilings-f6.json SPEED_PROBE=gestures-f6/measure-suite-4.cjs SPEED_BEFORE_EXE=gestures-f6/semer.cjs SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/cadre-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/cadre-normal" "$OUT/cadre-reduit" "$HERE/cadre-ceilings-f6.json" |
        tee "$OUT/cadre.txt"
    cadre=${PIPESTATUS[0]}
fi
# Searching Direct's column, the channel list in full screen, the TV guide with the arrows (window 6's 5-DEUX-VERROUS-CONTROLE-F1, 23 Dec 2026). A
# channel is chosen, its stream stopped before it leaves (direct-guide-flux.cjs), like the « direct » part.
# Judged on colonne-ceilings-f6.json (no ceilings-*.json glob takes it); until it is here the part says so and measures nothing.
if wanted colonne && [ ! -f "$HERE/colonne-ceilings-f6.json" ]; then
    echo "partie colonne : pas encore de plafonds (colonne-ceilings-f6.json) — rien mesuré"
elif wanted colonne; then
    for n in 1 2 3; do
        SPEED_CEILINGS=colonne-ceilings-f6.json SPEED_PROBE=gestures-f6/measure-suite-5.cjs bash "$HERE/pass.sh" $n "$OUT/colonne-normal" "$EXE" || failed=1
        SPEED_CEILINGS=colonne-ceilings-f6.json SPEED_PROBE=gestures-f6/measure-suite-5.cjs SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/colonne-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/colonne-normal" "$OUT/colonne-reduit" "$HERE/colonne-ceilings-f6.json" |
        tee "$OUT/colonne.txt"
    colonne=${PIPESTATUS[0]}
fi
if wanted liste; then
    bash "$HERE/live-list-speed.sh" "$OUT/liste" | tee "$OUT/liste.txt"
    liste=${PIPESTATUS[0]}
    banc liste "$liste"
fi
# The series import (window 4's 4-R4, 27 Nov 2026): this copy's Electron as node on in-memory databases, judged on
# import-ceilings-f4.json against a witness that runs none of the app's code. About 12 s more.
if wanted import; then
    bash "$HERE/import-speed.sh" "$OUT/import" | tee "$OUT/import-verrou.txt"
    import=${PIPESTATUS[0]}
    banc import "$import"
fi
# Four gestures on an M3U source (window 8's 5-M3U-NUMERO-TOUT-DE-SUITE-F8 and 5-M3U-CHAQUE-LETTRE-F8, 23 Dec 2026): a channel searched, the search
# cleared, a channel started by its number, a film's link copied from the player — from the key to what it changes on the screen, in the exe. The source of the copy becomes a made-up list first
# (semer-m3u.cjs): every address is dead, nothing is asked of Hugo's provider. Judged on m3u-ceilings-f8.json; until it is here the part
# says so and measures nothing, like the gestures below.
if wanted m3u && [ ! -f "$HERE/m3u-ceilings-f8.json" ]; then
    echo "partie m3u : pas encore de plafonds (m3u-ceilings-f8.json) — rien mesuré"
elif wanted m3u; then
    for n in 1 2 3; do
        SPEED_CEILINGS=m3u-ceilings-f8.json SPEED_BEFORE_EXE=semer-m3u.cjs SPEED_PROBE=measure-m3u.cjs bash "$HERE/pass.sh" $n "$OUT/m3u-normal" "$EXE" || failed=1
        SPEED_CEILINGS=m3u-ceilings-f8.json SPEED_BEFORE_EXE=semer-m3u.cjs SPEED_PROBE=measure-m3u.cjs SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/m3u-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/m3u-normal" "$OUT/m3u-reduit" "$HERE/m3u-ceilings-f8.json" |
        tee "$OUT/m3u.txt"
    m3u=${PIPESTATUS[0]}
fi
# The phone's gestures (window 8, 23 Dec 2026): this copy's built web app in the PC's browser at a phone's size, slowed down four times
# (telephone-gestes.sh) — no exe, no real account. Judged on telephone-ceilings-f8.json, its witness a loop that runs none of the app's code;
# until it is here the part says so and measures nothing, like the gestures below. A gesture that failed: 4, nothing judged.
if wanted telephone && [ ! -f "$HERE/telephone-ceilings-f8.json" ]; then
    echo "partie telephone : pas encore de plafonds (telephone-ceilings-f8.json) — rien mesuré"
elif wanted telephone; then
    bash "$HERE/telephone-gestes.sh" "$OUT" | tee "$OUT/telephone-mesure.txt"
    telephone=${PIPESTATUS[0]}
    if [ "$telephone" = 0 ]; then
        node "$HERE/check-speed-locks.mjs" "$OUT/telephone-normal" "$OUT/telephone-reduit" "$HERE/telephone-ceilings-f8.json" |
            tee "$OUT/telephone.txt"
        telephone=${PIPESTATUS[0]}
    fi
    banc telephone "$telephone"
fi
# The series backdrop fill (window 4's C158 a, 27 Nov 2026): the database worker's longest block while it fills the backdrops
# once per account, the same way, judged on backdrop-fill-ceilings-f4.json. About 30 s more. Then, when it holds, what a click made
# during the background work waits for (window 3's 5-PLAFONDS-TRAVAUX-DE-FOND-F3, 23 Dec 2026), judged on
# background-click-ceilings-f3.json: the last line of the output is always the verdict that counts. Without these ceilings the
# part says so and does not measure the click.
if wanted fond; then
    bash "$HERE/backdrop-fill-speed.sh" "$OUT/fond" | tee "$OUT/fond-verrou.txt"
    fond=${PIPESTATUS[0]}
    banc fond "$fond"
    if [ ! -f "$HERE/background-click-ceilings-f3.json" ]; then
        echo "un clic pendant les travaux de fond : pas encore de plafonds (background-click-ceilings-f3.json) — pas mesuré"
    elif [ "$fond" = 0 ]; then
        bash "$HERE/background-click-speed.sh" "$OUT/clic-fond" | tee -a "$OUT/fond-verrou.txt"
        fond=${PIPESTATUS[0]}
    fi
fi
# « Actualiser »'s in-place update (window 5's R5-mesure, 30 Nov 2026): this copy's Electron as node on in-memory databases, the
# update of a catalog the size of Hugo's movies judged on refresh-ceilings-f5.json against a witness that runs none of the
# app's code. No window, no network. Then, when it holds, what a click made meanwhile waits for (window 3's
# 5-ACTUALISER-CATALOGUE-A-PART-F3, 23 Dec 2026), judged on refresh-click-ceilings-f3.json: the last line of the output is always
# the verdict that counts. Without these ceilings the part says so and does not measure the click.
if wanted actualiser; then
    bash "$HERE/refresh-speed.sh" "$OUT/actualiser" | tee "$OUT/actualiser-verrou.txt"
    actualiser=${PIPESTATUS[0]}
    banc actualiser "$actualiser"
    if [ ! -f "$HERE/refresh-click-ceilings-f3.json" ]; then
        echo "un clic pendant « Actualiser » : pas encore de plafonds (refresh-click-ceilings-f3.json) — pas mesuré"
    elif [ "$actualiser" = 0 ]; then
        bash "$HERE/refresh-click-speed.sh" "$OUT/clic" | tee -a "$OUT/actualiser-verrou.txt"
        actualiser=${PIPESTATUS[0]}
    fi
fi
# The guide refresh (window 4's 4-17, 12 Dec 2026): this copy's Electron as node on database files in the temporary folder, the
# re-import of a guide whose every programme is already held, judged on epg-refresh-ceilings-f4.json against a witness that runs
# none of the app's code. No window, no network.
if wanted guide; then
    bash "$HERE/epg-refresh-speed.sh" "$OUT/guide" | tee "$OUT/guide-verrou.txt"
    guide=${PIPESTATUS[0]}
    banc guide "$guide"
fi
# The gestures (window 1's 5-GESTES-F1, 22 Dec 2026): a star, a menu, a window that opens or closes, a setting — from the gesture to
# what it changes on the screen, in the exe, judged on gestes-ceilings-f1.json (no ceilings-*.json glob takes it).
# Until its ceilings are here the part says so and measures nothing: the gesture parts of windows 3, 4 and 5 stand on it and do not wait
# for its measure (window 3, 22 Dec 2026).
if wanted gestes && [ ! -f "$HERE/gestes-ceilings-f1.json" ]; then
    echo "partie gestes : pas encore de plafonds (gestes-ceilings-f1.json) — rien mesuré"
elif wanted gestes; then
    for n in 1 2 3; do
        SPEED_CEILINGS=gestes-ceilings-f1.json SPEED_PROBE=measure-gestes.cjs bash "$HERE/pass.sh" $n "$OUT/gestes-normal" "$EXE" || failed=1
        SPEED_CEILINGS=gestes-ceilings-f1.json SPEED_PROBE=measure-gestes.cjs SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/gestes-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/gestes-normal" "$OUT/gestes-reduit" "$HERE/gestes-ceilings-f1.json" |
        tee "$OUT/gestes.txt"
    gestes=${PIPESTATUS[0]}
fi
# The three other suites of the same probe (window 7's 5-GESTES-SUITES-REJEU-F7, 23 Dec 2026): the History, the Favorites, a guide bound to a channel,
# the search's « Préviens-moi », the accounts (2); full Downloads and every page of the Settings (3); an M3U source's sort and menu, a column
# widened (4); what a card's menu does, an episode, the Favorites sorted and emptied, a source's details, its removal undone (5);
# ten pages opened again, from the click to what they show (rouvrir, window 4's 5-SONDE-PAGES-ROUVERTES-F4: its own data, gestes-rouvrir-semer.cjs). And the pages (window 2's probe, 5-DEPART-MESURES-F2): Favorites, History, Downloads, Accounts, Settings, an actor — from the
# click to the page. The downloads of suites 3 and 5 are made up, written into the pass's copy before the exe opens (gestes-semer.cjs); nothing is played.
# Each on its own ceilings (no ceilings-*.json glob takes them); until they are here the part says so and measures nothing, like the others.
# A ceilings file that says « "tours": 4 » (window 7, 25 Dec 2026, 5-MESURE-TOURS-DE-PLUS-F7) is played in one launch of four rounds a side, in
# place of three of two: as many warm times for fewer launches (about 20 s each, a round of gestures about 26). Only its probe can play more
# rounds (measure-gestes.cjs); with another, the judge has too few values and says so (3).
probe_part() { # <part> <its probe> <its ceilings>, and the probe's own variables before the call
    local n rounds launches="1 2 3"
    if [ ! -f "$HERE/$3" ]; then
        echo "partie $1 : pas encore de plafonds ($3) — rien mesuré"
        return 0
    fi
    rounds=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).tours || ''" "$HERE/$3")
    [ -n "$rounds" ] && launches=1
    for n in $launches; do
        SPEED_ROUNDS=$rounds SPEED_CEILINGS=$3 SPEED_PROBE=$2 bash "$HERE/pass.sh" $n "$OUT/$1-normal" "$EXE" || failed=1
        SPEED_ROUNDS=$rounds SPEED_CEILINGS=$3 SPEED_PROBE=$2 SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/$1-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/$1-normal" "$OUT/$1-reduit" "$HERE/$3" | tee "$OUT/$1.txt"
    return "${PIPESTATUS[0]}"
}
if wanted gestes-2; then
    GESTES_SUITE=2 probe_part gestes-2 measure-gestes.cjs gestes-2-ceilings-f1.json
    gestes2=$?
fi
if wanted gestes-3; then
    GESTES_SUITE=3 SPEED_BEFORE_EXE=gestes-semer.cjs probe_part gestes-3 measure-gestes.cjs gestes-3-ceilings-f1.json
    gestes3=$?
fi
if wanted gestes-4; then
    GESTES_SUITE=4-f1 probe_part gestes-4 measure-gestes.cjs gestes-4-ceilings-f1.json
    gestes4=$?
fi
if wanted gestes-5; then
    GESTES_SUITE=5-f1 SPEED_BEFORE_EXE=gestes-semer.cjs probe_part gestes-5 measure-gestes.cjs gestes-5-ceilings-f1.json
    gestes5=$?
fi
if wanted gestes-rouvrir; then
    GESTES_SUITE=rouvrir SPEED_BEFORE_EXE=gestes-rouvrir-semer.cjs probe_part gestes-rouvrir measure-gestes.cjs gestes-rouvrir-ceilings-f4.json
    rouvrir=$?
fi
if wanted pages; then
    probe_part pages measure-pages.cjs pages-ceilings-f2.json
    pages=$?
fi
# Movies' big picture (window 6's 5-FILMS-VITRINE-RENAIT-CATEGORIE-F6 and 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6, 24 Dec 2026): Movies opened as soon as
# Home is there, how many times the row of thumbnails moves; then a category and « Tout », whether the big picture is built again and how long it
# is gone. Nothing is played, no provider asked.
if wanted vitrine; then
    probe_part vitrine measure-vitrine.cjs vitrine-ceilings-f6.json
    vitrine=$?
fi
# Live visited first, right after the launch (window 4's 5-DIRECT-1RE-VISITE-LUE-D-AVANCE-F4, 24 Dec 2026): the full pass only opens it after
# Movies, which already read its channels. Short passes of the screens' own probe: Live, Movies, Live again. No channel is played.
if wanted direct-abord; then
    MESURE_DIRECT_D_ABORD=1 probe_part direct-abord measure.cjs direct-abord-ceilings-f4.json
    abord=$?
fi
# Series visited first after the catalog changed while another page than Home was open (window 4's
# 5-PAGES-LUES-D-AVANCE-HORS-DE-L-ACCUEIL-F4, 24 Dec 2026): what Home had read ahead is no longer the database's. Series, Live, Series again;
# nothing is played, no provider asked.
if wanted hors-accueil; then
    MESURE_HORS_ACCUEIL=1 probe_part hors-accueil measure.cjs hors-accueil-ceilings-f4.json
    hors=$?
fi
# A sheet's gestures (window 4's 5-FICHES-F4, 22 Dec 2026): a season, an actor, a saga, the versions — opened, searched, left. Hugo's provider answers
# its sheets only: no stream, his one place is not taken. All its 33 gestures since 26 Dec 2026, no longer the short suite: about 2 min 30 a pass.
if wanted fiches; then
    FICHES_SUITE=fiches probe_part fiches gestures-f4/gestes-fiche/measure-fiches.cjs fiches-ceilings-f4.json
    fiches=$?
fi
# A sheet opened again after its film or its episode was played here (window 2's 5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3, 24 Dec 2026): how long the
# sheet, already on the screen, shows another place than the one just left — its bar, its button, its season. The film and the episodes are this
# PC's (lecteur-serveur.cjs). Three passes without animations: the same directory is given twice, like the first loading — no cost lock there.
# Without its ceilings (set on the first measure) the part says so and measures nothing.
if wanted fiches-rouvertes && [ ! -f "$HERE/fiches-rouvertes-ceilings-f2.json" ]; then
    echo "partie fiches-rouvertes : pas encore de plafonds (fiches-rouvertes-ceilings-f2.json) — rien mesuré"
elif wanted fiches-rouvertes; then
    SPEED_CEILINGS=fiches-rouvertes-ceilings-f2.json bash "$HERE/fiches-rouvertes-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/fiches-rouvertes" "$OUT/fiches-rouvertes" "$HERE/fiches-rouvertes-ceilings-f2.json" |
        tee "$OUT/fiches-rouvertes.txt"
    rouvertes=${PIPESTATUS[0]}
fi
# What is first shown out of its place (window 7's 5-ACCUEIL-RANGEE-DEBUT-1RE-IMAGE-F7 and 5-GUIDE-DIRECT-PLACE-1RE-IMAGE-F7, 22 Dec 2026): the ms to
# its right place, and the frames painted before. Between 23:15 and 0:25 it waits: the guide's day changes at midnight.
if wanted places && [ ! -f "$HERE/places-ceilings-f4.json" ]; then
    echo "partie places : pas encore de plafonds (places-ceilings-f4.json) — rien mesuré"
elif wanted places; then
    SPEED_CEILINGS=places-ceilings-f4.json bash "$HERE/f4-passages.sh" places "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/places-normal" "$OUT/places-reduit" "$HERE/places-ceilings-f4.json" |
        tee "$OUT/places.txt"
    places=${PIPESTATUS[0]}
fi
# Resume, the episodes, an account that loads (window 4, 22 Dec 2026): from the gesture to the picture, on this PC's film.
if wanted lecture && [ ! -f "$HERE/lecture-ceilings-f4.json" ]; then
    echo "partie lecture : pas encore de plafonds (lecture-ceilings-f4.json) — rien mesuré"
elif wanted lecture; then
    SPEED_CEILINGS=lecture-ceilings-f4.json bash "$HERE/f4-passages.sh" lecture "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/lecture-normal" "$OUT/lecture-reduit" "$HERE/lecture-ceilings-f4.json" |
        tee "$OUT/lecture.txt"
    lecture=${PIPESTATUS[0]}
fi
# A list's gestures (window 3's 5-FILMS-F3, 5-SERIES-F3 and 5-RECHERCHE-FILTRES-F3, 22 Dec 2026): a category, a sort, a filter, a letter, the next
# cards, a sheet left — from the gesture to what it changes on the screen, in the exe. A pass: about 1 min 45.
if wanted listes; then
    probe_part listes measure-listes.cjs listes-ceilings-f3.json
    listes=$?
fi
# The wheel over the cards of Movies, Series and Nouveautés (window 8's 5-CARTES-FLOU-SOUS-FOND-PLEIN-F8 and 5-MOLETTE-SANS-MOUVEMENT-DE-SURVOL-F8,
# window 3's 5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3, 25 Dec 2026), then over Home, Live's tiles and its categories' window
# (5-MOLETTE-ACCUEIL-F3, 5-MOLETTE-TUILES-DU-DIRECT-F3, 5-MOLETTE-CATEGORIES-F8; no channel is played): down a list never seen, then back up the
# same cards, the mouse over them — the ms its frames lose for 1 000 px. What the animations cost is a lock of its own: a card's hover, played on each card that passes, shows nowhere else.
if wanted molette; then
    GESTES='^films-categories-tri-(ouvrir|choisir)$|^(films|series|nouveautes|accueil|direct-tuiles|direct-categories)-molette-(descente|remontee)$' probe_part molette measure-listes.cjs molette-ceilings-f8.json
    molette=$?
fi
# « Vu », « Retirer » and « Copier le lien » (window 4's 5-VU-AU-CLIC-F4, 22 Dec 2026), on a sheet and on a card. No stream either.
if wanted vu; then
    FICHES_SUITE=vu probe_part vu gestures-f4/gestes-fiche/measure-fiches.cjs vu-ceilings-f4.json
    vu=$?
fi
# A paused download resumed (window 4's 5-REPRENDRE-TELECHARGEMENT-AU-CLIC-F4, 22 Dec 2026): from the click to the button that changed. The file is
# this PC's, written inside the pass's copy of the profile.
if wanted telechargement && [ ! -f "$HERE/telechargement-ceilings-f4.json" ]; then
    echo "partie telechargement : pas encore de plafonds (telechargement-ceilings-f4.json) — rien mesuré"
elif wanted telechargement; then
    SPEED_CEILINGS=telechargement-ceilings-f4.json bash "$HERE/f4-passages.sh" telechargement "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/telechargement-normal" "$OUT/telechargement-reduit" "$HERE/telechargement-ceilings-f4.json" |
        tee "$OUT/telechargement.txt"
    telechargement=${PIPESTATUS[0]}
fi
# Direct's and the TV guide's gestures (window 5's 5-DIRECT-F5 and 5-GUIDE-F5, 22 Dec 2026): sort, fold, open the guide, search it. A
# channel is chosen, its stream stopped before it leaves (direct-guide-flux.cjs): the provider has one place, it is Hugo's.
# On his imported guide, put in each pass's copy (guide-importe.cjs, window 1, 24 Dec 2026): its ceilings were measured on it.
# Without its ceilings (set on the first measure) the part says so and measures nothing, like the gestures above.
if wanted direct && [ ! -f "$HERE/direct-guide-ceilings-f5.json" ]; then
    echo "partie direct : pas encore de plafonds (direct-guide-ceilings-f5.json) — rien mesuré"
elif wanted direct; then
    for n in 1 2 3; do
        SPEED_CEILINGS=direct-guide-ceilings-f5.json GUIDE_IMPORTE=1 SPEED_BEFORE_EXE=guide-importe.cjs SPEED_PROBE=measure-direct-guide.cjs bash "$HERE/pass.sh" $n "$OUT/direct-normal" "$EXE" || failed=1
        SPEED_CEILINGS=direct-guide-ceilings-f5.json GUIDE_IMPORTE=1 SPEED_BEFORE_EXE=guide-importe.cjs SPEED_PROBE=measure-direct-guide.cjs SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/direct-reduit" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/direct-normal" "$OUT/direct-reduit" "$HERE/direct-guide-ceilings-f5.json" |
        tee "$OUT/direct.txt"
    direct=${PIPESTATUS[0]}
fi
# The same two screens while a channel plays (window 5, 23 Dec 2026): another channel, its other version, the strip under the player, the
# guide opened over it. The channel is this PC's (chaine-serveur.cjs): nothing is asked of Hugo's
# provider. Without its ceilings (set on the first measure) the part says so and measures nothing.
if wanted chaine && [ ! -f "$HERE/chaine-ceilings-f5.json" ]; then
    echo "partie chaine : pas encore de plafonds (chaine-ceilings-f5.json) — rien mesuré"
elif wanted chaine; then
    SPEED_CEILINGS=chaine-ceilings-f5.json bash "$HERE/chaine-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/chaine-normal" "$OUT/chaine-reduit" "$HERE/chaine-ceilings-f5.json" |
        tee "$OUT/chaine.txt"
    chaine=${PIPESTATUS[0]}
fi
# Movies scrolled while a channel plays in the small player (window 3's 5-PLAFOND-DIRECT-DECOUPE-F3, 23 Dec 2026): the longest wait between
# two pictures of the app when a piece of the channel arrives. The channel is this PC's (defile-serveur.cjs). Without its ceilings (set on
# the first measure) the part says so and measures nothing.
if wanted defile && [ ! -f "$HERE/defile-ceilings-f3.json" ]; then
    echo "partie defile : pas encore de plafonds (defile-ceilings-f3.json) — rien mesuré"
elif wanted defile; then
    SPEED_CEILINGS=defile-ceilings-f3.json bash "$HERE/defile-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/defile-normal" "$OUT/defile-reduit" "$HERE/defile-ceilings-f3.json" |
        tee "$OUT/defile.txt"
    defile=${PIPESTATUS[0]}
fi
# A `.ts` channel opened, from the click to its first picture (window 3's 5-CHAINES-TS-DEPART-PLAFOND-F3, 29 Dec 2026): the first one, then from one to
# the next, its pieces prepared in a worker of their own. The channels are this PC's (ts-serveur.cjs). Without its ceilings (set on the first
# measure) the part says so and measures nothing.
if wanted ts && [ ! -f "$HERE/ts-ceilings-f3.json" ]; then
    echo "partie ts : pas encore de plafonds (ts-ceilings-f3.json) — rien mesuré"
elif wanted ts; then
    SPEED_CEILINGS=ts-ceilings-f3.json bash "$HERE/ts-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/ts-normal" "$OUT/ts-reduit" "$HERE/ts-ceilings-f3.json" |
        tee "$OUT/ts.txt"
    ts=${PIPESTATUS[0]}
fi
# The first click on Movies, the pointer on its tab first, then Movies open while its lists are read again (window 3's
# 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3, 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3 and 5-FILMS-DOUBLONS-RELUS-LISTE-NEUVE-F3, 24 Dec 2026). No stream.
if wanted premier-clic; then
    probe_part premier-clic measure-premier-clic.cjs premier-clic-ceilings-f3.json
    premierclic=$?
fi
# Direct scrolled without a stop (window 2's 5-DIRECT-LIGNES-… and 5-DIRECT-TUILES-PROGRAMME-300-MS-F6, 24 Dec 2026): how long a channel that passes
# stays on the screen without its programme — the tiles, then the list beside a playing channel. The guide is made up and written into the pass's copy
# (semer-programmes.cjs), the provider is this PC's and has none (programmes-passages.sh). Without its ceilings (set on the first measure) the
# part says so and measures nothing.
if wanted programmes && [ ! -f "$HERE/programmes-ceilings-f2.json" ]; then
    echo "partie programmes : pas encore de plafonds (programmes-ceilings-f2.json) — rien mesuré"
elif wanted programmes; then
    SPEED_CEILINGS=programmes-ceilings-f2.json bash "$HERE/programmes-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/programmes-normal" "$OUT/programmes-reduit" "$HERE/programmes-ceilings-f2.json" |
        tee "$OUT/programmes.txt"
    programmes=${PIPESTATUS[0]}
fi
# The first loading of a new account as big as Hugo's (window 1's 5-PREMIER-CHARGEMENT-LISTES-A-LA-SUITE-F6, 24 Dec 2026): what the app keeps
# waiting by itself, and how long after a list is received the next one is asked for. The provider is this PC's (chargement-serveur.cjs).
# Three passes without animations, about a minute each: the same directory is given twice, like Series first — no cost lock there. Without its
# ceilings (set on the first measure) the part says so and measures nothing.
if wanted chargement && [ ! -f "$HERE/chargement-ceilings-f1.json" ]; then
    echo "partie chargement : pas encore de plafonds (chargement-ceilings-f1.json) — rien mesuré"
elif wanted chargement; then
    SPEED_CEILINGS=chargement-ceilings-f1.json bash "$HERE/chargement-passages.sh" "$OUT" "$EXE" || failed=1
    node "$HERE/check-speed-locks.mjs" "$OUT/chargement" "$OUT/chargement" "$HERE/chargement-ceilings-f1.json" |
        tee "$OUT/chargement.txt"
    chargement=${PIPESTATUS[0]}
fi
# The card names read first at every start (5-NOMS-DES-CARTES-PLAFOND-25, windows 8 and 5, 23 Dec 2026): this copy's Electron as
# node on a database file in the temporary folder, a table the size of Hugo's, judged on his own ceiling, 25 ms. No window, no
# network. Without its ceilings (its witness set on the first measure), the part says so and measures nothing.
if wanted noms && [ ! -f "$HERE/card-titles-ceilings-f5.json" ]; then
    echo "partie noms : pas encore de plafonds (card-titles-ceilings-f5.json) — rien mesuré"
elif wanted noms; then
    bash "$HERE/card-titles-speed.sh" "$OUT/noms" | tee "$OUT/noms-verrou.txt"
    noms=${PIPESTATUS[0]}
    banc noms "$noms"
fi
# The engine's gestures without a screen (window 5's 5-PLAFONDS-DU-MOTEUR-F5, 23 Dec 2026): a full guide decoded, five requests in a
# row, 600 titles read at once, what 500 channels show now, the phone's search and its catalog — this copy's Electron as node, a portal
# of this PC and a database file in the temporary folder. No window, no network. Without its ceilings (set on the first measure) the part says so and measures nothing.
if wanted moteur && [ ! -f "$HERE/engine-ceilings-f5.json" ]; then
    echo "partie moteur : pas encore de plafonds (engine-ceilings-f5.json) — rien mesuré"
elif wanted moteur; then
    bash "$HERE/engine-speed.sh" "$OUT/moteur" | tee "$OUT/moteur-verrou.txt"
    moteur=${PIPESTATUS[0]}
    banc moteur "$moteur"
fi
# Seven requests of the database worker (window 6's 5-DEUX-VERROUS-CONTROLE-F1, 24 Dec 2026): a search by the French names, « À la télé »,
# the countries of Home's titles, a batch of TMDB names, « does the account hold films », 200 TMDB titles looked for, « French only » put on 100 reads — this copy's Electron
# as node on a made-up base the size of Hugo's, in the temporary folder. No window, no network. Without its ceilings the part says so and
# measures nothing.
if wanted base && [ ! -f "$HERE/base-ceilings-f6.json" ]; then
    echo "partie base : pas encore de plafonds (base-ceilings-f6.json) — rien mesuré"
elif wanted base; then
    bash "$HERE/base-speed.sh" "$OUT/base" | tee "$OUT/base-verrou.txt"
    base=${PIPESTATUS[0]}
    banc base "$base"
fi
# The small picture above the bar of a film kept on the PC (window 2, 29 Dec 2026, 5-PETITE-IMAGE-1RE-FOIS-FILM-FIGE-300MS-F6): the first one froze the
# film 256 to 321 ms — the longest time the film stands still after each, a real 4K film of the disk in this copy's Electron, on the hidden desktop. No
# Aurora.exe, no provider. About a minute. Without its ceilings the part says so and measures nothing.
if wanted petite-image && [ ! -f "$HERE/film-picture-ceilings-f2.json" ]; then
    echo "partie petite-image : pas encore de plafonds (film-picture-ceilings-f2.json) — rien mesuré"
elif wanted petite-image; then
    bash "$HERE/film-picture-speed.sh" "$OUT/petite-image" | tee "$OUT/petite-image-verrou.txt"
    petiteimage=${PIPESTATUS[0]}
    banc petite-image "$petiteimage"
fi
# The page the PC serves to a phone (window 4's 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4, 23 Dec 2026): the exe's page, this copy's server, a
# browser with no window — the time to the first screen and what the PC sends, at the first opening and after Aurora started again.
# About 40 s. No Aurora.exe, no account. Without its ceilings (set on the first measure) the part says so and measures nothing.
if wanted ouverture && [ ! -f "$HERE/phone-page-ceilings-f4.json" ]; then
    echo "partie ouverture : pas encore de plafonds (phone-page-ceilings-f4.json) — rien mesuré"
elif wanted ouverture; then
    bash "$HERE/phone-page-speed.sh" "$OUT/ouverture" "$EXE" | tee "$OUT/ouverture-verrou.txt"
    ouverture=${PIPESTATUS[0]}
    banc ouverture "$ouverture"
fi
# The launch judged alone after an app (window 1, 29 Dec 2026, 5-LANCEMENT-SEUL-APRES-UNE-APP-F1): the four screens' part reads the same three times, but
# GitHub now plays that part after an app, and its machines cannot judge a launch (window 4, three tries). The short pass of « Live first »: the launch,
# then Live, Movies and Live again, its witness; with no witness nothing would ever be judged. Without animations only: no lock of the launch
# reads the other passes. The same directory is given twice, as for Series first.
if wanted lancement && [ ! -f "$HERE/lancement-ceilings-f1.json" ]; then
    echo "partie lancement : pas encore de plafonds (lancement-ceilings-f1.json) — rien mesuré"
elif wanted lancement; then
    for n in 1 2 3; do
        SPEED_CEILINGS=lancement-ceilings-f1.json SPEED_PROBE=measure.cjs MESURE_DIRECT_D_ABORD=1 SANS_ANIMATIONS=1 bash "$HERE/pass.sh" $n "$OUT/lancement" "$EXE" || failed=1
    done
    node "$HERE/check-speed-locks.mjs" "$OUT/lancement" "$OUT/lancement" "$HERE/lancement-ceilings-f1.json" |
        tee "$OUT/lancement.txt"
    lancement=${PIPESTATUS[0]}
fi
# The launch with the phone's server on, as at Hugo's (window 4's 5-LANCEMENT-SERVEUR-TELEPHONE-SANS-ATTENDRE-F4, 25 Dec 2026): waited for again
# before the page, it would keep the window hidden and no other part would see it — it is off in every copy of the profile, and their times start at
# the page. The launch alone, from the open debugging port to the page; a pass that server never answered in is no measure (measure.cjs). It listens
# on this PC alone (phone-server-on.cjs). About 10 s a pass.
if wanted lancement-serveur; then
    MESURE_DEMARRAGE_SEUL=1 MESURE_SERVEUR_TELEPHONE=1 SPEED_BEFORE_EXE=phone-server-on.cjs probe_part lancement-serveur measure.cjs lancement-serveur-ceilings-f4.json
    serveur=$?
fi
# Aurora hidden by its cross, then brought back by its Desktop icon (window 3's 5-ROUVRIR-AURORA-CACHEE-F3, 25 Dec 2026): from the launch of the
# second program to the window's first image. The probe starts that second program itself, on the exe's own hidden desktop
# (cachee-lanceur.cjs): it is told which exe, and where the main folder is. Six reopenings a pass. No film, no provider.
if wanted cachee; then
    CACHEE_EXE="$EXE" AURORA_MAIN="$MAIN" probe_part cachee measure-cachee.cjs cachee-ceilings-f3.json
    cachee=$?
fi
[ "$code" = 0 ] && code=$son
[ "$code" = 0 ] && code=$lecteur
[ "$code" = 0 ] && code=$cadre
[ "$code" = 0 ] && code=$colonne
[ "$code" = 0 ] && code=$liste
[ "$code" = 0 ] && code=$import
[ "$code" = 0 ] && code=$m3u
[ "$code" = 0 ] && code=$telephone
[ "$code" = 0 ] && code=$fond
[ "$code" = 0 ] && code=$actualiser
[ "$code" = 0 ] && code=$guide
[ "$code" = 0 ] && code=$gestes
[ "$code" = 0 ] && code=$gestes2
[ "$code" = 0 ] && code=$gestes3
[ "$code" = 0 ] && code=$gestes4
[ "$code" = 0 ] && code=$gestes5
[ "$code" = 0 ] && code=$rouvrir
[ "$code" = 0 ] && code=$pages
[ "$code" = 0 ] && code=$vitrine
[ "$code" = 0 ] && code=$fiches
[ "$code" = 0 ] && code=$rouvertes
[ "$code" = 0 ] && code=$places
[ "$code" = 0 ] && code=$lecture
[ "$code" = 0 ] && code=$listes
[ "$code" = 0 ] && code=$molette
[ "$code" = 0 ] && code=$vu
[ "$code" = 0 ] && code=$telechargement
[ "$code" = 0 ] && code=$direct
[ "$code" = 0 ] && code=$abord
[ "$code" = 0 ] && code=$hors
[ "$code" = 0 ] && code=$chaine
[ "$code" = 0 ] && code=$defile
[ "$code" = 0 ] && code=$ts
[ "$code" = 0 ] && code=$premierclic
[ "$code" = 0 ] && code=$programmes
[ "$code" = 0 ] && code=$chargement
[ "$code" = 0 ] && code=$noms
[ "$code" = 0 ] && code=$moteur
[ "$code" = 0 ] && code=$base
[ "$code" = 0 ] && code=$petiteimage
[ "$code" = 0 ] && code=$ouverture
[ "$code" = 0 ] && code=$lancement
[ "$code" = 0 ] && code=$serveur
[ "$code" = 0 ] && code=$cachee
if [ -n "$PAS_JOUEES" ]; then
    echo "ARRÊT : $ARRET ; parties pas jouées : $PAS_JOUEES"
    [ "$ARRET" != "Hugo joue" ] || grep -q '^mesure ' "$SPEED_SUITE" || exit 5
    failed=1
fi
# He refused a bench (5), or played beside it (6), once a part was measured: that part keeps its word too, and a lock that fell after it is read.
case "$code" in 5 | 6) grep -q '^mesure ' "$SPEED_SUITE" && failed=1 ;; esac
[ $failed = 1 ] && { echo "UN PASSAGE A RATÉ, OU N'EST PAS PARTI : voir $OUT/*/passage-*.txt"; exit 4; }
exit $code
