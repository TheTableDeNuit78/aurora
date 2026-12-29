/** How often the phone's page asks the PC's server while it is shown. */
export const AURORA_PAGE_SYNC_MS = 5_000;

/** The server has no such route: an IPTVnator server, not a PC's. */
export class AuroraSyncRouteMissing extends Error {}

export interface AuroraPageSyncWindow extends Pick<
    Window,
    | 'setInterval'
    | 'clearInterval'
    | 'addEventListener'
    | 'removeEventListener'
    | 'dispatchEvent'
> {
    document: Pick<
        Document,
        'visibilityState' | 'addEventListener' | 'removeEventListener'
    >;
}

/**
 * Runs a pass every 5 s while the page is shown, when it comes back, and at
 * once when the page changes its list (`event`), so the PC has it within
 * seconds. `pass` answers whether it wrote here: the page is told then, by
 * the same event. Stops for good on a server without the route. Answers the
 * stop.
 */
export function startAuroraPageSync(
    win: AuroraPageSyncWindow,
    event: string,
    pass: () => Promise<boolean>
): () => void {
    let running = false;
    let again = false;
    let stopped = false;
    let own = false;
    const run = async () => {
        if (stopped || win.document.visibilityState !== 'visible') return;
        if (running) {
            again = true;
            return;
        }
        running = true;
        try {
            do {
                again = false;
                const written = await pass();
                if (stopped) return;
                if (written) {
                    own = true;
                    try {
                        win.dispatchEvent(new Event(event));
                    } finally {
                        own = false;
                    }
                }
            } while (again);
        } catch (error) {
            // Server away: the next tick tries again; no route: never again.
            if (error instanceof AuroraSyncRouteMissing) stop();
        } finally {
            running = false;
        }
    };
    const onVisibility = () => void run();
    const onChanged = () => {
        if (!own) void run();
    };
    const timer = win.setInterval(() => void run(), AURORA_PAGE_SYNC_MS);
    win.document.addEventListener('visibilitychange', onVisibility);
    win.addEventListener(event, onChanged);
    void run();
    function stop(): void {
        stopped = true;
        win.clearInterval(timer);
        win.document.removeEventListener('visibilitychange', onVisibility);
        win.removeEventListener(event, onChanged);
    }
    return stop;
}
