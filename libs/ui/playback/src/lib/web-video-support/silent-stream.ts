import Hls, {
    type ErrorData,
    type Fragment,
    type FragLoadedData,
    type FragLoadingData,
} from 'hls.js';

/**
 * DEFAUT-CHAINE-MUETTE-SANS-RELEVE (Hugo, 25 Dec 2026): a channel whose server
 * accepts the question, then sends nothing, was never a failure. hls.js gives a
 * piece 10 s five times, 120 s once its headers came, then skips it as a hole
 * for as long as the list moves on; mpegts.js waits for ever. The picture
 * stayed black, and no other version of the channel was tried.
 *
 * With another version to try: the slowest list of his provider took 7.7 s, its
 * living channels start within 2 to 6.5 s.
 */
export const SILENT_SOON_S = 12;
/**
 * Without one, leaving gains nothing: the patience of C361 A. Longer too than
 * any piece of his channels (8 to 17 s), after which the next one is due.
 */
export const SILENT_S = 25;

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: below it, nothing more to show. */
const HAVE_FUTURE_DATA = 3;

export interface SilentStreamOptions {
    readonly video: HTMLVideoElement;
    /**
     * What has come so far, whatever the unit. It may fall back (a piece asked
     * again): only a rise is a sign of life.
     */
    readonly received: () => number;
    /**
     * {@link SILENT_SOON_S} without a picture are enough: another version may
     * follow, or it played and starts again. Asked from then on only.
     */
    readonly soon: () => boolean;
    /** Nothing came for too long; again after as long, until `stop`. */
    readonly silent: () => void;
}

/**
 * Watches a live channel from its opening to its end, and a film until its
 * first picture (`HtmlVideoElementSession`). What it holds ahead is
 * shown first: a picture that moves is never cut, however silent its server
 * (DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: one that played, then received
 * nothing any more, stayed frozen for ever, without a word).
 *
 * It counts its own ticks, never the clock: a computer asleep has not waited.
 */
export class SilentStream {
    /** Seconds since something came. */
    private quiet = 0;
    /** The last of them, without a picture to show. */
    private starved = 0;
    private amount = 0;
    private readonly timer: ReturnType<typeof setInterval>;

    constructor(private readonly options: SilentStreamOptions) {
        this.timer = setInterval(() => this.tick(), 1_000);
    }

    /** For how long nothing has come. */
    get quietMs(): number {
        return this.quiet * 1_000;
    }

    stop(): void {
        clearInterval(this.timer);
    }

    private tick(): void {
        const { video, received, soon, silent } = this.options;
        const before = this.amount;
        this.amount = received();
        // In pause, it waits for nothing.
        if (this.amount > before || video.paused) {
            this.quiet = this.starved = 0;
            return;
        }
        this.quiet += 1;
        this.starved =
            video.readyState < HAVE_FUTURE_DATA ? this.starved + 1 : 0;
        if (!this.starved) return;
        if (this.quiet < SILENT_S && (this.starved < SILENT_SOON_S || !soon()))
            return;
        silent();
        this.quiet = this.starved = 0;
    }
}

/**
 * The bytes of the pieces as they come, and each answer: the channel's lists,
 * and a refusal, whose tries are hls.js's to count.
 *
 * A list read again is one only while no piece is awaited. It moves on while
 * the pieces stay silent; but when it names nothing new, the channel is late:
 * loaded again, it would show its last seconds once more.
 */
export function hlsReceived(hls: Hls): () => number {
    /** One piece of the picture at a time, one of the sound. */
    const awaited = new Map<string, Fragment>();
    let received = 0;
    let listed = false;
    let started = false;
    /** Its bytes kept, the piece let go of: hours of them would add up. */
    const over = (type: string): void => {
        received += awaited.get(type)?.stats.loaded ?? 0;
        awaited.delete(type);
    };
    hls.on(Hls.Events.MANIFEST_LOADING, () => {
        [...awaited.keys()].forEach(over);
        // Loaded again, it has all its time again.
        if (received) received += 1;
        listed = started = false;
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
        received += 1;
    });
    hls.on(Hls.Events.LEVEL_UPDATED, () => {
        if (!listed || (started && !awaited.size)) received += 1;
        listed = true;
    });
    hls.on(Hls.Events.FRAG_LOADING, (_event, { frag }: FragLoadingData) => {
        over(frag.type);
        awaited.set(frag.type, frag);
    });
    hls.on(Hls.Events.FRAG_LOADED, (_event, { frag }: FragLoadedData) => {
        over(frag.type);
        started = true;
    });
    hls.on(Hls.Events.ERROR, (_event, { response }: ErrorData) => {
        if (response?.code) received += 1;
    });
    // hls.js hands a piece new counters at each try: read from the piece.
    return () =>
        [...awaited.values()].reduce(
            (sum, { stats }) => sum + stats.loaded,
            received
        );
}
