import type {
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastStartPayload,
    CastStartResult,
} from './cast.interface';
import type { PhoneAppFilm } from './phone-app-film';

/**
 * C249 b — the TV from the phone. Hugo, 30 Nov 2026 at 18:24: « si j'ai
 * commence un truc sur mobile je peux reprendre la ou j'etais sur
 * chromecast » ; 22:06: « si on peut lancer la télé depuis le téléphone,
 * ouais pourquoi pas, je suis chaud ». The phone's page is served over plain
 * http, where a page cannot cast by itself: it asks the PC, which sends
 * exactly as with its own « Sur la télé » button. The phone writes a request
 * to the PC's server; the server tells the PC (`changed`); the PC takes it,
 * does it and answers; the phone reads the answer. The server keeps all of it
 * in memory only, a while.
 *
 * Idea 174 goes the same way: `take-film`, « Continuer ici » on the phone —
 * nothing for the TV, the PC's own player closes and says where it was.
 */

/** The phone's requests (POST), and the PC's read of the waiting ones. */
export const AURORA_TV_REQUESTS_PATH = '/v1/aurora/tv/requests';
/** What the TV does, published by the PC, read by the phone. */
export const AURORA_TV_STATUS_PATH = '/v1/aurora/tv/status';
/**
 * A request not taken by the PC within this time is dropped (the PC is told
 * at once; not taking it means it is away). Shorter than the phone's wait:
 * a request the phone gave up on can never start the TV later.
 */
export const AURORA_TV_PENDING_TTL_MS = 10_000;
/** An answer is kept this long for the phone to read it. */
export const AURORA_TV_ANSWER_TTL_MS = 60_000;
/** At most this many requests kept at once (a family's phones). */
export const AURORA_TV_MAX_REQUESTS = 32;
/** The phone waits this long for a taken request's answer (the TV starts). */
export const AURORA_TV_ANSWER_WAIT_MS = 30_000;
/** At most this many films or episodes in one request. */
export const AURORA_TV_MAX_QUEUE = 100;

export type AuroraTvRequestKind =
    'discover' | 'start' | 'control' | 'take-film';

/** What the phone asks the PC. */
export interface AuroraTvRequest {
    id: string;
    kind: AuroraTvRequestKind;
    start?: CastStartPayload;
    control?: CastControl;
}

/**
 * The PC's answer: the TVs found, how the start went, the film it let go
 * (null: it plays none any more), or nothing.
 */
export type AuroraTvResult =
    | { kind: 'discover'; devices: CastDeviceInfo[] }
    | { kind: 'start'; result: CastStartResult }
    | { kind: 'control' }
    | { kind: 'take-film'; film: PhoneAppFilm | null }
    | { kind: 'error' };

/** What the phone reads about its request. */
export interface AuroraTvAnswer {
    state: 'pending' | 'taken' | 'done';
    result?: AuroraTvResult;
}

/** What the TV does, as the PC last published it. */
export interface AuroraTvStatusState {
    status: CastPlaybackStatus | null;
}

const ID = /^[\w-]{1,64}$/;
const CONTROLS = new Set([
    'play',
    'pause',
    'seek-by',
    'seek-to',
    'next',
    'episode',
    'stop',
]);

/** An index in a run of `AURORA_TV_MAX_QUEUE` at most. */
function isQueueIndex(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value < AURORA_TV_MAX_QUEUE
    );
}

export function isAuroraTvRequestId(value: unknown): value is string {
    return typeof value === 'string' && ID.test(value);
}

/** A request as sent by a phone, or null when it is not one. */
export function parseAuroraTvRequest(value: unknown): AuroraTvRequest | null {
    const body = value as Partial<AuroraTvRequest> | null | undefined;
    if (!body || typeof body !== 'object') return null;
    if (!isAuroraTvRequestId(body.id)) return null;
    if (body.kind === 'discover' || body.kind === 'take-film')
        return { id: body.id, kind: body.kind };
    if (body.kind === 'control') {
        const control = parseCastControl(body.control);
        return control ? { id: body.id, kind: 'control', control } : null;
    }
    if (body.kind === 'start') {
        const start = body.start as Partial<CastStartPayload> | undefined;
        if (
            !start ||
            typeof start.deviceId !== 'string' ||
            !start.deviceId ||
            start.deviceId.length > 256 ||
            !Array.isArray(start.queue) ||
            start.queue.length === 0 ||
            start.queue.length > AURORA_TV_MAX_QUEUE ||
            !start.queue.every(
                (item) =>
                    !!item &&
                    typeof item === 'object' &&
                    typeof item.url === 'string' &&
                    /^https?:\/\//i.test(item.url) &&
                    typeof item.title === 'string'
            )
        )
            return null;
        if (
            start.index !== undefined &&
            (!isQueueIndex(start.index) || start.index >= start.queue.length)
        )
            return null;
        return {
            id: body.id,
            kind: 'start',
            start: {
                deviceId: start.deviceId,
                queue: start.queue,
                ...(start.index !== undefined ? { index: start.index } : {}),
            },
        };
    }
    return null;
}

function parseCastControl(value: unknown): CastControl | null {
    const command = value as {
        type?: unknown;
        seconds?: unknown;
        index?: unknown;
    } | null;
    if (!command || typeof command !== 'object') return null;
    if (typeof command.type !== 'string' || !CONTROLS.has(command.type))
        return null;
    if (command.type === 'episode') {
        return isQueueIndex(command.index)
            ? { type: 'episode', index: command.index }
            : null;
    }
    if (command.type === 'seek-by' || command.type === 'seek-to') {
        if (
            typeof command.seconds !== 'number' ||
            !Number.isFinite(command.seconds)
        )
            return null;
        return { type: command.type, seconds: command.seconds };
    }
    return { type: command.type } as CastControl;
}
