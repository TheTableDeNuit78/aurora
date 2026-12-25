import {
    AURORA_TV_REQUESTS_PATH,
    AURORA_TV_STATUS_PATH,
    HOSTED_MIRROR_HEADER,
    parseAuroraTvRequest,
    type AuroraTvRequest,
    type AuroraTvResult,
    type CastControl,
    type CastDeviceInfo,
    type CastPlaybackStatus,
    type CastStartPayload,
    type CastStartResult,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';

/**
 * C249 b, the PC's side: the phone asked its server for the TV (Hugo, 30 Nov
 * 2026 at 22:06: « si on peut lancer la télé depuis le téléphone, ouais
 * pourquoi pas, je suis chaud »). The server says so (`changed`); this relay
 * takes the waiting requests, does each one exactly as the PC's own « Sur la
 * télé » button does (the same cast service: the same TVs, the same address
 * checks, the same saved positions) and answers. It also tells the server
 * what the TV does, so the phone has its bar. Nothing reaches the TV that a
 * finger did not ask for (18:28: « n'envoie pas auto des trucs a la tele »):
 * a request comes from a click on the phone, read once, done once.
 *
 * Idea 174: « Continuer ici » comes the same way (`take-film`); the PC's page
 * closes its player, the TV hears nothing.
 */

export interface TvRelaySession {
    apiUrl: string;
    code: string;
    instanceId?: string;
}

/** What the relay uses of the PC's cast service. */
export interface TvRelayCast {
    discover(): Promise<CastDeviceInfo[]>;
    start(payload: CastStartPayload): Promise<CastStartResult>;
    control(command: CastControl): Promise<void>;
    readonly status: CastPlaybackStatus | null;
}

export interface TvRelayDeps {
    session(): TvRelaySession | undefined;
    cast(): TvRelayCast;
    /** The PC's player closed, for the phone to go on (`hosted-pc-film.ts`). */
    takeFilm(): Promise<PhoneAppFilm | null>;
    log(message: string): void;
    fetch?: typeof fetch;
}

export interface TvRelay {
    /** The phone asked: take what waits, do it in order, answer. */
    refresh(): Promise<void>;
    /** The TV changed (or the server started): tell the server, the last wins. */
    publish(status: CastPlaybackStatus | null): Promise<void>;
    /** The server stops: forget what was going on. */
    stop(): void;
}

/** One request done by the PC; a failure is an answer too. */
export async function doTvRequest(
    { cast: castOf, takeFilm }: Pick<TvRelayDeps, 'cast' | 'takeFilm'>,
    request: AuroraTvRequest
): Promise<AuroraTvResult> {
    const cast = castOf();
    try {
        switch (request.kind) {
            case 'discover':
                return { kind: 'discover', devices: await cast.discover() };
            case 'start':
                return request.start
                    ? { kind: 'start', result: await cast.start(request.start) }
                    : { kind: 'error' };
            case 'control':
                if (!request.control) return { kind: 'error' };
                await cast.control(request.control);
                return { kind: 'control' };
            case 'take-film':
                return { kind: 'take-film', film: await takeFilm() };
        }
    } catch {
        return { kind: 'error' };
    }
    return { kind: 'error' };
}

export function createTvRelay(deps: TvRelayDeps): TvRelay {
    const doFetch = (url: string, init: RequestInit) =>
        (deps.fetch ?? fetch)(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });
    const headers = (session: TvRelaySession & { instanceId: string }) => ({
        Authorization: `Bearer ${session.code}`,
        'x-iptvnator-instance-id': session.instanceId,
        [HOSTED_MIRROR_HEADER]: '1',
        'Content-Type': 'application/json',
    });
    const live = () => {
        const session = deps.session();
        return session?.instanceId
            ? { ...session, instanceId: session.instanceId }
            : undefined;
    };
    let generation = 0;
    let running: Promise<void> | null = null;
    let again = false;
    let publishing: Promise<void> | null = null;
    let next: { status: CastPlaybackStatus | null } | null = null;

    const pass = async () => {
        const gen = generation;
        const session = live();
        if (!session) return;
        const response = await doFetch(
            `${session.apiUrl}${AURORA_TV_REQUESTS_PATH}`,
            { headers: headers(session) }
        );
        if (!response.ok) throw new Error(`tv requests: ${response.status}`);
        const body = (await response.json()) as { requests?: unknown } | null;
        const requests = Array.isArray(body?.requests)
            ? body.requests
                  .map(parseAuroraTvRequest)
                  .filter((request): request is AuroraTvRequest => !!request)
            : [];
        // In the order they were asked: a « stop » after a « start » stops it.
        for (const request of requests) {
            if (gen !== generation) return;
            const result = await doTvRequest(deps, request);
            if (gen !== generation) return;
            const answer = await doFetch(
                `${session.apiUrl}${AURORA_TV_REQUESTS_PATH}/${encodeURIComponent(request.id)}`,
                {
                    method: 'PUT',
                    headers: headers(session),
                    body: JSON.stringify({ result }),
                }
            );
            if (!answer.ok)
                deps.log(`[hosted-tv] answer ${request.id}: ${answer.status}`);
        }
    };

    const send = async (status: CastPlaybackStatus | null) => {
        const session = live();
        if (!session) return;
        const response = await doFetch(
            `${session.apiUrl}${AURORA_TV_STATUS_PATH}`,
            {
                method: 'PUT',
                headers: headers(session),
                body: JSON.stringify({ status }),
            }
        );
        if (!response.ok) throw new Error(`tv status: ${response.status}`);
    };

    return {
        refresh() {
            if (running) {
                again = true;
                return running;
            }
            running = (async () => {
                try {
                    do {
                        again = false;
                        await pass().catch((error) =>
                            deps.log(
                                `[hosted-tv] ${(error as Error)?.message ?? String(error)}`
                            )
                        );
                    } while (again);
                } finally {
                    running = null;
                }
            })();
            return running;
        },
        publish(status) {
            next = { status };
            if (publishing) return publishing;
            publishing = (async () => {
                try {
                    while (next) {
                        const { status: latest } = next;
                        next = null;
                        await send(latest).catch((error) =>
                            deps.log(
                                `[hosted-tv] ${(error as Error)?.message ?? String(error)}`
                            )
                        );
                    }
                } finally {
                    publishing = null;
                }
            })();
            return publishing;
        },
        stop() {
            generation++;
            again = false;
            next = null;
        },
    };
}

/** No cast service given yet: the phone hears « error », nothing reaches the TV. */
const NO_CAST: TvRelayCast = {
    discover: async () => [],
    start: async () => ({ ok: false, reason: 'unavailable' }),
    control: async () => undefined,
    status: null,
};

/** The relay as the PC's server holds it, the cast service given at startup. */
export interface HostedTv {
    readonly relay: TvRelay;
    /** The PC's cast service, for the phone's requests; its state, for its bar. */
    connect(cast: TvRelayCast): void;
    /** What the TV does changed: the phone's bar follows. */
    statusChanged(status: CastPlaybackStatus | null): void;
    /** The server started: a server starts with « nothing », so only a TV at work is told. */
    started(): void;
}

export function createHostedTv(
    deps: Omit<TvRelayDeps, 'cast'> & { running(): boolean }
): HostedTv {
    let cast: TvRelayCast | null = null;
    const relay = createTvRelay({ ...deps, cast: () => cast ?? NO_CAST });
    return {
        relay,
        connect(given) {
            cast = given;
            if (deps.running() && given.status)
                void relay.publish(given.status);
        },
        statusChanged(status) {
            if (deps.running()) void relay.publish(status);
        },
        started() {
            if (cast?.status) void relay.publish(cast.status);
        },
    };
}
