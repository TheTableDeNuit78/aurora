export interface EpgPageReturn {
    /** The scroller's page was just taken out of the document. */
    readonly left: () => void;
    /** It is back: laid out, its scroll at 0, nothing painted yet. */
    readonly returned: () => void;
}

/**
 * Tells a guide that its page went aside, then came back. The mini-player
 * keeps the page it comes from alive but out of the document
 * (`mini-player-route-reuse.ts`): the same elements return, and the browser
 * has forgotten how far they were scrolled. A `ResizeObserver` reports both
 * moves — no size out of the document, the real one again in it — after the
 * layout and before the paint, so a position put back there never flashes.
 * A panel folded inside its page stays in the document: not a return.
 */
export function observeEpgPageReturn(
    scroller: HTMLElement,
    page: EpgPageReturn
): () => void {
    if (typeof ResizeObserver === 'undefined') {
        return () => undefined;
    }
    let away = !scroller.isConnected;
    const observer = new ResizeObserver(() => {
        if (scroller.isConnected !== away) {
            return;
        }
        away = !away;
        if (away) {
            page.left();
        } else {
            page.returned();
        }
    });
    observer.observe(scroller);
    return () => observer.disconnect();
}
