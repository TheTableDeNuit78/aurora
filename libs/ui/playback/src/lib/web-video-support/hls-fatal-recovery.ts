import Hls, { ErrorDetails, ErrorTypes, type ErrorData } from 'hls.js';
import { isServerBusyHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';

/**
 * What hls.js leaves to its host after a fatal error (H26-5-1).
 *
 * hls.js 1.7.3 forgives one refusal: a live segment that is not the last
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
 * straight to the panel — the provider has said why (a refused channel, a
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

const RETRY_STEP_MS = 1_000;
const RETRY_MAX_MS = 8_000;
const BUSY_STEP_MS = 3_000;
const BUSY_MAX_MS = 15_000;

/** What these errors carry no recovery for: a codec or a key the browser
 * lacks fails the same way every time (the panel offers MPV or VLC). */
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
    /** Reloads since the last segment that reached the buffer. */
    readonly networkAttempts: number;
    /** Media recoveries within the last {@link MEDIA_RECOVERY_WINDOW_MS}. */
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
    readonly now?: () => number;
    readonly setTimer?: (callback: () => void, delayMs: number) => unknown;
    readonly clearTimer?: (handle: unknown) => void;
}

/**
 * Attached to one hls.js instance: takes its fatal errors in charge while a
 * recovery is worth trying, and says when it is not ({@link handle} returns
 * false, the caller then shows its failure panel as before).
 */
export class HlsFatalRecovery {
    private played = false;
    private networkAttempts = 0;
    private mediaRecoveries: number[] = [];
    private timer: unknown = null;
    private disposed = false;

    private readonly onFragBuffered = (): void => {
        this.played = true;
        this.networkAttempts = 0;
    };

    constructor(
        private readonly hls: HlsRecoveryEngine,
        private readonly options: HlsFatalRecoveryOptions
    ) {
        hls.on(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
    }

    /** True when the error is taken in charge: no failure to show. */
    handle(
        data: Pick<ErrorData, 'type' | 'details' | 'fatal' | 'response'>
    ): boolean {
        if (this.disposed || data.fatal !== true) {
            return false;
        }
        if (this.timer !== null) {
            // A reload is already on its way; hls.js stopped after its fatal.
            return true;
        }
        const now = this.now();
        this.mediaRecoveries = this.mediaRecoveries.filter(
            (at) => now - at < MEDIA_RECOVERY_WINDOW_MS
        );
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
                this.networkAttempts += 1;
                this.timer = this.setTimer(() => {
                    this.timer = null;
                    if (!this.disposed) {
                        this.reload();
                    }
                }, action.delayMs);
                // After the timer: a host that moves to another address at
                // once disposes this recovery, and its reload with it.
                this.options.onReconnecting?.();
                return true;
        }
    }

    dispose(): void {
        this.disposed = true;
        if (this.timer !== null) {
            this.clearTimer(this.timer);
            this.timer = null;
        }
        this.hls.off(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
    }

    private reload(): void {
        if (this.options.isLive()) {
            // From the source again: a fresh playlist (and token) at the live
            // edge, where the stopped one would be refused again.
            this.hls.loadSource(this.options.url);
            this.options.play();
            return;
        }
        // A film keeps its place: the loaders restart where it stopped.
        const position = this.hls.media?.currentTime;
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

function readHttpStatus(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 100 &&
        value <= 599
        ? value
        : undefined;
}
