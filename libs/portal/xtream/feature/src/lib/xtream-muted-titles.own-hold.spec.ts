import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    LIVE_SWEEP_OWN_HOLD_MS,
    LiveChannelChecker,
} from '@iptvnator/portal/xtream/muted-titles';
import { StreamProbeService } from '@iptvnator/services';
import type { VodSourceProbeResult } from '@iptvnator/shared/interfaces';
import { XtreamMutedTitlesService } from './xtream-muted-titles';

// 3R-SONDE-FILMS-COMPTE-PLEIN (the 5th window, 4 Dec 2026): the 4 KB a
// film or series page asks on opening, and the one after a channel failed,
// may hold the account's one place up to 90 s after it ends, like the
// channels' round (6023a2f43). « Compte plein » waits them out the same way,
// and nothing of the kind is asked on an account while a start is checked.

type Kind = 'vod' | 'series' | 'live';
type MutedList = { playlistId: string; ids: ReadonlySet<number> } | null;

const PLAYS: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 206,
    emptyBody: false,
};
const REFUSED: VodSourceProbeResult = { status: 'fail', httpStatus: 407 };
/** Answers without a byte: the title is muted. */
const SILENT: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 200,
    emptyBody: true,
};

/** Lets the promises due now run. */
async function flush(): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setup() {
    const lists = {
        vod: signal<MutedList>(null),
        series: signal<MutedList>(null),
        live: signal<MutedList>(null),
    };
    const store = {
        mutedVod: lists.vod,
        mutedSeries: lists.series,
        mutedLive: lists.live,
        hideMutedVod: signal(false),
        hideMutedSeries: signal(false),
        hideMutedLive: signal(false),
        currentPlaylist: signal<{ id: string } | null>({ id: 'a' }),
        selectedContentType: signal<Kind>('vod'),
        setMutedVod: jest.fn((playlistId: string, ids: ReadonlySet<number>) =>
            lists.vod.set({ playlistId, ids })
        ),
        setHideMutedVod: jest.fn(),
        setMutedTitles: jest.fn(
            (kind: Kind, playlistId: string, ids: ReadonlySet<number>) =>
                lists[kind].set({ playlistId, ids })
        ),
        setHideMutedTitles: jest.fn(),
    };
    const pending: Array<(result: VodSourceProbeResult) => void> = [];
    const probes = {
        isAvailable: true,
        probe: jest.fn(
            () =>
                new Promise<VodSourceProbeResult>((resolve) =>
                    pending.push(resolve)
                )
        ),
    };
    // 3R-FICHE-SERIE-PREND-LA-PLACE: the account's places, as `player_api.php`
    // gives them (`readLiveAccount`); `fail`: the read throws.
    const account = {
        places: { active_cons: '0', max_connections: '1' },
        fail: false,
    };
    const api = {
        getAccountInfo: jest.fn<
            Promise<{ user_info: typeof account.places }>,
            [unknown, { signal?: AbortSignal; suppressErrorLog?: boolean }?]
        >(async () => {
            if (account.fail) throw new Error('no answer');
            return { user_info: account.places };
        }),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamStore, useValue: store },
            { provide: StreamProbeService, useValue: probes },
            { provide: XtreamApiService, useValue: api },
        ],
    });
    return {
        service: TestBed.inject(XtreamMutedTitlesService),
        checker: TestBed.inject(LiveChannelChecker),
        account,
        api,
        probes,
        /** The oldest ask under way answers. */
        answer: async (result: VodSourceProbeResult = PLAYS) => {
            pending.shift()?.(result);
            await flush();
        },
    };
}

describe('XtreamMutedTitlesService — its asks hold the place (3R-SONDE-FILMS-COMPTE-PLEIN)', () => {
    afterEach(() => {
        jest.useRealTimers();
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it("counts a film page's ask while it runs and the provider's hold after it ends — on its account only", async () => {
        jest.useFakeTimers();
        jest.setSystemTime(1_000_000);
        const { service, checker, answer } = setup();
        expect(checker.ownHoldUntil('a')).toBe(Number.NEGATIVE_INFINITY);
        const done = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {}
        );
        await flush();
        expect(checker.ownHoldUntil('a')).toBeGreaterThanOrEqual(
            1_000_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        jest.setSystemTime(1_003_000);
        await answer();
        await done;
        expect(checker.ownHoldUntil('a')).toBe(
            1_003_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        expect(checker.ownHoldUntil('b')).toBe(Number.NEGATIVE_INFINITY);
    });

    it.each<Kind>(['series', 'live'])(
        'counts a %s ask the same way, even when the provider refuses it',
        async (kind) => {
            jest.useFakeTimers();
            jest.setSystemTime(2_000_000);
            const { service, checker, answer } = setup();
            const done = service.probeTitle(
                kind,
                'a',
                9,
                `http://x/${kind}/9.ts`,
                {}
            );
            await flush();
            expect(checker.ownHoldUntil('a')).toBeGreaterThanOrEqual(
                2_000_000 + LIVE_SWEEP_OWN_HOLD_MS
            );
            jest.setSystemTime(2_005_000);
            await answer(REFUSED);
            await done;
            expect(checker.ownHoldUntil('a')).toBe(
                2_005_000 + LIVE_SWEEP_OWN_HOLD_MS
            );
        }
    );

    it('asks nothing on an account while a start is checked on it, keeps no verdict, and asks again once it is let go', async () => {
        const { service, checker, probes, answer } = setup();
        const release = checker.holdOff('a');
        await expect(
            service.probeOpenedFilm('a', 7, 'http://x/movie/7.mkv', {})
        ).resolves.toBeNull();
        await expect(
            service.probeTitle('series', 'a', 9, 'http://x/series/9.mkv', {})
        ).resolves.toBeNull();
        await expect(
            service.probeTitle('live', 'a', 5, 'http://x/live/5.ts', {})
        ).resolves.toBeNull();
        expect(probes.probe).not.toHaveBeenCalled();
        expect(checker.ownHoldUntil('a')).toBe(Number.NEGATIVE_INFINITY);

        // Another account is not held.
        const other = service.probeOpenedFilm(
            'b',
            7,
            'http://y/movie/7.mkv',
            {}
        );
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        await answer();
        await other;

        release();
        const again = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {}
        );
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(2);
        await answer();
        await expect(again).resolves.toBe(false);
    });

    it("keeps counting an ask already under way when a start is checked, until the provider's hold after it ends", async () => {
        jest.useFakeTimers();
        jest.setSystemTime(3_000_000);
        const { service, checker, answer } = setup();
        const done = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {}
        );
        await flush();
        const release = checker.holdOff('a');
        jest.setSystemTime(3_002_000);
        await answer();
        await done;
        expect(checker.ownHoldUntil('a')).toBe(
            3_002_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        release();
    });

    // 3R-SONDE-CHAINE-RATEE (the 5th window, 4 Dec 2026): a start holds the
    // account 10 s after it began; a channel that failed meanwhile lost its
    // ask (null), so its ⚠ and the « somebody is on the account » never came
    // (6 Electron e2e red). Its ask now waits for the hold to go.
    it('a channel that failed while a start is checked asks once the check ends, and keeps its verdict', async () => {
        const { service, checker, probes, answer } = setup();
        const release = checker.holdOff('a');
        const done = service.probeTitle(
            'live',
            'a',
            5,
            'http://x/live/5.ts',
            {},
            { fresh: true }
        );
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();
        expect(checker.ownHoldUntil('a')).toBe(Number.NEGATIVE_INFINITY);

        release();
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        expect(checker.ownHoldUntil('a')).toBeGreaterThan(Date.now());
        await answer(SILENT);
        await expect(done).resolves.toBe(true);
        expect(service.isMuted('live', 5)).toBe(true);
    });

    it('a failed channel waits for the last hold, and for a start checked just as one goes', async () => {
        const { service, checker, probes, answer } = setup();
        const first = checker.holdOff('a');
        const second = checker.holdOff('a');
        const done = service.probeTitle(
            'live',
            'a',
            6,
            'http://x/live/6.ts',
            {},
            { fresh: true }
        );
        await flush();
        first();
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();

        second();
        const third = checker.holdOff('a');
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();

        third();
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        await answer(PLAYS);
        await expect(done).resolves.toBe(false);
        expect(service.isMuted('live', 6)).toBe(false);
    });
});

// 3R-FICHE-SERIE-PREND-LA-PLACE (the 5th window, 5 Dec 2026): Hugo's
// provider counts a page's 4 KB about 5 min and keeps the newest connection;
// a film's or a series' page asks only when a place stays free for the
// player besides its own probe (3R-SON-1ER-LANCEMENT-NOIR: two free places,
// on a plan that says its size), read just before (`readLiveAccount`).
describe('XtreamMutedTitlesService — a page asks only when a place stays free for the player (3R-FICHE-SERIE-PREND-LA-PLACE, 3R-SON-1ER-LANCEMENT-NOIR)', () => {
    const ACCOUNT = {
        serverUrl: 'http://x',
        username: 'u',
        password: 'p',
        userAgent: ' UA ',
    };

    afterEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it('asks nothing while the one place is taken, keeps no verdict, and asks at the next opening once two places are free', async () => {
        const { service, checker, probes, api, account, answer } = setup();
        account.places = { active_cons: '1', max_connections: '1' };

        const full = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();
        await expect(full).resolves.toBeNull();
        expect(api.getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://x',
                username: 'u',
                password: 'p',
                userAgent: 'UA',
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
        expect(probes.probe).not.toHaveBeenCalled();
        // Nothing noted as ours: « Compte plein » does not wait for it.
        expect(checker.ownHoldUntil('a')).toBe(Number.NEGATIVE_INFINITY);

        account.places = { active_cons: '0', max_connections: '2' };
        const again = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        await answer(SILENT);
        await expect(again).resolves.toBe(true);
        expect(service.isMuted('vod', 7)).toBe(true);
    });

    it('asks nothing for a series either, nor when the places cannot be read', async () => {
        const { service, probes, account } = setup();
        account.places = { active_cons: '2', max_connections: '2' };
        const series = service.probeTitle(
            'series',
            'a',
            9,
            'http://x/series/9.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();
        await expect(series).resolves.toBeNull();

        account.fail = true;
        const unread = service.probeOpenedFilm(
            'a',
            8,
            'http://x/movie/8.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();
        await expect(unread).resolves.toBeNull();
        expect(probes.probe).not.toHaveBeenCalled();
    });

    it('asks with two free places on a plan of three, and without the option reads no place', async () => {
        const { service, probes, api, account, answer } = setup();
        account.places = { active_cons: '1', max_connections: '3' };
        const page = service.probeTitle(
            'series',
            'a',
            9,
            'http://x/series/9.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        await answer(PLAYS);
        await expect(page).resolves.toBe(false);

        api.getAccountInfo.mockClear();
        const channel = service.probeTitle('live', 'a', 5, 'http://x/5.ts', {});
        await flush();
        expect(api.getAccountInfo).not.toHaveBeenCalled();
        expect(probes.probe).toHaveBeenCalledTimes(2);
        await answer(PLAYS);
        await channel;
    });

    it('a film page asks nothing on a plan of one place, even free: the player keeps it (3R-SON-1ER-LANCEMENT-NOIR)', async () => {
        const { service, checker, probes, api, account } = setup();
        account.places = { active_cons: '0', max_connections: '1' };
        const film = service.probeOpenedFilm(
            'a',
            7,
            'http://x/movie/7.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(api.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(probes.probe).not.toHaveBeenCalled();
        await expect(film).resolves.toBeNull();
        expect(checker.ownHoldUntil('a')).toBe(Number.NEGATIVE_INFINITY);
    });

    it('a series page asks nothing when one place is left on a plan of two', async () => {
        const { service, probes, account } = setup();
        account.places = { active_cons: '1', max_connections: '2' };
        const series = service.probeTitle(
            'series',
            'a',
            9,
            'http://x/series/9.mkv',
            {},
            { onlyWithRoom: ACCOUNT }
        );
        await flush();
        expect(probes.probe).not.toHaveBeenCalled();
        await expect(series).resolves.toBeNull();
    });
});
