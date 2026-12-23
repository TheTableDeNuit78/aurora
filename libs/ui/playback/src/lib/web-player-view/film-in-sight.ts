/**
 * 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: whether he can see the film.
 * Aurora reduced, its page says « hidden » while the film is watched over the
 * other windows of the PC: in the browser's own small window (picture in
 * picture), or in the mini out of the app (`MiniFloat`), a window of its own
 * the page knows nothing of.
 */
let miniOut: { readonly closed: boolean } | null = null;

/** The mini goes out of the app, or comes back in (null). */
export function noteMiniOut(mini: { readonly closed: boolean } | null): void {
    miniOut = mini;
}

/** False: the app is away, or a phone's screen off, and nothing shows it. */
export function filmInSight(): boolean {
    return (
        document.visibilityState !== 'hidden' ||
        !!document.pictureInPictureElement ||
        (miniOut !== null && !miniOut.closed)
    );
}
