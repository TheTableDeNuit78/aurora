import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import {
    LiveChannelChecker,
    type LiveCheckAccount,
} from './live-channel-checker';
import {
    LIVE_RECHECK_EVERY_MS,
    LIVE_RECHECK_MAX_PER_ROUND,
    liveCheckCredentials,
    liveRecheckOrder,
    liveScreensCandidates,
} from './live-check-rules';
import { liveAskBusy } from './live-ask-lock';
import { LiveRefusalStreaks } from './live-refusal-streaks';
import { LIVE_SWEEP_FIRST_DELAY_MS } from './live-muted-sweep';
import { keepMutedVerdict, readMutedTitleIds } from './muted-titles-storage';

const account: LiveCheckAccount = {
    id: 'acc',
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'p',
};
const MIN = 60_000;
const idOfUrl = (url: string) => Number(/(\d+)\.ts$/u.exec(url)?.[1]);

describe('liveRecheckOrder', () => {
    it('asks only the channels shown (C239 b), each the longest unasked first, a few a round', () => {
        expect(
            liveRecheckOrder(
                new Set([1, 2, 3, 4, 5]),
                new Set([1, 2, 3, 9]),
                new Map([
                    [1, 50],
                    [2, 10],
                ]),
                2
            )
        ).toEqual([3, 2]);
        expect(liveRecheckOrder(new Set([1, 2]), new Set(), new Map())).toEqual(
            []
        );
    });

    it('never asks more than its round allows', () => {
        const muted = new Set(Array.from({ length: 50 }, (_, i) => i + 1));

        expect(liveRecheckOrder(muted, muted, new Map())).toHaveLength(
            LIVE_RECHECK_MAX_PER_ROUND
        );
    });
});

describe('liveScreensCandidates', () => {
    it('merges the screens of an account, each list in their order — nothing they do not show (C239 b)', () => {
        expect(
            liveScreensCandidates([
                { visible: [1], ahead: [2], extras: [3] },
                { visible: [4], extras: [5] },
                {},
            ])
        ).toEqual({
            visible: [1, 4],
            ahead: [2],
            extras: [3, 5],
        });
        expect(liveScreensCandidates([])).toEqual({
            visible: [],
            ahead: [],
            extras: [],
        });
    });

    it('takes « Tout »’s tens of thousands without spreading them', () => {
        const many = Array.from({ length: 200_000 }, (_, index) => index + 1);
        const merged = liveScreensCandidates([
            { visible: many },
            { ahead: many },
        ]);
        expect([merged.visible.length, merged.ahead?.length]).toEqual([
            200_000, 200_000,
        ]);
    });
});

describe('liveCheckCredentials', () => {
    it('keeps an account’s login, its blank user agent left out', () => {
        const blank: LiveCheckAccount = {
            ...account,
            userAgent: '  ',
            referrer: 'r',
        };
        expect(liveCheckCredentials(blank)).toEqual({
            serverUrl: 'http://provider.test',
            username: 'u',
            password: 'p',
            userAgent: undefined,
        });
        expect(
            liveCheckCredentials({ ...account, userAgent: ' VLC ' }).userAgent
        ).toBe('VLC');
    });
});

describe('LiveChannelChecker (3R-T1)', () => {
    let playing: ReturnType<typeof signal<readonly string[]>>;
    let probed: number[];
    let answers: Map<number, 'muted' | 'plays' | 'unclear' | 'refused'>;
    let room: boolean;
    let downloads: ReturnType<
        typeof signal<{ playlistId: string; status: string }[]>
    >;
    let cached: { xtream_id: number; title: string }[];
    let probeMs: number;

    const create = () => {
        const checker = TestBed.inject(LiveChannelChecker);
        checker.usePlayback(() => ({
            playingNow: playing,
            playingUrls: () => [...playing()],
            stoppedWithin: () => [],
        }));
        return checker;
    };
    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

    beforeEach(() => {
        jest.useFakeTimers({ now: 1_000 * MIN });
        localStorage.clear();
        playing = signal<readonly string[]>([]);
        probed = [];
        answers = new Map();
        room = true;
        downloads = signal([]);
        cached = [];
        probeMs = 100;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StreamProbeService,
                    useValue: {
                        isAvailable: true,
                        probe: jest.fn(
                            async (
                                url: string,
                                _method?: unknown,
                                _headers?: unknown,
                                _options?: unknown,
                                signal?: AbortSignal
                            ) => {
                                const id = idOfUrl(url);
                                probed.push(id);
                                // As the main process does (add 4): cut, the
                                // probe answers « unknown » at once.
                                const cut = await new Promise<boolean>(
                                    (resolve) => {
                                        const timer = setTimeout(
                                            () => resolve(false),
                                            probeMs
                                        );
                                        signal?.addEventListener(
                                            'abort',
                                            () => {
                                                clearTimeout(timer);
                                                resolve(true);
                                            },
                                            { once: true }
                                        );
                                    }
                                );
                                if (cut) return { status: 'unknown' };
                                const answer = answers.get(id) ?? 'plays';
                                if (answer === 'refused')
                                    return { status: 'error', httpStatus: 407 };
                                return answer === 'unclear'
                                    ? { status: 'error', httpStatus: 503 }
                                    : {
                                          status: 'ok',
                                          httpStatus: 200,
                                          emptyBody: answer === 'muted',
                                      };
                            }
                        ),
                    },
                },
                {
                    provide: XtreamApiService,
                    useValue: {
                        getAccountInfo: jest.fn(async () => ({
                            user_info: {
                                active_cons: room ? '0' : '1',
                                max_connections: '1',
                            },
                        })),
                    },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructLiveUrl: (_c: unknown, id: number) =>
                            `http://provider.test/live/u/p/${id}.ts`,
                    },
                },
                { provide: DownloadsService, useValue: { downloads } },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getCachedContent: jest.fn(async () => cached) },
                },
            ],
        });
    });
    afterEach(() => jest.useRealTimers());

    it('asks what every screen shows, the screens first, then those that follow, his own, one at a time', async () => {
        const checker = create();
        checker.show('home', account, { visible: [9] });
        checker.show('direct', account, {
            visible: [1, 2],
            ahead: [3],
            extras: [4],
        });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 5_000);
        expect(probed).toEqual([9, 1, 2, 3, 4]);
    });

    it('keeps each verdict in the list every screen reads, and tells them', async () => {
        const checker = create();
        const heard: [string, number, boolean][] = [];
        checker.onVerdict((playlistId, id, muted) =>
            heard.push([playlistId, id, muted])
        );
        answers.set(2, 'muted');
        const before = checker.version();
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 5_000);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([2]);
        expect(heard).toEqual([
            ['acc', 1, false],
            ['acc', 2, true],
        ]);
        expect(checker.version()).toBeGreaterThan(before);
        expect(checker.checked('acc', 1)).toBe(true);
        expect(checker.unchecked('acc', 1)).toBe(false);
        expect(checker.unchecked('acc', 7)).toBe(true);
    });

    it('C255 b: a 407 with the place free leaves the channel « not checked yet »; the recheck asks it again, and the 2nd refusal makes ⚠', async () => {
        const checker = create();
        answers.set(5, 'refused');
        checker.show('direct', account, { visible: [5] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([5]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        expect(checker.unchecked('acc', 5)).toBe(true);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([5, 5]);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([5]);
        expect(checker.checked('acc', 5)).toBe(true);
    });

    it('C255 b: a channel refused once that answers at the recheck gets no ⚠, and its count starts again', async () => {
        const checker = create();
        answers.set(5, 'refused');
        checker.show('direct', account, { visible: [5] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect([
            ...TestBed.inject(LiveRefusalStreaks).due('acc', {
                now: () => Date.now() + LIVE_RECHECK_EVERY_MS,
            }),
        ]).toEqual([5]);
        answers.set(5, 'plays');
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([5, 5]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        expect(checker.checked('acc', 5)).toBe(true);
        expect([
            ...TestBed.inject(LiveRefusalStreaks).due('acc', {
                now: () => Date.now() + LIVE_RECHECK_EVERY_MS,
            }),
        ]).toEqual([]);
    });

    it('C255 b: a muted channel refused again stays muted', async () => {
        keepMutedVerdict('acc', 'live', 5, true);
        const checker = create();
        answers.set(5, 'refused');
        checker.show('direct', account, { visible: [5] });
        // Asked again by the minute recheck (the sweep leaves a muted one).
        await pass(LIVE_RECHECK_EVERY_MS + 2_000);
        expect(probed).toEqual([5]);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([5]);
    });

    it('a channel without a clear answer stays « not checked yet », and is no verdict', async () => {
        const checker = create();
        answers.set(1, 'unclear');
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([1]);
        expect(checker.checked('acc', 1)).toBe(false);
        expect(checker.unchecked('acc', 1)).toBe(true);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
    });

    it('(4) a playback that starts cuts the ask under way; its verdict is dropped', async () => {
        const checker = create();
        answers.set(1, 'muted');
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 200);
        expect(probed).toEqual([1]);
        // The probe holds a signal, so the main process can cut it (add 4).
        const probe = TestBed.inject(StreamProbeService).probe as jest.Mock;
        const cut = probe.mock.calls[0]?.[4] as AbortSignal | undefined;
        expect(cut?.aborted).toBe(false);
        playing.set(['http://provider.test/live/u/p/5.ts']);
        TestBed.flushEffects();
        expect(cut?.aborted).toBe(true);
        await pass(5_000);
        expect(probed).toEqual([1]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        expect(checker.askedAt('acc').has(1)).toBe(false);
    });

    // C239 r (Hugo, 30 Nov 2026 at 19:32: « si on fait direct une autre
    // recherche il arrête et fait la nouvelle »).
    const probeSignal = (call: number) =>
        (TestBed.inject(StreamProbeService).probe as jest.Mock).mock.calls[
            call
        ]?.[4] as AbortSignal | undefined;
    /** Time goes by 250 ms (a 1 s probe is caught under way) until `count`. */
    const until = async (count: number) => {
        for (let ms = 0; probed.length < count && ms < 2 * MIN; ms += 250)
            await pass(250);
    };

    it('C239 r: a new search cuts the ask under way and asks its tiles at once; the channel cut stays due', async () => {
        const checker = create();
        answers.set(1, 'muted');
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 200);
        expect(probed).toEqual([1]);

        checker.searched('direct', [7, 8]);
        expect(probeSignal(0)?.aborted).toBe(true);
        await pass(300);
        expect(probed).toEqual([1, 7]);
        expect(checker.askedAt('acc').has(1)).toBe(false);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        await pass(3_000);
        expect(probed).toEqual([1, 7, 8]);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('C239 r: the ask under way is kept when its channel is among the new results', async () => {
        const checker = create();
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 200);
        checker.searched('direct', [1, 5]);
        expect(probeSignal(0)?.aborted).toBe(false);
        await pass(3_000);
        expect(probed).toEqual([1, 5]);
        expect(checker.checked('acc', 1)).toBe(true);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('C239 r: a new search cuts the minute recheck too; the muted channel cut keeps its place in the line', async () => {
        const checker = create();
        answers.set(1, 'muted');
        answers.set(2, 'muted');
        checker.show('direct', account, { visible: [1, 2] });
        // The sweep, then a first recheck round: 1, then 2.
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([1, 2, 1, 2]);
        probeMs = 1_000;
        // The next round asks 1 first (asked again the longest ago).
        await until(5);
        expect(probed[4]).toBe(1);

        checker.searched('direct', [9]);
        expect(probeSignal(4)?.aborted).toBe(true);
        await pass(300);
        expect(probed[5]).toBe(9);
        // C239 b: off the screen now, the muted channels are not asked.
        await pass(LIVE_RECHECK_EVERY_MS + 2_000);
        expect(probed).toHaveLength(6);
        // The search cleared, they are on screen again: 1, not asked, is
        // still the one asked again the longest ago.
        checker.show('direct', account, { visible: [1, 2] });
        await until(7);
        expect(probed[6]).toBe(1);
        // Its asks end here: one ask at a time per account (`runLiveAsk`),
        // one left hanging would hold the next tests'.
        await pass(5_000);
        expect(liveAskBusy('acc')).toBe(false);
    }, 20_000);

    it('(1) once a playback of ours ends, the asking comes back within seconds, not a minute', async () => {
        const checker = create();
        playing.set(['http://provider.test/live/u/p/5.ts']);
        TestBed.flushEffects();
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([]);
        // The account still counts the place a few seconds after the stop.
        room = false;
        playing.set([]);
        TestBed.flushEffects();
        await pass(4_000);
        expect(probed).toEqual([]);
        room = true;
        await pass(4_000);
        expect(probed).toEqual([1, 2]);
    });

    it('asks nothing without a free place, while hidden, or while a download pulls from the account', async () => {
        const checker = create();
        room = false;
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([]);
        room = true;
        downloads.set([{ playlistId: 'acc', status: 'downloading' }]);
        await pass(MIN);
        expect(probed).toEqual([]);
        downloads.set([]);
        await pass(MIN);
        expect(probed).toEqual([1]);
    });

    it('C235 a: asks the muted channels on a screen again every minute (C239 b: only those)', async () => {
        const checker = create();
        answers.set(1, 'muted');
        answers.set(2, 'muted');
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([1, 2]);
        answers.set(2, 'plays');
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed.slice(2)).toEqual([1, 2]);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([1]);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed.slice(4)).toEqual([1]);
    });

    it('C235 a: a channel marked muted by a click, not by the checker, is asked again within a minute', async () => {
        const checker = create();
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([1]);
        // The first recheck round finds none muted.
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([1]);
        // A click on Direct keeps its own verdict (S2-2's refused channel).
        keepMutedVerdict('acc', 'live', 1, true);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([1, 1]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
    });

    it('C239 b: a muted channel no screen shows is not asked again', async () => {
        const checker = create();
        answers.set(1, 'muted');
        answers.set(2, 'muted');
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([1, 2]);
        // He scrolls on: 2 leaves the screen, 1 stays.
        checker.show('direct', account, { visible: [1, 3] });
        await pass(LIVE_RECHECK_EVERY_MS + 2_000);
        expect(probed.slice(2)).toEqual([3, 1]);
        await pass(3 * LIVE_RECHECK_EVERY_MS);
        expect(probed.filter((id) => id === 2)).toHaveLength(1);
    });

    it('C239 b: the accounts alone ask nothing — no channel of his country while no screen shows it', async () => {
        const checker = create();
        cached = [
            { xtream_id: 11, title: 'FR - TF1' },
            { xtream_id: 13, title: 'FR - M6 HEVC' },
        ];
        checker.setAccounts([account]);
        await pass(10 * MIN);
        expect(probed).toEqual([]);
    });

    it('C229 a: a screen that knows an account by its id alone is asked once the shell gives it, at once if it has', async () => {
        const checker = create();
        checker.showById('favorites:acc', 'acc', { visible: [5, 6] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([]);
        checker.setAccounts([account]);
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([5, 6]);
        // Known now: a new screen of it is asked at once.
        checker.showById('favorites:acc', 'acc', { visible: [7] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([5, 6, 7]);
    });

    it('an account removed from the app is asked no more', async () => {
        const checker = create();
        room = false;
        checker.setAccounts([account]);
        checker.showById('favorites:acc', 'acc', { visible: [5] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([]);
        checker.hide('favorites:acc');
        checker.setAccounts([]);
        room = true;
        checker.showById('favorites:acc', 'acc', { visible: [5] });
        await pass(10 * MIN);
        expect(probed).toEqual([]);
    });
});
