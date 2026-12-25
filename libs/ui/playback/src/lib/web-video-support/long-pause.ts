/**
 * What a channel keeps to go back in (idea 43): until then, « Lecture » goes on
 * where he paused.
 */
export const LONG_PAUSE_MS = 3 * 60_000;

/**
 * 5-DIRECT-PAUSE-ARRETE-DE-CHARGER-F6 (Hugo, 25 Dec 2026, C690): a channel left
 * in pause went on loading, on the account's only place, for as long as it
 * stayed there. Calls `rest` once a pause has lasted {@link LONG_PAUSE_MS};
 * whether it still does is the caller's to ask.
 */
export class LongPause {
    private timer: ReturnType<typeof setTimeout> | undefined;

    private readonly onPause = (): void => {
        clearTimeout(this.timer);
        this.timer = setTimeout(this.rest, LONG_PAUSE_MS);
    };

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly rest: () => void
    ) {
        video.addEventListener('pause', this.onPause);
    }

    stop(): void {
        clearTimeout(this.timer);
        this.video.removeEventListener('pause', this.onPause);
    }
}
