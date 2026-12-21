import {
    AURORA_TV_ANSWER_WAIT_MS,
    isAuroraTvRequestId,
    type CastPlaybackStatus,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    createRemoteTvTransport,
    TV_ANSWER_POLL_MS,
    TV_PC_AWAY,
    TV_STATUS_ACTIVE_MS,
    TV_STATUS_IDLE_MS,
    TV_STATUS_NUDGE_MS,
} from './tv-cast-remote';

/** A clock the test moves by hand: every timer, every await in between. */
function handClock() {
    let at = 0;
    let nextId = 1;
    const timers: { at: number; id: number; run: () => void }[] = [];
    const flush = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    return {
        now: () => at,
        setTimer: (run: () => void, ms: number) => {
            const id = nextId++;
            timers.push({ at: at + ms, id, run });
            return id;
        },
        clearTimer: (id: unknown) => {
            const index = timers.findIndex((timer) => timer.id === id);
            if (index >= 0) timers.splice(index, 1);
        },
        pending: () => timers.length,
        flush,
        async advance(ms: number) {
            const end = at + ms;
            await flush();
            for (;;) {
                timers.sort((a, b) => a.at - b.at);
                const first = timers[0];
                if (!first || first.at > end) break;
                timers.shift();
                at = first.at;
                first.run();
                await flush();
            }
            at = end;
        },
    };
}

function status(over: Partial<CastPlaybackStatus> = {}): CastPlaybackStatus {
    return {
        state: 'playing',
        deviceName: 'Freebox Player POP',
        title: 'Le film',
        subtitle: null,
        positionSeconds: 12,
        durationSeconds: 5400,
        index: 0,
        count: 1,
        streamUrl: 'http://provider.test/movie/u/p/42.mkv',
        ...over,
    };
}

const freebox = { id: 'tv-1', name: 'Freebox Player POP', model: 'POP' };

describe('createRemoteTvTransport (C249 b — the phone reaches the TV through the PC)', () => {
    let clock: ReturnType<typeof handClock>;
    let sent: SourceServerRequest[];
    let answer: (request: SourceServerRequest) => SourceServerResponse;
    let doc: {
        visibilityState: DocumentVisibilityState;
        listeners: Map<string, () => void>;
        addEventListener: jest.Mock;
        removeEventListener: jest.Mock;
    };

    function transport() {
        return createRemoteTvTransport({
            request: async (request) => {
                sent.push(request);
                return answer(request);
            },
            now: clock.now,
            setTimer: clock.setTimer,
            clearTimer: clock.clearTimer,
            document: doc as unknown as Document,
            newId: () => 'tel-1',
        });
    }

    beforeEach(() => {
        clock = handClock();
        sent = [];
        const listeners = new Map<string, () => void>();
        doc = {
            visibilityState: 'visible',
            listeners,
            addEventListener: jest.fn((name: string, run: () => void) =>
                listeners.set(name, run)
            ),
            removeEventListener: jest.fn((name: string) =>
                listeners.delete(name)
            ),
        };
    });

    it('writes the request, reads its answer until the PC gave it, and returns the TVs it found', async () => {
        let reads = 0;
        answer = (request) => {
            if (request.operation === 'tv-request')
                return { status: 202, body: { state: 'pending' } };
            reads += 1;
            return reads < 3
                ? { status: 200, body: { state: reads === 1 ? 'pending' : 'taken' } }
                : {
                      status: 200,
                      body: {
                          state: 'done',
                          result: { kind: 'discover', devices: [freebox] },
                      },
                  };
        };
        const found = transport().castDiscover();
        await clock.advance(3 * TV_ANSWER_POLL_MS);
        await expect(found).resolves.toEqual([freebox]);
        expect(sent).toEqual([
            { operation: 'tv-request', tv: { id: 'tel-1', kind: 'discover' } },
            { operation: 'tv-answer', id: 'tel-1' },
            { operation: 'tv-answer', id: 'tel-1' },
            { operation: 'tv-answer', id: 'tel-1' },
        ]);
        // Read at the poll's pace, not in a tight loop.
        expect(clock.now()).toBe(3 * TV_ANSWER_POLL_MS);
    });

    it('sends the film with the TV chosen and returns how the start went', async () => {
        const start = {
            deviceId: 'tv-1',
            queue: [{ url: 'http://provider.test/movie/u/p/42.mkv', title: 'Le film', startSeconds: 641 }],
        };
        answer = (request) =>
            request.operation === 'tv-request'
                ? { status: 202 }
                : {
                      status: 200,
                      body: {
                          state: 'done',
                          result: { kind: 'start', result: { ok: true } },
                      },
                  };
        const started = transport().castStart(start);
        await clock.advance(TV_ANSWER_POLL_MS);
        await expect(started).resolves.toEqual({ ok: true });
        expect(sent[0]).toEqual({
            operation: 'tv-request',
            tv: { id: 'tel-1', kind: 'start', start },
        });
    });

    it('says the PC is away when it does not take the request (404), when the server is out of reach, or when it refuses it', async () => {
        answer = (request) =>
            request.operation === 'tv-request'
                ? { status: 202 }
                : { status: 404, body: { code: 'unknown_request' } };
        const notTaken = transport().castDiscover();
        const caught = notTaken.catch((error: Error) => error.message);
        await clock.advance(TV_ANSWER_POLL_MS);
        await expect(caught).resolves.toBe(TV_PC_AWAY);

        answer = () => {
            throw new Error('SOURCE_SYNC.OFFLINE');
        };
        await expect(transport().castDiscover()).rejects.toThrow(TV_PC_AWAY);

        answer = () => ({ status: 409, body: { code: 'instance_changed' } });
        await expect(transport().castDiscover()).rejects.toThrow(TV_PC_AWAY);
    });

    it('gives up after 30 s when the PC took the request but never answered, and stops reading', async () => {
        answer = (request) =>
            request.operation === 'tv-request'
                ? { status: 202 }
                : { status: 200, body: { state: 'taken' } };
        const waiting = transport().castDiscover();
        const caught = waiting.catch((error: Error) => error.message);
        await clock.advance(AURORA_TV_ANSWER_WAIT_MS + 5 * TV_ANSWER_POLL_MS);
        await expect(caught).resolves.toBe(TV_PC_AWAY);
        const reads = sent.filter((r) => r.operation === 'tv-answer').length;
        expect(reads).toBe(AURORA_TV_ANSWER_WAIT_MS / TV_ANSWER_POLL_MS);
        await clock.advance(10 * TV_ANSWER_POLL_MS);
        expect(sent.filter((r) => r.operation === 'tv-answer')).toHaveLength(reads);
    });

    it("when the PC answers that its TV failed, it is not « the PC is away »", async () => {
        answer = (request) =>
            request.operation === 'tv-request'
                ? { status: 202 }
                : { status: 200, body: { state: 'done', result: { kind: 'error' } } };
        const failed = transport().castDiscover();
        const caught = failed.catch((error: Error) => error.message);
        await clock.advance(TV_ANSWER_POLL_MS);
        const message = await caught;
        expect(message).not.toBe(TV_PC_AWAY);
        expect(message).toBe('TV_FAILED');
    });

    it('reads what the TV does: rarely while it does nothing, every 2 s while it plays, and tells only changes', async () => {
        let tv: CastPlaybackStatus | null = null;
        answer = () => ({ status: 200, body: { status: tv } });
        const told: (CastPlaybackStatus | null)[] = [];
        const remote = transport();
        await expect(remote.castState()).resolves.toBeNull();
        remote.onCastStatus((s) => told.push(s));
        sent = [];

        await clock.advance(TV_STATUS_IDLE_MS - 1);
        expect(sent).toHaveLength(0);
        await clock.advance(1);
        expect(sent).toEqual([{ operation: 'tv-status' }]);
        expect(told).toEqual([]); // still nothing: not told again

        tv = status();
        await clock.advance(TV_STATUS_IDLE_MS);
        expect(told).toEqual([tv]);
        sent = [];
        await clock.advance(3 * TV_STATUS_ACTIVE_MS);
        expect(sent).toHaveLength(3);
        expect(told).toHaveLength(1); // the same status, not told again

        tv = status({ positionSeconds: 20 });
        await clock.advance(TV_STATUS_ACTIVE_MS);
        expect(told).toEqual([status(), tv]);
    });

    it('reads nothing while the page is hidden, and at once when it shows again', async () => {
        answer = () => ({ status: 200, body: { status: status() } });
        const remote = transport();
        const told: (CastPlaybackStatus | null)[] = [];
        remote.onCastStatus((s) => told.push(s));
        doc.visibilityState = 'hidden';
        await clock.advance(5 * TV_STATUS_IDLE_MS);
        expect(sent).toHaveLength(0);
        doc.visibilityState = 'visible';
        doc.listeners.get('visibilitychange')?.();
        await clock.advance(0);
        expect(sent).toEqual([{ operation: 'tv-status' }]);
        expect(told).toEqual([status()]);
    });

    it('shows the effect of a click soon, and reads nothing more once unsubscribed', async () => {
        let tv: CastPlaybackStatus | null = status();
        answer = (request) => {
            if (request.operation === 'tv-request') return { status: 202 };
            if (request.operation === 'tv-answer')
                return { status: 200, body: { state: 'done', result: { kind: 'control' } } };
            return { status: 200, body: { status: tv } };
        };
        const remote = transport();
        await remote.castState();
        const told: (CastPlaybackStatus | null)[] = [];
        const off = remote.onCastStatus((s) => told.push(s));
        const paused = remote.castControl({ type: 'pause' });
        await clock.advance(TV_ANSWER_POLL_MS);
        await paused;
        tv = status({ state: 'paused' });
        sent = [];
        await clock.advance(TV_STATUS_NUDGE_MS);
        expect(sent).toEqual([{ operation: 'tv-status' }]);
        expect(told).toEqual([tv]);

        off();
        expect(clock.pending()).toBe(0);
        expect(doc.removeEventListener).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function)
        );
        sent = [];
        await clock.advance(5 * TV_STATUS_IDLE_MS);
        expect(sent).toHaveLength(0);
    });

    it('castState is null when the server cannot be read', async () => {
        answer = () => {
            throw new Error('SOURCE_SYNC.OFFLINE');
        };
        await expect(transport().castState()).resolves.toBeNull();
    });

    it("makes ids the server accepts, without crypto.randomUUID (the phone's page is plain http)", async () => {
        answer = () => ({ status: 202 });
        const ids = new Set<string>();
        for (let i = 0; i < 50; i++) {
            const remote = createRemoteTvTransport({
                request: async (request) => {
                    if (request.tv) ids.add(request.tv.id);
                    return { status: 500 };
                },
            });
            await remote.castDiscover().catch(() => undefined);
        }
        expect(ids.size).toBe(50);
        for (const id of ids) expect(isAuroraTvRequestId(id)).toBe(true);
    });
});
