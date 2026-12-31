import { AURORA_PLAYING_STOPPED_MS } from '@iptvnator/shared/interfaces';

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

/** A network that changed since, or this little before, closed it. */
export const NETWORK_SETTLED_MS = 5_000;

/**
 * A jump closes the request before it, heard of after the jump: in a pause,
 * that end is not the film's, which reads on from its new place.
 */
export const JUMP_ENDS_MS = 2_000;

/** How much more than what was held must be there, and left to come. */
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
    /** Its connection closed in his pause, and when. */
    readonly closedInPause?: (at: number) => void;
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
 * of the film, a network that changed, and a download that reached what
 * another request had fetched (`MultiBuffer::ProviderCollision`, after a jump
 * back).
 *
 * 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: it also keeps when the connection
 * closed in a pause. Chromium closes it 15 to 20 s after the pause of a film
 * hidden or small, and keeps it open while the film is on screen
 * (`WebMediaPlayerImpl::OnIdleTimeout`): only what ended says which. The PC
 * hears that much and no more: `HtmlVideoRest` lives on it.
 */
export class HtmlVideoCutWatch {
    private observer: PerformanceObserver | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private quietSince = Date.now();
    private networkType: string | undefined;
    private networkChangedAt = -Infinity;
    /** What the element held at his last jump, or as a request last ended. */
    private held: readonly Held[] = [];
    /** When its connection closed in a pause: his clock, a phone may sleep. */
    private closedAt: number | null = null;
    /** His last « Lecture », on the clock of the requests (`responseEnd`). */
    private resumedAt = -Infinity;
    /** His last jump, on the same clock. */
    private jumpedAt = -Infinity;

    constructor(private readonly config: HtmlVideoCutWatchConfig) {}

    attach(): void {
        const network = phoneNetwork();
        // Elsewhere than on Android nothing says that the network changed.
        if (this.observer || !(window.electron || network)) return;
        if (typeof PerformanceObserver !== 'function') return;
        this.observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
                this.requestEnded(entry as PerformanceResourceTiming);
        });
        this.observer.observe({ type: 'resource' });
        if (!network) return;
        this.networkType = network.type;
        network.addEventListener('change', this.networkChanged);
    }

    destroy(): void {
        this.forget();
        this.observer?.disconnect();
        this.observer = null;
        phoneNetwork()?.removeEventListener('change', this.networkChanged);
    }

    /** A new film: nothing is held yet. */
    started(): void {
        this.forget();
        this.held = [];
        this.quietSince = Date.now();
    }

    jumped(): void {
        this.forget();
        this.held = heldRanges(this.config.video.buffered);
        this.closedAt = null;
        this.jumpedAt = performance.now();
        this.quietSince = Date.now();
    }

    /** « Lecture »: it reads again. */
    resumed(): void {
        this.closedAt = null;
        this.resumedAt = performance.now();
    }

    /**
     * A place the provider counts now is not this film's any more. On the PC,
     * Electron holds the film's own request.
     */
    closedLongAgo(): boolean {
        return (
            !window.electron &&
            this.closedAt !== null &&
            Date.now() - this.closedAt >= AURORA_PLAYING_STOPPED_MS
        );
    }

    private forget(): void {
        clearTimeout(this.timer ?? undefined);
        this.timer = null;
    }

    /**
     * Also heard each time Chromium guesses another speed, which a film that
     * downloads makes it do (`NetworkInformation::ConnectionChange`).
     */
    private readonly networkChanged = (): void => {
        const type = phoneNetwork()?.type;
        if (type === this.networkType) return;
        this.networkType = type;
        this.networkChangedAt = Date.now();
    };

    private requestEnded(entry: PerformanceResourceTiming): void {
        if (!this.isFilm(entry)) return;
        const heardAt = performance.now();
        const { responseEnd } = entry;
        const endedAt = Date.now() - (heardAt - responseEnd);
        if (
            this.config.video.paused &&
            responseEnd - this.jumpedAt >= JUMP_ENDS_MS
        ) {
            this.closedAt = endedAt;
            this.config.closedInPause?.(endedAt);
        }
        // There the request that follows a cut waits in Electron.
        if (window.electron) return;
        const armed = Date.now() - this.quietSince >= CUT_ARMED_MS;
        const { held } = this;
        this.quietSince = Date.now();
        this.held = heldRanges(this.config.video.buffered);
        if (!armed || !this.mayBeCut(held, endedAt)) return;
        this.forget();
        // In a pause, once it holds enough, Chromium hears nothing until it
        // reads on (`MojoURLLoaderClient::DeferredOnComplete`): it is as late
        // as the page, and asks 300 ms from there.
        const heardByPlayer =
            responseEnd < this.resumedAt ? heardAt : responseEnd;
        this.timer = setTimeout(() => {
            this.timer = null;
            if (performance.now() - heardByPlayer >= REDEMAND_MS) return;
            if (this.mayBeCut(held, endedAt)) this.config.letGo();
        }, CUT_DECIDED_MS);
    }

    /**
     * His provider sends a film to another address, and Chromium asks for the
     * rest there: only the first request bears the film's own.
     */
    private isFilm({ name, initiatorType }: PerformanceResourceTiming) {
        return initiatorType === 'video' || name === this.config.filmUrl();
    }

    private mayBeCut(held: readonly Held[], endedAt: number): boolean {
        return (
            this.config.playsOn() &&
            navigator.onLine !== false &&
            endedAt - this.networkChangedAt >= NETWORK_SETTLED_MS &&
            this.readsNewGround(held)
        );
    }

    /** The download is neither at the film's end nor in what was held. */
    private readsNewGround(held: readonly Held[]): boolean {
        const { buffered, currentTime, duration } = this.config.video;
        const now = heldRanges(buffered).find(
            ({ start, end }) => start <= currentTime && currentTime <= end
        );
        if (!now || !(now.end < duration - GROUND_SECONDS)) return false;
        return !held.some(
            ({ start, end }) =>
                start <= now.end && end > now.end - GROUND_SECONDS
        );
    }
}

/** The element's downloaded ranges. */
export function heldRanges(ranges: TimeRanges | undefined): readonly Held[] {
    return Array.from({ length: ranges?.length ?? 0 }, (_, i) => ({
        start: (ranges as TimeRanges).start(i),
        end: (ranges as TimeRanges).end(i),
    }));
}

/**
 * `navigator.connection`, which TypeScript does not know, where it says which
 * network this is: Chromium on Android (`NetInfoDownlinkMax`). A computer's
 * says a speed alone.
 */
interface PhoneNetwork extends EventTarget {
    readonly type?: string;
}

function phoneNetwork(): PhoneNetwork | undefined {
    const { connection } = navigator as Navigator & {
        connection?: PhoneNetwork;
    };
    return connection?.type === undefined ? undefined : connection;
}
