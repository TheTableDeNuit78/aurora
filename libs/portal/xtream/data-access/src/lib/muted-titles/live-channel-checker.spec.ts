import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import { LiveChannelChecker, type LiveCheckAccount } from './live-channel-checker';
import {
    LIVE_CHECK_EVERYWHERE_DELAY_MS,
    LIVE_RECHECK_EVERY_MS,
    liveCountryChannels,
    liveRecheckOrder,
} from './live-check-rules';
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
    it('asks the channels shown first, each the longest unasked first, a few a round', () => {
        expect(
            liveRecheckOrder(
                new Set([1, 2, 3, 4]),
                new Set([3]),
                new Map([
                    [1, 50],
                    [2, 10],
                ]),
                3
            )
        ).toEqual([3, 4, 2]);
    });
});

describe('liveCountryChannels (C230 a′: « FR » first)', () => {
    it('keeps his country’s channels, in the list’s order', () => {
        expect(
            liveCountryChannels([
                { xtream_id: 1, title: 'FR - TF1 HEVC' },
                { xtream_id: 2, title: 'BE - LA UNE' },
                { xtream_id: 3, title: '|FR| FRANCE 2 FHD ◉' },
                { xtream_id: 4, title: 'TF1' },
                { xtream_id: 0, title: 'FR - NONE' },
            ])
        ).toEqual([1, 3]);
    });
});

describe('LiveChannelChecker (3R-T1)', () => {
    let playing: ReturnType<typeof signal<readonly string[]>>;
    let probed: number[];
    let answers: Map<number, 'muted' | 'plays' | 'unclear'>;
    let room: boolean;
    let downloads: ReturnType<typeof signal<{ playlistId: string; status: string }[]>>;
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
                        probe: jest.fn(async (url: string) => {
                            const id = idOfUrl(url);
                            probed.push(id);
                            await new Promise((resolve) =>
                                setTimeout(resolve, probeMs)
                            );
                            const answer = answers.get(id) ?? 'plays';
                            return answer === 'unclear'
                                ? { status: 'error', httpStatus: 503 }
                                : {
                                      status: 'ok',
                                      httpStatus: 200,
                                      emptyBody: answer === 'muted',
                                  };
                        }),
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

    it('asks what every screen shows, the screens first, then the 50 that follow, one at a time', async () => {
        const checker = create();
        checker.show('home', account, { visible: [9] });
        checker.show('direct', account, {
            visible: [1, 2],
            ahead: [3],
            rest: [4],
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
        playing.set(['http://provider.test/live/u/p/5.ts']);
        TestBed.flushEffects();
        await pass(5_000);
        expect(probed).toEqual([1]);
        expect(readMutedTitleIds('acc', 'live').size).toBe(0);
        expect(checker.askedAt('acc').has(1)).toBe(false);
    });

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

    it('C235 a: asks the muted channels again every minute, those on a screen first', async () => {
        const checker = create();
        answers.set(1, 'muted');
        answers.set(2, 'muted');
        checker.show('direct', account, { visible: [1, 2] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([1, 2]);
        answers.set(2, 'plays');
        checker.show('direct', account, { visible: [2] });
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed.slice(2)).toEqual([2, 1]);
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

    it('C230 a′: whatever the screen, the account’s « FR » channels once the app has settled', async () => {
        const checker = create();
        cached = [
            { xtream_id: 11, title: 'FR - TF1' },
            { xtream_id: 12, title: 'DE - RTL' },
            { xtream_id: 13, title: 'FR - M6 HEVC' },
        ];
        checker.setAccounts([account]);
        await pass(LIVE_CHECK_EVERYWHERE_DELAY_MS - 1);
        expect(probed).toEqual([]);
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([11, 13]);
    });

    it('takes the delay the shell gives', async () => {
        const checker = create();
        cached = [{ xtream_id: 11, title: 'FR - TF1' }];
        checker.setAccounts([account], 1_000);
        await pass(1_000 + LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([11]);
    });

    it('an account removed from the app is asked no more', async () => {
        const checker = create();
        cached = [
            { xtream_id: 11, title: 'FR - TF1' },
            { xtream_id: 13, title: 'FR - M6' },
        ];
        room = false;
        checker.setAccounts([account], 0);
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_000);
        expect(probed).toEqual([]);
        checker.setAccounts([]);
        room = true;
        await pass(10 * MIN);
        expect(probed).toEqual([]);
    });
});
