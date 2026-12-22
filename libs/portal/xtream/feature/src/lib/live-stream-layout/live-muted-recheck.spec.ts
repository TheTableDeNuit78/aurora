import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import {
    injectLiveMutedRecheck,
    LIVE_RECHECK_EVERY_MS,
    LIVE_RECHECK_FIRST_MS,
    LIVE_RECHECK_MAX_PER_ROUND,
    liveChannelIdOfUrl,
    liveRecheckHasRoom,
    liveRecheckOrder,
} from './live-muted-recheck';

// S2-2 (Hugo, 28 Nov 2026 at 20:30: « il faudrait que la pastille se mette à
// jour dès que la chaîne remarche. Genre automatiquement sans changer
// d'écran »; the series' share: « 1 min puis 5 min, seulement dans Direct,
// rien qui joue, une chaîne à la fois »). Since C200 Qd b (Hugo, 29 Nov 2026
// at 18:09): a minute, then every minute.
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

describe('liveRecheckOrder', () => {
    it('asks the channels shown first, each the longest unasked first, a few a round', () => {
        const muted = new Set([1, 2, 3, 4]);
        const shown = new Set([3, 4]);
        const asked = new Map([
            [4, 1_000],
            [2, 500],
        ]);

        expect(liveRecheckOrder(muted, shown, asked)).toEqual([3, 4, 1, 2]);
        expect(liveRecheckOrder(muted, shown, asked, 2)).toEqual([3, 4]);
    });

    it('never asks more than its round allows', () => {
        const muted = new Set(Array.from({ length: 50 }, (_, i) => i + 1));

        expect(liveRecheckOrder(muted, new Set(), new Map())).toHaveLength(
            LIVE_RECHECK_MAX_PER_ROUND
        );
    });
});

describe('injectLiveMutedRecheck', () => {
    const playlist = {
        id: 'playlist-1',
        name: 'Compte',
        serverUrl: 'http://provider.test',
        username: 'user',
        password: 'pass',
        type: 'xtream',
    };
    let ids: ReturnType<typeof signal<ReadonlySet<number>>>;
    let currentPlaylist: ReturnType<typeof signal<typeof playlist | null>>;
    let playing: string[];
    let getAccountInfo: jest.Mock;
    let probe: jest.Mock;
    let shown: { xtream_id: number }[];

    beforeEach(() => {
        jest.useFakeTimers();
        ids = signal<ReadonlySet<number>>(new Set());
        currentPlaylist = signal<typeof playlist | null>(playlist);
        playing = [];
        shown = [];
        getAccountInfo = jest.fn(async () => ({
            user_info: { active_cons: '0', max_connections: '1' },
        }));
        probe = jest.fn(async () => false);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                        selectItemsFromSelectedCategory: () => shown,
                        constructStreamUrl: jest.fn(
                            (item: { xtream_id: number }) =>
                                `http://provider.test/live/user/pass/${item.xtream_id}.ts`
                        ),
                    },
                },
                {
                    provide: PlayingStreamsService,
                    useValue: { playingUrls: () => playing },
                },
                { provide: XtreamApiService, useValue: { getAccountInfo } },
            ],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    /** Direct opened: its own injector, destroyed when Direct closes. */
    function openDirect() {
        const direct = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        runInInjectionContext(direct, () =>
            injectLiveMutedRecheck({ ids, probe })
        );
        TestBed.tick();
        return direct;
    }

    const asked = () => probe.mock.calls.map((call) => call[1] as number);

    it('asks each muted channel again a minute after Direct shows it, then every minute', async () => {
        // Written in plain milliseconds: the test falls if the wait grows back.
        expect(LIVE_RECHECK_FIRST_MS).toBe(60_000);
        expect(LIVE_RECHECK_EVERY_MS).toBe(60_000);
        ids.set(new Set([101, 205]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS - 1);
        expect(probe).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(asked()).toEqual([101, 205]);
        expect(probe).toHaveBeenCalledWith(
            playlist,
            101,
            'http://provider.test/live/user/pass/101.ts'
        );
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: undefined,
            },
            expect.objectContaining({ suppressErrorLog: true })
        );

        await jest.advanceTimersByTimeAsync(60_000 - 1);
        expect(probe).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1);
        expect(probe).toHaveBeenCalledTimes(4);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(probe).toHaveBeenCalledTimes(6);
    });

    it('asks one channel at a time: the next waits for the verdict of the one before', async () => {
        let answer: (value: boolean) => void = () => undefined;
        probe.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (answer = resolve))
        );
        ids.set(new Set([101, 205]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(asked()).toEqual([101]);

        answer(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(asked()).toEqual([101, 205]);
    });

    it('asks nothing while a player of the app reads, and tries again a minute later', async () => {
        playing = ['http://provider.test/live/user/pass/7.ts'];
        ids.set(new Set([101]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();

        playing = [];
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_EVERY_MS);
        expect(asked()).toEqual([101]);
    });

    // Ciné+ Classic: the player stays on « Impossible de charger le flux »,
    // its address noted, while the provider's 407 opened nothing.
    it('a player left on a muted channel holds no place: the round still asks', async () => {
        playing = ['http://provider.test/live/user/pass/101.m3u8'];
        ids.set(new Set([101, 205]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);

        expect(asked()).toEqual([101, 205]);
    });

    it('a player on another account’s channel of the same number still counts', async () => {
        playing = ['http://other.test/live/someone/else/101.ts'];
        ids.set(new Set([101]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);

        expect(probe).not.toHaveBeenCalled();
    });

    it('stops its round as soon as a playback starts', async () => {
        probe.mockImplementationOnce(async () => {
            playing = ['http://provider.test/live/user/pass/7.ts'];
            return true;
        });
        ids.set(new Set([101, 205, 300]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);

        expect(asked()).toEqual([101]);
    });

    it('asks nothing when the account has no free place, or cannot be read', async () => {
        getAccountInfo
            .mockResolvedValueOnce({
                user_info: { active_cons: '1', max_connections: '1' },
            })
            .mockRejectedValueOnce(new Error('offline'));
        ids.set(new Set([101]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_EVERY_MS);
        expect(getAccountInfo).toHaveBeenCalledTimes(2);
        expect(probe).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_EVERY_MS);
        expect(asked()).toEqual([101]);
    });

    it('asks nothing while the window is hidden', async () => {
        const visibility = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('hidden');
        ids.set(new Set([101]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(getAccountInfo).not.toHaveBeenCalled();

        visibility.mockReturnValue('visible');
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_EVERY_MS);
        expect(asked()).toEqual([101]);
        visibility.mockRestore();
    });

    it('asks nothing once Direct closes', async () => {
        ids.set(new Set([101]));
        const direct = openDirect();

        direct.destroy();
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS * 10);

        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
    });

    it('asks nothing without a muted channel, and stops once the list is empty', async () => {
        openDirect();
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(getAccountInfo).not.toHaveBeenCalled();

        ids.set(new Set([101]));
        TestBed.tick();
        ids.set(new Set());
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_EVERY_MS * 2);

        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('a channel marked between two rounds is asked at the next one, within a minute', async () => {
        ids.set(new Set([101]));
        openDirect();
        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);
        expect(asked()).toEqual([101]);

        await jest.advanceTimersByTimeAsync(30_000);
        ids.set(new Set([101, 300]));
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(30_000 - 1);
        expect(asked()).toEqual([101]);
        await jest.advanceTimersByTimeAsync(1);

        // The one never asked goes first.
        expect(asked()).toEqual([101, 300, 101]);
    });

    it('skips a channel that left the list during the round', async () => {
        probe.mockImplementationOnce(async () => {
            ids.set(new Set([300]));
            return false;
        });
        ids.set(new Set([101, 205, 300]));
        openDirect();

        await jest.advanceTimersByTimeAsync(LIVE_RECHECK_FIRST_MS);

        expect(asked()).toEqual([101, 300]);
    });

    it('starts over on another account: its own list, a minute later', async () => {
        ids.set(new Set([101]));
        openDirect();
        await jest.advanceTimersByTimeAsync(30_000);

        const other = { ...playlist, id: 'playlist-2' };
        currentPlaylist.set(other);
        ids.set(new Set([900]));
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(30_000);
        expect(probe).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(30_000);
        expect(probe).toHaveBeenCalledTimes(1);
        expect(probe).toHaveBeenCalledWith(
            other,
            900,
            'http://provider.test/live/user/pass/900.ts'
        );
    });
});
