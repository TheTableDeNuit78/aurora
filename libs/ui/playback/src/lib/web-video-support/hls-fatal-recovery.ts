import Hls, { ErrorDetails, ErrorTypes, type ErrorData } from 'hls.js';
import { isServerBusyHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import type { PausedCut } from './paused-cut';
import {
    PlaceBeforeRestart,
    type AskPlaceBeforeRestart,
} from './place-before-restart';

/**
 * What hls.js leaves to its host after a fatal error (H26-5-1).
 *
 * hls.js 1.7.5 forgives one refusal: a live segment that is not the last
 * becomes a gap it skips, anything else is retried up to its policy's
 * `maxNumRetry`, 4xx included (no alternate level to switch to). It does not
 * forgive a refusal that lasts: a playlist refused three times in a row
 * (`playlistLoadPolicy.errorRetry.maxNumRetry: 2`, about 3 s — a token that
 * expired and answers 403, a saturated provider answering 503 or 512) is
 * fatal, and hls.js stops loading (`stopLoad()`). Its fatal
 * media errors (an append the buffer refused, a codec that changes at an ad
 * break) are also left to the host, which hls.js documents
 * (`recoverMediaError`, then `swapAudioCodec`). IPTVnator turned every one of
 * them into the failure panel: « Impossible de charger le flux », « n'a pas pu
 * décoder ce flux », on a channel that plays fine once relaunched.
 *
 * The old Aurora retried them (`reprise-reseau.ts`, D97): `startLoad()` on
 * the same playlist, up to 30 times for a live channel. This does better:
 * a live channel reloads from the source URL the provider gave, so a playlist
 * whose token expired is asked again rather than refused again; a refusal of
 * that source itself stops after a few tries instead of 30.
 *
 * What does not change: before the first segment plays, a failure still goes
 * straight to the panel (a refused segment too, see {@link
 * REFUSED_SEGMENT_PATIENCE_MS}) — the provider has said why (a refused channel, a
 * saturated account, a dead stream), the live format fallback (`.m3u8` →
 * `.ts`) and the « ne répondent pas » marks read it, and its retry button is
 * there.
 */

/** A live channel can come back after a long cut; a film that does not come
 * back after a few tries will not (the old Aurora's numbers, `maxEssais`). */
export const LIVE_MAX_NETWORK_ATTEMPTS = 30;
export const VOD_MAX_NETWORK_ATTEMPTS = 6;
/** The source itself refused while the channel was playing: an account taken
 * elsewhere, a channel withdrawn. A few tries cover a provider that still
 * counts the dropped connection for some seconds. */
export const REFUSED_SOURCE_MAX_ATTEMPTS = 6;
/** Media recoveries allowed within {@link MEDIA_RECOVERY_WINDOW_MS}; past
 * them, the stream itself cannot be decoded here. */
export const MEDIA_MAX_RECOVERIES = 3;
export const MEDIA_RECOVERY_WINDOW_MS = 30_000;
/**
 * 3R-HLS-REPRISE-IMAGE-SANS-FIN-F5 (Hugo, 19 Dec 2026 at 21:35): how long the
 * picture must have played since the last media recovery for the older ones to
 * be forgotten. Time alone forgot them: hls.js calls a frozen picture fatal
 * 2 to 3 s after its media is back, so a provider slow enough to take 7 s more
 * to send it again never reached three in 30 s, and a film that never moved
 * was attached again and again, with no message. A choice, not a measure.
 */
export const MEDIA_RECOVERED_AFTER_PLAYED_S = 5;

/**
 * 3R-HLS-MORCEAU-REFUSE-ATTENTE-31S-F4: how long segments may be refused
 * before anything has played. hls.js asks the last one again for 31 s (1 + 2 +
 * 4 + 8 + 8 + 8) on a black picture, and a live playlist that moves on starts
 * that wait anew each time; a refused playlist, it gives up after about 3 s.
 * The third try of a segment comes 3 s after the first: the same patience.
 */
export const REFUSED_SEGMENT_PATIENCE_MS = 2_500;
/** A live segment announced a little early answers 404 until it is written:
 * it is given about the length of one. */
export const MISSING_SEGMENT_PATIENCE_MS = 10_000;
/** Request Timeout, Too Early, Too Many Requests: these ask to come back, and
 * hls.js does. */
const COME_BACK_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

/**
 * DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: loaded again after a silence, a
 * channel came back once a piece reaches the buffer this long after. A piece,
 * then silence again, is not a channel that came back.
 */
export const SILENT_CAME_BACK_MS = 10_000;

const RETRY_STEP_MS = 1_000;
const RETRY_MAX_MS = 8_000;
const BUSY_STEP_MS = 3_000;
const BUSY_MAX_MS = 15_000;

/** What these errors carry no recovery for: a codec or a key the browser
 * lacks fails the same way every time. */
const NOT_RECOVERABLE_DETAILS: ReadonlySet<string> = new Set([
    ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR,
    ErrorDetails.BUFFER_ADD_CODEC_ERROR,
    ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR,
    ErrorDetails.FRAG_DECRYPT_ERROR,
    ErrorDetails.KEY_LOAD_ERROR,
    ErrorDetails.KEY_LOAD_TIMEOUT,
]);

const SOURCE_DETAILS: ReadonlySet<string> = new Set([
    ErrorDetails.MANIFEST_LOAD_ERROR,
    ErrorDetails.MANIFEST_LOAD_TIMEOUT,
    ErrorDetails.MANIFEST_PARSING_ERROR,
]);

export type HlsFatalRecoveryAction =
    | { readonly kind: 'give-up' }
    | { readonly kind: 'recover-media'; readonly swapAudioCodec: boolean }
    | { readonly kind: 'reload'; readonly delayMs: number };

export interface HlsFatalRecoveryInput {
    readonly type: unknown;
    readonly details: unknown;
    readonly httpStatus: number | undefined;
    readonly isLive: boolean;
    /** A segment reached the buffer since this source was loaded. */
    readonly played: boolean;
    /** Reloads since the last segment that reached the buffer; after a
     * silence, since the one of {@link SILENT_CAME_BACK_MS}. */
    readonly networkAttempts: number;
    /** Media recoveries within the last {@link MEDIA_RECOVERY_WINDOW_MS}, and
     * older ones the picture has not played again since. */
    readonly recentMediaRecoveries: number;
}

/** The delay before the n-th reload (1-based): the first at once — a
 * segment that left the window is best replaced by the live edge now —,
 * then growing; slower when the provider said it is saturated. */
export function hlsReloadDelayMs(attempt: number, busy: boolean): number {
    const n = Math.max(1, Math.floor(attempt));
    return busy
        ? Math.min(BUSY_MAX_MS, BUSY_STEP_MS * n)
        : Math.min(RETRY_MAX_MS, RETRY_STEP_MS * (n - 1));
}

/** How long a segment refused with this status is worth asking for before
 * anything has played; none when hls.js alone decides. */
export function segmentRefusalPatienceMs(
    httpStatus: number | undefined
): number | undefined {
    if (
        httpStatus === undefined ||
        httpStatus < 400 ||
        httpStatus > 499 ||
        COME_BACK_HTTP_STATUSES.has(httpStatus)
    ) {
        return undefined;
    }
    return httpStatus === 404
        ? MISSING_SEGMENT_PATIENCE_MS
        : REFUSED_SEGMENT_PATIENCE_MS;
}

export function decideHlsFatalRecovery(
    input: HlsFatalRecoveryInput
): HlsFatalRecoveryAction {
    if (
        typeof input.details === 'string' &&
        NOT_RECOVERABLE_DETAILS.has(input.details)
    ) {
        return { kind: 'give-up' };
    }
    if (input.type === ErrorTypes.MEDIA_ERROR) {
        return input.recentMediaRecoveries >= MEDIA_MAX_RECOVERIES
            ? { kind: 'give-up' }
            : {
                  kind: 'recover-media',
                  // hls.js's documented second step: the audio codec it
                  // guessed may be the wrong one.
                  swapAudioCodec: input.recentMediaRecoveries === 1,
              };
    }
    if (input.type !== ErrorTypes.NETWORK_ERROR || !input.played) {
        return { kind: 'give-up' };
    }
    const sourceRefused =
        typeof input.details === 'string' &&
        SOURCE_DETAILS.has(input.details) &&
        input.httpStatus !== undefined &&
        input.httpStatus >= 400 &&
        input.httpStatus <= 499;
    const maxAttempts = sourceRefused
        ? REFUSED_SOURCE_MAX_ATTEMPTS
        : input.isLive
          ? LIVE_MAX_NETWORK_ATTEMPTS
          : VOD_MAX_NETWORK_ATTEMPTS;
    if (input.networkAttempts >= maxAttempts) {
        return { kind: 'give-up' };
    }
    return {
        kind: 'reload',
        delayMs: hlsReloadDelayMs(
            input.networkAttempts + 1,
            isServerBusyHttpStatus(input.httpStatus)
        ),
    };
}

export type HlsRecoveryEngine = Pick<
    Hls,
    | 'on'
    | 'off'
    | 'loadSource'
    | 'startLoad'
    | 'stopLoad'
    | 'recoverMediaError'
    | 'swapAudioCodec'
> & { readonly media: HTMLMediaElement | null };

export interface HlsFatalRecoveryOptions {
    /** The source URL the provider gave (before any redirect). */
    readonly url: string;
    readonly isLive: () => boolean;
    /** Resumes the element after a reload re-created its MediaSource. */
    readonly play: () => void;
    /**
     * A network failure is taken in charge and a reload of the same source is
     * on its way: its host may know another address of the account to play it
     * from (C96-2 B). Not for a media recovery.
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
 * Attached to one hls.js instance: takes its fatal errors in charge while a
 * recovery is worth trying, and says when it is not ({@link handle} returns
 * false, the caller then shows its failure panel as before; or it calls
 * `fail` later, once the place of the stream turned out to be taken).
 */
export class HlsFatalRecovery {
    private played = false;
    private networkAttempts = 0;
    /** The last silence, then its reload; null once the channel came back. */
    private silentAt: number | null = null;
    private mediaRecoveries: number[] = [];
    private timer: unknown = null;
    /** The media failed too while a reload waits: see {@link reload}. */
    private mediaFailedWhileWaiting = false;
    /** When the first segment was refused, nothing having played. */
    private firstRefusalAt: number | null = null;
    private disposed = false;
    private readonly place: PlaceBeforeRestart;

    private readonly onFragBuffered = (): void => {
        this.played = true;
        if (
            this.silentAt !== null &&
            this.now() - this.silentAt < SILENT_CAME_BACK_MS
        )
            return;
        this.silentAt = null;
        this.networkAttempts = 0;
    };

    constructor(
        private readonly hls: HlsRecoveryEngine,
        private readonly options: HlsFatalRecoveryOptions
    ) {
        this.place = new PlaceBeforeRestart(options.askPlace);
        hls.on(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
    }

    /** A reload is already on its way, or its place is taken. */
    get inCharge(): boolean {
        return this.timer !== null || this.place.inCharge;
    }

    /** {@link handle}, for a channel that receives nothing any more. */
    handleSilence(data: ErrorData, fail: () => void): boolean {
        this.silentAt = this.now();
        return this.handle(data, fail);
    }

    /** True when the error is taken in charge: no failure to show. */
    handle(
        data: Pick<
            ErrorData,
            'type' | 'details' | 'fatal' | 'response' | 'errorAction'
        >,
        fail: () => void = () => undefined
    ): boolean {
        if (this.disposed) {
            return false;
        }
        if (data.fatal !== true && this.refusedTooLong(data)) {
            // What hls.js does itself once its own tries are spent.
            data.fatal = true;
            this.hls.stopLoad();
        }
        if (data.fatal !== true) {
            return false;
        }
        if (this.inCharge) {
            // hls.js stopped after its fatal.
            if (isRecoverableMediaError(data)) {
                this.mediaFailedWhileWaiting = true;
            }
            return true;
        }
        const now = this.now();
        if (secondsPlayed(this.hls.media) >= MEDIA_RECOVERED_AFTER_PLAYED_S) {
            this.mediaRecoveries = this.mediaRecoveries.filter(
                (at) => now - at < MEDIA_RECOVERY_WINDOW_MS
            );
        }
        const action = decideHlsFatalRecovery({
            type: data.type,
            details: data.details,
            httpStatus: readHttpStatus(data.response?.code),
            isLive: this.options.isLive(),
            played: this.played,
            networkAttempts: this.networkAttempts,
            recentMediaRecoveries: this.mediaRecoveries.length,
        });
        switch (action.kind) {
            case 'give-up':
                return false;
            case 'recover-media':
                this.mediaRecoveries.push(now);
                if (action.swapAudioCodec) {
                    this.hls.swapAudioCodec();
                }
                this.hls.recoverMediaError();
                return true;
            case 'reload':
                if (this.waitsForPlay(data, fail)) return true;
                this.networkAttempts += 1;
                this.timer = this.setTimer(() => {
                    this.timer = null;
                    if (this.disposed) return;
                    // Paused since: here, or during the question.
                    if (this.waitsForPlay(data, fail)) return;
                    this.place.before({
                        restart: () => {
                            if (!this.waitsForPlay(data, fail)) this.reload();
                        },
                        tryLater: () => this.handle(data, fail),
                        fail,
                    });
                }, action.delayMs);
                // After the timer: a host that moves to another address at
                // once disposes this recovery, and its reload with it.
                this.options.onReconnecting?.();
                return true;
        }
    }

    /**
     * Its pause lasts (`LongPause`): a channel stops loading, what it holds
     * kept, and gives its place up until « Lecture ». `data`: the cut it
     * becomes if its account does not answer then.
     */
    rest(
        data: Parameters<HlsFatalRecovery['handle']>[0],
        fail: () => void
    ): void {
        const { isLive, pausedCut } = this.options;
        if (this.disposed || !isLive()) return;
        if (this.inCharge) return;
        const rests = pausedCut?.rests(this.place, {
            restart: () => this.reload(),
            tryLater: () => this.handle(data, fail),
            fail,
        });
        if (rests) this.hls.stopLoad();
    }

    dispose(): void {
        this.disposed = true;
        this.place.drop();
        this.options.pausedCut?.drop();
        if (this.timer !== null) {
            this.clearTimer(this.timer);
            this.timer = null;
        }
        this.hls.off(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
    }

    /**
     * True for a channel in pause: « Lecture » takes this cut in charge, as if
     * it had just come. A film reloads without playing.
     */
    private waitsForPlay(
        data: Parameters<HlsFatalRecovery['handle']>[0],
        fail: () => void
    ): boolean {
        const { isLive, pausedCut } = this.options;
        if (!isLive() || !pausedCut) return false;
        const waits = pausedCut.holds(() => {
            if (!this.handle(data, fail)) fail();
        }, true);
        if (waits) this.networkAttempts = 0;
        return waits;
    }

    /** Nothing has played, and the provider keeps refusing the segments. */
    private refusedTooLong(
        data: Pick<ErrorData, 'details' | 'response' | 'errorAction'>
    ): boolean {
        if (
            this.played ||
            data.details !== ErrorDetails.FRAG_LOAD_ERROR ||
            // Another quality of the stream is asked next.
            data.errorAction?.nextAutoLevel !== undefined
        ) {
            return false;
        }
        const patienceMs = segmentRefusalPatienceMs(
            readHttpStatus(data.response?.code)
        );
        if (patienceMs === undefined) {
            return false;
        }
        const now = this.now();
        this.firstRefusalAt ??= now;
        return now - this.firstRefusalAt >= patienceMs;
    }

    private reload(): void {
        const mediaFailed = this.mediaFailedWhileWaiting;
        this.mediaFailedWhileWaiting = false;
        if (this.options.isLive()) {
            if (this.silentAt !== null) this.silentAt = this.now();
            // From the source again: a fresh playlist (and token) at the live
            // edge, where the stopped one would be refused again.
            this.hls.loadSource(this.options.url);
            this.options.play();
            return;
        }
        // A film keeps its place: the loaders restart where it stopped.
        const position = this.hls.media?.currentTime;
        if (mediaFailed) {
            // Since 1.7.5 hls.js reports a stall that became fatal once, no
            // longer every 100 ms: one met while this reload waited would
            // leave the film frozen with no message. The position is read
            // first, recovering the media resets it.
            this.mediaRecoveries.push(this.now());
            this.hls.recoverMediaError();
        }
        this.hls.startLoad(
            typeof position === 'number' && Number.isFinite(position)
                ? position
                : -1
        );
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

/**
 * How long the element has played since its source was attached: its `played`
 * ranges start empty at each attachment — a media recovery, a source loaded
 * anew —, and neither a frozen picture nor a seek adds to them.
 */
export function secondsPlayed(
    media: Pick<HTMLMediaElement, 'played'> | null
): number {
    const ranges = media?.played;
    if (!ranges) return 0;
    let seconds = 0;
    for (let i = 0; i < ranges.length; i++)
        seconds += ranges.end(i) - ranges.start(i);
    return seconds;
}

function isRecoverableMediaError(
    data: Pick<ErrorData, 'type' | 'details'>
): boolean {
    return (
        data.type === ErrorTypes.MEDIA_ERROR &&
        !NOT_RECOVERABLE_DETAILS.has(data.details)
    );
}

function readHttpStatus(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 100 &&
        value <= 599
        ? value
        : undefined;
}
