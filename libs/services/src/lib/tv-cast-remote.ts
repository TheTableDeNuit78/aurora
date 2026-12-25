import {
    AURORA_TV_ANSWER_WAIT_MS,
    type AuroraTvAnswer,
    type AuroraTvRequest,
    type AuroraTvResult,
    type AuroraTvStatusState,
    type CastControl,
    type CastDeviceInfo,
    type CastPlaybackStatus,
    type CastStartPayload,
    type CastStartResult,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';

/**
 * C249 b, the phone's side: the TV through the PC. Hugo, 30 Nov 2026 at
 * 22:06: « si on peut lancer la télé depuis le téléphone, ouais pourquoi
 * pas, je suis chaud ». The phone's page (plain http on the home network)
 * cannot cast by itself; it writes its request to the PC's server, the PC
 * does it with its own TV service and answers, the phone reads the answer.
 * What the TV does is read from the server too, often while the TV plays,
 * rarely otherwise, never while the page is hidden.
 */

/** What {@link TvCastService} needs from a TV, on the PC or on the phone. */
export interface TvTransport {
    castDiscover(): Promise<CastDeviceInfo[]>;
    castStart(payload: CastStartPayload): Promise<CastStartResult>;
    castControl(command: CastControl): Promise<void>;
    castState(): Promise<CastPlaybackStatus | null>;
    /** Each change of what the TV does; returns the unsubscribe. */
    onCastStatus(
        listener: (status: CastPlaybackStatus | null) => void
    ): () => void;
}

/** The PC did not take or answer the phone's request: it is off, or Aurora is closed. */
export const TV_PC_AWAY = 'TV_PC_AWAY';

/** Between two reads of an answer the PC has not given yet. */
export const TV_ANSWER_POLL_MS = 400;
/** Between two reads of what the TV does, while it plays (the bar's clock). */
export const TV_STATUS_ACTIVE_MS = 2_000;
/** Between two reads while the TV does nothing (a film sent from the PC shows up). */
export const TV_STATUS_IDLE_MS = 15_000;
/** Right after a click, the bar shows its effect this soon. */
export const TV_STATUS_NUDGE_MS = 600;

export interface RemoteTvDeps {
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    now?: () => number;
    setTimer?: (run: () => void, ms: number) => unknown;
    clearTimer?: (timer: unknown) => void;
    /** The page, to stop reading while it is hidden. */
    document?: Pick<
        Document,
        'visibilityState' | 'addEventListener' | 'removeEventListener'
    >;
    newId?: () => string;
}

function isActive(status: CastPlaybackStatus | null | undefined): boolean {
    const state = status?.state;
    return !!state && state !== 'stopped' && state !== 'error';
}

function randomId(): string {
    // crypto.randomUUID needs a secure page; the phone's page is plain http.
    const part = () => Math.random().toString(36).slice(2, 10);
    return `tel-${Date.now().toString(36)}-${part()}${part()}`;
}

export function createRemoteTvTransport(deps: RemoteTvDeps): TvTransport {
    const now = deps.now ?? Date.now;
    const setTimer =
        deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const clearTimer =
        deps.clearTimer ??
        ((timer: unknown) =>
            clearTimeout(timer as ReturnType<typeof setTimeout>));
    const newId = deps.newId ?? randomId;
    const wait = (ms: number) =>
        new Promise<void>((resolve) => setTimer(resolve, ms));

    let current: CastPlaybackStatus | null = null;
    let nudge: (() => void) | null = null;

    const call = async (
        request: SourceServerRequest
    ): Promise<SourceServerResponse> => {
        try {
            return await deps.request(request);
        } catch {
            throw new Error(TV_PC_AWAY);
        }
    };

    /** Writes the request, then reads its answer until the PC gave it. */
    const ask = async (
        request: Omit<AuroraTvRequest, 'id'>
    ): Promise<AuroraTvResult> => {
        const id = newId();
        const sent = await call({
            operation: 'tv-request',
            tv: { id, ...request },
        });
        if (sent.status !== 202) throw new Error(TV_PC_AWAY);
        const until = now() + AURORA_TV_ANSWER_WAIT_MS;
        while (now() < until) {
            await wait(TV_ANSWER_POLL_MS);
            const read = await call({ operation: 'tv-answer', id });
            // 404: not taken within 10 s (the PC is away), or ran out.
            if (read.status !== 200) throw new Error(TV_PC_AWAY);
            const answer = read.body as AuroraTvAnswer | undefined;
            if (answer?.state === 'done' && answer.result) return answer.result;
        }
        throw new Error(TV_PC_AWAY);
    };

    const readStatus = async (): Promise<
        CastPlaybackStatus | null | undefined
    > => {
        try {
            const read = await deps.request({ operation: 'tv-status' });
            if (read.status !== 200) return undefined;
            const status =
                (read.body as AuroraTvStatusState | undefined)?.status ?? null;
            current = status;
            return status;
        } catch {
            return undefined;
        }
    };

    return {
        // The PC answered, but its TV service failed: the TV is the one that
        // does not answer (said as on the PC), not the PC.
        async castDiscover() {
            const result = await ask({ kind: 'discover' });
            if (result.kind !== 'discover') throw new Error('TV_FAILED');
            return result.devices;
        },
        async castStart(start) {
            const result = await ask({ kind: 'start', start });
            nudge?.();
            if (result.kind !== 'start') throw new Error('TV_FAILED');
            return result.result;
        },
        async castControl(control) {
            try {
                await ask({ kind: 'control', control });
            } finally {
                nudge?.();
            }
        },
        async castState() {
            return (await readStatus()) ?? null;
        },
        onCastStatus(listener) {
            let stopped = false;
            let timer: unknown;
            let told = JSON.stringify(current);
            const schedule = (ms: number) => {
                if (stopped) return;
                if (timer !== undefined) clearTimer(timer);
                timer = setTimer(() => void tick(), ms);
            };
            const tick = async () => {
                timer = undefined;
                if (stopped) return;
                if (deps.document?.visibilityState !== 'hidden') {
                    const status = await readStatus();
                    if (stopped) return;
                    if (status !== undefined) {
                        const seen = JSON.stringify(status);
                        if (seen !== told) {
                            told = seen;
                            listener(status);
                        }
                    }
                }
                // Hidden: nothing read; the page's return reads at once.
                if (timer === undefined)
                    schedule(
                        isActive(current)
                            ? TV_STATUS_ACTIVE_MS
                            : TV_STATUS_IDLE_MS
                    );
            };
            const onVisible = () => {
                if (deps.document?.visibilityState === 'visible') schedule(0);
            };
            nudge = () => schedule(TV_STATUS_NUDGE_MS);
            deps.document?.addEventListener('visibilitychange', onVisible);
            schedule(isActive(current) ? TV_STATUS_ACTIVE_MS : TV_STATUS_IDLE_MS);
            return () => {
                stopped = true;
                nudge = null;
                if (timer !== undefined) clearTimer(timer);
                deps.document?.removeEventListener(
                    'visibilitychange',
                    onVisible
                );
            };
        },
    };
}
