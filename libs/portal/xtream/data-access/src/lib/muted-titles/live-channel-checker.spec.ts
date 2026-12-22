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
import { liveRecheckMaxPerRound } from './live-check-pace';
import { liveShownChannels } from './live-check-shown';
import { liveAskBusy } from './live-ask-lock';
import { LiveRefusalStreaks } from './live-refusal-streaks';
import {
    LIVE_SWEEP_FIRST_DELAY_MS,
    LIVE_SWEEP_RETRY_MS,
} from './live-muted-sweep';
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

    it('C363 b: a round asks one channel on an account of one place, the usual few otherwise', () => {
        expect(liveRecheckMaxPerRound(true)).toBe(1);
        expect(liveRecheckMaxPerRound(false)).toBe(LIVE_RECHECK_MAX_PER_ROUND);
        expect(liveRecheckMaxPerRound(undefined)).toBe(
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

describe('liveShownChannels', () => {
    it('takes every list of every screen of the account, and nothing else (C239 b)', () => {
        expect([
            ...liveShownChannels([
                { visible: [1, 2], ahead: [3], extras: [4] },
                { visible: [2, 5] },
                {},
            ]),
        ]).toEqual([1, 2, 3, 4, 5]);
        expect(liveShownChannels([]).size).toBe(0);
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
    // C362 c: 2 places, the minute recheck. C483 B: '1', no probe at all.
    let seats: string;
    // C483 B: the places someone else holds (his phone), when set.
    let taken: string | undefined;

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
    // C484 C: Aurora minimised or behind another window, or in front again.
    let visibility: jest.SpyInstance | undefined;
    const aurora = (state: 'hidden' | 'visible') => {
        visibility?.mockRestore();
        visibility = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue(state);
        document.dispatchEvent(new Event('visibilitychange'));
    };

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
        seats = '2';
        taken = undefined;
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
                                active_cons: taken ?? (room ? '0' : seats),
                                max_connections: seats,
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
    afterEach(() => {
        visibility?.mockRestore();
        visibility = undefined;
        jest.useRealTimers();
    });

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
        // C361 a: the round waits 25 s for a dead channel's late « 200 ».
        expect(probe.mock.calls[0]?.[3]).toEqual({
            detectEmptyBody: true,
            waitMs: 25_000,
        });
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

    it('asks nothing without a free place, or while a download pulls from the account', async () => {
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

    // 3R-DIRECT-SANS-ATTENTE-PLACE-F4 (C483 B, Hugo, 10 Dec 2026 at 14:58:
    // « 483B. Faut le faire dès que vous pouvez. »): a probe never takes the
    // account's last free place — the provider counts it 45 to 72 s after it
    // closed, and his click waited for it. These replace C362 c's and C363
    // b's one-place rechecks (every 5 min, one channel a round): on one
    // place, nothing is asked in the background any more.
    it('C483 B: on an account of one place, Aurora in front, nothing is asked in the background — neither the round nor the recheck', async () => {
        seats = '1';
        const checker = create();
        answers.set(5, 'refused');
        // A ⚠ of his click: not asked again while Aurora is in front (C484 C).
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1, 2, 5] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        await pass(15 * MIN);
        expect(probed).toEqual([]);
        // Only the account was read (no stream, no place taken).
        expect(
            TestBed.inject(XtreamApiService).getAccountInfo
        ).toHaveBeenCalled();
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);
    });

    it('C483 B: on two places, one held by someone else, nothing is asked; both free, the round asks', async () => {
        taken = '1';
        const checker = create();
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        await pass(3 * MIN);
        expect(probed).toEqual([]);
        // His phone stopped: two places free, one stays for his click.
        taken = '0';
        await pass(LIVE_SWEEP_RETRY_MS + 2_000);
        expect(probed).toEqual([1, 2]);
    });

    // C484 C (Hugo, 10 Dec 2026 at 15:12: « il vérifie qu'on est à replan
    // alors » — « qu'en arrière-plan »): without a place beside the player's,
    // the ⚠ are asked again only while Aurora is hidden; back in front, or a
    // click, cuts it.
    it('C484 C: on one place, Aurora hidden, its ⚠ shown are asked again, one a round, every 5 min; the round asks nothing', async () => {
        seats = '1';
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        keepMutedVerdict('acc', 'live', 2, true);
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([]);
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1]);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([2]);
        await pass(5 * MIN);
        expect(probed).toEqual([1, 2]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        // No ⚠ left; 3, never asked, stays for the round (C483 B).
        await pass(15 * MIN);
        expect(probed).toEqual([1, 2]);
    });

    it('C484 C: Aurora back in front cuts the recheck under way; its ⚠ stays, asked again once she is hidden again', async () => {
        seats = '1';
        probeMs = 20_000;
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1]);
        aurora('visible');
        await pass(probeMs);
        // Cut, it gave no verdict: its ⚠ stays, the place it took is noted.
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([1]);
        expect(checker.ownHoldUntil('acc')).toBeGreaterThan(Date.now());
        await pass(15 * MIN);
        expect(probed).toEqual([1]);
        aurora('hidden');
        await pass(5 * MIN + probeMs);
        expect(probed).toEqual([1, 1]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
    });

    it('C484 C: a click on a channel or a film (`holdOff`) cuts the recheck under way, Aurora hidden', async () => {
        seats = '1';
        probeMs = 20_000;
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1]);
        const release = checker.holdOff('acc');
        await pass(probeMs);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([1]);
        release();
        await pass(4 * MIN);
        expect(probed).toEqual([1]);
    });

    it('C484 C: on two places, one held by someone else, its ⚠ are asked again only while Aurora is hidden', async () => {
        taken = '1';
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        await pass(3 * MIN);
        expect(probed).toEqual([]);
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1]);
    });

    it('C484 C: a visibility event that leaves Aurora hidden does not cut the recheck under way', async () => {
        seats = '1';
        probeMs = 20_000;
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1]);
        aurora('hidden');
        await pass(probeMs);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
    });

    it('C484 C: with two places free, Aurora coming back in front leaves the recheck under way', async () => {
        const checker = create();
        answers.set(1, 'muted');
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([1]);
        answers.set(1, 'plays');
        probeMs = 20_000;
        aurora('hidden');
        await pass(MIN);
        expect(probed).toEqual([1, 1]);
        aurora('visible');
        await pass(probeMs);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
    });

    it('C484 C: while a download pulls from the account, the recheck does not even read it', async () => {
        downloads.set([{ playlistId: 'acc', status: 'downloading' }]);
        const checker = create();
        keepMutedVerdict('acc', 'live', 1, true);
        checker.show('direct', account, { visible: [1] });
        aurora('hidden');
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 3 * MIN);
        expect(probed).toEqual([]);
        expect(
            TestBed.inject(XtreamApiService).getAccountInfo
        ).not.toHaveBeenCalled();
    });

    it('C484 C: the checker gone, it listens to Aurora’s visibility no more', () => {
        const added = jest.spyOn(document, 'addEventListener');
        const removed = jest.spyOn(document, 'removeEventListener');
        try {
            create();
            const listener = added.mock.calls.find(
                ([type]) => type === 'visibilitychange'
            )?.[1];
            expect(listener).toBeDefined();
            expect(removed).not.toHaveBeenCalledWith(
                'visibilitychange',
                listener
            );
            TestBed.resetTestingModule();
            expect(removed).toHaveBeenCalledWith('visibilitychange', listener);
        } finally {
            added.mockRestore();
            removed.mockRestore();
        }
    });

    it('C363 b: on two places, a recheck round still asks every muted channel shown', async () => {
        const checker = create();
        for (const id of [1, 2, 3]) answers.set(id, 'muted');
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 5_000);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed.slice(3)).toEqual([1, 2, 3]);
    });

    it('C370 D: behind another window or minimised, Aurora asks as in front, its muted channels again each minute', async () => {
        // Minimised (or covered): the page is hidden, another app has the
        // focus — Hugo, 5 Dec 2026 at 20:10: « fait D quand meme ».
        const hidden = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('hidden');
        try {
            const checker = create();
            answers.set(1, 'muted');
            window.dispatchEvent(new Event('blur'));
            checker.show('direct', account, { visible: [1, 2] });
            await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
            expect(probed).toEqual([1, 2]);
            await pass(LIVE_RECHECK_EVERY_MS);
            expect(probed.slice(2)).toEqual([1]);
        } finally {
            hidden.mockRestore();
        }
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

    // 3R-SONDE-SURVIT-DIRECT (C239 b; measured in the exe on 5 Dec 2026: the
    // account's place stayed taken ~96 s after Direct was left): a screen that
    // goes takes the asks of what it alone showed with it.
    it('3R-SONDE-SURVIT-DIRECT: a screen that goes cuts the ask of a channel no other screen shows; nothing more is asked', async () => {
        const checker = create();
        probeMs = 20_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await until(1);
        checker.hide('direct');
        expect(probeSignal(0)?.aborted).toBe(true);
        await pass(10 * MIN);
        expect(probed).toEqual([1]);
        // Cut, it was not asked: it stays due.
        expect(checker.askedAt('acc').has(1)).toBe(false);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('3R-SONDE-SURVIT-DIRECT: the ask of a channel another screen still shows goes on; one only the screen gone showed is never asked', async () => {
        const checker = create();
        checker.show('home', account, { visible: [1] });
        checker.show('direct', account, { visible: [1, 2] });
        probeMs = 20_000;
        await until(1);
        expect(probed[0]).toBe(1);
        checker.hide('direct');
        expect(probeSignal(0)?.aborted).toBe(false);
        await pass(10 * MIN);
        expect(probed).toEqual([1]);
        expect(checker.checked('acc', 1)).toBe(true);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('3R-SONDE-SURVIT-DIRECT: a screen that goes cuts the minute recheck under way; the muted channels after it are not asked', async () => {
        const checker = create();
        for (const id of [1, 2, 3]) answers.set(id, 'muted');
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 3_000);
        expect(probed).toEqual([1, 2, 3]);
        probeMs = 20_000;
        // The recheck asks 1, then would ask 2 and 3.
        await until(4);
        expect(probed[3]).toBe(1);
        checker.hide('direct');
        expect(probeSignal(3)?.aborted).toBe(true);
        await pass(10 * MIN);
        expect(probed).toHaveLength(4);
        // Its verdict dropped: 1 keeps its ⚠.
        expect([...readMutedTitleIds('acc', 'live')]).toEqual([1, 2, 3]);
        expect(liveAskBusy('acc')).toBe(false);
    }, 20_000);

    it('3R-SONDE-SURVIT-DIRECT: the minute recheck under way goes on with the muted channels another screen shows, and only them', async () => {
        const checker = create();
        for (const id of [1, 2, 3]) answers.set(id, 'muted');
        // Home first: the round asks 3, 1, 2, and the recheck the same.
        checker.show('home', account, { visible: [3] });
        checker.show('direct', account, { visible: [1, 2, 3] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 3_000);
        expect(probed).toEqual([3, 1, 2]);
        probeMs = 20_000;
        await until(4);
        expect(probed[3]).toBe(3);
        checker.hide('direct');
        // Home still shows 3: its ask goes on; 1 and 2, next in the line,
        // are shown no more.
        expect(probeSignal(3)?.aborted).toBe(false);
        probeMs = 100;
        await pass(10 * MIN);
        expect(probed.slice(3).filter((id) => id !== 3)).toEqual([]);
        expect(probed.slice(3)).toContain(3);
        // Asked again by the rechecks after Direct went.
        expect(probed.slice(4)).toContain(3);
        expect(liveAskBusy('acc')).toBe(false);
    }, 20_000);

    it('3R-SONDE-SURVIT-DIRECT: the screen back, the channel cut is asked again (it stayed due)', async () => {
        const checker = create();
        probeMs = 20_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await until(1);
        checker.hide('direct');
        await pass(10 * MIN);
        expect(probed).toEqual([1]);
        checker.show('direct', account, { visible: [1, 2, 3] });
        probeMs = 100;
        await until(2);
        expect(probed[1]).toBe(1);
        await pass(5_000);
        expect(probed).toEqual([1, 1, 2, 3]);
        expect(liveAskBusy('acc')).toBe(false);
    });

    // 3R-SONDE-CHANGE-COMPTE (the 5th window, 5 Dec 2026): Direct went from
    // one account to another without leaving the first (`show(key, B)`), and
    // the ask under way on the first went on — its place kept up to 25 s.
    const other: LiveCheckAccount = {
        id: 'other',
        serverUrl: 'http://provider.test',
        username: 'v',
        password: 'q',
    };

    it('3R-SONDE-CHANGE-COMPTE: a screen that shows another account cuts the ask of the one it showed, which asks no more; the new one is asked', async () => {
        const checker = create();
        probeMs = 20_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await until(1);
        checker.show('direct', other, { visible: [7, 8] });
        expect(probeSignal(0)?.aborted).toBe(true);
        probeMs = 100;
        await pass(10 * MIN);
        expect(probed.filter((id) => id === 2 || id === 3)).toEqual([]);
        expect(probed.slice(1, 3)).toEqual([7, 8]);
        // Cut, 1 was not asked: it stays due on the first account.
        expect(checker.askedAt('acc').has(1)).toBe(false);
        expect(checker.checked('other', 7)).toBe(true);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('3R-SONDE-CHANGE-COMPTE: the same account shown anew (its tiles moved) keeps the ask under way', async () => {
        const checker = create();
        probeMs = 20_000;
        checker.show('direct', account, { visible: [1, 2, 3] });
        await until(1);
        checker.show('direct', account, { visible: [1, 4] });
        expect(probeSignal(0)?.aborted).toBe(false);
        await pass(25_000);
        expect(checker.checked('acc', 1)).toBe(true);
        // Gone, the ask under way (4) is cut: nothing left holding the lock.
        checker.hide('direct');
        await pass(1_000);
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('3R-SONDE-CHANGE-COMPTE: a screen that knows its accounts by their id alone cuts the same way', async () => {
        const checker = create();
        checker.setAccounts([account, other]);
        probeMs = 20_000;
        checker.showById('favorites', 'acc', { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([1]);
        checker.showById('favorites', 'other', { visible: [7] });
        expect(probeSignal(0)?.aborted).toBe(true);
        probeMs = 100;
        await pass(10 * MIN);
        expect(probed).toEqual([1, 7]);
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
