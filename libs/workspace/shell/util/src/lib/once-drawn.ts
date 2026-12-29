/** Longest wait for a frame, in ms. */
const FRAME_WAIT_MS = 100;

/**
 * Runs `run` once what has just changed is on the screen: a frame's own
 * callback runs before it is drawn, the task after it once it is. A covered
 * or reduced window draws no frame at all: `FRAME_WAIT_MS` later all the same.
 * Returns what calls it off.
 *
 * Unlike `afterTheImage` (`@iptvnator/ui/components`), it never waits for the
 * page to be idle; and `waitForNextFrame` (`@iptvnator/services`) ends inside
 * the frame's callback: heavy work after it would hold that very drawing.
 */
export function onceDrawn(view: Window, run: () => void): () => void {
    let timer = 0;
    const frame = view.requestAnimationFrame(() => {
        view.clearTimeout(timer);
        timer = view.setTimeout(run);
    });
    timer = view.setTimeout(() => {
        view.cancelAnimationFrame(frame);
        run();
    }, FRAME_WAIT_MS);
    return () => {
        view.cancelAnimationFrame(frame);
        view.clearTimeout(timer);
    };
}
