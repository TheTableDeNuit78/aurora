import {
    AURORA_CATEGORY_ANSWER_WAIT_MS,
    AURORA_CATEGORY_REQUESTS_PATH,
} from '@iptvnator/shared/interfaces/aurora-categories';
import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    sourceVerificationRefusal,
} from '@iptvnator/services/source-sync/authorization';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    PC_CATEGORY_ANSWER_POLL_MS,
    sendPcCategoryChange,
    type PcCategoryRequestDeps,
} from './pwa-pc-categories';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    sourceConnection: jest.fn(),
}));
jest.mock('@iptvnator/services/source-sync/authorization', () => ({
    assertSourceRequestAllowed: jest.fn(),
    sourceAuthorization: jest.fn(),
    sourceVerificationRefusal: jest.fn(),
}));
const pageConnection = sourceConnection as jest.MockedFunction<
    typeof sourceConnection
>;
const pageAllows = assertSourceRequestAllowed as jest.MockedFunction<
    typeof assertSourceRequestAllowed
>;
const pageAuthorization = sourceAuthorization as jest.MockedFunction<
    typeof sourceAuthorization
>;
const pageRefusal = sourceVerificationRefusal as jest.MockedFunction<
    typeof sourceVerificationRefusal
>;

/**
 * 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 Dec 2026: « impossible de cache ou
 * montre une ou des categoris » on the phone ; 19:17, « B »): the phone asks
 * its PC, then reads the answer until the PC gave it.
 */

const API = 'http://192.168.1.20:4334/api';
const URL_ = `${API}${AURORA_CATEGORY_REQUESTS_PATH}`;

interface Call {
    readonly url: string;
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly redirect?: RequestRedirect;
    readonly signal?: AbortSignal | null;
    readonly body?: unknown;
}

/** The server's answers in order; each call kept. */
function fakeServer(answers: { status: number; body?: unknown }[]): {
    calls: Call[];
    deps: PcCategoryRequestDeps;
    clock: { at: number };
} {
    const calls: Call[] = [];
    const clock = { at: 1_000 };
    const fetchFake = async (
        url: string | URL | Request,
        init?: RequestInit
    ) => {
        calls.push({
            url: String(url),
            method: init?.method ?? 'GET',
            headers: init?.headers as Record<string, string>,
            redirect: init?.redirect,
            signal: init?.signal,
            body:
                typeof init?.body === 'string'
                    ? (JSON.parse(init.body) as unknown)
                    : undefined,
        });
        const next = answers.shift();
        if (!next) throw new Error('offline');
        return {
            status: next.status,
            json: async () => next.body ?? null,
        } as Response;
    };
    return {
        calls,
        clock,
        deps: {
            connection: () => ({ apiUrl: API, instanceId: 'server-1' }),
            authorization: () => ({ Authorization: 'Bearer le-code' }),
            fetch: fetchFake as typeof fetch,
            now: () => clock.at,
            wait: async (ms) => {
                clock.at += ms;
            },
            newId: () => 'cat-1',
        },
    };
}

const CHANGE = { hide: [101], show: [102, 103], shownByHand: [103] };

describe('sendPcCategoryChange', () => {
    it('asks the PC, then reads the answer until it is done', async () => {
        const { calls, deps } = fakeServer([
            { status: 202, body: { state: 'pending' } },
            { status: 200, body: { state: 'pending' } },
            { status: 200, body: { state: 'taken' } },
            { status: 200, body: { state: 'done', ok: true } },
        ]);

        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, deps)
        ).resolves.toBe(true);

        expect(calls.map((call) => [call.method, call.url])).toEqual([
            ['POST', URL_],
            ['GET', `${URL_}/cat-1`],
            ['GET', `${URL_}/cat-1`],
            ['GET', `${URL_}/cat-1`],
        ]);
        expect(calls[0].body).toEqual({
            id: 'cat-1',
            account: 'acc-1',
            type: 'live',
            hide: [101],
            show: [102, 103],
            shownByHand: [103],
        });
        for (const call of calls) {
            expect(call.headers).toEqual({
                Authorization: 'Bearer le-code',
                'Content-Type': 'application/json',
                // The server refuses a change without it (409).
                'X-IPTVnator-Instance-Id': 'server-1',
            });
            // A redirect could carry the code elsewhere; each call ends.
            expect(call.redirect).toBe('error');
            expect(call.signal).toBeInstanceOf(AbortSignal);
        }
    });

    it('an answer not readable yet (null), then done: true', async () => {
        const { calls, deps } = fakeServer([
            { status: 202 },
            { status: 200 },
            { status: 200, body: { state: 'done', ok: true } },
        ]);

        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, deps)
        ).resolves.toBe(true);
        expect(calls).toHaveLength(3);
    });

    it('an id that is not a plain word is read back encoded', async () => {
        const { calls, deps } = fakeServer([
            { status: 202 },
            { status: 200, body: { state: 'done', ok: true } },
        ]);

        await sendPcCategoryChange('acc-1', 'live', CHANGE, {
            ...deps,
            newId: () => 'a b/c',
        });

        expect(calls[1].url).toBe(`${URL_}/a%20b%2Fc`);
    });

    it('without a list shown by hand, none is sent: the PC keeps its own', async () => {
        const { calls, deps } = fakeServer([
            { status: 202 },
            { status: 200, body: { state: 'done', ok: true } },
        ]);

        await sendPcCategoryChange(
            'acc-1',
            'movies',
            { hide: [], show: [5] },
            deps
        );

        expect(calls[0].body).toEqual({
            id: 'cat-1',
            account: 'acc-1',
            type: 'movies',
            hide: [],
            show: [5],
        });
    });

    it('the PC wrote only part, or not this account: false', async () => {
        const { deps } = fakeServer([
            { status: 202 },
            { status: 200, body: { state: 'done', ok: false } },
        ]);
        await expect(
            sendPcCategoryChange('acc-1', 'series', CHANGE, deps)
        ).resolves.toBe(false);
    });

    it.each([
        ['refused', [{ status: 409 }], 1],
        ['too many waiting', [{ status: 429 }], 1],
        // Not taken within 10 s: the PC is off or Aurora closed.
        ['the PC away', [{ status: 202 }, { status: 404 }], 2],
        ['the server gone', [], 1],
        // Null, read again, then the server gone.
        ['an answer that is not one', [{ status: 202 }, { status: 200 }], 3],
    ])('%s: false, never a throw', async (_name, answers, count) => {
        const { calls, deps } = fakeServer(
            answers as { status: number; body?: unknown }[]
        );
        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, deps)
        ).resolves.toBe(false);
        // Stopped at once: never read on after a refusal.
        expect(calls).toHaveLength(count as number);
    });

    it('a PC that never answers: false after the minute, not before', async () => {
        const pending = Array.from({ length: 1000 }, () => ({
            status: 200,
            body: { state: 'taken' },
        }));
        const { calls, deps, clock } = fakeServer([
            { status: 202 },
            ...pending,
        ]);
        const start = clock.at;

        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, deps)
        ).resolves.toBe(false);

        expect(clock.at - start).toBeGreaterThanOrEqual(
            AURORA_CATEGORY_ANSWER_WAIT_MS
        );
        expect(clock.at - start).toBeLessThan(
            AURORA_CATEGORY_ANSWER_WAIT_MS + PC_CATEGORY_ANSWER_POLL_MS + 1
        );
        expect(calls.length - 1).toBe(
            Math.ceil(
                AURORA_CATEGORY_ANSWER_WAIT_MS / PC_CATEGORY_ANSWER_POLL_MS
            )
        );
    });

    it('no server this page may speak to: nothing sent', async () => {
        const { calls, deps } = fakeServer([{ status: 202 }]);
        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, {
                ...deps,
                connection: () => null,
            })
        ).resolves.toBe(false);
        expect(calls).toEqual([]);
    });

    describe('with the page’s own server, code, id and clock', () => {
        const ID = /^cat-[0-9a-z]+-[0-9a-z]{1,16}$/;

        beforeEach(() => {
            pageConnection.mockReset();
            pageAllows.mockReset();
            pageAuthorization.mockReset();
            pageRefusal.mockReset();
            pageConnection.mockReturnValue({
                apiUrl: API,
                instanceId: 'server-1',
            });
            pageAuthorization.mockReturnValue({
                Authorization: 'Bearer le-code',
            });
            pageRefusal.mockReturnValue(undefined);
        });

        afterEach(() => jest.useRealTimers());

        /** Only the fake fetch and clock: the rest is the page's. */
        const pageDeps = (
            deps: PcCategoryRequestDeps
        ): PcCategoryRequestDeps => ({
            fetch: deps.fetch,
            now: deps.now,
            wait: deps.wait,
        });

        it('its verified server, each address allowed first, a new id each time', async () => {
            const { calls, deps } = fakeServer([
                { status: 202 },
                { status: 200, body: { state: 'done', ok: true } },
                { status: 202 },
                { status: 200, body: { state: 'done', ok: true } },
            ]);

            await expect(
                sendPcCategoryChange('acc-1', 'live', CHANGE, pageDeps(deps))
            ).resolves.toBe(true);
            await sendPcCategoryChange('acc-1', 'live', CHANGE, pageDeps(deps));

            const ids = [0, 2].map(
                (at) => (calls[at].body as { id: string }).id
            );
            expect(ids[0]).toMatch(ID);
            expect(ids[1]).toMatch(ID);
            expect(ids[0]).not.toBe(ids[1]);
            expect(calls.map((call) => call.url)).toEqual([
                URL_,
                `${URL_}/${ids[0]}`,
                URL_,
                `${URL_}/${ids[1]}`,
            ]);
            const urls = calls.map((call) => [call.url]);
            expect(pageAllows.mock.calls).toEqual(urls);
            expect(pageAuthorization.mock.calls).toEqual(urls);
            expect(calls[0].headers['Authorization']).toBe('Bearer le-code');
        });

        it.each([
            ['no server', () => pageConnection.mockReturnValue(null)],
            [
                'a server not verified yet',
                () =>
                    pageConnection.mockReturnValue({
                        apiUrl: API,
                        instanceId: 'pending:abc',
                    }),
            ],
            [
                'a server that refused this device',
                () => pageRefusal.mockReturnValue(401),
            ],
        ])('%s: false, nothing sent', async (_name, arrange) => {
            arrange();
            const { calls, deps } = fakeServer([{ status: 202 }]);

            await expect(
                sendPcCategoryChange('acc-1', 'live', CHANGE, pageDeps(deps))
            ).resolves.toBe(false);
            expect(calls).toEqual([]);
        });

        it('an address the page does not allow: false, nothing sent', async () => {
            pageAllows.mockImplementation(() => {
                throw new Error('SOURCE_SYNC.UNTRUSTED');
            });
            const { calls, deps } = fakeServer([{ status: 202 }]);

            await expect(
                sendPcCategoryChange('acc-1', 'live', CHANGE, pageDeps(deps))
            ).resolves.toBe(false);
            expect(calls).toEqual([]);
            expect(pageAuthorization).not.toHaveBeenCalled();
        });

        it('the page’s clock: the answer read every 400 ms, false once the minute is out', async () => {
            jest.useFakeTimers();
            const taken = Array.from({ length: 1000 }, () => ({
                status: 200,
                body: { state: 'taken' },
            }));
            const { calls, deps } = fakeServer([{ status: 202 }, ...taken]);
            let result: boolean | undefined;
            void sendPcCategoryChange('acc-1', 'live', CHANGE, {
                fetch: deps.fetch,
            }).then((sent) => {
                result = sent;
            });

            await jest.advanceTimersByTimeAsync(PC_CATEGORY_ANSWER_POLL_MS - 1);
            expect(calls).toHaveLength(1);
            await jest.advanceTimersByTimeAsync(1);
            expect(calls).toHaveLength(2);
            await jest.advanceTimersByTimeAsync(
                AURORA_CATEGORY_ANSWER_WAIT_MS - 2 * PC_CATEGORY_ANSWER_POLL_MS
            );
            expect(result).toBeUndefined();
            await jest.advanceTimersByTimeAsync(PC_CATEGORY_ANSWER_POLL_MS);
            expect(result).toBe(false);
            expect(calls).toHaveLength(
                1 + AURORA_CATEGORY_ANSWER_WAIT_MS / PC_CATEGORY_ANSWER_POLL_MS
            );
        });
    });

    it('an address the page may not use: false, nothing sent', async () => {
        const { calls, deps } = fakeServer([{ status: 202 }]);
        await expect(
            sendPcCategoryChange('acc-1', 'live', CHANGE, {
                ...deps,
                authorization: () => {
                    throw new Error('SOURCE_SYNC.UNTRUSTED');
                },
            })
        ).resolves.toBe(false);
        expect(calls).toEqual([]);
    });
});
