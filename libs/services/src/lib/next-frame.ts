/** Longest wait for a frame, in ms. */
const FRAME_WAIT_MS = 100;

/**
 * Lets the page draw once, so a busy state shows before the work it announces.
 * A covered or reduced window draws no frame at all: the work starts after
 * `FRAME_WAIT_MS` all the same, instead of staying on « Exportation… » until
 * the window is back.
 */
export function waitForNextFrame(): Promise<void> {
    if (typeof window.requestAnimationFrame !== 'function') {
        return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
        const late = window.setTimeout(resolve, FRAME_WAIT_MS);
        window.requestAnimationFrame(() => {
            window.clearTimeout(late);
            resolve();
        });
    });
}
