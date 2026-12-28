import {
    AURORA_TV_ANSWER_WAIT_MS,
    type AuroraTvAnswer,
    type AuroraTvRequest,
    type AuroraTvResult,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';

/** The PC did not take or answer the phone's request: it is off, or Aurora is closed. */
export const TV_PC_AWAY = 'TV_PC_AWAY';

/** Between two reads of an answer the PC has not given yet. */
export const TV_ANSWER_POLL_MS = 400;

export interface PcRequestDeps {
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    now?: () => number;
    setTimer?: (run: () => void, ms: number) => unknown;
    newId?: () => string;
}

function randomId(): string {
    // crypto.randomUUID needs a secure page; the phone's page is plain http.
    const part = () => Math.random().toString(36).slice(2, 10);
    return `tel-${Date.now().toString(36)}-${part()}${part()}`;
}

/**
 * What the phone asks its PC through the PC's server (`aurora-tv.ts`): the
 * request written, then its answer read until the PC gave it. Throws
 * {@link TV_PC_AWAY} when it does not.
 */
export async function askPc(
    deps: PcRequestDeps,
    request: Omit<AuroraTvRequest, 'id'>
): Promise<AuroraTvResult> {
    const now = deps.now ?? Date.now;
    const setTimer =
        deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const call = async (
        what: SourceServerRequest
    ): Promise<SourceServerResponse> => {
        try {
            return await deps.request(what);
        } catch {
            throw new Error(TV_PC_AWAY);
        }
    };

    const id = (deps.newId ?? randomId)();
    const sent = await call({
        operation: 'tv-request',
        tv: { id, ...request },
    });
    if (sent.status !== 202) throw new Error(TV_PC_AWAY);
    const until = now() + AURORA_TV_ANSWER_WAIT_MS;
    while (now() < until) {
        await new Promise<void>((resolve) =>
            setTimer(resolve, TV_ANSWER_POLL_MS)
        );
        const read = await call({ operation: 'tv-answer', id });
        // 404: not taken within 10 s (the PC is away), or ran out.
        if (read.status !== 200) throw new Error(TV_PC_AWAY);
        const answer = read.body as AuroraTvAnswer | undefined;
        if (answer?.state === 'done' && answer.result) return answer.result;
    }
    throw new Error(TV_PC_AWAY);
}
