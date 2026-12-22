import type { XtreamAccountInfo } from '../account-info/account-info.interface';
import type { XtreamApiService } from '../services/xtream-api.service';
import {
    liveChannelIdOfUrl,
    liveRecheckHasRoom,
    liveRoomBesidePlayer,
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
    // A whole `player_api.php` answer: each fake has the exact type it
    // replaces and says only the fields its test reads. The defaults say
    // nothing: an empty format list (read like a missing one, `?? []`)
    // and blank places (`''`: the account cannot tell, so no room).
    const USER_INFO: XtreamAccountInfo['user_info'] = {
        active_cons: '',
        allowed_output_formats: [],
        auth: 1,
        created_at: '',
        exp_date: '',
        is_trial: '0',
        max_connections: '',
        message: '',
        password: 'pass',
        status: 'Active',
        username: 'user',
    };
    const SERVER_INFO: XtreamAccountInfo['server_info'] = {
        https_port: '',
        port: '80',
        rtmp_port: '',
        server_protocol: 'http',
        time_now: '',
        timestamp_now: 0,
        timezone: 'UTC',
        url: 'provider.test',
    };
    type GetAccountInfo = XtreamApiService['getAccountInfo'];
    const accountApi = (
        getAccountInfo: GetAccountInfo
    ): Pick<XtreamApiService, 'getAccountInfo'> => ({ getAccountInfo });
    const accountInfo = (
        userInfo: Partial<XtreamAccountInfo['user_info']>
    ): XtreamAccountInfo => ({
        server_info: SERVER_INFO,
        user_info: { ...USER_INFO, ...userInfo },
    });

    const credentials = {
        serverUrl: 'http://provider.test',
        username: 'user',
        password: 'pass',
    };

    afterEach(() => jest.useRealTimers());

    it('a free place and the formats the account plays', async () => {
        const getAccountInfo = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockResolvedValue(
                accountInfo({
                    active_cons: '0',
                    max_connections: '1',
                    allowed_output_formats: ['m3u8', ' ts ', ''],
                })
            );

        await expect(
            readLiveAccount(accountApi(getAccountInfo), credentials)
        ).resolves.toEqual({
            room: true,
            roomBesidePlayer: false,
            allowedOutputFormats: ['m3u8', 'ts'],
            oneSeat: true,
        });
    });

    it('a provider that leaves the format list out', async () => {
        // What the server really sends: JSON, the list missing — the one
        // fake here without every field of its type, on purpose.
        const answer: XtreamAccountInfo = JSON.parse(
            JSON.stringify({
                server_info: SERVER_INFO,
                user_info: { active_cons: '0', max_connections: '1' },
            })
        );
        const getAccountInfo = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockResolvedValue(answer);

        await expect(
            readLiveAccount(accountApi(getAccountInfo), credentials)
        ).resolves.toEqual({
            room: true,
            roomBesidePlayer: false,
            allowedOutputFormats: undefined,
            oneSeat: true,
        });
    });

    it('C362 c: one place only when the plan says 1', async () => {
        for (const [max, oneSeat] of [
            ['1', true],
            [' 1 ', true],
            ['2', false],
            ['0', false],
            [undefined, false],
        ] as const) {
            const getAccountInfo = jest
                .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
                .mockResolvedValue(
                    accountInfo({ active_cons: '0', max_connections: max })
                );
            const read = await readLiveAccount(
                accountApi(getAccountInfo),
                credentials
            );
            expect(read.oneSeat).toBe(oneSeat);
        }
    });

    it('no place when the account is full, cannot be read, or answers late', async () => {
        const full = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockResolvedValue(
                accountInfo({ active_cons: '1', max_connections: '1' })
            );
        const offline = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockRejectedValue(new Error('offline'));
        await expect(
            readLiveAccount(accountApi(full), credentials)
        ).resolves.toEqual({
            room: false,
            roomBesidePlayer: false,
            allowedOutputFormats: undefined,
            oneSeat: true,
        });
        await expect(
            readLiveAccount(accountApi(offline), credentials)
        ).resolves.toEqual({
            room: false,
            roomBesidePlayer: false,
            allowedOutputFormats: undefined,
            oneSeat: false,
        });

        jest.useFakeTimers();
        const late = jest.fn<
            ReturnType<GetAccountInfo>,
            Parameters<GetAccountInfo>
        >(
            (_credentials, options) =>
                new Promise((_resolve, reject) =>
                    options?.signal?.addEventListener('abort', () =>
                        reject(new Error('aborted'))
                    )
                )
        );
        const read = readLiveAccount(accountApi(late), credentials);
        await jest.advanceTimersByTimeAsync(REFUSAL_CHECK_TIMEOUT_MS);
        await expect(read).resolves.toEqual({
            room: false,
            roomBesidePlayer: false,
            allowedOutputFormats: undefined,
            oneSeat: false,
        });
        expect(late).toHaveBeenCalledTimes(1);
        expect(late).toHaveBeenCalledWith(
            credentials,
            expect.objectContaining({ suppressErrorLog: true })
        );
    });

    it("3R-SON-1ER-LANCEMENT-NOIR: tells apart a free place and one left beside a page's probe", async () => {
        const one = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockResolvedValue(
                accountInfo({ active_cons: '0', max_connections: '1' })
            );
        const two = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockResolvedValue(
                accountInfo({ active_cons: '0', max_connections: '2' })
            );
        const offline = jest
            .fn<ReturnType<GetAccountInfo>, Parameters<GetAccountInfo>>()
            .mockRejectedValue(new Error('offline'));

        let read = await readLiveAccount(accountApi(one), credentials);
        expect(read.room).toBe(true);
        expect(read.roomBesidePlayer).toBe(false);
        read = await readLiveAccount(accountApi(two), credentials);
        expect(read.roomBesidePlayer).toBe(true);
        read = await readLiveAccount(accountApi(offline), credentials);
        expect(read.roomBesidePlayer).toBe(false);
    });
});

describe('liveRoomBesidePlayer — 3R-SON-1ER-LANCEMENT-NOIR', () => {
    it('asks only when a place stays free for the player besides the probe', () => {
        expect(
            liveRoomBesidePlayer({ active_cons: '0', max_connections: '1' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: '0', max_connections: '2' })
        ).toBe(true);
        expect(
            liveRoomBesidePlayer({ active_cons: '1', max_connections: '2' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: '1', max_connections: '3' })
        ).toBe(true);
        expect(
            liveRoomBesidePlayer({ active_cons: '0', max_connections: '0' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: '0', max_connections: '' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: 'n/a', max_connections: '3' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: '', max_connections: '3' })
        ).toBe(false);
        expect(
            liveRoomBesidePlayer({ active_cons: ' 0 ', max_connections: ' 2 ' })
        ).toBe(true);
        expect(liveRoomBesidePlayer(null)).toBe(false);
        expect(liveRoomBesidePlayer(undefined)).toBe(false);
    });
});
