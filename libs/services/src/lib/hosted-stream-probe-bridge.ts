import {
    HOSTED_STREAM_PROBE_PATH,
    phoneApp,
    type HostedStreamProbeResponse,
    type StreamProbeHeaders,
    type StreamProbeOptions,
} from '@iptvnator/shared/interfaces';
import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    sourceVerificationRefusal,
} from './source-sync/source-authorization';
import { sourceConnection } from './source-sync/source-connection';

/** The PC's `window.electron.probeStreamUrl`, as the phone asks for it: never cut. */
export interface HostedStreamProbeBridge {
    probeStreamUrl(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ): Promise<HostedStreamProbeResponse>;
}

/**
 * The server waits 45 s for the PC (`HOSTED_STREAM_PROBE_ANSWER_MS`), then
 * says 503: the phone waits a little longer, to hear that answer.
 */
export const HOSTED_STREAM_PROBE_TIMEOUT_MS = 50_000;

/** Nothing heard: the phone could not check — « unknown », kept nowhere. */
const NOTHING_HEARD: HostedStreamProbeResponse = { status: 0 };

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »). The phone's
 * browser cannot ask a provider itself (CORS: 200, 403 and 404 look alike);
 * its page asks the server it came from, and the PC's probe answers — so the
 * phone's player can say « Ton fournisseur ne répond pas », and copy the
 * server's answer in its diagnostic. Null on the PC (its own probe,
 * `window.electron`), without a server, or while the server refuses this
 * device.
 *
 * The stream's address carries the provider's credentials: it goes only to
 * the server this device verified (`assertSourceRequestAllowed`), as the
 * sound relay's (`hostedAudioRelayBridge`).
 *
 * 4.29 (Hugo, 23 Dec 2026 at 03:22: « Je ne veux plus du tout que
 * l'application mobile passe par le PC »): the phone app asks the provider
 * itself (`StreamProbe.java`), linked to a PC or not. Its little server
 * answers its own page alone: no code to give.
 */
export function hostedStreamProbeBridge(): HostedStreamProbeBridge | null {
    if (
        typeof window === 'undefined' ||
        (window as { electron?: unknown }).electron
    )
        return null;
    if (phoneApp()) {
        const { BACKEND_URL } =
            (window as { __IPTVNATOR_CONFIG__?: { BACKEND_URL?: string } })
                .__IPTVNATOR_CONFIG__ ?? {};
        return BACKEND_URL
            ? bridgeTo(`${BACKEND_URL}${HOSTED_STREAM_PROBE_PATH}`, () => ({}))
            : null;
    }
    const connection = sourceConnection();
    if (
        !connection ||
        connection.instanceId.startsWith('pending:') ||
        sourceVerificationRefusal() !== undefined
    )
        return null;
    const endpoint = `${connection.apiUrl}${HOSTED_STREAM_PROBE_PATH}`;
    return bridgeTo(endpoint, () => {
        assertSourceRequestAllowed(endpoint);
        return {
            ...sourceAuthorization(endpoint),
            'X-IPTVnator-Instance-Id': connection.instanceId,
        };
    });
}

/** Asks `endpoint`, with the `headers` it wants: read at each probe. */
function bridgeTo(
    endpoint: string,
    headersNow: () => Record<string, string>
): HostedStreamProbeBridge {
    return {
        async probeStreamUrl(url, method, headers, options) {
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    redirect: 'error',
                    signal: AbortSignal.timeout(HOSTED_STREAM_PROBE_TIMEOUT_MS),
                    headers: {
                        ...headersNow(),
                        'Content-Type': 'application/json',
                    },
                    body: probeBody(url, method, headers, options),
                });
                if (!response.ok) return NOTHING_HEARD;
                return readStreamProbeResponse(await response.json());
            } catch {
                return NOTHING_HEARD;
            }
        },
    };
}

/** The probe the PC runs, as the server takes it (`streamProbeAskOf`). */
function probeBody(
    url: string,
    method: 'GET' | 'HEAD',
    headers?: StreamProbeHeaders,
    options?: StreamProbeOptions
): string {
    return JSON.stringify({
        url,
        method,
        userAgent: headers?.userAgent ?? null,
        referer: headers?.referer ?? null,
        origin: headers?.origin ?? null,
        // As the PC's own bridge: asked only when the caller asks it.
        ...(options?.detectEmptyBody === true ? { detectEmptyBody: true } : {}),
    });
}

/**
 * The server's answer, each fact checked: a status that is no HTTP status
 * means nothing was heard; a wrong fact beside a good status is dropped.
 */
export function readStreamProbeResponse(
    body: unknown
): HostedStreamProbeResponse {
    if (!body || typeof body !== 'object') return NOTHING_HEARD;
    const fields = body as Record<string, unknown>;
    const status = fields['status'];
    if (
        typeof status !== 'number' ||
        !Number.isInteger(status) ||
        status < 0 ||
        status > 999
    )
        return NOTHING_HEARD;
    const latencyMs = fields['latencyMs'];
    const emptyBody = fields['emptyBody'];
    return {
        status,
        ...(typeof latencyMs === 'number' &&
        Number.isFinite(latencyMs) &&
        latencyMs >= 0
            ? { latencyMs }
            : {}),
        ...(typeof emptyBody === 'boolean' ? { emptyBody } : {}),
        // Only « nothing answered » can say « no way in ».
        ...(status === 0 && fields['unreachable'] === true
            ? { unreachable: true as const }
            : {}),
    };
}
