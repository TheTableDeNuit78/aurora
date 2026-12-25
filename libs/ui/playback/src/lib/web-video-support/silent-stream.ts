import Hls, {
    type ErrorData,
    type Fragment,
    type FragLoadingData,
} from 'hls.js';
import mpegts from 'mpegts.js';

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
export const SILENT_WITH_ANOTHER_S = 12;
/** Without one, leaving gains nothing: the patience of C361 A. */
export const SILENT_ALONE_S = 25;

export interface SilentStreamOptions {
    /** The element in pause waits for nothing: that does not count. */
    readonly paused: () => boolean;
    /** Another version may follow; asked from {@link SILENT_WITH_ANOTHER_S}. */
    readonly another: () => boolean;
    /** Nothing came for too long; said once. */
    readonly silent: () => void;
}

/**
 * What an engine has received, whatever the unit. It may fall back to zero (a
 * piece asked again): only a rise is a sign of life.
 */
export interface StreamReceived {
    readonly amount: () => number;
    readonly stop: () => void;
}

/**
 * Watches a channel that opens, until its first picture. It counts its own
 * ticks, never the clock: a computer asleep has not waited.
 */
export class SilentStream {
    private seconds = 0;
    private amount = 0;
    private over = false;
    private readonly timer: ReturnType<typeof setInterval>;

    constructor(
        private readonly received: StreamReceived,
        private readonly options: SilentStreamOptions
    ) {
        this.timer = setInterval(() => this.tick(), 1_000);
    }

    /** Once: mpegts.js throws when a destroyed engine is let go of. */
    stop(): void {
        if (this.over) return;
        this.over = true;
        clearInterval(this.timer);
        this.received.stop();
    }

    private tick(): void {
        const before = this.amount;
        this.amount = this.received.amount();
        if (this.amount > before || this.options.paused()) {
            this.seconds = 0;
            return;
        }
        this.seconds += 1;
        if (this.seconds < SILENT_WITH_ANOTHER_S) return;
        if (this.seconds < SILENT_ALONE_S && !this.options.another()) return;
        this.stop();
        this.options.silent();
    }
}

/**
 * The bytes of the pieces as they come, and each answer: the channel's lists,
 * never their readings again (they move on while the pieces stay silent), and
 * a refusal, whose tries are hls.js's to count.
 */
export function hlsReceived(hls: Hls): StreamReceived {
    const pieces = new Set<Fragment>();
    let answers = 0;
    const parsed = (): void => {
        answers += 1;
    };
    const listed = (): void => {
        hls.off(Hls.Events.LEVEL_UPDATED, listed);
        answers += 1;
    };
    const asked = (_event: string, { frag }: FragLoadingData): void => {
        pieces.add(frag);
    };
    const refused = (_event: string, { response }: ErrorData): void => {
        if (response?.code) answers += 1;
    };
    hls.on(Hls.Events.MANIFEST_PARSED, parsed);
    hls.on(Hls.Events.LEVEL_UPDATED, listed);
    hls.on(Hls.Events.FRAG_LOADING, asked);
    hls.on(Hls.Events.ERROR, refused);
    return {
        // hls.js hands a piece new counters at each try: read from the piece.
        amount: () =>
            [...pieces].reduce((sum, { stats }) => sum + stats.loaded, answers),
        stop: () => {
            hls.off(Hls.Events.MANIFEST_PARSED, parsed);
            hls.off(Hls.Events.LEVEL_UPDATED, listed);
            hls.off(Hls.Events.FRAG_LOADING, asked);
            hls.off(Hls.Events.ERROR, refused);
        },
    };
}

/** mpegts.js tells its speed every 600 ms, 0 once nothing comes any more. */
export function mpegTsReceived(engine: mpegts.Player): StreamReceived {
    let amount = 0;
    const told = ({ speed }: { speed?: number }): void => {
        amount += speed ?? 0;
    };
    engine.on(mpegts.Events.STATISTICS_INFO, told);
    return {
        amount: () => amount,
        stop: () => engine.off(mpegts.Events.STATISTICS_INFO, told),
    };
}
