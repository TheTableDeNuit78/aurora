import {
    liveChannelIdOfUrl,
    liveRecheckHasRoom,
    nothingReadsOnAccount,
    readLiveAccount,
} from './live-account-guards';
import { REFUSAL_CHECK_TIMEOUT_MS } from './muted-probe';

// The account's two guards, beside their code since C240 a (Hugo, 30 Nov
// 2026 at 19:32): their tests lived in Direct's own re-check
// (`live-muted-recheck.spec.ts`), removed with it now that the one channels'
// checker re-checks the ⚠ channels (C230 a′).
describe('liveRecheckHasRoom', () => {
    it('asks only while the account has a free place', () => {
        expect(
            liveRecheckHasRoom({ active_cons: '0', max_connections: '1' })
        ).toBe(true);
        expect(
            liveRecheckHasRoom({ active_cons: '1', max_connections: '2' })
        ).toBe(true);
        expect(
            liveRecheckHasRoom({ active_cons: '1', max_connections: '1' })
        ).toBe(false);
        expect(
            liveRecheckHasRoom({ active_cons: '3', max_connections: '2' })
        ).toBe(false);
    });

    it('asks nothing when the account cannot tell how many places are taken', () => {
        expect(liveRecheckHasRoom(null)).toBe(false);
        expect(liveRecheckHasRoom(undefined)).toBe(false);
        expect(
            liveRecheckHasRoom({ active_cons: '', max_connections: '1' })
        ).toBe(false);
        expect(
            liveRecheckHasRoom({ active_cons: 'n/a', max_connections: '1' })
        ).toBe(false);
    });

    it('without a plan said, only an account nobody is on', () => {
        expect(
            liveRecheckHasRoom({ active_cons: '0', max_connections: '' })
        ).toBe(true);
        expect(
            liveRecheckHasRoom({ active_cons: '1', max_connections: '0' })
        ).toBe(false);
    });
});

describe('liveChannelIdOfUrl', () => {
    const account = { username: 'user', password: 'pass' };

    it('reads the channel of one of the account’s live addresses', () => {
        expect(
            liveChannelIdOfUrl('http://p.test/live/user/pass/101.ts', account)
        ).toBe(101);
        expect(
            liveChannelIdOfUrl('http://p.test/live/user/pass/101.m3u8', account)
        ).toBe(101);
        expect(liveChannelIdOfUrl('http://p.test/user/pass/101', account)).toBe(
            101
        );
    });

    it('reads nothing from another account, a film or a catch-up', () => {
        expect(
            liveChannelIdOfUrl('http://p.test/live/else/pass/101.ts', account)
        ).toBeNull();
        expect(
            liveChannelIdOfUrl('http://p.test/movie/user/pass/101.mkv', account)
        ).toBeNull();
        expect(
            liveChannelIdOfUrl(
                'http://p.test/timeshift/user/pass/60/2026-11-28:20-00/101.ts',
                account
            )
        ).toBeNull();
        expect(liveChannelIdOfUrl('not a url', account)).toBeNull();
    });
});

describe('nothingReadsOnAccount', () => {
    const account = { username: 'user', password: 'pass' };
    const muted = new Set([101, 205]);

    it('nothing open: nothing reads', () => {
        expect(nothingReadsOnAccount([], account, muted)).toBe(true);
    });

    // Ciné+ Classic: the player stays on « Impossible de charger le flux »,
    // its address noted, while the provider's 407 opened nothing.
    it('a player left on a muted channel holds no place', () => {
        expect(
            nothingReadsOnAccount(
                ['http://provider.test/live/user/pass/101.m3u8'],
                account,
                muted
            )
        ).toBe(true);
    });

    it('a channel that plays, a film or another account’s channel of the same number reads', () => {
        expect(
            nothingReadsOnAccount(
                ['http://provider.test/live/user/pass/7.ts'],
                account,
                muted
            )
        ).toBe(false);
        expect(
            nothingReadsOnAccount(
                ['http://provider.test/movie/user/pass/101.mkv'],
                account,
                muted
            )
        ).toBe(false);
        expect(
            nothingReadsOnAccount(
                ['http://other.test/live/someone/else/101.ts'],
                account,
                muted
            )
        ).toBe(false);
        expect(
            nothingReadsOnAccount(
                [
                    'http://provider.test/live/user/pass/101.ts',
                    'http://provider.test/live/user/pass/7.ts',
                ],
                account,
                muted
            )
        ).toBe(false);
    });
});

describe('readLiveAccount', () => {
    const credentials = {
        serverUrl: 'http://provider.test',
        username: 'user',
        password: 'pass',
    };

    afterEach(() => jest.useRealTimers());

    it('a free place and the formats the account plays', async () => {
        const getAccountInfo = jest.fn().mockResolvedValue({
            user_info: {
                active_cons: '0',
                max_connections: '1',
                allowed_output_formats: ['m3u8', ' ts ', ''],
            },
        });

        await expect(
            readLiveAccount({ getAccountInfo } as never, credentials)
        ).resolves.toEqual({
            room: true,
            allowedOutputFormats: ['m3u8', 'ts'],
        });
    });

    it('no place when the account is full, cannot be read, or answers late', async () => {
        const full = jest.fn().mockResolvedValue({
            user_info: { active_cons: '1', max_connections: '1' },
        });
        const offline = jest.fn().mockRejectedValue(new Error('offline'));
        await expect(
            readLiveAccount({ getAccountInfo: full } as never, credentials)
        ).resolves.toEqual({ room: false, allowedOutputFormats: undefined });
        await expect(
            readLiveAccount({ getAccountInfo: offline } as never, credentials)
        ).resolves.toEqual({ room: false, allowedOutputFormats: undefined });

        jest.useFakeTimers();
        const late = jest.fn(
            (_credentials: unknown, options: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) =>
                    options.signal.addEventListener('abort', () =>
                        reject(new Error('aborted'))
                    )
                )
        );
        const read = readLiveAccount(
            { getAccountInfo: late } as never,
            credentials
        );
        await jest.advanceTimersByTimeAsync(REFUSAL_CHECK_TIMEOUT_MS);
        await expect(read).resolves.toEqual({
            room: false,
            allowedOutputFormats: undefined,
        });
    });
});
