import type { AxiosResponse } from 'axios';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { askAgainWhileSilent } from './ask-again-while-silent';
import type { ValidatedAxiosRequestConfig } from './validated-axios';

const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
            mockHandlers.set(channel, handler),
    },
}));

jest.mock('../events/portal-debug.events', () => ({
    emitPortalDebugEvent: jest.fn(),
}));

/** One request as the transport got it, answered by hand. */
interface Sent {
    config: ValidatedAxiosRequestConfig;
    answer(status: number, data?: string): void;
    fail(error: Error): void;
    aborted(): boolean;
}

let servers = 0;
/** Habits are kept by server: a new name each time knows nothing yet. */
const newServer = () => `server-${(servers += 1)} get_vod_info`;

function byHand(server: string, app = new AbortController()) {
    const sent: Sent[] = [];
    const answer = askAgainWhileSilent<string>(
        server,
        { signal: app.signal, timeout: 30_000 },
        (config) =>
            new Promise<AxiosResponse<string>>((resolve, reject) => {
                const { signal } = config as { signal: AbortSignal };
                signal.addEventListener('abort', () =>
                    reject(new Error('canceled'))
                );
                sent.push({
                    config,
                    answer: (status, data = '') =>
                        resolve({ status, data } as AxiosResponse<string>),
                    fail: reject,
                    aborted: () => signal.aborted,
                });
            })
    );
    const outcome = answer.then(
        ({ status, data }) => `${status} ${data}`.trim(),
        (error: Error) => `threw ${error.message}`
    );
    return { sent, outcome, app };
}

/** The server answers `times` requests, each after `ms`. */
async function usuallyAnswersIn(server: string, ms: number, times = 3) {
    for (let time = 0; time < times; time += 1) {
        const { sent, outcome } = byHand(server);
        await jest.advanceTimersByTimeAsync(ms);
        sent[0].answer(200);
        await outcome;
    }
}

describe('askAgainWhileSilent', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('asks a silent server again, twice at most, and keeps the first answer', async () => {
        const { sent, outcome } = byHand(newServer());
        await jest.advanceTimersByTimeAsync(249);
        expect(sent).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(sent).toHaveLength(2);
        await jest.advanceTimersByTimeAsync(250);
        expect(sent).toHaveLength(3);
        await jest.advanceTimersByTimeAsync(10_000);
        expect(sent).toHaveLength(3);

        sent[1].answer(200, 'the sheet');
        expect(await outcome).toBe('200 the sheet');
        expect([sent[0].aborted(), sent[2].aborted()]).toEqual([true, true]);
    });

    it('waits three times the usual silence of that server, 150 ms at least', async () => {
        const quick = newServer();
        await usuallyAnswersIn(quick, 20);
        const doubled = byHand(quick);
        await jest.advanceTimersByTimeAsync(149);
        expect(doubled.sent).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(doubled.sent).toHaveLength(2);
        doubled.sent[1].answer(200);
        await doubled.outcome;

        // Known by one answer already, whatever silence came before it…
        const barelyKnown = newServer();
        await usuallyAnswersIn(barelyKnown, 1_600, 1);
        await usuallyAnswersIn(barelyKnown, 60, 1);
        const third = byHand(barelyKnown);
        await jest.advanceTimersByTimeAsync(179);
        expect(third.sent).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(third.sent).toHaveLength(2);
        third.sent[1].answer(200);
        await third.outcome;

        // … but a silence alone tells nothing: the wait of an unknown server.
        const silentOnce = newServer();
        await usuallyAnswersIn(silentOnce, 1_600, 1);
        const second = byHand(silentOnce);
        await jest.advanceTimersByTimeAsync(249);
        expect(second.sent).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(second.sent).toHaveLength(2);
        second.sent[1].answer(200);
        await second.outcome;

        // Always slow, never twice for nothing — even past a second.
        const slow = newServer();
        await usuallyAnswersIn(slow, 390);
        const alone = byHand(slow);
        await jest.advanceTimersByTimeAsync(1_169);
        expect(alone.sent).toHaveLength(1);
        alone.sent[0].answer(200);
        await alone.outcome;
    });

    it('never doubles an answer that has begun', async () => {
        const { sent, outcome } = byHand(newServer());
        await jest.advanceTimersByTimeAsync(50);
        sent[0].config.onDownloadProgress?.({} as never);
        await jest.advanceTimersByTimeAsync(5_000);
        expect(sent).toHaveLength(1);
        sent[0].answer(200, 'a long series');
        expect(await outcome).toBe('200 a long series');
    });

    it('returns a refusal of the first request at once, as before', async () => {
        const { sent, outcome } = byHand(newServer());
        await jest.advanceTimersByTimeAsync(400);
        sent[0].answer(403);
        expect(await outcome).toBe('403');
        expect(sent[1].aborted()).toBe(true);
    });

    it.each([
        ['refused', (request: Sent) => request.answer(429)],
        ['failed', (request: Sent) => request.fail(new Error('HTTP 503'))],
    ])(
        'ignores a second request that is %s, and asks that server once for a minute',
        async (_how, refuse) => {
            const server = newServer();
            const { sent, outcome } = byHand(server);
            await jest.advanceTimersByTimeAsync(400);
            refuse(sent[1]);
            await jest.advanceTimersByTimeAsync(5_000);
            expect(sent).toHaveLength(2);
            sent[0].answer(200, 'late');
            expect(await outcome).toBe('200 late');

            const during = byHand(server);
            await jest.advanceTimersByTimeAsync(50_000);
            expect(during.sent).toHaveLength(1);
            during.sent[0].answer(200);
            await during.outcome;

            const after = byHand(server);
            await jest.advanceTimersByTimeAsync(5_000);
            after.sent[0].answer(200);
            await after.outcome;
            const later = byHand(server);
            await jest.advanceTimersByTimeAsync(20_000);
            expect(later.sent.length).toBeGreaterThan(1);
            later.sent[0].answer(200);
            await later.outcome;
        }
    );

    it('throws the first error when none answers, at once when it was alone', async () => {
        const alone = byHand(newServer());
        alone.sent[0].fail(new Error('refused port'));
        expect(await alone.outcome).toBe('threw refused port');
        await jest.advanceTimersByTimeAsync(5_000);
        expect(alone.sent).toHaveLength(1);

        const both = byHand(newServer());
        await jest.advanceTimersByTimeAsync(400);
        both.sent[0].fail(new Error('the first'));
        both.sent[1].fail(new Error('the second'));
        expect(await both.outcome).toBe('threw the first');
    });

    it('keeps the answer of the second request when the first fails', async () => {
        const { sent, outcome } = byHand(newServer());
        await jest.advanceTimersByTimeAsync(400);
        sent[0].fail(new Error('reset'));
        sent[1].answer(200, 'the sheet');
        expect(await outcome).toBe('200 the sheet');
    });

    it('stops everything when the app gives up, and holds nothing against the server', async () => {
        const server = newServer();
        const { sent, outcome, app } = byHand(server);
        await jest.advanceTimersByTimeAsync(400);
        app.abort();
        expect(await outcome).toBe('threw canceled');
        expect(sent.map((request) => request.aborted())).toEqual([true, true]);
        await jest.advanceTimersByTimeAsync(5_000);
        expect(sent).toHaveLength(2);

        const next = byHand(server);
        await jest.advanceTimersByTimeAsync(400);
        expect(next.sent).toHaveLength(2);
        next.app.abort();
        await next.outcome;
    });

    it('gives the whole of it the time one request had', async () => {
        const { sent, app, outcome } = byHand(newServer());
        await jest.advanceTimersByTimeAsync(800);
        expect(sent.map((request) => request.config.timeout)).toEqual([
            30_000, 29_750, 29_500,
        ]);
        app.abort();
        await outcome;
    });
});

describe('a sheet asked through XTREAM_REQUEST, on a real panel', () => {
    let panel: Server;
    let url: string;
    let requests: IncomingMessage[];
    let answer: (index: number, response: ServerResponse) => void;

    beforeAll(async () => {
        await import('../events/xtream.events');
    });

    beforeEach(async () => {
        requests = [];
        panel = createServer((request, response) => {
            requests.push(request);
            answer(requests.length - 1, response);
        });
        await new Promise<void>((resolve) =>
            panel.listen(0, '127.0.0.1', resolve)
        );
        url = `http://127.0.0.1:${(panel.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
        panel.closeAllConnections();
        await new Promise((resolve) => panel.close(resolve));
    });

    const ask = (action: string, more: object = {}) =>
        mockHandlers.get('XTREAM_REQUEST')?.(
            { sender: { id: 1 } },
            {
                url,
                params: { username: 'user', password: 'secret', action },
                ...more,
            }
        );
    /** Silent past the wait of an unknown server, then answers. */
    const answersLate = (response: ServerResponse) =>
        setTimeout(() => response.end('{"late":true}'), 700);

    it.each(['get_vod_info', 'get_series_info'])(
        'gets %s from a second connection while the first stays silent',
        async (action) => {
            let givenUp!: () => void;
            const closed = new Promise<void>((done) => (givenUp = done));
            answer = (index, response) => {
                if (index === 0) response.once('close', givenUp);
                else response.end('{"info":{"name":"the sheet"}}');
            };

            expect(await ask(action)).toEqual({
                action,
                payload: { info: { name: 'the sheet' } },
            });
            expect(requests.map((request) => request.url)).toEqual([
                requests[0].url,
                requests[0].url,
            ]);
            expect(requests[0].socket).not.toBe(requests[1].socket);
            await closed;
        }
    );

    it('lets a long answer arrive, asked once', async () => {
        answer = (_index, response) => {
            response.write('{"episodes":');
            setTimeout(() => response.end('300}'), 700);
        };
        expect(await ask('get_series_info')).toEqual({
            action: 'get_series_info',
            payload: { episodes: 300 },
        });
        expect(requests).toHaveLength(1);
    });

    it.each([
        ['the catalogue', 'get_vod_streams', {}],
        [
            'a source being checked',
            'get_vod_info',
            { probe: { requestId: 'check', deadlineAt: Infinity } },
        ],
        ['an account being tested', 'get_vod_info', { connectionTest: true }],
    ])('asks once for %s, however silent', async (_what, action, more) => {
        answer = (_index, response) => answersLate(response);
        expect(await ask(action, more)).toMatchObject({
            payload: { late: true },
        });
        expect(requests).toHaveLength(1);
    });
});
