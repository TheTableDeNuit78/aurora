import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import {
    DownloadsJustEndedService,
    OTHERS_SEEN_KEY,
    PlayingAnywhereService,
    PlayingStreamsService,
    SeenThisEveningService,
} from '@iptvnator/ui/playback';
import { DOUBT_ASKED_AGAIN_MS } from './account-others.service';
import { FreePlaceService } from './free-place.service';
import {
    OTHERS_SEEN_DOUBTS_KEY,
    OthersSeenService,
} from './others-seen.service';
import { PlaceAfterCutService } from './place-after-cut.service';

const FILM = 'http://x.example:8080/movie/u/p%40ss/9.mkv';
const ANOTHER_ACCOUNT = 'http://y.example/movie/a/b/1.mkv';

/** 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): may a film just cut start again? */
describe('PlaceAfterCutService', () => {
    const getAccountInfo = jest.fn();
    const downloads = signal<{ status: string; url: string }[]>([]);
    /** What this app stopped, and what his PC did once asked. */
    let stopped: string[];
    let elsewhere: string[];
    let stoppedAgoMs: number;
    /** What his phone reads, seen from the PC; his PC, from the phone. */
    let phoneReads: string[];
    let pcReads: string[];
    /** What the players here read; the downloads just ended; the cuts. */
    let held: string[];
    let ended: string[];
    let losses: { url: string; at: number }[];
    const refreshElsewhereStops = jest.fn();

    beforeEach(() => {
        localStorage.removeItem(OTHERS_SEEN_KEY);
        localStorage.removeItem(OTHERS_SEEN_DOUBTS_KEY);
        downloads.set([]);
        getAccountInfo.mockReset();
        stopped = [];
        elsewhere = [];
        stoppedAgoMs = 60_000;
        phoneReads = [];
        pcReads = [];
        held = [];
        ended = [];
        losses = [];
        refreshElsewhereStops.mockReset().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: DownloadsService, useValue: { downloads } },
                {
                    provide: PlayingStreamsService,
                    useValue: {
                        // As the real one: what a probe opened too, and the
                        // older stops forgotten.
                        stoppedWithin: (withinMs: number, nowMs: number) => {
                            if (withinMs <= stoppedAgoMs) stopped = [];
                            return [
                                ...stopped,
                                ...TestBed.inject(
                                    StreamProbeService
                                ).openedWithin(withinMs, nowMs),
                            ];
                        },
                        stopsWithin: (withinMs: number, nowMs: number) =>
                            withinMs > stoppedAgoMs
                                ? stopped.map((url) => ({
                                      url,
                                      at: nowMs - stoppedAgoMs,
                                  }))
                                : [],
                        placesHeld: () => held,
                        losses: { within: () => losses, mayCount: () => true },
                    },
                },
                {
                    provide: DownloadsJustEndedService,
                    useValue: {
                        within: () => ended.map((url) => ({ url, at: 0 })),
                    },
                },
                {
                    provide: PlayingAnywhereService,
                    useValue: {
                        elsewhereStoppedWithin: (withinMs: number) =>
                            withinMs > stoppedAgoMs ? elsewhere : [],
                        elsewhereHeldNow: () => phoneReads,
                        pcReadingNow: () => pcReads,
                        refreshElsewhereStops,
                    },
                },
            ],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    const ask = (userInfo: unknown, streamUrl = FILM, letGo?: boolean) => {
        getAccountInfo.mockResolvedValue({ user_info: userInfo });
        return TestBed.inject(PlaceAfterCutService).ask({
            streamUrl,
            userAgent: 'VLC',
            letGo,
        });
    };

    it('asks the account the address carries, once, never the film', async () => {
        await expect(
            ask({ active_cons: '0', max_connections: '1' })
        ).resolves.toBe('free');
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://x.example:8080',
                username: 'u',
                password: 'p@ss',
                userAgent: 'VLC',
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
    });

    it.each([
        // One place, one taken: whoever cut the film.
        ['full', { active_cons: '1', max_connections: '1' }],
        ['free', { active_cons: '1', max_connections: '2' }],
        ['full', { active_cons: 2, max_connections: 2 }],
        // The plan or the count unsaid: nothing to go by.
        ['unknown', { active_cons: '1', max_connections: '0' }],
        ['unknown', { max_connections: '1' }],
    ])('says « %s » for %j', async (place, userInfo) => {
        await expect(ask(userInfo)).resolves.toBe(place);
    });

    // DEFAUT-PARENT-COUPE-SIX-MINUTES (C655 = 3): « Compte plein » said after
    // a cut is somebody seen, for the starts of the next three hours.
    describe('who has the place of a film cut', () => {
        const FREE = { active_cons: '0', max_connections: '1' };
        const FULL = { active_cons: '1', max_connections: '1' };
        const seen = () =>
            TestBed.inject(OthersSeenService).lately({ username: 'u' });
        /** What his other devices are told. */
        const said = () => TestBed.inject(SeenThisEveningService).seenHere();
        const later = (ms: number) => jest.setSystemTime(Date.now() + ms);

        it('notes somebody, nobody on a free one', async () => {
            jest.useFakeTimers();
            await ask(FREE);
            expect(seen()).toBe(false);
            await ask(FULL);
            expect(seen()).toBe(true);
            // A doubt yet: his other devices are not told, nor once Aurora is
            // closed and opened again — this one still asks then.
            expect(said()).toEqual([]);
            const reopened = () =>
                TestBed.runInInjectionContext(() => new OthersSeenService());
            const [free, cutAgain, taken] = [
                reopened(),
                reopened(),
                reopened(),
            ];
            const account = {
                serverUrl: 'http://x.example:8080',
                username: 'u',
                password: 'p@ss',
            };
            later(60 * 60_000);
            expect(free.lately(account)).toBe(true);
            // Never sure by itself: the next answer tells.
            expect(free.inDoubt(account)).toBe(true);
            free.nobody(account);
            expect(free.lately(account)).toBe(false);
            // A film cut since: a doubt of its own.
            expect(cutAgain.note(account, true)).toBe(Date.now());
            expect(said()).toEqual([]);
            // Still counted that long after the cut: somebody.
            expect(taken.note(account)).toBeNull();
            expect(taken.inDoubt(account)).toBe(false);
            expect(said()).toEqual([{ username: 'u', at: Date.now() }]);
        });

        // His internet went: the provider counts his own dead connection for
        // five minutes, then nobody.
        it('takes it back at the first answer that counts nobody, however late', async () => {
            jest.useFakeTimers();
            const before = { u: Date.now() - 60_000 };
            localStorage.setItem(OTHERS_SEEN_KEY, JSON.stringify(before));
            const kept = (key = OTHERS_SEEN_KEY) =>
                JSON.parse(localStorage.getItem(key) ?? '{}');
            const doubts = () => kept(OTHERS_SEEN_DOUBTS_KEY);
            const since = Date.now();
            await ask(FULL);
            later(4 * 60_000);
            await ask(FULL);
            expect(doubts()).toEqual({ u: { since, at: Date.now() } });
            later(70_000);
            await ask({ max_connections: '1' });
            expect(doubts()).not.toEqual({});
            await ask(FREE);
            expect(doubts()).toEqual({});
            // Whoever was there before the cut stays known, and no later.
            expect(kept()).toEqual(before);
            expect(seen()).toBe(true);

            // His PC slept through the read asked five minutes later.
            await ask(FULL);
            later(60 * 60_000);
            expect(doubts()).not.toEqual({});
            await ask(FREE);
            expect(doubts()).toEqual({});
            expect(kept()).toEqual(before);
        });

        const TWO = { active_cons: '2', max_connections: '2' };
        const UNSAID = { max_connections: '1' };
        const nothing = () => undefined;
        it.each<[string, object, boolean, () => unknown]>([
            ['nobody', FREE, false, nothing],
            ['somebody', FULL, true, nothing],
            ['nobody said to be', UNSAID, true, nothing],
            // « Réessayer » asks nothing: the place counted is his film's.
            ['his film', FULL, false, () => (held = [FILM])],
            ['his film and somebody', TWO, true, () => (held = [FILM])],
            ['another film', FULL, true, () => (held = [ANOTHER_ACCOUNT])],
            ['his film, closed since', FULL, false, () => (stopped = [FILM])],
            [
                'his download',
                FULL,
                false,
                () => downloads.set([{ status: 'downloading', url: FILM }]),
            ],
            [
                'somebody, his download waiting',
                FULL,
                true,
                () => downloads.set([{ status: 'queued', url: FILM }]),
            ],
            ['his download, ended since', FULL, false, () => (ended = [FILM])],
            ['his phone', FULL, false, () => (phoneReads = [FILM])],
            [
                'his PC, once asked',
                FULL,
                false,
                () =>
                    refreshElsewhereStops.mockImplementation(async () => {
                        pcReads = [FILM];
                    }),
            ],
            [
                'what his PC stopped',
                FULL,
                false,
                () =>
                    refreshElsewhereStops.mockImplementation(async () => {
                        elsewhere = [FILM];
                    }),
            ],
        ])(
            'asks once more after the cut: %s there',
            async (_, answer, there, meanwhile) => {
                jest.useFakeTimers();
                await ask(FULL);
                await jest.advanceTimersByTimeAsync(60_000);
                await ask(FULL);
                meanwhile();
                getAccountInfo.mockClear().mockResolvedValue({
                    user_info: answer,
                });
                await jest.advanceTimersByTimeAsync(
                    DOUBT_ASKED_AGAIN_MS - 60_001
                );
                expect(getAccountInfo).not.toHaveBeenCalled();
                expect(said()).toEqual([]);
                await jest.advanceTimersByTimeAsync(1);
                expect(seen()).toBe(there);
                // Sure now: said at once. Nothing counted, a doubt still.
                const sure = there && answer !== UNSAID;
                const at = Date.now();
                expect(said()).toEqual(sure ? [{ username: 'u', at }] : []);
                await jest.advanceTimersByTimeAsync(60 * 60_000);
                expect(getAccountInfo).toHaveBeenCalledTimes(1);
                expect(seen()).toBe(there);
            }
        );

        // His internet went twice: his second dead connection is counted five
        // minutes more, long after the first is forgotten.
        it('waits for the last of two cuts', async () => {
            jest.useFakeTimers();
            const cut = () => ({ url: FILM, at: Date.now() });
            losses = [cut()];
            await ask(FULL);
            await jest.advanceTimersByTimeAsync(4 * 60_000);
            // A download's cut, told after the fact with its own time.
            losses = [...losses, cut(), { url: FILM, at: Date.now() - 90_000 }];
            await ask(FULL);
            getAccountInfo.mockClear();
            await jest.advanceTimersByTimeAsync(DOUBT_ASKED_AGAIN_MS - 1);
            expect(getAccountInfo).not.toHaveBeenCalled();
            getAccountInfo.mockResolvedValue({ user_info: FREE });
            await jest.advanceTimersByTimeAsync(1);
            expect(getAccountInfo).toHaveBeenCalledTimes(1);
            expect(seen()).toBe(false);
        });

        it('asks no more once the doubt is gone', async () => {
            jest.useFakeTimers();
            await ask(FULL);
            await ask(FREE);
            getAccountInfo.mockClear();
            await jest.advanceTimersByTimeAsync(60 * 60_000);
            expect(getAccountInfo).not.toHaveBeenCalled();
        });

        it('sees nobody else in his own phone, which cut the film', async () => {
            phoneReads = [FILM];
            await expect(ask(FULL)).resolves.toBe('full');
            expect(seen()).toBe(false);
            // It let go since: the provider counts it a while.
            phoneReads = [];
            elsewhere = [FILM];
            await ask(FULL);
            expect(seen()).toBe(false);
            // Another account's film explains nothing.
            elsewhere = [ANOTHER_ACCOUNT];
            await ask(FULL);
            expect(seen()).toBe(true);
        });

        it('on the phone, asks his PC without holding « Compte plein » back', async () => {
            let answer: () => void = () => undefined;
            refreshElsewhereStops.mockReturnValue(
                new Promise<void>((resolve) => (answer = resolve))
            );
            await expect(ask(FULL)).resolves.toBe('full');
            expect(seen()).toBe(true);
            pcReads = [FILM];
            answer();
            await Promise.resolve();
            expect(seen()).toBe(false);
        });

        // APK-MOBILE.md, 4.70: a channel put down on the phone and looked at
        // again within six minutes came back by itself, and cut a parent who
        // had come meanwhile.
        it.each<[string, string, (at: number) => object]>([
            ['for sure', OTHERS_SEEN_KEY, (at) => ({ u: at })],
            [
                'in doubt',
                OTHERS_SEEN_DOUBTS_KEY,
                (at) => ({ u: { since: at, at } }),
            ],
        ])(
            'asks before a channel let go comes back, somebody seen %s this evening',
            async (_, key, seenAt) => {
                const before = JSON.stringify(seenAt(Date.now() - 60_000));
                localStorage.setItem(key, before);
                const back = (userInfo: object) => ask(userInfo, FILM, true);
                stopped = [FILM];
                await expect(back(FULL)).resolves.toBe('full');
                // The place may be his channel's: nobody new, nobody
                // forgotten, and the next look says the same.
                expect(stopped).toEqual([FILM]);
                expect(localStorage.getItem(key)).toBe(before);
                await expect(back(FULL)).resolves.toBe('full');
                // Seconds after his own stop, nobody had the time to come.
                stoppedAgoMs = 9_999;
                await expect(back(FULL)).resolves.toBe('free');
                stopped = [];
                elsewhere = [FILM];
                await expect(back(FULL)).resolves.toBe('free');
                stoppedAgoMs = 10_000;
                await expect(back(FULL)).resolves.toBe('full');
                await expect(back(FREE)).resolves.toBe('free');
            }
        );
    });

    it('counts a download of this account as ours, not another one', async () => {
        const full = { active_cons: '1', max_connections: '1' };
        downloads.set([
            { status: 'downloading', url: ANOTHER_ACCOUNT },
            { status: 'paused', url: FILM },
        ]);
        await expect(ask(full)).resolves.toBe('full');
        downloads.set([{ status: 'downloading', url: FILM }]);
        await expect(ask(full)).resolves.toBe('free');
    });

    // APK-MOBILE.md, 3.19: the provider counts a stream five minutes more.
    it('takes this app’s own stops out for a channel it let go, never for a cut one', async () => {
        const full = { active_cons: '1', max_connections: '1' };
        const channel = 'http://x.example:8080/live/u/p%40ss/7.ts';
        stopped = [channel];
        await expect(ask(full, channel, true)).resolves.toBe('free');
        expect(refreshElsewhereStops).not.toHaveBeenCalled();
        await expect(ask(full, channel)).resolves.toBe('full');

        // Somebody else as well: one more than ours.
        const two = { active_cons: '2', max_connections: '1' };
        await expect(ask(two, channel, true)).resolves.toBe('full');
        // Another account's stop is nobody's place here.
        stopped = ['http://y.example/live/a/b/7.ts'];
        await expect(ask(full, channel, true)).resolves.toBe('full');
    });

    it('asks his PC for its stops before it says « full » of a channel let go', async () => {
        refreshElsewhereStops.mockImplementation(async () => {
            elsewhere = [FILM];
        });
        await expect(
            ask({ active_cons: '1', max_connections: '1' }, FILM, true)
        ).resolves.toBe('free');
        expect(refreshElsewhereStops).toHaveBeenCalledTimes(1);
    });

    it('says « unreachable » when the provider gives nothing', async () => {
        await expect(ask(undefined)).resolves.toBe('unreachable');
        getAccountInfo.mockRejectedValue(new Error('down'));
        await expect(
            TestBed.inject(PlaceAfterCutService).ask({ streamUrl: FILM })
        ).resolves.toBe('unreachable');
    });

    it.each([
        'https://example.com/films/42.mkv',
        'http://x.example/movie/u/p',
        'file:///D:/movie/u/p/9.mkv',
        '',
    ])('asks nothing for an address without an account: %s', async (url) => {
        await expect(ask({}, url)).resolves.toBe('unknown');
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    // DEFAUT-VERIFIER-VERSIONS-PREND-LA-PLACE-F1: « Vérifier » and
    // « Disponibles », on a provider of one place whose server refuses the
    // question that opens nothing (HEAD).
    describe('FreePlaceService: a version opened to be checked', () => {
        const version = (n: number) =>
            `http://x.example:8080/movie/u/p%40ss/${n}.mkv`;
        const TAKEN = { status: 'unknown', placeTaken: true };
        const host = window as unknown as { electron?: unknown };
        /** The films opened (GET), and the most open at once. */
        let opened: string[];
        let most: number;
        /** What the provider counts on the account; the films it lacks. */
        let active: unknown;
        let missing: string[];

        beforeEach(() => {
            opened = [];
            most = 0;
            active = '0';
            missing = [];
            let open = 0;
            getAccountInfo.mockImplementation(async () => ({
                user_info: { active_cons: active, max_connections: '1' },
            }));
            host.electron = {
                probeStreamUrl: async (url: string, method: string) => {
                    if (method === 'HEAD') return { status: 405, url };
                    opened.push(url);
                    most = Math.max(most, ++open);
                    await new Promise((resolve) => setTimeout(resolve, 5));
                    open--;
                    return { status: missing.includes(url) ? 404 : 206, url };
                },
            };
        });

        afterEach(() => {
            delete host.electron;
        });

        const check = (streamUrl: string) =>
            TestBed.inject(StreamProbeService).probe(
                streamUrl,
                'HEAD',
                undefined,
                undefined,
                TestBed.inject(FreePlaceService).whenFree({ streamUrl })
            );

        it('opens it on a free account, and one only of four asked at once', async () => {
            const answers = await Promise.all(
                [1, 2, 3, 4].map(version).map(check)
            );
            expect(opened).toEqual([version(1)]);
            expect(answers[0]).toEqual(
                expect.objectContaining({ status: 'ok' })
            );
            // Its place is not given back yet, though the provider says zero.
            expect(answers.slice(1)).toEqual([TAKEN, TAKEN, TAKEN]);
        });

        it('opens the next one after a film that did not open, never beside it', async () => {
            missing = [version(1), version(2)];
            const answers = await Promise.all(
                [1, 2, 3].map(version).map(check)
            );
            expect(opened).toEqual([version(1), version(2), version(3)]);
            expect(most).toBe(1);
            expect(answers.map(({ status }) => status)).toEqual([
                'fail',
                'fail',
                'ok',
            ]);
        });

        it.each<[string, () => void]>([
            ['a film plays here', () => (held = [FILM])],
            ['a film was just closed', () => (stopped = [FILM])],
            [
                'a download runs',
                () => downloads.set([{ status: 'downloading', url: FILM }]),
            ],
            ['a download just ended', () => (ended = [FILM])],
            ['his phone reads', () => (phoneReads = [FILM])],
            ['his phone just stopped', () => (elsewhere = [FILM])],
            [
                'his PC reads, seen from his phone',
                () =>
                    refreshElsewhereStops.mockImplementation(async () => {
                        pcReads = [FILM];
                    }),
            ],
            ['somebody else is on it', () => (active = '1')],
            [
                'he starts a film while the provider answers',
                () =>
                    getAccountInfo.mockImplementation(async () => {
                        held = [FILM];
                        return { user_info: { active_cons: '0' } };
                    }),
            ],
        ])('never opens it when %s: « account in use »', async (_, given) => {
            given();
            await expect(check(version(1))).resolves.toEqual(TAKEN);
            expect(opened).toEqual([]);
        });

        it('never opens it on an account that does not answer: only « not checked »', async () => {
            getAccountInfo.mockRejectedValue(new Error('down'));
            await expect(check(version(1))).resolves.toEqual({
                status: 'unknown',
            });
            expect(opened).toEqual([]);
        });

        it('still opens it when nothing says the place is in use', async () => {
            // Another account's film; a panel that never counts its places.
            held = [ANOTHER_ACCOUNT];
            active = undefined;
            await check(version(1));
            expect(opened).toEqual([version(1)]);

            // A film served outside its account: no place, nobody asked.
            getAccountInfo.mockClear();
            await check('https://cdn.example/films/42.mkv');
            expect(opened).toHaveLength(2);
            expect(getAccountInfo).not.toHaveBeenCalled();
        });
    });
});
