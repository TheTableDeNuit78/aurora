/**
 * Chromium asks for the rest of a film 300 ms after its connection failed
 * (`resource_multi_buffer_data_provider.cc`, 250 ms and 50 ms per try).
 * Later than that, its request has left, and letting go of the film would
 * close a connection of ours that is alive.
 */
export const REDEMAND_MS = 300;

/** The page decides here: time enough for a jump or a lost network to show. */
export const CUT_DECIDED_MS = 150;

/**
 * The film must have played this long since its start, a jump, or the last
 * request that ended. Chromium closes requests by itself too: a film whose
 * sound lies far from its picture makes it go from one place to the other,
 * about every second.
 */
export const CUT_ARMED_MS = 10_000;

/** A network that changed this recently is what closed the connection. */
export const NETWORK_SETTLED_MS = 5_000;

/** How much more than before the last jump must be there, and left to come. */
const GROUND_SECONDS = 0.5;

interface Held {
    readonly start: number;
    readonly end: number;
}

export interface HtmlVideoCutWatchConfig {
    readonly video: HTMLVideoElement;
    /** The film's own address, as the player was given it. */
    readonly filmUrl: () => string;
    /** The film is read straight from its address, and plays on. */
    readonly playsOn: () => boolean;
    /** Says the cut and lets go of the film, before Chromium asks again. */
    readonly letGo: () => void;
}

/**
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1, on the phone (Hugo, 22 Dec 2026 at
 * 21:35, #2628: « il y avait une deuxième personne sur le compte, donc un de
 * mes parents »). A film cut while it plays is asked for again by Chromium
 * itself, unseen: the provider keeps the most recent connection, so the film
 * takes the place back and cuts his parents. On the PC that request waits in
 * Electron (`media-redemand-gate.ts`). Here nothing can hold it, but the page
 * hears that a request ended 1 to 2 ms after it did (measured on 23 Dec 2026):
 * it lets go of the film first, and the account is asked before anything
 * leaves (`WebPlayerCutRestart`).
 *
 * The page is not told why a request ended, and to be wrong costs more than
 * the cut: the provider counts a place we closed ourselves five minutes more,
 * and the account would say « full » of ourselves. So a request that may have
 * ended another way is left to Chromium, as before: a jump, a pause, the end
 * of the film, a network that changed, and a download that reached what was
 * kept before a jump back (`MultiBuffer::ProviderCollision`).
 */
export class HtmlVideoCutWatch {
    private observer: PerformanceObserver | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private quietSince = Date.now();
    private networkChangedAt = -Infinity;
    /** What the element held when he last jumped. */
    private heldAtJump: readonly Held[] = [];

    constructor(private readonly config: HtmlVideoCutWatchConfig) {}

    attach(): void {
        const network = chromiumNetwork();
        // On the PC the request waits in Electron; elsewhere than in Chromium
        // nothing says that the network changed.
        if (this.observer || window.electron || !network) return;
        if (typeof PerformanceObserver !== 'function') return;
        this.observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
                this.requestEnded(entry as PerformanceResourceTiming);
        });
        this.observer.observe({ type: 'resource' });
        network.addEventListener('change', this.networkChanged);
    }

    destroy(): void {
        this.forget();
        this.observer?.disconnect();
        this.observer = null;
        chromiumNetwork()?.removeEventListener('change', this.networkChanged);
    }

    /** A new film: nothing is held yet. */
    started(): void {
        this.forget();
        this.heldAtJump = [];
        this.quietSince = Date.now();
    }

    jumped(): void {
        this.forget();
        this.heldAtJump = heldRanges(this.config.video.buffered);
        this.quietSince = Date.now();
    }

    private forget(): void {
        clearTimeout(this.timer ?? undefined);
        this.timer = null;
    }

    private readonly networkChanged = (): void => {
        this.networkChangedAt = Date.now();
    };

    private requestEnded(entry: PerformanceResourceTiming): void {
        if (!this.isFilm(entry)) return;
        const armed = Date.now() - this.quietSince >= CUT_ARMED_MS;
        this.quietSince = Date.now();
        if (!armed || !this.mayBeCut()) return;
        this.forget();
        this.timer = setTimeout(() => {
            this.timer = null;
            if (performance.now() - entry.responseEnd >= REDEMAND_MS) return;
            if (this.mayBeCut()) this.config.letGo();
        }, CUT_DECIDED_MS);
    }

    /**
     * His provider sends a film to another address, and Chromium asks for the
     * rest there: only the first request bears the film's own.
     */
    private isFilm({ name, initiatorType }: PerformanceResourceTiming) {
        return initiatorType === 'video' || name === this.config.filmUrl();
    }

    private mayBeCut(): boolean {
        return (
            this.config.playsOn() &&
            navigator.onLine !== false &&
            Date.now() - this.networkChangedAt >= NETWORK_SETTLED_MS &&
            this.readsNewGround()
        );
    }

    /** The download is neither at the film's end nor in what was kept. */
    private readsNewGround(): boolean {
        const { buffered, currentTime, duration } = this.config.video;
        const now = heldRanges(buffered).find(
            ({ start, end }) => start <= currentTime && currentTime <= end
        );
        if (!now || !(now.end < duration - GROUND_SECONDS)) return false;
        return !this.heldAtJump.some(
            ({ start, end }) =>
                start <= now.end && end > now.end - GROUND_SECONDS
        );
    }
}

function heldRanges(ranges: TimeRanges | undefined): readonly Held[] {
    return Array.from({ length: ranges?.length ?? 0 }, (_, i) => ({
        start: (ranges as TimeRanges).start(i),
        end: (ranges as TimeRanges).end(i),
    }));
}

/** `navigator.connection`: Chromium alone has it, and TypeScript not yet. */
function chromiumNetwork(): EventTarget | undefined {
    return (navigator as Navigator & { connection?: EventTarget }).connection;
}
