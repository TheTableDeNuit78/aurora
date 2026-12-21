/**
 * True for the Back chord: Cmd+[ on macOS, Alt+← elsewhere (the browser's
 * own chords). On macOS the key position counts as well (`BracketLeft`), so
 * layouts that type `[` with Option still have a Cmd chord on that key.
 */
export function isWorkspaceBackShortcut(
    event: KeyboardEvent,
    options: { isMac: boolean }
): boolean {
    if (event.shiftKey) {
        return false;
    }

    if (options.isMac) {
        return (
            event.metaKey &&
            !event.ctrlKey &&
            (event.key === '[' || event.code === 'BracketLeft')
        );
    }

    return (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key === 'ArrowLeft'
    );
}
