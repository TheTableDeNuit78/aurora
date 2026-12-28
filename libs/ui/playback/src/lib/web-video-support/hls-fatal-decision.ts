import { ErrorDetails, ErrorTypes, type ErrorData } from 'hls.js';
import { isServerBusyHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';

/** What a fatal error of hls.js leads to; `HlsFatalRecovery` does it. */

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
     * silence, since the one of `SILENT_CAME_BACK_MS`. */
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

export function isRecoverableMediaError(
    data: Pick<ErrorData, 'type' | 'details'>
): boolean {
    return (
        data.type === ErrorTypes.MEDIA_ERROR &&
        !NOT_RECOVERABLE_DETAILS.has(data.details)
    );
}
