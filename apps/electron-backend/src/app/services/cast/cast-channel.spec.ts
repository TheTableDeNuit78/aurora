import { CastChannel, type CastSocket } from './cast-channel';
import {
    CAST_NAMESPACE,
    CastFrameReader,
    encodeCastMessage,
} from './cast-protocol';

/**
 * The connection to a Cast TV (C228 d), against a socket in memory: never
 * Hugo's real TV (30 Nov 2026 at 18:28: « il faut rien envoye a la tele »).
 */

interface Sent {
    readonly destinationId: string;
    readonly namespace: string;
    readonly payload: Record<string, unknown>;
}

function fakeSocket() {
    const listeners: Record<string, Array<(arg?: unknown) => void>> = {
        data: [],
        close: [],
        error: [],
    };
    const reader = new CastFrameReader();
    const sent: Sent[] = [];
    let destroyed = 0;
    const socket = {
        write: (data: Buffer) => {
            for (const m of reader.push(data)) {
                sent.push({
                    destinationId: m.destinationId,
                    namespace: m.namespace,
                    payload: JSON.parse(m.data) as Record<string, unknown>,
                });
            }
        },
        on: (event: string, listener: (arg?: unknown) => void) =>
            listeners[event].push(listener),
        destroy: () => {
            destroyed += 1;
        },
    } as CastSocket;
    const tvSays = (namespace: string, payload: Record<string, unknown>) =>
        listeners['data'].forEach((l) =>
            l(
                encodeCastMessage({
                    sourceId: 'receiver-0',
                    destinationId: 'sender-aurora',
                    namespace,
                    data: JSON.stringify(payload),
                })
            )
        );
    return { socket, sent, tvSays, destroyed: () => destroyed };
}

const opened: CastChannel[] = [];

afterEach(() => {
    for (const channel of opened.splice(0)) channel.close();
    jest.useRealTimers();
});

async function openChannel(
    options: { heartbeatMs?: number; deadAfterMs?: number; requestTimeoutMs?: number } = {}
) {
    const fake = fakeSocket();
    const channel = await CastChannel.open('tv', 8009, {
        connect: async () => fake.socket,
        heartbeatMs: options.heartbeatMs ?? 60_000,
        deadAfterMs: options.deadAfterMs,
        requestTimeoutMs: options.requestTimeoutMs,
    });
    opened.push(channel);
    return { channel, ...fake };
}

describe('CastChannel (C228 d)', () => {
    it('opens the virtual connection to the TV, and answers its PING with a PONG', async () => {
        const { sent, tvSays } = await openChannel();
        expect(sent[0]).toEqual({
            destinationId: 'receiver-0',
            namespace: CAST_NAMESPACE.connection,
            payload: { type: 'CONNECT' },
        });
        tvSays(CAST_NAMESPACE.heartbeat, { type: 'PING' });
        expect(sent[1]).toEqual({
            destinationId: 'receiver-0',
            namespace: CAST_NAMESPACE.heartbeat,
            payload: { type: 'PONG' },
        });
    });

    it('a request waits for the answer that carries its requestId, not another one', async () => {
        const { channel, sent, tvSays } = await openChannel();
        const answer = channel.request(CAST_NAMESPACE.receiver, 'receiver-0', {
            type: 'GET_STATUS',
        });
        const requestId = sent[1].payload['requestId'];
        expect(typeof requestId).toBe('number');
        tvSays(CAST_NAMESPACE.receiver, {
            type: 'RECEIVER_STATUS',
            requestId: Number(requestId) + 1,
            status: { tag: 'other' },
        });
        tvSays(CAST_NAMESPACE.receiver, {
            type: 'RECEIVER_STATUS',
            requestId,
            status: { tag: 'mine' },
        });
        await expect(answer).resolves.toMatchObject({
            payload: { requestId, status: { tag: 'mine' } },
        });
    });

    it('a request the TV never answers fails after its delay', async () => {
        const { channel } = await openChannel({ requestTimeoutMs: 20 });
        await expect(
            channel.request(CAST_NAMESPACE.media, 'web-7', { type: 'GET_STATUS' })
        ).rejects.toThrow('Cast GET_STATUS timed out');
    });

    // The beats are on the test's clock: on the real one, a busy machine
    // stayed silent longer than the 40 ms by itself.
    it('sends a PING on each beat, and a TV heard of no more is « lost »', async () => {
        jest.useFakeTimers();
        const { channel, sent, destroyed } = await openChannel({
            heartbeatMs: 5,
            deadAfterMs: 40,
        });
        const reasons: string[] = [];
        channel.onClose((reason) => reasons.push(reason));
        jest.advanceTimersByTime(5);
        expect(
            sent.some(
                (m) =>
                    m.namespace === CAST_NAMESPACE.heartbeat &&
                    m.payload['type'] === 'PING'
            )
        ).toBe(true);
        jest.advanceTimersByTime(35);
        expect(channel.isClosed).toBe(false);
        jest.advanceTimersByTime(5);
        expect(reasons).toEqual(['lost']);
        expect(destroyed()).toBe(1);
    });

    it('a TV that keeps talking is never « lost »', async () => {
        jest.useFakeTimers();
        const { channel, tvSays } = await openChannel({ heartbeatMs: 5, deadAfterMs: 40 });
        for (let i = 0; i < 12; i++) {
            jest.advanceTimersByTime(10);
            tvSays(CAST_NAMESPACE.heartbeat, { type: 'PONG' });
        }
        expect(channel.isClosed).toBe(false);
    });

    it('closing fails the requests still waiting, and what arrives after is ignored', async () => {
        const { channel, tvSays } = await openChannel();
        const heard: unknown[] = [];
        channel.onMessage((m) => heard.push(m.payload));
        const waiting = channel.request(CAST_NAMESPACE.media, 'web-7', {
            type: 'GET_STATUS',
        });
        channel.close('closed');
        await expect(waiting).rejects.toThrow('Cast connection closed');
        tvSays(CAST_NAMESPACE.media, { type: 'MEDIA_STATUS', requestId: 0, status: [] });
        expect(heard).toEqual([]);
        await expect(
            channel.request(CAST_NAMESPACE.media, 'web-7', { type: 'GET_STATUS' })
        ).rejects.toThrow('Cast connection closed');
    });

    it('the TV closing the connection to its app reaches the listeners', async () => {
        const { channel, tvSays } = await openChannel();
        const heard: Array<Record<string, unknown>> = [];
        channel.onMessage((m) => heard.push(m.payload));
        tvSays(CAST_NAMESPACE.connection, { type: 'CLOSE' });
        expect(heard).toEqual([{ type: 'CLOSE' }]);
    });
});
