/**
 * C96-2 B: an Xtream request that carries `fallbackUrls` tries them, in order,
 * once the address it was sent to does not serve (no answer, or a 5xx), and
 * says which address served. Everything else — a request without backups, a
 * connection test, a probe, a 4xx, a 401/403, a cancellation — behaves exactly
 * as before, and only the last address tried may log its failure.
 */
// A module, not a script: its names stay out of the other specs' scope.
export {};

const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();
const axiosMock = Object.assign(jest.fn(), {
    isAxiosError: jest.fn(),
});

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                registeredHandlers.set(channel, handler);
            }
        ),
    },
}));

jest.mock('axios', () => ({
    __esModule: true,
    default: axiosMock,
}));

jest.mock('./portal-debug.events', () => ({
    emitPortalDebugEvent: jest.fn(),
}));

const PRINCIPAL = 'http://main.example.com:8080';
const BACKUP_1 = 'http://backup-1.example.com:8080';
const BACKUP_2 = 'http://backup-2.example.com';

type Answer = (() => Promise<unknown>) | 'ok';

const refused = () =>
    Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:8080'), {
        code: 'ECONNREFUSED',
    });
const timedOut = () =>
    Object.assign(new Error('timeout of 30000ms exceeded'), {
        code: 'ETIMEDOUT',
    });
const badGateway = () =>
    Object.assign(new Error('Request failed with status code 502'), {
        code: 'ERR_BAD_RESPONSE',
        response: { status: 502, statusText: 'Bad Gateway', data: {} },
    });
const cancelled = () =>
    Object.assign(new Error('canceled'), {
        code: 'ERR_CANCELED',
        name: 'CanceledError',
    });
const http = (status: number, statusText: string) => async () => ({
    status,
    statusText,
    data: '',
    headers: {},
});

describe('XtreamEvents backup addresses (C96-2 B)', () => {
    let consoleErrorSpy: jest.SpyInstance;
    let consoleWarnSpy: jest.SpyInstance;
    let requestHandler: (...args: unknown[]) => Promise<unknown>;
    /** What each host answers; a host with no entry answers 200. */
    let answers: Map<string, Answer>;

    const hostsCalled = () =>
        axiosMock.mock.calls.map(
            ([config]: [{ url: string }]) => new URL(config.url).origin
        );

    const request = (overrides: Record<string, unknown> = {}) =>
        requestHandler(
            {},
            {
                url: PRINCIPAL,
                fallbackUrls: [BACKUP_1, BACKUP_2],
                params: {
                    action: 'get_live_categories',
                    password: 'secret-password',
                    username: 'secret-user',
                },
                ...overrides,
            }
        );

    beforeEach(async () => {
        jest.resetModules();
        delete process.env['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'];
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();
        axiosMock.isAxiosError.mockImplementation(
            (value: unknown) =>
                !!value && typeof value === 'object' && 'code' in value
        );
        answers = new Map();
        axiosMock.mockImplementation((config: { url: string }) => {
            const answer = answers.get(new URL(config.url).origin) ?? 'ok';
            return answer === 'ok'
                ? Promise.resolve({
                      status: 200,
                      data: [{ category_id: '1' }],
                      headers: {},
                  })
                : answer();
        });
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();

        await import('./xtream.events');
        requestHandler = registeredHandlers.get('XTREAM_REQUEST') as (
            ...args: unknown[]
        ) => Promise<unknown>;
        expect(requestHandler).toBeDefined();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
        consoleWarnSpy.mockRestore();
    });

    it('says the principal served when it answers, and tries nothing else', async () => {
        await expect(request()).resolves.toEqual({
            payload: [{ category_id: '1' }],
            action: 'get_live_categories',
            servedBy: PRINCIPAL,
        });
        expect(hostsCalled()).toEqual([PRINCIPAL]);
    });

    it.each([
        ['refuses the connection', refused],
        ['times out', timedOut],
        ['answers a 5xx', badGateway],
    ])(
        'tries the next address when the principal %s, silently',
        async (_label, failure) => {
            answers.set(PRINCIPAL, () => Promise.reject(failure()));

            await expect(request()).resolves.toEqual({
                payload: [{ category_id: '1' }],
                action: 'get_live_categories',
                servedBy: BACKUP_1,
            });
            expect(hostsCalled()).toEqual([PRINCIPAL, BACKUP_1]);
            expect(consoleErrorSpy).not.toHaveBeenCalled();
            expect(consoleWarnSpy).not.toHaveBeenCalled();
        }
    );

    it('goes down the list in order until one serves', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(refused()));
        answers.set(BACKUP_1, () => Promise.reject(timedOut()));

        await expect(request()).resolves.toMatchObject({
            servedBy: BACKUP_2,
        });
        expect(hostsCalled()).toEqual([PRINCIPAL, BACKUP_1, BACKUP_2]);
    });

    it('rejects as before, logged once, when no address serves', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(refused()));
        answers.set(BACKUP_1, () => Promise.reject(refused()));
        answers.set(BACKUP_2, () => Promise.reject(timedOut()));

        await expect(request()).rejects.toMatchObject({
            type: 'ERROR',
            message: 'timeout of 30000ms exceeded',
            status: 500,
        });
        expect(hostsCalled()).toEqual([PRINCIPAL, BACKUP_1, BACKUP_2]);
        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
        expect(consoleErrorSpy.mock.calls[0][0]).toBe(
            '[XTREAM_REQUEST] Failed'
        );
        expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain(
            'secret-'
        );
    });

    it('keeps the caller’s suppressErrorLog for the last address', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(refused()));
        answers.set(BACKUP_1, () => Promise.reject(refused()));
        answers.set(BACKUP_2, () => Promise.reject(refused()));

        await expect(request({ suppressErrorLog: true })).rejects.toBeDefined();
        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it.each([['a 404, the account’s own answer', http(404, 'Not Found')]])(
        'does not switch on %s',
        async (_label, answer) => {
            answers.set(PRINCIPAL, answer);

            await expect(request()).rejects.toMatchObject({ status: 404 });
            expect(hostsCalled()).toEqual([PRINCIPAL]);
        }
    );

    it.each([
        [401, 'Unauthorized'],
        [403, 'Forbidden'],
    ])(
        'does not switch on a %s: the account is refused, not the server down',
        async (status, statusText) => {
            answers.set(PRINCIPAL, http(status, statusText));

            await expect(request()).resolves.toEqual({
                portalRequestFailure: { kind: 'http', status, statusText },
            });
            expect(hostsCalled()).toEqual([PRINCIPAL]);
        }
    );

    it('does not switch on a cancellation', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(cancelled()));

        await expect(request()).resolves.toEqual({
            portalRequestFailure: { kind: 'cancelled' },
        });
        expect(hostsCalled()).toEqual([PRINCIPAL]);
    });

    it('does not switch on a failure that is not the transport’s', async () => {
        answers.set(PRINCIPAL, () =>
            Promise.reject(new Error('something else broke'))
        );

        await expect(request()).rejects.toMatchObject({
            message: 'something else broke',
        });
        expect(hostsCalled()).toEqual([PRINCIPAL]);
    });

    it.each([
        ['a connection test', { connectionTest: true }],
        [
            'a probe',
            { probe: { requestId: 'health', deadlineAt: Date.now() + 60_000 } },
        ],
    ])(
        'never switches for %s, which checks one address',
        async (_label, overrides) => {
            answers.set(PRINCIPAL, () => Promise.reject(refused()));

            await request(overrides).catch(() => undefined);
            expect(hostsCalled()).toEqual([PRINCIPAL]);
        }
    );

    it('answers exactly as before without backups', async () => {
        await expect(request({ fallbackUrls: undefined })).resolves.toEqual({
            payload: [{ category_id: '1' }],
            action: 'get_live_categories',
        });

        answers.set(PRINCIPAL, () => Promise.reject(refused()));
        await expect(request({ fallbackUrls: [] })).rejects.toMatchObject({
            type: 'ERROR',
            status: 500,
        });
        expect(hostsCalled()).toEqual([PRINCIPAL, PRINCIPAL]);
        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    });

    it('ignores a backup equal to the address asked, and anything not a string', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(refused()));

        await expect(
            request({ fallbackUrls: [PRINCIPAL, 42, BACKUP_2] })
        ).resolves.toMatchObject({ servedBy: BACKUP_2 });
        expect(hostsCalled()).toEqual([PRINCIPAL, BACKUP_2]);
    });

    it('skips a principal the connectivity guard holds as dead, without waiting on it', async () => {
        answers.set(PRINCIPAL, () => Promise.reject(timedOut()));

        await request();
        await request();
        axiosMock.mockClear();

        // The principal timed out twice: the guard fails it fast, the backup
        // serves at once — no third 30-second wait.
        await expect(request()).resolves.toMatchObject({ servedBy: BACKUP_1 });
        expect(hostsCalled()).toEqual([BACKUP_1]);
    });
});
