/**
 * Runs `run` once the image under way is drawn and the page is idle: a frame's
 * own callback runs before it is drawn, the task after it once it is. What it
 * returns calls it off.
 */
export function afterTheImage(view: Window, run: () => void): () => void {
    let timer = 0;
    let idle = 0;
    const frame = view.requestAnimationFrame(() => {
        timer = view.setTimeout(() => {
            // Safari has none.
            if (typeof view.requestIdleCallback === 'function') {
                idle = view.requestIdleCallback(run, { timeout: 200 });
            } else run();
        });
    });
    return () => {
        view.cancelAnimationFrame(frame);
        view.clearTimeout(timer);
        if (idle) view.cancelIdleCallback(idle);
    };
}
