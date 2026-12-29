import type {
    AuroraTvRequest,
    AuroraTvStatusState,
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastStartPayload,
    CastStartResult,
} from '@iptvnator/shared/interfaces';
import { askPc, type PcRequestDeps } from './pc-request';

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

export { TV_ANSWER_POLL_MS, TV_PC_AWAY } from './pc-request';

/** Between two reads of what the TV does, while it plays (the bar's clock). */
export const TV_STATUS_ACTIVE_MS = 2_000;
/** Between two reads while the TV does nothing (a film sent from the PC shows up). */
export const TV_STATUS_IDLE_MS = 15_000;
/** Right after a click, the bar shows its effect this soon. */
export const TV_STATUS_NUDGE_MS = 600;

export interface RemoteTvDeps extends PcRequestDeps {
    clearTimer?: (timer: unknown) => void;
    /** The page, to stop reading while it is hidden. */
    document?: Pick<
        Document,
        'visibilityState' | 'addEventListener' | 'removeEventListener'
    >;
}

function isActive(status: CastPlaybackStatus | null | undefined): boolean {
    const state = status?.state;
    return !!state && state !== 'stopped' && state !== 'error';
}

export function createRemoteTvTransport(deps: RemoteTvDeps): TvTransport {
    const setTimer =
        deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const clearTimer =
        deps.clearTimer ??
        ((timer: unknown) =>
            clearTimeout(timer as ReturnType<typeof setTimeout>));
    let current: CastPlaybackStatus | null = null;
    let nudge: (() => void) | null = null;

    const ask = (request: Omit<AuroraTvRequest, 'id'>) => askPc(deps, request);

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
            schedule(
                isActive(current) ? TV_STATUS_ACTIVE_MS : TV_STATUS_IDLE_MS
            );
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
