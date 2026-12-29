/**
 * T3 (C245 b): the PC wrote one of its accounts. The playlist handlers tell
 * it here, without loading the hosted server's code; the hosted server
 * listens while it runs and mirrors the accounts on its side.
 */
let listener: (() => void) | undefined;

export function onPcAccountsChanged(next: (() => void) | undefined): void {
    listener = next;
}

export function pcAccountsChanged(): void {
    listener?.();
}

/**
 * T3 step 3: the PC wrote a favourite, a view or a resume point — the same
 * listener (one pass mirrors the accounts, then what was watched).
 */
export function pcActivityChanged(): void {
    listener?.();
}

let titleListsListener: (() => void) | undefined;

/** Idea 122: his lists of titles moved in the PC's window. */
export function onPcTitleListsChanged(next: (() => void) | undefined): void {
    titleListsListener = next;
}

export function pcTitleListsChanged(): void {
    titleListsListener?.();
}

/** Between two passes asked by a playing title's resume points. */
export const PLAYING_GAP_MS = 30_000;
let lastPlayingPass = Number.NEGATIVE_INFINITY;
let playingTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * T3 step 3: one resume point saved — a player writes one every 5 s
 * (`mpv-position-polling.ts`). The first after a quiet time goes at once;
 * the next ones make one pass 30 s after the last, which reads the latest
 * point: the last one always goes, and a film is not a pass every 5 s
 * (Hugo, 30 Nov 2026 at 20:04: « si ça peut partir pendant, je m'en fous »).
 */
export function pcPositionSaved(): void {
    if (playingTimer) return;
    playingTimer = setTimeout(
        () => {
            playingTimer = undefined;
            lastPlayingPass = Date.now();
            listener?.();
        },
        Math.max(0, lastPlayingPass + PLAYING_GAP_MS - Date.now())
    );
    playingTimer.unref?.();
}
