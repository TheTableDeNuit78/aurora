# Sourced by the speed benches: `aurora_main_folder <root of this copy>` prints the main `nouvelle-aurora` folder (its `.aurora`,
# `notes`, `.claude/hooks`, `.outils`), where the exe to test, the hidden desktop and the outputs live. Window 4, 16 Dec 2026.
# The old rule, `$(dirname "$ROOT")/nouvelle-aurora`, only held for a copy beside the main folder (`nouvelle-aurora-f4`): from a task
# folder (`aurora-taches/en-cours/nouvelle-aurora-f4-t…`) it named `aurora-taches/en-cours/nouvelle-aurora`, which does not exist —
# stalker-reload-speed.sh stopped in 0 s, code 2, « aucun dossier d'exe » (window 2's 12 m, 16 Dec 2026 at 05:06).
# So, in order: AURORA_MAIN when set; else the folder whose `.git` this copy shares (every copy and task folder is a worktree of the
# main folder: `git rev-parse --git-common-dir`); else — no git, or a clone of its own whose `.git` is its own — the old rule.
# The same rule for node: main-folder.cjs. Test: node --test tools/aurora-speed/main-folder.test.cjs
aurora_main_folder() {
    local root=$1 common main=""
    if [ -n "${AURORA_MAIN:-}" ]; then
        printf '%s\n' "$AURORA_MAIN"
        return 0
    fi
    common=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || common=""
    case "$common" in
        */.git) main=${common%/.git} ;;
    esac
    # the main folder itself, or a clone of its own: git names this very copy — the old rule (the main folder answers itself there)
    if [ -z "$main" ] || [ "$(cd "$main" 2>/dev/null && pwd)" = "$(cd "$root" 2>/dev/null && pwd)" ]; then
        main=$(dirname "$root")/nouvelle-aurora
    fi
    # the same form as `pwd` (/c/Users/…), as the old rule gave
    (cd "$main" 2>/dev/null && pwd) || printf '%s\n' "$main"
}
