import {
    HOSTED_AUDIO_RELAY_PATH,
    HOSTED_AUDIO_RELAY_STREAM_PATH,
    type AudioRelayOpenPayload,
    type AudioRelayOpenResult,
    type AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    sourceVerificationRefusal,
} from './source-sync/source-authorization';
import { sourceConnection } from './source-sync/source-connection';

/** The same shape as the PC's `window.electron` relay. */
export interface HostedAudioRelayBridge {
    openAudioRelay(payload: AudioRelayOpenPayload): Promise<AudioRelayOpenResult>;
    closeAudioRelay(token: string): Promise<void>;
    readAudioRelaySubtitles(
        token: string,
        after: number
    ): Promise<AudioRelaySubtitlesUpdate | null>;
}

/** The PC reads the film up to 8 s, and the server waits 15 s for it. */
const OPEN_TIMEOUT_MS = 20_000;
const SHORT_TIMEOUT_MS = 5_000;
const REFUSALS = new Set(['invalid-url', 'unavailable', 'no-audio', 'unsupported-video']);
const UNAVAILABLE: AudioRelayOpenResult = { ok: false, reason: 'unavailable' };

/**
 * C329 a (Hugo, 3 Dec 2026 at 19:25: « sur mobile certain serie je n'ai pas
 * le son […] alors que sur pc j'ai le son »; 19:56: « A »). The phone's
 * browser drops an AC-3, E-AC-3 or DTS track as Chromium does on the PC; its
 * page asks the server it came from, and the PC's relay gives the sound in
 * AAC. Null on the PC (its own relay, `window.electron`), without a server,
 * or while the server refuses this device: the film plays as it is.
 *
 * The film's address carries the provider's credentials: it goes only to the
 * server this device verified (`assertSourceRequestAllowed`), as the sync does.
 */
export function hostedAudioRelayBridge(): HostedAudioRelayBridge | null {
    if (
        typeof window === 'undefined' ||
        (window as { electron?: unknown }).electron
    )
        return null;
    const connection = sourceConnection();
    if (
        !connection ||
        connection.instanceId.startsWith('pending:') ||
        sourceVerificationRefusal() !== undefined
    )
        return null;
    const base = `${connection.apiUrl}${HOSTED_AUDIO_RELAY_PATH}`;
    const call = (url: string, init: RequestInit, timeoutMs: number) => {
        assertSourceRequestAllowed(url);
        return fetch(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
                ...sourceAuthorization(url),
                'Content-Type': 'application/json',
                'X-IPTVnator-Instance-Id': connection.instanceId,
            },
        });
    };
    const at = (token: string) => `${base}/${encodeURIComponent(token)}`;

    return {
        async openAudioRelay(payload) {
            try {
                const response = await call(
                    base,
                    {
                        method: 'POST',
                        body: JSON.stringify({
                            url: payload.url,
                            userAgent: payload.userAgent ?? null,
                            referer: payload.referer ?? null,
                            origin: payload.origin ?? null,
                            // C367 C: the PC converts the picture too.
                            ...(payload.convertVideo === true
                                ? { convertVideo: true }
                                : {}),
                            // 3R-DBZ-NAL-3-OCTETS: re-wrapped by the PC.
                            ...(payload.rewrapVideo === true
                                ? { rewrapVideo: true }
                                : {}),
                        }),
                    },
                    OPEN_TIMEOUT_MS
                );
                return readOpenResult(
                    await response.json(),
                    connection.apiUrl
                );
            } catch {
                return UNAVAILABLE;
            }
        },
        async closeAudioRelay(token) {
            try {
                await call(at(token), { method: 'DELETE' }, SHORT_TIMEOUT_MS);
            } catch {
                // The server closes what it keeps when it stops.
            }
        },
        async readAudioRelaySubtitles(token, after) {
            try {
                const response = await call(
                    `${at(token)}/subtitles?after=${encodeURIComponent(String(after))}`,
                    { method: 'GET' },
                    SHORT_TIMEOUT_MS
                );
                if (!response.ok) return null;
                const update = (await response.json()) as unknown;
                return update && typeof update === 'object'
                    ? (update as AudioRelaySubtitlesUpdate)
                    : null;
            } catch {
                return null;
            }
        },
    };
}

/** The server's answer, its stream path turned into this device's address. */
function readOpenResult(value: unknown, apiUrl: string): AudioRelayOpenResult {
    if (!value || typeof value !== 'object') return UNAVAILABLE;
    const result = value as Record<string, unknown>;
    const { token, url, durationSeconds, reason } = result;
    if (
        result['ok'] === true &&
        typeof token === 'string' &&
        typeof url === 'string' &&
        url === `${HOSTED_AUDIO_RELAY_STREAM_PATH}/${token}`
    )
        return {
            ok: true,
            token,
            url: `${apiUrl}${url}`,
            ...(typeof durationSeconds === 'number' &&
            Number.isFinite(durationSeconds) &&
            durationSeconds > 0
                ? { durationSeconds }
                : {}),
        };
    if (result['ok'] === false && typeof reason === 'string' && REFUSALS.has(reason))
        return { ok: false, reason: reason as Exclude<AudioRelayOpenResult, { ok: true }>['reason'] };
    return UNAVAILABLE;
}
