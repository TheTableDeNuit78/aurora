import { isServerBusyHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import {
    hlsReloadDelayMs,
    LIVE_MAX_NETWORK_ATTEMPTS,
    MEDIA_MAX_RECOVERIES,
    MEDIA_RECOVERED_AFTER_PLAYED_S,
    MEDIA_RECOVERY_WINDOW_MS,
    REFUSED_SOURCE_MAX_ATTEMPTS,
} from './hls-fatal-recovery';
import type { PausedCut } from './paused-cut';
import {
    PlaceBeforeRestart,
    type AskPlaceBeforeRestart,
} from './place-before-restart';

/**
 * What mpegts.js leaves to its host on a live channel (H26-5-1b).
 *
 * mpegts.js 1.8.2 reconnects by itself only for a film whose length it knows
 * (`io-controller.js`, `_onLoaderError`): on a live channel a connection the
 * provider cuts becomes `UnrecoverableEarlyEof`, and a stream the provider
 * closes cleanly ends the MediaSource (`endOfStream()`), so the picture
 * freezes. IPTVnator turned the first into the failure panel
 * (« Impossible de charger le flux ») and let the second freeze.
 *
 * The old Aurora reloaded the same engine on every network error, even before
 * the channel had played (`PlayerHost.tsx`, `relancerTs`). This does better:
 * only a channel that played is brought back — before that, the provider's
 * answer still reaches the panel, the live format fallback and the « ne
 * répondent pas » marks —; a clean end is brought back too; the engine is
 * created anew, so a cut MediaSource does not carry over; and the source
 * refusing the channel stops after a few tries instead of 30.
 */

/** mpegts.js error types and details (`player-errors.js`, `loader.js`,
 * `demux-errors.js`), by value: the module's own enums are not part of its
 * typings. */
const NETWORK_ERROR = 'NetworkError';
const MEDIA_ERROR = 'MediaError';
const HTTP_STATUS_CODE_INVALID = 'HttpStatusCodeInvalid';
/** What a new engine cannot change: the browser lacks the codec, or the
 * stream is not MPEG-TS at all. */
const NOT_RECOVERABLE_DETAILS: ReadonlySet<string> = new Set([
    'CodecUnsupported',
    'FormatUnsupported',
]);

/** A failure, as mpegts.js says it. */
export interface MpegTsFailure {
    readonly type: string;
    readonly details: string;
    readonly info: { readonly code: number; readonly msg: string };
}

/** What a stream the provider closed for good tells the panel. */
export const CLOSED_FOR_GOOD: MpegTsFailure = {
    type: NETWORK_ERROR,
    details: 'UnrecoverableEarlyEof',
    info: { code: -1, msg: 'The provider closed the stream' },
};

/** What no engine says of a stream open and silent. */
export const NOTHING_RECEIVED: MpegTsFailure = {
    type: NETWORK_ERROR,
    details: 'ConnectingTimeout',
    info: { code: -1, msg: 'Nothing received' },
};

/** How long a restarted stream must hold before its tries count from zero:
 * a provider that sends a few seconds (an « unavailable » clip) and closes
 * again must not be asked again and again without waiting. */
export const MPEGTS_STABLE_PLAYBACK_MS = 10_000;

export type MpegTsLiveRecoveryAction =
    | { readonly kind: 'give-up' }
    | { readonly kind: 'restart'; readonly delayMs: number };

export interface MpegTsLiveRecoveryInput {
    /** An error of the engine, or the provider closing the stream. */
    readonly event: 'error' | 'end';
    readonly type?: unknown;
    readonly details?: unknown;
    readonly httpStatus?: number;
    readonly isLive: boolean;
    /** The channel delivered its media since it was chosen. */
    readonly played: boolean;
    /** Restarts since the stream last held {@link MPEGTS_STABLE_PLAYBACK_MS}. */
    readonly attempts: number;
    /** Restarts for a media error within {@link MEDIA_RECOVERY_WINDOW_MS}, and
     * older ones the picture has not played again since. */
    readonly recentMediaRestarts: number;
}

export function decideMpegTsLiveRecovery(
    input: MpegTsLiveRecoveryInput
): MpegTsLiveRecoveryAction {
    if (!input.isLive || !input.played) {
        return { kind: 'give-up' };
    }
    if (input.event === 'end') {
        return input.attempts >= LIVE_MAX_NETWORK_ATTEMPTS
            ? { kind: 'give-up' }
            : {
                  kind: 'restart',
                  delayMs: hlsReloadDelayMs(input.attempts + 1, false),
              };
    }
    if (input.type === MEDIA_ERROR) {
        const fatal =
            typeof input.details === 'string' &&
            NOT_RECOVERABLE_DETAILS.has(input.details);
        return fatal || input.recentMediaRestarts >= MEDIA_MAX_RECOVERIES
            ? { kind: 'give-up' }
            : { kind: 'restart', delayMs: 0 };
    }
    if (input.type !== NETWORK_ERROR) {
        return { kind: 'give-up' };
    }
    const status = input.httpStatus;
    const refused =
        input.details === HTTP_STATUS_CODE_INVALID &&
        status !== undefined &&
        status >= 400 &&
        status <= 499;
    const maxAttempts = refused
        ? REFUSED_SOURCE_MAX_ATTEMPTS
        : LIVE_MAX_NETWORK_ATTEMPTS;
    if (input.attempts >= maxAttempts) {
        return { kind: 'give-up' };
    }
    return {
        kind: 'restart',
        delayMs: hlsReloadDelayMs(
            input.attempts + 1,
            isServerBusyHttpStatus(status)
        ),
    };
}

export interface MpegTsLiveRecoveryOptions {
    readonly isLive: () => boolean;
    /** Destroys the stopped engine and starts a new one on the same URL. */
    readonly restart: () => void;
    /**
     * How long the picture has played since the engine was started
     * (`secondsPlayed`): restarts for a media error are forgotten with time
     * only once it has played again (3R-MPEGTS-REPRISE-IMAGE-SANS-FIN-F4) —
     * else a provider slow to answer had a channel whose media fails at once
     * started again and again, never three times in 30 s, with no message.
     */
    readonly secondsPlayed: () => number;
    /**
     * For how long the engine has received nothing: a stream open and silent
     * does not hold ({@link MPEGTS_STABLE_PLAYBACK_MS}).
     */
    readonly quietMs?: () => number;
    /**
     * The provider cut or closed the channel and a restart on the same URL is
     * on its way: its host may know another address of the account to play it
     * from (C96-2 B). Not for a media error, which another address of the same
     * provider serves the same.
     */
    readonly onReconnecting?: () => void;
    /**
     * 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: asked before each try that
     * opens the stream again ({@link PlaceBeforeRestart}).
     */
    readonly askPlace?: AskPlaceBeforeRestart | null;
    /** A channel cut in pause waits for « Lecture » ({@link PausedCut}). */
    readonly pausedCut?: PausedCut;
    readonly now?: () => number;
    readonly setTimer?: (callback: () => void, delayMs: number) => unknown;
    readonly clearTimer?: (handle: unknown) => void;
}

/**
 * One per channel, across the engines it creates: the host feeds it its
 * current engine's events and shows its failure panel only when
 * {@link handleError} returns false, or later when the `fail` it gave is
 * called: a restart taken in charge whose place turned out to be taken.
 */
export class MpegTsLiveRecovery {
    private played = false;
    private attempts = 0;
    private restartedAt: number | null = null;
    private playedSinceRestart = false;
    private mediaRestarts: number[] = [];
    private timer: unknown = null;
    private disposed = false;
    private readonly place: PlaceBeforeRestart;

    constructor(private readonly options: MpegTsLiveRecoveryOptions) {
        this.place = new PlaceBeforeRestart(options.askPlace);
    }

    /** A restart is already on its way, or its place is taken. */
    get inCharge(): boolean {
        return this.timer !== null || this.place.inCharge;
    }

    /** The engine parsed the stream's media: the provider sends the channel. */
    markPlaying(): void {
        this.played = true;
        this.playedSinceRestart = true;
    }

    /**
     * DEFAUT-CHAINE-SANS-SON-COUPEE-FIGEE-F7: mpegts.js tells no media of a
     * channel without a sound it knows, so nobody calls {@link markPlaying}:
     * cut, it stayed frozen. The picture its engine played tells it. Not that
     * of an engine already stopped: a try put off is not a stream that held.
     */
    private markSeen(): void {
        if (!this.inCharge && this.options.secondsPlayed() > 0)
            this.markPlaying();
    }

    /** True when the error is taken in charge: no failure to show. */
    handleError(
        type: unknown,
        details: unknown,
        info: unknown,
        fail: () => void = () => undefined
    ): boolean {
        this.markSeen();
        return this.handle(
            {
                event: 'error',
                type,
                details,
                httpStatus: readHttpStatus(info),
            },
            fail
        );
    }

    /**
     * The provider closed the stream. True when the channel restarts; a
     * channel that played and is closed for good fails, else its picture
     * stays frozen with no message.
     */
    handleEnd(fail: () => void = () => undefined): boolean {
        this.markSeen();
        const restarts = this.handle({ event: 'end' }, fail);
        if (
            !restarts &&
            !this.disposed &&
            this.played &&
            this.options.isLive()
        ) {
            fail();
        }
        return restarts;
    }

    /**
     * Its pause lasts (`LongPause`): `close` ends its connection, and its
     * place is given up until « Lecture ».
     */
    rest(close: () => void, fail: () => void): void {
        if (this.disposed || !this.options.isLive()) return;
        if (this.inCharge) return;
        this.markSeen();
        const rests = this.options.pausedCut?.rests(this.place, {
            restart: () => this.options.restart(),
            tryLater: () => this.handle({ event: 'end' }, fail),
            fail,
        });
        if (rests) close();
    }

    dispose(): void {
        this.disposed = true;
        this.place.drop();
        this.options.pausedCut?.drop();
        if (this.timer !== null) {
            this.clearTimer(this.timer);
            this.timer = null;
        }
    }

    private handle(
        event: Pick<
            MpegTsLiveRecoveryInput,
            'event' | 'type' | 'details' | 'httpStatus'
        >,
        fail: () => void
    ): boolean {
        if (this.disposed) {
            return false;
        }
        if (this.inCharge) {
            return true;
        }
        const now = this.now();
        if (this.options.secondsPlayed() >= MEDIA_RECOVERED_AFTER_PLAYED_S) {
            this.mediaRestarts = this.mediaRestarts.filter(
                (at) => now - at < MEDIA_RECOVERY_WINDOW_MS
            );
        }
        if (
            this.playedSinceRestart &&
            (this.restartedAt === null ||
                now - this.restartedAt - (this.options.quietMs?.() ?? 0) >=
                    MPEGTS_STABLE_PLAYBACK_MS)
        ) {
            // The stream held since the last restart: it had come back.
            this.attempts = 0;
        }
        const action = decideMpegTsLiveRecovery({
            ...event,
            isLive: this.options.isLive(),
            played: this.played,
            attempts: this.attempts,
            recentMediaRestarts: this.mediaRestarts.length,
        });
        if (action.kind === 'give-up') {
            return false;
        }
        if (this.waitsForPlay(event, fail)) {
            return true;
        }
        const media = event.type === MEDIA_ERROR;
        if (media) {
            this.mediaRestarts.push(now);
        } else {
            this.attempts += 1;
        }
        this.timer = this.setTimer(() => {
            this.timer = null;
            // Paused since: here, or during the question.
            if (this.disposed || this.waitsForPlay(event, fail)) {
                return;
            }
            // Before the question: a try put off is not a stream that held.
            this.playedSinceRestart = false;
            const restart = () => {
                if (this.waitsForPlay(event, fail)) return;
                this.restartedAt = this.now();
                this.options.restart();
            };
            // A media error lost no connection: its place is still ours.
            if (media) {
                restart();
                return;
            }
            this.place.before({
                restart,
                tryLater: () => this.handle(event, fail),
                fail,
            });
        }, action.delayMs);
        // After the timer: a host that moves to another address at once
        // disposes this recovery, and its restart with it.
        if (!media) this.options.onReconnecting?.();
        return true;
    }

    /**
     * True for a channel in pause: « Lecture » takes this event in charge, as
     * if it had just come.
     */
    private waitsForPlay(
        event: Parameters<MpegTsLiveRecovery['handle']>[0],
        fail: () => void
    ): boolean {
        const waits =
            this.options.pausedCut?.holds(() => {
                if (!this.handle(event, fail)) fail();
            }, event.type !== MEDIA_ERROR) ?? false;
        if (waits) this.attempts = 0;
        return waits;
    }

    private now(): number {
        return this.options.now?.() ?? Date.now();
    }

    private setTimer(callback: () => void, delayMs: number): unknown {
        return this.options.setTimer
            ? this.options.setTimer(callback, delayMs)
            : setTimeout(callback, delayMs);
    }

    private clearTimer(handle: unknown): void {
        if (this.options.clearTimer) {
            this.options.clearTimer(handle);
            return;
        }
        clearTimeout(handle as ReturnType<typeof setTimeout>);
    }
}

/** mpegts.js puts the HTTP status in `info.code` (`-1` without one). */
function readHttpStatus(info: unknown): number | undefined {
    const code =
        info && typeof info === 'object' && 'code' in info
            ? (info as { code: unknown }).code
            : undefined;
    return typeof code === 'number' &&
        Number.isInteger(code) &&
        code >= 100 &&
        code <= 599
        ? code
        : undefined;
}
