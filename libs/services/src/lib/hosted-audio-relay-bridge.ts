import {
    HOSTED_AUDIO_RELAY_PATH,
    type AudioRelayFilmTracks,
    type AudioRelayOpenPayload,
    type AudioRelayOpenResult,
    type AudioRelaySubtitlesUpdate,
    type SourceServerConnection,
} from '@iptvnator/shared/interfaces';
import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    sourceVerificationRefusal,
} from './source-sync/source-authorization';
import {
    assertSourceInstance,
    leftSourceConnection,
    readSourceToken,
    sourceConnection,
} from './source-sync/source-connection';

/** The same shape as the PC's `window.electron` relay. */
export interface HostedAudioRelayBridge {
    openAudioRelay(
        payload: AudioRelayOpenPayload
    ): Promise<AudioRelayOpenResult>;
    /** C416 A: the film's sound tracks, read by the PC; null when unread. */
    listAudioRelayTracks(
        payload: AudioRelayOpenPayload
    ): Promise<AudioRelayFilmTracks | null>;
    closeAudioRelay(token: string): Promise<void>;
    readAudioRelaySubtitles(
        token: string,
        after: number
    ): Promise<AudioRelaySubtitlesUpdate | null>;
}

/** The PC reads the film up to 8 s, and the server waits 15 s for it. */
const OPEN_TIMEOUT_MS = 20_000;
const SHORT_TIMEOUT_MS = 5_000;
const UNAVAILABLE: AudioRelayOpenResult = { ok: false, reason: 'unavailable' };

/** The server's answers are read with the first ask, out of the app's start. */
const answers = () => import('./hosted-audio-relay-answers');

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
 * The mobile app left its PC (4.51), but for this sound until its own player
 * has it (6.5): that PC says who it is before each film (`assertLeftPc`).
 */
export function hostedAudioRelayBridge(): HostedAudioRelayBridge | null {
    if (
        typeof window === 'undefined' ||
        (window as { electron?: unknown }).electron
    )
        return null;
    const left = leftSourceConnection();
    const connection = sourceConnection() ?? left;
    if (
        !connection ||
        connection.instanceId.startsWith('pending:') ||
        sourceVerificationRefusal() !== undefined
    )
        return null;
    const base = `${connection.apiUrl}${HOSTED_AUDIO_RELAY_PATH}`;
    const call = (url: string, init: RequestInit, timeoutMs: number) => {
        if (!left) assertSourceRequestAllowed(url);
        return fetch(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
                ...(left ? leftPcCode(left) : sourceAuthorization(url)),
                'Content-Type': 'application/json',
                'X-IPTVnator-Instance-Id': connection.instanceId,
            },
        });
    };
    const at = (token: string) => `${base}/${encodeURIComponent(token)}`;

    return {
        async openAudioRelay(payload) {
            try {
                // Read first: no relay opens whose answer could not be read.
                const read = await answers();
                if (left) await assertLeftPc(left);
                const response = await call(
                    base,
                    { method: 'POST', body: filmBody(payload) },
                    OPEN_TIMEOUT_MS
                );
                return read.readOpenResult(
                    await response.json(),
                    connection.apiUrl
                );
            } catch {
                return UNAVAILABLE;
            }
        },
        async listAudioRelayTracks(payload) {
            try {
                const read = await answers();
                if (left) await assertLeftPc(left);
                const response = await call(
                    `${base}/tracks`,
                    { method: 'POST', body: filmBody(payload) },
                    OPEN_TIMEOUT_MS
                );
                if (!response.ok) return null;
                return read.readFilmTracks(await response.json());
            } catch {
                return null;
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

/** Another PC at that address never gets a film's: it carries the password. */
async function assertLeftPc(pc: SourceServerConnection): Promise<void> {
    const response = await fetch(`${pc.apiUrl}/v1/instance`, {
        redirect: 'error',
        signal: AbortSignal.timeout(SHORT_TIMEOUT_MS),
    });
    const info: unknown = await response.json();
    assertSourceInstance(info);
    if (info.instanceId !== pc.instanceId)
        throw new Error('SOURCE_SYNC.INSTANCE_CHANGED');
}

function leftPcCode(pc: SourceServerConnection): Record<string, string> {
    const code = readSourceToken(pc);
    return code ? { Authorization: `Bearer ${code}` } : {};
}

/** The film the PC reads, as the server takes it. */
function filmBody(payload: AudioRelayOpenPayload): string {
    return JSON.stringify({
        url: payload.url,
        userAgent: payload.userAgent ?? null,
        referer: payload.referer ?? null,
        origin: payload.origin ?? null,
        // C367 C: the PC converts the picture too.
        ...(payload.convertVideo === true ? { convertVideo: true } : {}),
        // 3R-DBZ-NAL-3-OCTETS: re-wrapped by the PC.
        ...(payload.rewrapVideo === true ? { rewrapVideo: true } : {}),
    });
}
