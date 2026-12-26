# Sourced by the speed benches (needs MAIN, the main `nouvelle-aurora` folder): `joue` succeeds when Hugo plays — or when nobody can
# tell. No speed measure while he plays (Hugo, 26 Nov 2026 at 01:00: « je vais joue ca va fausser des trucs »). Window 1, 27 Nov 2026.
# Three holes of reading `.claude/hooks/mode-jeu.cjs` once and trusting "jeu":false (seen during his game of 27 Nov, 17:52-18:10):
#   - the full-power note (`.aurora/pleine-puissance.json`, "pleine puissance" said by Hugo: all cores for 12 h) makes mode-jeu answer
#     "jeu":false without looking at the games — so it reads here a note that never exists, and looks at the games themselves
#     (refusing the note instead would stop every measure for 12 h after « je ne joue plus »);
#   - about one read in eight does not read the GPU and says "jeu":false with "incomplet":true while RocketLeague takes 76 % of it
#     (12 of 110, window 5, 18:09-18:13): such a read tells nothing;
#   - a read in full can say "jeu":false in the middle of his game (window 5, 18:08:26: 1 of 10; 0 of 98 more): one dip.
# So: free only after two reads in full that say "jeu":false (four reads at most; a game seen ends it); and a game that mode-jeu
# saw less than 60 s ago (its guard, `.aurora/mode-jeu.json`, written by the heavy commands of every window; GARDE_MS of
# mode-jeu.cjs) means he plays, without reading. No answer at all tells nothing either.
# Each « he plays » says why on stderr, with the line that decided (window 1, 27 Nov 2026 at 21:06: a pass refused at 21:01 kept no
# reason, and nothing could tell a game from a read that came back incomplete).
# A read without answer keeps why (its exit code, the last thing it wrote), and `joue_dit` says « Hugo joue » only when a game was seen
# (window 7, 25 Dec 2026, 5-MESURE-JETEE-SANS-DIRE-POURQUOI-F7): 15 min of measure thrown away at 10:15 on « Hugo a joué », no game seen; the
# account's place, asked before the games, had not come back free, and its line went to /dev/null.
# Test: node --test tools/aurora-speed/hugo-joue.test.cjs
HUGO_JOUE_MODE_JEU=${HUGO_JOUE_MODE_JEU:-$MAIN/.claude/hooks/mode-jeu.cjs}
HUGO_JOUE_GARDE=${HUGO_JOUE_GARDE:-$MAIN/.aurora/mode-jeu.json}
# Two windows of 1 s per call by default (window 4's `--lectures 2`, 5463b5ea9: one PowerShell and one PDH start for both; measured on
# 27 Nov 2026 at 21:38, 5 rounds each: 3 040 ms for one call against 4 119 for two). The two windows cover 2 s in a row instead of
# 2.9 s; the two reads after each pass, ~20 s later, still guard the pass. Set but empty: one read per call (the tests; an older mode-jeu
# that does not know the flag gives one line anyway).
HUGO_JOUE_ARGS=${HUGO_JOUE_ARGS---lectures 2}
# Between two passes, the short commands that wait go first (window 2, 23 Dec 2026, 5-MESURE-LAISSE-PASSER-LES-COURTES-F2; Hugo at 14:22:
# « et pour les trucs qui nous freine aucune solution ? »): a measure kept the machine from its first pass to its last (21 min), and 88 short
# commands had waited 626 min for 45 min of work. It was in pass.sh alone; the measures with a script of their own never paused (one held 21
# short commands for 11 min, the same day at 15:50): it is here, where every measure asks before it opens its app and after it closed it
# (5-PAUSE-DANS-TOUTES-LES-MESURES-F2). `respirer` gives the hand back when no short command runs any more (at most 3 min of new departures),
# and says a line only when some went by: the games are then read again. Never while he plays, nor outside a measure that holds the lock.
# PASS_SANS_PAUSE=1: never.
joue() {
    joue_lu && return 0
    respirer_ici || return 1
    joue_lu
}
# Between two passes, the games are read once, not twice in a row (window 7, 25 Dec 2026, 5-MESURE-JEU-LU-UNE-FOIS-F7; Hugo at 00:33: « pour les
# freins actuel et ceux que vous trouvez si vous avez des solutions ect code les »): the read that judges pass N and the one that lets pass N+1
# open came one after the other, the app closed, about 3 s each.
#   - `joue_apres`, after a pass: `joue`; free, it leaves the time of that read in a note of this window;
#   - `joue_avant`, before a pass: a note of 5 s at most is that read, and serves once. No note, an older one, or a game that mode-jeu saw
#     meanwhile (its guard): `joue`.
# pass.sh alone asks them: `joue` never writes the note, or a bench shorter than 5 s would skip its own read of after. A game started in those
# 5 s is seen by the read after the pass, which throws the pass away, as before.
HUGO_JOUE_LIBRE=$MAIN/.aurora/joue-libre-${SPEED_WINDOW:-main}
joue_apres() {
    rm -f "$HUGO_JOUE_LIBRE"
    joue && return 0
    date +%s 2>/dev/null > "$HUGO_JOUE_LIBRE"
    return 1
}
joue_avant() {
    local lu="" age=-1
    read -r lu 2>/dev/null < "$HUGO_JOUE_LIBRE"
    rm -f "$HUGO_JOUE_LIBRE"
    case "$lu" in
        '' | *[!0-9]*) ;;
        *) age=$(($(date +%s) - lu)) ;;
    esac
    [ "$age" -ge 0 ] && [ "$age" -le "${HUGO_JOUE_LIBRE_S:-5}" ] && ! jeu_garde && return 1
    joue
}
# The word of a pass that does not start, or is thrown away, after `joue`: `joue_dit joue`, `joue_dit "a joué"`.
joue_dit() {
    if [ -n "${JOUE_VU:-}" ]; then echo "Hugo $1"; else echo "Personne ne peut dire si Hugo $1"; fi
}
# A game that mode-jeu saw less than 60 s ago.
jeu_garde() {
    node -e 'const fs = require("fs"); let g = null; try { g = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {} const age = g && typeof g.t === "number" ? Date.now() - g.t : -1; process.exit(g && g.jeu === true && age >= 0 && age < 60000 ? 0 : 1);' "$HUGO_JOUE_GARDE" 2>/dev/null
}
# A game seen, then left open while he looks elsewhere, is still his game (window 6, 26 Dec 2026, 5-MESURE-JEU-LEGER-PAS-VU-F6; Hugo at 01:31:
# « faudrait corrige les trucs sil continue alors qu'il y a une erreur ou rien mesure »): out of full screen, mode-jeu does not see a light game
# (Milfheim: 2.2 % of the GPU, it looks from 20 on). At 01:31 a measure left as he wrote to us, and was thrown away when he went back: 54 s, and
# one of its four tries. So the last game seen is kept by its program's name; while that program lives, he plays — 30 min at most since a read
# last saw it (HUGO_JOUE_OUVERT_S): a game forgotten open does not hold a whole night. Only a game seen in full screen: one seen by its GPU is seen
# as long as it takes it, and a browser that took it for a minute is no game left open.
HUGO_JOUE_VU=$MAIN/.aurora/jeu-vu-mesures.txt
retenir_jeu() { # <what names it: a decision line, or mode-jeu's guard>
    local qui
    case "$1" in *'en plein écran'*) ;; *) return 0 ;; esac
    qui=$(sed -n 's/.*"qui": *"\([^"]*\)".*/\1/p' <<< "$1" | head -n 1)
    [ -z "$qui" ] || printf '%s\n%s\n' "$(date +%s)" "$qui" 2>/dev/null > "$HUGO_JOUE_VU"
}
jeu_ouvert() {
    local t="" qui="" age
    { read -r t; IFS= read -r qui; } 2>/dev/null < "$HUGO_JOUE_VU"
    case "$t" in '' | *[!0-9]*) return 1 ;; esac
    [ -n "$qui" ] || return 1
    age=$(($(date +%s) - t))
    [ "$age" -ge 0 ] && [ "$age" -lt "${HUGO_JOUE_OUVERT_S:-1800}" ] || return 1
    if ! tasklist //FI "IMAGENAME eq $qui.exe" //NH //FO CSV 2>/dev/null | grep -qiF "\"$qui.exe\""; then
        rm -f "$HUGO_JOUE_VU"
        return 1
    fi
    echo "joue : $qui, vu il y a $((age / 60)) min, est encore ouvert" >&2
}
# Succeeds only when a pause took place.
respirer_ici() {
    local moi="" dit
    [ -z "${PASS_SANS_PAUSE:-}" ] && [ -n "${AURORA_FENETRE:-}" ] && [ -f "$MAIN/.claude/hooks/verrou-lourd.cjs" ] || return 1
    read -r moi 2>/dev/null < "/proc/$$/winpid"
    [ -n "$moi" ] || return 1
    dit=$(node "$MAIN/.claude/hooks/verrou-lourd.cjs" respirer "$AURORA_FENETRE" "$moi") || echo "pause entre deux passages : pas faite, la mesure continue" >&2
    [ -n "$dit" ] || return 1
    echo "$dit" >&2
}
joue_lu() {
    local r i tout code sortie muette libres=0 lignes=""
    JOUE_VU=""
    if jeu_garde; then
        JOUE_VU=1
        retenir_jeu "$(tr -d '\r\n' 2>/dev/null < "$HUGO_JOUE_GARDE")"
        echo "joue : un jeu gardé il y a moins de 60 s ($(head -c 300 "$HUGO_JOUE_GARDE" 2>/dev/null))" >&2
        return 0
    fi
    # One call can give several reads (HUGO_JOUE_ARGS, e.g. `--lectures 2`): each decision line (` {"jeu":…}`, after the raw read
    # `{"etat":…}`) is one read, judged in order by the same rule; four reads at most. No decision line: one read without answer.
    i=0
    while [ "$i" -lt 4 ]; do
        code=0
        tout=$(AURORA_PLEINE_PUISSANCE="$MAIN/.aurora/aucune-note-pleine-puissance-pour-les-mesures.json" node "$HUGO_JOUE_MODE_JEU" $HUGO_JOUE_ARGS 2>&1) || code=$?
        sortie=$(grep -aE '^ *\{"jeu":' <<< "$tout" || true)
        muette=""
        if [ -z "$sortie" ]; then
            muette=$(grep -av '^[[:space:]]*$' <<< "$tout" | tail -n 1 || true)
            [ -n "$muette" ] || muette="rien d'écrit"
            muette="(aucune réponse) — code $code, $muette"
        fi
        while IFS= read -r r; do
            [ "$i" -lt 4 ] || break
            i=$((i + 1))
            r=${r#"${r%%[! ]*}"}
            lignes="$lignes
  lecture $i : ${r:-$muette}"
            case "$r" in
                *'"jeu":true'*)
                    JOUE_VU=1
                    retenir_jeu "$r"
                    echo "joue : un jeu vu à la lecture $i$lignes" >&2
                    return 0
                    ;;
                *'"incomplet":true'*) ;;
                *'"jeu":false'*)
                    libres=$((libres + 1))
                    if [ "$libres" -ge 2 ]; then
                        jeu_ouvert || return 1
                        JOUE_VU=1
                        return 0
                    fi
                    ;;
            esac
        done <<< "$sortie"
    done
    echo "joue : 4 lectures sans deux libres en entier$lignes" >&2
    return 0
}
